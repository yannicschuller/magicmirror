#!/bin/sh
# Magic Mirror updater.
#   UPDATE_TIME=04:00     daily automatic update (local time, TZ); "off" = manual only
#   UPDATE_MODE=pull      pull = prebuilt images from the registry, build = build locally
#   UPDATE_GIT=true       git pull --ff-only the checkout first (compose file, docs …)
#   UPDATE_ON_BOOT=true   also update once after every start of the host (default: on,
#                         unless UPDATE_TIME=off)
#
#   mm-update             daemon: small HTTP API on :8099 (used by the admin panel) + schedule
#   mm-update --now       run an update now (foreground)
#   mm-update --check     check for updates, print JSON
#   mm-update --rollback  back to the version before the last update (pauses automatic updates)
#   mm-update --power shutdown|reboot   shut down / restart the host
set -eu

UPDATE_TIME="${UPDATE_TIME:-04:00}"
UPDATE_MODE="${UPDATE_MODE:-pull}"
UPDATE_GIT="${UPDATE_GIT:-true}"
if [ "$UPDATE_TIME" = off ]; then UPDATE_ON_BOOT="${UPDATE_ON_BOOT:-false}"; else UPDATE_ON_BOOT="${UPDATE_ON_BOOT:-true}"; fi
STATE_DIR=/run/mm-update
STATE="$STATE_DIR/state.json"
CHECK="$STATE_DIR/check.json"
LOG="$STATE_DIR/update.log"
mkdir -p "$STATE_DIR"

# stderr: stdout belongs to the JSON answers of the HTTP API and of --check
log() { echo "[updater] $(date '+%F %T') $*" >&2; }
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

# Status for the admin panel must answer fast even while Docker is busy pulling on a Pi 3 –
# it only reads files, so it runs before anything that talks to Docker.
ROLLBACK=/project/data/.updater-rollback.json # the version before the last update
HOLD=/project/data/.updater-hold                # automatic updates paused after a rollback
status_json() {
  jq -n --argjson state "$(cat "$STATE" 2>/dev/null || echo '{"state":"idle"}')" \
    --argjson check "$(cat "$CHECK" 2>/dev/null || echo 'null')" \
    --argjson rollback "$(cat "$ROLLBACK" 2>/dev/null || echo 'null')" \
    --arg hold "$(cat "$HOLD" 2>/dev/null || true)" \
    --arg log "$(tail -n 40 "$LOG" 2>/dev/null || true)" \
    --arg mode "$UPDATE_MODE" --arg time "$UPDATE_TIME" --arg boot "$UPDATE_ON_BOOT" \
    '$state + {check: $check, log: ($log | split("\n") | map(select(. != ""))), mode: $mode, schedule: $time, onBoot: ($boot == "true"),
      rollback: $rollback, hold: (if $hold == "" then null else $hold end)}'
}
if [ "${1:-}" = --cgi-status ]; then status_json; exit 0; fi

self="$(hostname)"
inspect() { docker inspect -f "$1" "$self"; }

# docker compose resolves relative paths (./data …) against the project
# directory and sends them to the daemon, so they must be valid *host* paths.
# The checkout is mounted at /project; make it reachable under its host path too.
HOST_DIR="$(inspect '{{range .Mounts}}{{if eq .Destination "/project"}}{{.Source}}{{end}}{{end}}')"
[ -n "$HOST_DIR" ] || { log "project directory is not mounted at /project"; exit 1; }
if [ ! -e "$HOST_DIR" ]; then
  mkdir -p "$(dirname "$HOST_DIR")"
  ln -s /project "$HOST_DIR"
fi
cd "$HOST_DIR"

PROJECT="$(inspect '{{index .Config.Labels "com.docker.compose.project"}}')"
SELF_SERVICE="$(inspect '{{index .Config.Labels "com.docker.compose.service"}}')"
compose() { docker compose -p "${PROJECT:-magicmirror}" "$@"; }

