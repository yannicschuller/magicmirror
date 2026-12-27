# Changelog

## Unreleased

- New module: Bambu Lab – what your 3D printers are doing (progress, time left, layer, temperatures, AMS filament, errors), read directly from the printer in the home network; optionally only shown while something is printing
- Performance: live camera pictures are only received while their module is on screen (they kept decoding on other pages and with the screen off); unchanged module data is no longer transferred, parsed and drawn again; progress bars of now playing and Tracearr no longer animate all the time; cheaper style calculation; heavy server libraries (AI assistant, single sign-on, night sky) load only when used – about 20 MB less memory
- Power-saving mode really switches off the weather icon animation and other endless animations
- Fix: saving in the admin applied some changes on a running mirror only after a reload (order, width, height, new modules, maps moved to full screen); modules with "only show when …" on their own page stayed away after the screen had been off
- Fix: the mirror shows "As of …" and the admin reports the problem also when a source is down and the server works with older data; errors of the rain radar and the aircraft map are visible
- Fix: an invalid time zone no longer stops the mirror and the server; two open admins no longer overwrite each other silently; private calendar addresses never appear in error messages
- Fix: updates that fail are reported as failed, and the previous version is started again; running the installer again keeps all settings in `.env`
- Fix: rain forecast was 15 minutes late and missed rain with imperial units; night from sunset to sunrise in time zones far from UTC; internet speed test ran only once; GitHub builds of another branch; ticked-off reminders that come back; feeds that are not UTF-8; rate limits of aircraft and fuel sources
- Many smaller fixes in the admin (duplicate page, page export, mirrors, setup wizard, undo of the assistant) and the modules
- New module: rain radar – animated DWD radar map of the last hour and the next two hours (nowcast), when rain starts or stops at your location, optionally only shown when rain is coming; Germany and neighbouring regions, no API key
- New module: Tracearr – who is watching what on Jellyfin, Plex or Emby right now (poster, viewer, device, direct play / transcode, progress) and today's plays
- Layout tests: screenshot comparison with local reference images (`UPDATE_BASELINE=1`), diff images and an HTML report
- AI assistant in the admin: describe pages in your own words and Claude sets up pages, modules and display settings (own API key under *General → AI assistant*; Opus 5.5, Sonnet 5.5 or Haiku 5.5). Changes arrive unsaved and can be undone; secrets are never shown to it; each answer shows its approximate cost
- Admin preview: modules that are not set up yet show sample data (marked as such) instead of an error
- Layout: narrow side columns and half width work for every module – tables, lists and clocks shrink, wrap or drop minor columns instead of sticking out; a "fill" module no longer overlaps half-width modules below it or gets squeezed to its title; content taller than its area is cut at the bottom, not the top (WebKit)
- Weather and moon & sun hide themselves when every part is switched off; tables in the top/bottom bar are centred
- Performance: the now-playing progress bar and the pulsing glow of severe weather warnings / F1 live no longer make the browser re-layout or repaint every frame (much less CPU on a Pi while music plays or a warning is shown)
- Tasks: overdue reminders show how long ago they were due ("3 weeks ago"); option to put overdue tasks first, last or hide them
- Weather: the rain line is aligned like the lines above it
- Maps: no light flash while tiles reload; now playing: no white flash when the cover changes
- Layout tests for every module and setting (WebKit and Chromium, portrait and landscape), with a CPU measuring mode – see CONTRIBUTING.md

- Public transport: "only departures that stop at …" filter (via stops), optionally shown as "via …"
- Smoother pages: next page's data is loaded in the background before it shows; fade out → swap → fade in (no layout jumps); unchanged data is not re-rendered; first data fades in
- Page indicator: dots, a progress bar running until the next page, or both
- Formula 1: track layout (bacinger/f1-circuits, MIT) with length and first GP; facts and podium centred in centred areas
- Fix: modules of other pages could stay visible (module CSS overrode hiding), and fast page switches could leave modules half-faded
- "Show" in the admin now also works for pages that are switched off or outside their schedule
- Pages: animated weather background (rain, drizzle, snow, thunderstorm, fog, clouds, sun, starry sky) – off/subtle/strong per page; preview with `?ambient=rain`
- Pages: duplicate a page (with its modules); show a page only on certain weekdays/times or in a date range; exclusive pages (e.g. a morning page); skip pages whose own modules are all hidden
- Public transport: EFA preset for Saxony (VVO – incl. Leipzig/MDV with real-time data); hint that v6.db.transport.rest was shut down
- Module schedule: show any module only on certain weekdays / between two times
- Module height "use as much space as possible" (extends into empty areas of its column)
- Calendar: week & month view, running/next event highlight, public & school holidays, birthdays with age, busy-only calendars, filters, multi-day "day 2 of 5", fade-out
- Waste collection by town/address search (optional `waste` sidecar based on Waste Collection Schedule)
- Public transport: "leave now" traffic light
- Clock: analog and word clock (sentence or letter grid)
- Home Assistant: live updates via WebSocket, conditions, warning colours
- Aircraft: "nearest aircraft" spotlight with route, photo and distance; map fits its area; online sources limited to one request per 3 min
- Admin panel: check for updates, list of changes and one-click update with a progress screen (`UPDATE_TIME=off` = manual only)
- Location of weather & co. can be searched directly in each module (empty = location from "General")
- Tasks module: Apple Reminders via an Apple Shortcuts automation (push endpoint `POST /api/push/tasks`)

## 1.1.0

- English and German for the mirror and the admin panel (`general.locale`, `MM_LOCALE`)
- Username/password login (default), with OIDC / SSO now optional
- Admin panel rebuilt with React and shadcn/ui
- Kiosk container: full-screen browser on the Pi's HDMI output, no desktop needed – WPE WebKit (cog) by default, Chromium as option
- New modules: news/RSS, Home Assistant, tasks & shopping list (Todoist, Home Assistant, CalDAV), fuel prices (Tankerkönig), moon & sun, football (OpenLigaDB)
- System info with resource hints in the admin panel
- Auto-updater container plus multi-arch images on GHCR (amd64, arm64, arm/v7)
- One-line installer (`install.sh`) with interactive setup
- New logo and branding

## 1.0.0

- First release: weather, weather hints, calendars, waste collection, Formula 1, public transport, aircraft map, RTSP cameras, greeting and text modules; pages; drag & drop layout; OIDC admin; configuration import/export