# Run git as the owner of the checkout so file ownership stays intact.
owner="$(stat -c %u:%g .)"
git_() { su-exec "$owner" env HOME=/tmp git -c safe.directory='*' "$@"; }
has_git() { [ "$UPDATE_GIT" = true ] && [ -d .git ]; }

# ---- state for the admin panel --------------------------------------------------------
set_state() { # state phase [error]
  jq -n --arg state "$1" --arg phase "$2" --arg error "${3:-}" --arg at "$(now)" \
    --argjson prev "$(cat "$STATE" 2>/dev/null || echo '{}')" \
    '$prev + {state: $state, phase: $phase, error: (if $error == "" then null else $error end), updatedAt: $at}
     + (if $phase == "start" then {startedAt: $at, finishedAt: null} else {} end)
     + (if ($state == "done" or $state == "error") then {finishedAt: $at} else {} end)' > "$STATE.tmp"
  mv "$STATE.tmp" "$STATE"
}


# ---- check ------------------------------------------------------------------------------
# true when the registry has another image than the one on this device
# (sets remote_digest; empty = registry not reachable).
image_outdated() {
  image="$(compose config --images 2>/dev/null | grep '/magicmirror:' | head -n1)"
  local_digest="$(docker image inspect -f '{{join .RepoDigests " "}}' "$image" 2>/dev/null || true)"
  remote_digest="$(timeout 40 docker buildx imagetools inspect "$image" --format '{{json .Manifest.Digest}}' 2>/dev/null | tr -d '"' || true)"
  [ -n "$remote_digest" ] && ! echo "$local_digest" | grep -q "$remote_digest"
}

check() {
  version() { jq -r '.version // ""' 2>/dev/null || true; }
  current_version="$(version < package.json)"
  if has_git; then
    git_ fetch -q 2>/dev/null || { jq -n --arg at "$(now)" '{ok: false, error: "git fetch failed", checkedAt: $at}' > "$CHECK"; cat "$CHECK"; return; }
    head="$(git_ rev-parse --short HEAD)"
    upstream="$(git_ rev-parse --short '@{u}' 2>/dev/null || echo "$head")"
    latest_version="$(git_ show '@{u}:package.json' 2>/dev/null | version)"
    changes="$(git_ log --format='%h%x09%cI%x09%s' 'HEAD..@{u}' 2>/dev/null | head -n 50 |
      jq -R -s 'split("\n") | map(select(. != "") | split("\t") | {sha: .[0], date: .[1], subject: .[2]})')"
    # The image of a commit is published some minutes after the commit itself, so an up-to-date
    # checkout alone does not mean that the newest image is installed.
    available=false
    if [ "$changes" = "[]" ] && [ "$UPDATE_MODE" != build ] && image_outdated; then available=true; fi
    jq -n --arg at "$(now)" --arg cur "$current_version" --arg lat "${latest_version:-$current_version}" --argjson newimage "$available" \
      --arg head "$head" --arg up "$upstream" --argjson changes "$changes" \
      '{ok: true, method: "git", checkedAt: $at, current: {version: $cur, commit: $head}, latest: {version: $lat, commit: $up},
        available: (($changes | length > 0) or $newimage), changes: $changes}' > "$CHECK"
  else
    # No git checkout: compare the local image with the registry.
    available=false
    if image_outdated; then available=true; fi
    jq -n --arg at "$(now)" --arg cur "$current_version" --argjson avail "$available" --arg remote "$remote_digest" \
      '{ok: ($remote != ""), method: "image", checkedAt: $at, current: {version: $cur}, latest: {version: null},
        available: $avail, changes: [], error: (if $remote == "" then "registry not reachable" else null end)}' > "$CHECK"
  fi
  cat "$CHECK"
}

# ---- update ------------------------------------------------------------------------------
# ---- rollback point ----------------------------------------------------------------------
# Before an update the images in use get the extra tag "mm-rollback-new" and the commit is
# noted; if the update changed anything, that becomes the rollback point ("mm-rollback").
# One previous set of images stays on disk for this.
repo_of() { case "${1##*/}" in *:*) echo "${1%:*}" ;; *) echo "$1" ;; esac; }
image_ids() { for i in $(compose config --images 2>/dev/null); do docker image inspect -f '{{.Id}}' "$i" 2>/dev/null || true; done | sort | tr '\n' ' '; }

mark_rollback() {
  for i in $(compose config --images 2>/dev/null); do
    if docker image inspect "$i" >/dev/null 2>&1; then docker tag "$i" "$(repo_of "$i"):mm-rollback-new" || true; fi
  done
  ids_before="$(image_ids)"
  commit_before="$(has_git && git_ rev-parse HEAD 2>/dev/null || true)"
  version_before="$(jq -r '.version // ""' package.json 2>/dev/null || true)"
}

# sets "changed" (yes/no): did this update change the checkout or an image?
keep_rollback() {
  changed=yes
  if [ "$ids_before" = "$(image_ids)" ] && [ "$commit_before" = "$(has_git && git_ rev-parse HEAD 2>/dev/null || true)" ]; then
    # nothing changed – the previous rollback point stays
    changed=no
    for i in $(compose config --images 2>/dev/null); do docker rmi "$(repo_of "$i"):mm-rollback-new" >/dev/null 2>&1 || true; done
    return 0
  fi
  for i in $(compose config --images 2>/dev/null); do
    r="$(repo_of "$i")"
    if docker image inspect "$r:mm-rollback-new" >/dev/null 2>&1; then
      docker tag "$r:mm-rollback-new" "$r:mm-rollback" || true
      docker rmi "$r:mm-rollback-new" >/dev/null 2>&1 || true
    fi
  done
  jq -n --arg at "$(now)" --arg commit "$commit_before" --arg version "$version_before" \
    '{at: $at, commit: (if $commit == "" then null else $commit end), version: $version}' > "$ROLLBACK.tmp" && mv "$ROLLBACK.tmp" "$ROLLBACK"
}

# Checkout and images back to the rollback point, then start them.
restore_previous() {
  commit="$(jq -r '.commit // ""' "$ROLLBACK")"
  log "going back to $(jq -r '.version // "?"' "$ROLLBACK")${commit:+ ($(echo "$commit" | cut -c1-7))}"
  if [ -n "$commit" ] && has_git; then
    set_state running git
    # keeps local changes; fails instead of overwriting them
    git_ reset -q --keep "$commit" || log "checkout could not be reset (local changes?) – images only"
  fi
  set_state running pull
  services="$(other_services)"
  [ -n "$services" ] || { log "docker-compose.yml or .env is not valid (see docker compose config)"; return 1; }
  # the updater keeps its own (newer) version
  self_image="$(compose config --images "${SELF_SERVICE:-updater}" 2>/dev/null | head -n1)"
  for i in $(compose config --images 2>/dev/null); do
    [ "$i" = "$self_image" ] && continue
    r="$(repo_of "$i")"
    if docker image inspect "$r:mm-rollback" >/dev/null 2>&1; then docker tag "$r:mm-rollback" "$i" || true; fi
  done
  set_state running restart
  start_services
}

rollback() {
  : > "$LOG"
  set_state running start
  [ -f "$ROLLBACK" ] || { log "no earlier version to go back to"; return 1; }
  restore_previous || { log "going back failed – the containers could not be started"; return 1; }
  # no automatic update would bring the broken version straight back
  mkdir -p "$(dirname "$HOLD")" && now > "$HOLD"
  rm -f "$CHECK"
  log "done – automatic updates are paused until the next manual update"
  set_state "done" "done"
}

# "if ! update" switches "set -e" off inside these functions (POSIX), so every step that can
# fail is checked by hand.
other_services() { compose config --services | grep -vx "${SELF_SERVICE:-updater}" | tr '\n' ' '; }
# Recreates only containers whose image or configuration changed; a second try for
# short-lived problems (Docker busy, port still in use).
start_services() {
  # shellcheck disable=SC2086
  compose up -d --no-build $services && return 0
  log "containers could not be started – trying again"
  sleep 10
  # shellcheck disable=SC2086
  compose up -d --no-build $services
}

# The update could not be installed and no container was touched: put the checkout back, so it
# matches the running version and the update is offered again. Keeps local changes.
undo_checkout() {
  if [ -n "$commit_before" ] && [ "$commit_before" != "$(git_ rev-parse HEAD 2>/dev/null || true)" ]; then
    git_ reset -q --keep "$commit_before" || log "checkout could not be reset"
  fi
  keep_rollback
}

update() {
  : > "$LOG"
  set_state running start
  log "checking for updates"
  mark_rollback
  if has_git; then
    set_state running git
    before="$(git_ rev-parse HEAD)"
    if git_ pull --ff-only -q; then
      after="$(git_ rev-parse HEAD)"
      [ "$before" = "$after" ] || log "checkout updated $(echo "$before" | cut -c1-7) → $(echo "$after" | cut -c1-7)"
    else
      log "git pull failed (local changes?) – continuing with images only"
    fi
  fi

  services="$(other_services)"
  if [ -z "$services" ]; then
    undo_checkout
    log "update failed: docker-compose.yml or .env is not valid (see docker compose config)"
    return 1
  fi
  pulled=yes
  if [ "$UPDATE_MODE" = build ]; then
    set_state running build
    # shellcheck disable=SC2086
    if ! compose build --pull $services; then
      undo_checkout
      log "update failed: the images could not be built – the previous version keeps running"
      return 1
    fi
  else
    set_state running pull
    # shellcheck disable=SC2086
    compose pull --ignore-pull-failures $services || pulled=no
    # failures of other images are ignored, but without the mirror's own there is no update
    compose pull -q magicmirror || pulled=no
  fi
  set_state running restart
  if ! start_services; then
    keep_rollback
    # do not leave the mirror (and with it the admin panel) switched off
    if [ "$changed" = yes ]; then
      log "the new version does not start – going back to the previous one"
      if restore_previous; then
        log "update failed: the new version did not start – the previous version is running again"
        return 1
      fi
    fi
    log "update failed: the containers could not be started"
    return 1
  fi
  set_state running cleanup
  keep_rollback
  self_update
  docker image prune -f >/dev/null || true
  rm -f "$CHECK"
  if [ "$pulled" = no ]; then
    log "update failed: not all new images could be downloaded – the current ones keep running"
    return 1
  fi
  log "done"
  set_state "done" "done"
}

# The updater updates itself last: a container cannot replace itself while it runs, so a
# short-lived helper container (same image, Docker socket, project dir) recreates it a few
# seconds after this update has finished.
self_update() {
  [ -n "${SELF_SERVICE:-}" ] || return 0
  if [ "$UPDATE_MODE" = build ]; then
    compose build -q "$SELF_SERVICE" >/dev/null 2>&1 || return 0
  else
    compose pull -q "$SELF_SERVICE" >/dev/null 2>&1 || return 0
  fi
  image="$(compose config --images "$SELF_SERVICE" 2>/dev/null | head -n1)"
  new_id="$(docker image inspect -f '{{.Id}}' "$image" 2>/dev/null || true)"
  [ -n "$new_id" ] && [ "$new_id" != "$(inspect '{{.Image}}')" ] || return 0
  log "updater has a new version – it restarts in a few seconds"
  docker rm -f mm-updater-restart >/dev/null 2>&1 || true
  docker run -d --rm --name mm-updater-restart \
    -v /var/run/docker.sock:/var/run/docker.sock -v "$HOST_DIR:$HOST_DIR" -w "$HOST_DIR" \
    --entrypoint sh "$image" -c "sleep 8; docker compose -p '${PROJECT:-magicmirror}' up -d --no-deps '$SELF_SERVICE'" >/dev/null \
    || log "could not restart the updater – it uses the new version after the next reboot"
}

# ---- lock: a directory with the PID of the running update -----------------------------------
LOCK="$STATE_DIR/lock"
lock_pid() { cat "$LOCK/pid" 2>/dev/null || true; }
# true while an update process really runs; removes a lock left behind by an interrupted
# update (container restart, reboot, killed process) – otherwise no update could ever start again.
lock_active() {
  [ -d "$LOCK" ] || return 1
  pid="$(lock_pid)"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then return 0; fi
  # no PID yet: only trust a lock that was created a moment ago
  if [ -z "$pid" ] && [ $(( $(date +%s) - $(stat -c %Y "$LOCK" 2>/dev/null || echo 0) )) -lt 10 ]; then return 0; fi
  log "removing a stale lock (update process ${pid:-?} is gone)"
  rm -rf "$LOCK"
  if [ "$(jq -r '.state // ""' "$STATE" 2>/dev/null)" = running ]; then set_state error interrupted "update was interrupted"; fi
  return 1
}

# run_update [update|rollback] – one at a time, output in the log the admin panel shows.
run_update() {
  job="${1:-update}"
  lock_active || true
  if ! mkdir "$LOCK" 2>/dev/null; then
    log "an update is already running (PID $(lock_pid)) – following its log, Ctrl+C stops only the output"
    # show what the running update does instead of silently returning
    tail -n +1 -f "$LOG" &
    tailpid=$!
    while lock_active; do sleep 2; done
    kill "$tailpid" 2>/dev/null || true
    return 0
  fi
  echo $$ > "$LOCK/pid"
  trap 'rm -rf "$LOCK"' EXIT
  if ! "$job" >> "$LOG" 2>&1; then
    set_state error failed "$(tail -n 1 "$LOG")"
    log "$job failed" 2>> "$LOG"
  fi
  cat "$LOG"
}

# ---- shutdown / restart of the host -------------------------------------------------------
# A short-lived privileged helper (same image) enters the host's namespaces and asks systemd.
power() {
  case "$1" in shutdown) cmd=poweroff ;; reboot) cmd=reboot ;; *) echo '{"ok":false,"error":"unknown action"}'; return 1 ;; esac
  if lock_active; then echo '{"ok":false,"error":"an update is running – try again later"}'; return 1; fi
  image="$(inspect '{{.Config.Image}}')"
  log "host $1 requested"
  # a few seconds of delay, so the HTTP answer still gets out
  docker run -d --rm --privileged --pid=host --entrypoint sh "$image" \
    -c "sleep 3; nsenter -t 1 -m -u -i -n -- systemctl $cmd || nsenter -t 1 -m -u -i -n -- $cmd" >/dev/null \
    && echo "{\"ok\":true,\"action\":\"$1\"}" || echo '{"ok":false,"error":"could not start the helper container"}'
}

# ---- backup copies (USB stick / SMB share) --------------------------------------------------
# The server writes a job file into data/backups (credentials never travel in a URL); a
# short-lived privileged helper mounts the target, copies the archive and keeps the newest N.
backup_copy() {
  job="/project/data/backups/.job-$1.json"
  case "$1" in *[!a-f0-9]*|'') echo '{"ok":false,"error":"invalid job"}'; return 0 ;; esac
  [ -f "$job" ] || { echo '{"ok":false,"error":"job not found"}'; return 0; }
  target="$(jq -r '.target' "$job")"; file="$(jq -r '.file' "$job")"; keep="$(jq -r '.keep // 7' "$job")"
  case "$file" in magicmirror-*.tar.gz) ;; *) echo '{"ok":false,"error":"invalid file"}'; return 0 ;; esac
  image="$(inspect '{{.Config.Image}}')"
  # shellcheck disable=SC2016 # expanded inside the helper
  copy='mkdir -p "$DEST" && cp "/src/$FILE" "$DEST/" && (cd "$DEST" && ls -1 magicmirror-*.tar.gz | sort -r | tail -n +$((KEEP + 1)) | xargs -r rm -f) && sync'
  if [ "$target" = usb ]; then
    out="$(docker run --rm --privileged -v /dev:/dev -v "$HOST_DIR/data/backups:/src:ro" -e FILE="$file" -e KEEP="$keep" -e DEST=/mnt/usb/magicmirror-backups \
      --entrypoint sh "$image" -c '
        dev="$(blkid -L MMBACKUP 2>/dev/null || true)"
        # otherwise the first stick – but never the disk this system runs from (USB SSD)
        sys="$(readlink -f "/sys/dev/block/$(awk "\$5 == \"/src\" {print \$3}" /proc/self/mountinfo)")"
        [ -n "$dev" ] || for d in /dev/sd[a-z][0-9]; do
          [ -b "$d" ] || continue
          disk="${d#/dev/}"; case "$sys/" in */"${disk%?}"/*) continue ;; esac
          case "$(blkid -s LABEL -o value "$d" 2>/dev/null)" in bootfs|rootfs) continue ;; esac
          dev="$d"; break
        done
        [ -n "$dev" ] || { echo "no USB stick found"; exit 3; }
        mkdir -p /mnt/usb && mount "$dev" /mnt/usb || { echo "could not mount $dev"; exit 4; }
        '"$copy"'; rc=$?; umount /mnt/usb; exit $rc' 2>&1)" || { jq -n --arg e "USB: ${out:-failed}" '{ok: false, error: $e}'; return 0; }
  elif [ "$target" = smb ]; then
    share="$(jq -r '.share // ""' "$job")"
    case "$share" in //*) ;; *) echo '{"ok":false,"error":"SMB: share must look like //server/share/folder"}'; return 0 ;; esac
    # //server/share/sub/dir → mount //server/share, copy into sub/dir
    root="$(echo "$share" | cut -d/ -f1-4)"; sub="$(echo "$share" | cut -d/ -f5-)"
    # the helper's mounts are resolved on the host, so the file must live in the project dir
    creds="$HOST_DIR/data/backups/.creds-$1"; (umask 077; : > "$creds")
    printf 'username=%s\npassword=%s\n' "$(jq -r '.user // ""' "$job")" "$(jq -r '.password // ""' "$job")" > "$creds"
    out="$(docker run --rm --privileged -v "$HOST_DIR/data/backups:/src:ro" -v "$creds:/creds:ro" -e FILE="$file" -e KEEP="$keep" -e DEST="/mnt/smb/$sub" -e ROOT="$root" \
      --entrypoint sh "$image" -c '
        mkdir -p /mnt/smb && mount -t cifs "$ROOT" /mnt/smb -o credentials=/creds,iocharset=utf8,vers=3.0 2>&1 || mount -t cifs "$ROOT" /mnt/smb -o credentials=/creds,iocharset=utf8 || { echo "could not connect to $ROOT"; exit 4; }
        '"$copy"'; rc=$?; umount /mnt/smb; exit $rc' 2>&1)" && rc=0 || rc=$?
    rm -f "$creds"
    [ "$rc" -eq 0 ] || { jq -n --arg e "SMB: ${out:-failed}" '{ok: false, error: $e}'; return 0; }
  else
    echo '{"ok":false,"error":"unknown target"}'; return 0
  fi
  log "backup copied ($target): $file"
  echo '{"ok":true}'
}

# ---- HTTP API (busybox httpd + CGI, only reachable inside the compose network) -------------
serve() {
  mkdir -p /www/cgi-bin
  for cmd in status check run power backup rollback; do
    # CGI headers need CRLF line endings.
    printf '#!/bin/sh\nprintf "Content-Type: application/json\\r\\n\\r\\n"\nexec /usr/local/bin/mm-update --cgi-%s\n' "$cmd" > "/www/cgi-bin/$cmd"
    chmod 755 "/www/cgi-bin/$cmd"
  done
  # Pass the configuration on to the CGI processes.
  export UPDATE_TIME UPDATE_MODE UPDATE_GIT UPDATE_ON_BOOT
  httpd -p 8099 -h /www
}

case "${1:-}" in
  # manual update: also ends a pause after a rollback
  --now) rm -f "$HOLD"; run_update update; exit 0 ;;
  # nightly / after boot: skipped while paused after a rollback
  --scheduled)
    if [ -f "$HOLD" ]; then log "automatic update skipped – paused after a rollback (update manually to resume)"; exit 0; fi
    run_update update; exit 0 ;;
  --rollback) run_update rollback; exit 0 ;;
  --cgi-rollback)
    if lock_active; then echo '{"ok":false,"error":"already running"}'; exit 0; fi
    [ -f "$ROLLBACK" ] || { echo '{"ok":false,"error":"no earlier version"}'; exit 0; }
    setsid /usr/local/bin/mm-update --rollback >/dev/null 2>&1 < /dev/null &
    echo '{"ok":true}'
    exit 0 ;;
  --check) check; exit 0 ;;
  --cgi-status) status_json; exit 0 ;;
  --cgi-check) check; exit 0 ;;
  --power) power "${2:-}"; exit 0 ;;
  --cgi-backup)
    backup_copy "$(echo "${QUERY_STRING:-}" | sed -n 's/.*job=\([a-f0-9]*\).*/\1/p')"
    exit 0 ;;
  --cgi-power)
    action="$(echo "${QUERY_STRING:-}" | sed -n 's/.*action=\([a-z]*\).*/\1/p')"
    power "$action" || true
    exit 0 ;;
  --cgi-run)
    if lock_active; then echo '{"ok":false,"error":"already running"}'; exit 0; fi
    # Detach so the HTTP request returns immediately; progress via status.
    setsid /usr/local/bin/mm-update --now >/dev/null 2>&1 < /dev/null &
    echo '{"ok":true}'
    exit 0 ;;
esac

[ -f "$STATE" ] || set_state idle none
lock_active || true # the container was restarted mid-update
serve
log "HTTP API on :8099 · mode: $UPDATE_MODE · git: $UPDATE_GIT · schedule: $UPDATE_TIME · on boot: $UPDATE_ON_BOOT"

# ---- update after the host started ---------------------------------------------------------
# Only once per boot of the host (its boot id is the same inside the container), not after
# a mere restart of this container – e.g. when the updater replaced itself. The marker lives
# in the project's data directory so it survives that.
BOOT_MARK=/project/data/.updater-boot
boot_update() {
  # not the boot time: it changes when the clock is set after the start (a Pi has no RTC)
  boot="$(cat /proc/sys/kernel/random/boot_id 2>/dev/null)"
  [ -n "$boot" ] || return 0
  mark="$(cat "$BOOT_MARK" 2>/dev/null || true)"
  [ "$mark" = "$boot" ] && return 0
  # marker of an older version (boot time): this start has been handled already
  if [ -n "$mark" ] && [ "$mark" = "$(awk '/^btime/ {print $2}' /proc/stat)" ]; then echo "$boot" > "$BOOT_MARK"; return 0; fi
  # Let the mirror come up first and wait for the network (Wi-Fi can take a while).
  sleep "${UPDATE_BOOT_DELAY:-90}"
  tries=0
  until wget -q -T 10 --spider https://ghcr.io/ 2>/dev/null || wget -q -T 10 --spider https://github.com/ 2>/dev/null; do
    tries=$((tries + 1))
    [ "$tries" -ge 30 ] && { log "no network after boot – skipping the boot update"; return 0; }
    sleep 20
  done
  mkdir -p "$(dirname "$BOOT_MARK")" && echo "$boot" > "$BOOT_MARK"
  log "host was started – updating"
  /usr/local/bin/mm-update --scheduled >/dev/null 2>&1 || true
}
[ "$UPDATE_ON_BOOT" = true ] && boot_update &

seconds_until() {
  now_s="$(date +%s)"
  target="$(date -d "$(date +%Y-%m-%d) $1" +%s 2>/dev/null)" || { echo 86400; return; }
  [ "$target" -gt "$now_s" ] || target=$((target + 86400))
  echo $((target - now_s))
}

if [ "$UPDATE_TIME" = off ]; then
  log "automatic updates are off – updates only via the admin panel"
  while true; do sleep 3600; done
fi
while true; do
  sleep "$(seconds_until "$UPDATE_TIME")"
  # own process: its EXIT trap removes the lock (in this long-running shell it never would)
  /usr/local/bin/mm-update --scheduled >/dev/null 2>&1 || true
  sleep 60
done
