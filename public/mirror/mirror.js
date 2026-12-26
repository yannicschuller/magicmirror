import { REGIONS, MODULE_TYPES, placementOn } from '/shared/modules.js';
import { renderers, makeFmt, esc } from './renderers.js';
import { translator, langOf } from '/shared/i18n.js';
import { scheduleActive, activePages, onDisplay } from '/shared/schedule.js';
import { displayState } from '/shared/night.js';
import { moduleHasContent } from '/shared/conditions.js';
import { setAmbient } from './ambient.js';
import { icons, calIcons } from './icons.js';

const params = new URLSearchParams(location.search);
const pinnedPage = params.get('page');
// ?preview=1: admin preview – gets the unsaved config from the admin page (postMessage)
// and loads module data for exactly those settings.
const preview = params.has('preview');
// ?display=<id>: this mirror's name when several mirrors show different pages
const display = params.get('display') || '';
const stage = document.getElementById('stage');
const grid = document.getElementById('grid');
const indicator = document.getElementById('indicator');
const progress = document.getElementById('progress');
const dimLayer = document.getElementById('dim');
const statusEl = document.getElementById('status');

let config = null;
let pages = [];
let pageIndex = 0;
let pageTimer = null;
let instances = [];

// ---- config & theme -----------------------------------------------------------
async function fetchConfig() {
  const res = await fetch('/api/config', { cache: 'no-store' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const FONTS = {
  inter: "'Inter', system-ui, sans-serif",
  system: "system-ui, -apple-system, 'Segoe UI', Roboto, 'DejaVu Sans', sans-serif",
  serif: "Georgia, 'DejaVu Serif', 'Times New Roman', serif",
  mono: "ui-monospace, 'DejaVu Sans Mono', Menlo, monospace",
};

// Burn-in protection: the content wanders around a small circle (8 steps), one step every
// few minutes – an instant jump of a few pixels nobody notices, but static parts move.
let shiftTimer = null;
let shiftStep = 0;
function applyShift(g) {
  clearInterval(shiftTimer);
  const root = document.documentElement.style;
  const set = () => {
    const r = g.burnInPixels || 6;
    const a = (shiftStep++ % 8) * (Math.PI / 4);
    root.setProperty('--shift-x', `${Math.round(Math.cos(a) * r)}px`);
    root.setProperty('--shift-y', `${Math.round(Math.sin(a) * r)}px`);
  };
  if (!g.burnInShift || preview) {
    root.setProperty('--shift-x', '0px');
    root.setProperty('--shift-y', '0px');
    return;
  }
  set();
  shiftTimer = setInterval(set, (g.burnInMinutes || 3) * 60000);
}

function applyTheme(g) {
  applyShift(g);
  const root = document.documentElement.style;
  root.setProperty('--bg', g.background);
  root.setProperty('--fg', g.textColor);
  root.setProperty('--accent', g.accentColor);
  root.setProperty('--scale', g.fontScale);
  root.setProperty('--font', FONTS[g.fontFamily] || FONTS.inter);
  root.setProperty('--weight', g.fontWeight || '300');
  root.setProperty('--pad', `${g.padding}vmin`);
  document.body.classList.toggle('hide-cursor', g.hideCursor);
  document.body.classList.toggle('eco', !!g.ecoMode);
  document.body.classList.toggle('no-titles', !g.showTitles);
  document.body.dataset.transition = g.ecoMode ? 'none' : g.transition; // power saving: no fades
  // the admin preview already has the rotated (portrait) size
  stage.dataset.rotation = preview ? '0' : g.rotation;
  document.title = g.name;
  document.documentElement.lang = langOf(g.locale);
}

// ---- modules ------------------------------------------------------------------
function destroyInst(inst) {
  clearInterval(inst.tickTimer);
  clearTimeout(inst.fetchTimer);
  clearTimeout(inst.fadeTimer);
  try { inst.api.destroy?.(); } catch (err) { console.error(err); }
  sizeWatch?.unobserve(inst.wrap);
}

function destroyAll() {
  for (const inst of instances) destroyInst(inst);
  instances = [];
  sizeWatch?.disconnect();
  grid.querySelectorAll('.region').forEach((r) => (r.innerHTML = ''));
}

// What a module's rendering depends on. Same signature → the module is kept as it is (DOM,
// data, timers) when the configuration changes; position, size, pages and title are applied
// without rebuilding it. Only the maps depend on their area (full screen or not).
const FULLSCREEN_AWARE = new Set(['flights', 'radar']);
// The area a module is built for: where it sits on the first page that shows it.
function homeRegion(mod) {
  const page = config.pages.find((p) => mod.pages.includes('*') || mod.pages.includes(p.id));
  return page ? placementOn(mod, page.id).region : mod.region;
}
const renderSig = (mod) => JSON.stringify([mod.type, mod.settings, FULLSCREEN_AWARE.has(mod.type) && homeRegion(mod) === 'fullscreen']);
// General settings the renderers use (formats, places, colours in maps, power saving) – a
// change rebuilds everything. Fonts, colours, margins, night mode … are applied by CSS.
const generalSig = (g) => JSON.stringify([g.locale, g.timezone, g.location, g.accentColor, g.ecoMode]);
let builtGeneral = null;
const ctx = { general: null, fmt: null };

function createInst(mod) {
  const region = grid.querySelector(`.region[data-region="${mod.region}"]`);
  const wrap = document.createElement('section');
  wrap.className = `module mod-${mod.type}${mod.height === 'fill' ? ' fill' : ''}${mod.width === 'half' ? ' half' : ''} off`;
  wrap.dataset.id = mod.id;
  wrap.innerHTML = `${mod.title ? `<header class="mod-title">${esc(mod.title)}</header>` : ''}<div class="mod-body"><div class="dim small loading">${ctx.fmt.t('Loading …')}</div></div>`;
  wrap.dataset.order = String(mod.order);
  region.append(wrap); // default position; moved per page in place(), sorted in build()
  sizeWatch?.observe(wrap);
  const body = wrap.querySelector('.mod-body');
  let api;
  try {
    // power saving: clocks without seconds (one update per minute instead of per second)
    const m = config.general.ecoMode && mod.type === 'clock' ? { ...mod, settings: { ...mod.settings, showSeconds: false, showSecondHand: false } } : mod;
    api = renderers[mod.type](body, m, ctx, homeRegion(mod)) || {};
  } catch (err) {
    console.error(mod.type, err);
    body.innerHTML = `<div class="err small">${esc(err.message)}</div>`;
    api = {};
  }
  const inst = { mod, wrap, api, visible: false, lastFetch: 0, type: MODULE_TYPES[mod.type], sig: renderSig(mod) };
  if (api.tick && api.tickEvery) inst.tickTimer = setInterval(() => inst.visible && !paused(inst) && api.tick(), api.tickEvery);
  return inst;
}

// A kept module gets its new configuration: title, and (in place()) position and size.
function updateInst(inst, mod) {
  inst.mod = mod;
  let head = inst.wrap.querySelector(':scope > .mod-title');
  if (mod.title && !head) {
    head = document.createElement('header');
    head.className = 'mod-title';
    inst.wrap.prepend(head);
  }
  if (head && !mod.title) head.remove();
  else if (head && head.textContent !== mod.title) head.textContent = mod.title;
  if (inst.lastData !== undefined) applyContent(inst); // "only when it has something to show" may have changed
}

// Builds the modules of the current configuration. On a configuration change (saving in the
// admin, the admin's live preview) unchanged modules are kept – no re-render, no new data.
function build() {
  const g = generalSig(config.general);
  if (g !== builtGeneral) destroyAll();
  builtGeneral = g;
  ctx.general = config.general;
  ctx.fmt = makeFmt(config.general);
  const mods = config.modules.filter((m) => m.enabled && renderers[m.type]).sort((a, b) => a.order - b.order);
  const old = new Map(instances.map((i) => [i.mod.id, i]));
  const currentId = pages[pageIndex]?.id;
  extraPage = null;
  const next = [];
  const created = [];
  for (const mod of mods) {
    const prev = old.get(mod.id);
    if (prev && prev.sig === renderSig(mod)) {
      old.delete(mod.id);
      updateInst(prev, mod);
      next.push(prev);
    } else {
      const inst = createInst(mod);
      next.push(inst);
      created.push(inst);
    }
  }
  // removed or changed modules
  for (const inst of old.values()) {
    destroyInst(inst);
    inst.wrap.remove();
  }
  instances = next;
  instances.forEach((inst, i) => (inst.wrap.dataset.seq = String(i)));
  grid.querySelectorAll('.region').forEach(sortRegion);
  // needed to decide whether its page rotates (after all modules exist: "watched" looks at pages)
  for (const inst of instances) if (watched(inst) && (created.includes(inst) || inst.lastData === undefined) && !inst.fetchTimer) loadData(inst);
  // ?page=<id> pins a page regardless of its schedule.
  pages = pinnedPage && config.pages.some((p) => p.id === pinnedPage) ? config.pages : activePages(config, new Date(), hiddenByContent, hasContent, display);
  const pinned = pages.findIndex((p) => p.id === pinnedPage);
  const same = pages.findIndex((p) => p.id === currentId); // the pages may have been reordered
  showPage(pinned >= 0 ? pinned : same >= 0 ? same : Math.min(pageIndex, pages.length - 1), true);
  markHalves();
  scheduleLayout();
}

function refreshSeconds(inst) {
  if (inst.mod.type === 'flights' && config.general.ecoMode) return Math.max(15, inst.mod.settings.refreshSeconds);
  if (inst.mod.type === 'flights' || inst.mod.type === 'fuel') return inst.mod.settings.refreshSeconds;
  return inst.api.refreshSeconds?.() || inst.type.refresh; // e.g. F1: fast while a session is live
}

async function loadData(inst) {
  clearTimeout(inst.fetchTimer);
  if (!inst.api.update) return;
  const every = refreshSeconds(inst);
  inst.lastFetch = Date.now();
  const run = (inst.run = (inst.run || 0) + 1);
  const outdated = () => run !== inst.run || !instances.includes(inst); // a newer request is on its way
  try {
    // A request that never answers must not stop the module for good.
    const signal = AbortSignal.timeout(90000);
    const res = preview
      ? await fetch('/api/admin/preview-data?sample=1', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ module: inst.mod }), signal })
      : await fetch(`/api/module/${encodeURIComponent(inst.mod.id)}/data${inst.tag ? `?tag=${inst.tag}` : ''}`, { cache: 'no-store', signal });
    const json = await res.json();
    if (outdated()) return;
    if (!json.ok) throw new Error(json.error || `HTTP ${res.status}`);
    // Same data as last time: the server leaves it out – nothing to transfer, parse or draw.
    if (json.unchanged) json.data = inst.lastData;
    // Offline mode: the server answered with its last good data – show how old it is.
    inst.dataAt = Date.parse(json.fetchedAt) || Date.now();
    // Unchanged data → no re-render (no flicker); the first data fades in.
    inst.lastData = json.data;
    staleBadge(inst);
    sampleBadge(inst, json.sample && (json.reason || true));
    applyContent(inst);
    if (config.pages.some((p) => p.showWhen === inst.mod.id)) {
      clearTimeout(pagesTimer);
      pagesTimer = setTimeout(updatePages, 200);
    }
    const sig = json.unchanged ? inst.lastSig : json.tag || JSON.stringify(json.data);
    if (sig !== inst.lastSig) {
      const first = !inst.lastSig;
      inst.lastSig = sig;
      inst.tag = json.tag || '';
      const wasEmpty = inst.wrap.classList.contains('empty');
      inst.api.update(json.data);
      if (wasEmpty !== inst.wrap.classList.contains('empty')) contentChanged(inst);
      scheduleLayout(); // a module may have become empty / non-empty
      if (first) {
        const body = inst.wrap.querySelector('.mod-body');
        body.classList.remove('fade-in');
        void body.offsetWidth;
        body.classList.add('fade-in');
      }
    }
    inst.wrap.classList.remove('has-error');
    inst.wrap.querySelector(':scope > .mod-error')?.remove();
    inst.failures = 0;
  } catch (err) {
    if (outdated()) return;
    inst.failures = (inst.failures || 0) + 1;
    console.warn(`[${inst.mod.type}]`, err.message);
    // Keep the last good render; show the error only if there never was data.
    // (its own element: maps have already built their frame in the body by then)
    if (inst.lastData === undefined) {
      inst.wrap.querySelector('.mod-body > .loading')?.remove();
      let note = inst.wrap.querySelector(':scope > .mod-error');
      if (!note) {
        note = document.createElement('div');
        note.className = 'mod-error err small';
        inst.wrap.insertBefore(note, inst.wrap.querySelector(':scope > .mod-body'));
      }
      note.textContent = ctx.fmt.t(err.message);
    }
    inst.wrap.classList.add('has-error');
    staleBadge(inst); // the server is unreachable: the last render stays, with its age
  }
  // Retry faster after errors, otherwise follow the module's refresh interval.
  const delay = inst.failures ? Math.min(every || 300, 30 * inst.failures) : refreshSeconds(inst);
  if (delay) inst.fetchTimer = setTimeout(() => ((inst.visible || watched(inst)) && !paused(inst) ? loadData(inst) : (inst.stale = true)), delay * 1000);
}

// "As of 14:32" on modules whose data could not be refreshed for a while.
const STALE_MS = 10 * 60 * 1000;
// Admin preview: the module is not set up yet and shows sample data – say so.
function sampleBadge(inst, sample) {
  let el = inst.wrap.querySelector(':scope > .sample-badge');
  if (!sample) return el?.remove();
  if (!el) {
    el = document.createElement('div');
    el.className = 'sample-badge';
    // above the content: long modules are cut off at the bottom of their area
    inst.wrap.insertBefore(el, inst.wrap.querySelector(':scope > .mod-body'));
  }
  const t = translator(langOf(config.general.locale));
  el.textContent = t('Sample data – not set up yet');
  el.title = typeof sample === 'string' ? t(sample) : '';
}

function staleBadge(inst) {
  const at = inst.lastData === undefined ? 0 : inst.dataAt;
  const old = at && Date.now() - at > STALE_MS;
  let el = inst.wrap.querySelector(':scope > .stale-badge');
  inst.wrap.classList.toggle('stale', !!old);
  if (!old) return el?.remove();
  if (!el) {
    el = document.createElement('div');
    el.className = 'stale-badge';
    inst.wrap.append(el);
  }
  const fmt = (staleBadge.fmt?.g === config.general ? staleBadge.fmt : (staleBadge.fmt = { g: config.general, ...makeFmt(config.general) }));
  const d = new Date(at);
  let day = fmt.dayKey(d) === fmt.dayKey(new Date()) ? '' : `${fmt.dayLabel(fmt.dayKey(d))} `;
  if (fmt.locale.startsWith('de') && /^(Gestern|Vorgestern) /.test(day)) day = day.toLowerCase(); // "Stand gestern 22:10"
  el.textContent = fmt.t('As of {time}', { time: `${day}${fmt.time(d)}` });
}

// ---- pages ---------------------------------------------------------------------
function onPage(mod, page, seen = new Set()) {
  if (!(mod.pages.includes('*') || mod.pages.includes(page.id)) || !scheduleActive(mod.schedule, new Date(), config.general.timezone)) return false;
  // "Instead of": only while the other module is not shown (other page, schedule, nothing to show)
  if (mod.insteadOf && !seen.has(mod.id)) {
    seen.add(mod.id);
    const other = instances.find((i) => i.mod.id === mod.insteadOf);
    if (other && !other.wrap.classList.contains('no-content') && !other.wrap.classList.contains('empty') && onPage(other.mod, page, seen)) return false;
  }
  return true;
}

// A module's shown/hidden state changed by its content → modules standing in for it follow.
function contentChanged(inst) {
  if (!instances.some((i) => i.mod.insteadOf === inst.mod.id)) return;
  clearTimeout(visibilityTimer);
  visibilityTimer = setTimeout(() => applyVisibility(), 100);
}
let visibilityTimer = null;

// "Only show when …": hide a module while its data has nothing to show. Returns true if changed.
function applyContent(inst) {
  const hide = inst.mod.onlyWithContent && !moduleHasContent(inst.mod.type, inst.lastData, new Date(), config.general.timezone);
  if (hide === inst.wrap.classList.contains('no-content')) return false;
  inst.wrap.classList.toggle('no-content', hide);
  markHalves();
  contentChanged(inst);
  scheduleLayout();
  // a page made only of such modules is skipped / comes back (e.g. F1 page on race weekends)
  clearTimeout(pagesTimer);
  pagesTimer = setTimeout(updatePages, 200);
  return true;
}

function hasContent(moduleId) {
  const inst = instances.find((i) => i.mod.id === moduleId);
  return !inst || moduleHasContent(inst.mod.type, inst.lastData, new Date(), config.general.timezone);
}

// Modules whose result decides about visibility keep loading while hidden.
const watched = (inst) => inst.mod.onlyWithContent || config.pages.some((p) => p.showWhen === inst.mod.id);

function hiddenByContent(mod) {
  return !!instances.find((i) => i.mod.id === mod.id)?.wrap.classList.contains('no-content');
}

// Re-evaluates which pages rotate (schedules, date ranges, empty pages); keeps the current page if possible.
let pagesTimer = null;
function updatePages() {
  if (!config || pinnedPage) return false;
  const next = activePages(config, new Date(), hiddenByContent, hasContent, display);
  if (extraPage && !next.some((p) => p.id === extraPage.id)) next.push(extraPage); // stays until it was left
  if (next.map((p) => p.id).join() === pages.map((p) => p.id).join()) return false;
  const current = pages[pageIndex]?.id;
  pages = next;
  const keep = pages.findIndex((p) => p.id === current);
  showPage(keep >= 0 ? keep : 0);
  return true;
}

// Height of what a region actually shows (its row may be taller because of other columns).
function contentHeight(region) {
  // half-width modules sit side by side, so the last one need not end lowest; what sticks
  // out of the area is cut off there and takes no room
  const boxes = [...region.children].filter((c) => c.offsetHeight > 0).map((c) => c.getBoundingClientRect());
  if (!boxes.length) return 0;
  const area = region.getBoundingClientRect();
  const top = Math.max(area.top, Math.min(...boxes.map((b) => b.top)));
  const bottom = Math.min(area.bottom, Math.max(...boxes.map((b) => b.bottom)));
  return Math.max(0, bottom - top);
}

// A module that changes its height without new data (fonts, images, a wrapped line, a
// clock) changes how much room its "fill" neighbours have: lay out again. layoutFill sets
// the same values when nothing changed, so this settles after one round.
const sizeWatch = window.ResizeObserver
  ? new ResizeObserver(() => scheduleLayout(80))
  : null;

// Modules with height "fill" take over empty areas above/below them in their column.
const COLUMNS = { left: 1, center: 2, right: 3 };
const ROWS = ['top', 'middle', 'bottom'];
function scheduleLayout(ms = 50) {
  clearTimeout(layoutTimer);
  layoutTimer = setTimeout(layoutFill, ms);
}

let filled = false; // the last run gave an area more room
function layoutFill() {
  // No "fill" module on this page: nothing to measure (measuring forces a layout).
  const any = instances.some((i) => i.visible && i.wrap.classList.contains('fill'));
  if (!any && !filled) return;
  filled = any;
  // modules that currently show nothing (e.g. no weather hints → class "empty") don't occupy their area
  const visible = (region) => instances.some((i) => i.visible && regionOf(i) === region && !i.wrap.classList.contains('empty') && !i.wrap.classList.contains('no-content'));
  for (const [col, colIndex] of Object.entries(COLUMNS)) {
    const regions = ROWS.map((row) => grid.querySelector(`.region[data-region="${row}_${col}"]`));
    regions.forEach((el) => (el.style.gridRow = el.style.gridColumn = el.style.paddingTop = el.style.paddingBottom = el.style.clipPath = ''));
    ROWS.forEach((row, r) => {
      const fills = instances.some((i) => i.visible && regionOf(i) === `${row}_${col}` && i.wrap.classList.contains('fill'));
      if (!fills) return;
      let start = r;
      let end = r;
      while (start > 0 && !visible(`${ROWS[start - 1]}_${col}`)) start--;
      while (end < ROWS.length - 1 && !visible(`${ROWS[end + 1]}_${col}`)) end++;
      // The top and bottom rows are as tall as their tallest region in any column. A shorter
      // top / bottom neighbour in this column leaves a gap – the fill region also spans that
      // row and keeps clear of the neighbour's content (top: aligned up, bottom: aligned down).
      const gap = parseFloat(getComputedStyle(regions[r]).rowGap) || 0;
      if (start === 1) {
        start = 0;
        regions[r].style.paddingTop = `${contentHeight(regions[0]) + gap}px`;
      }
      if (end === 1) {
        end = 2;
        regions[r].style.paddingBottom = `${contentHeight(regions[2]) + gap}px`;
      }
      // The kept-clear strip belongs to the neighbour: nothing of this area may show there
      // (overflow alone clips only at the padding edge).
      const { paddingTop, paddingBottom } = regions[r].style;
      if (paddingTop || paddingBottom) regions[r].style.clipPath = `inset(${paddingTop || '0px'} -50vw ${paddingBottom || '0px'} -50vw)`;
      if (start === end) return;
      // grid rows: 1 = top bar, 2 = top, 3 = middle, 4 = bottom, 5 = bottom bar
      regions[r].style.gridRow = `${start + 2} / ${end + 3}`;
      regions[r].style.gridColumn = String(colIndex);
    });
  }
}

// Re-evaluate schedules without switching the page.
// Page changes fade out first, then swap, then fade in – both pages are never in the
// layout at the same time, so nothing jumps. Data of the entering modules loads during
// the fade-out (or was prefetched already).
const FADE_OUT = 350;
let layoutTimer = null;
// Position of a module on a page (own position there or its default) – see placementOn.
function misplaced(inst, page) {
  const { region, order, width, height } = placementOn(inst.mod, page.id);
  const { wrap } = inst;
  return wrap.parentElement?.dataset.region !== region || Number(wrap.dataset.order) !== order
    || wrap.classList.contains('half') !== (width === 'half') || wrap.classList.contains('fill') !== (height === 'fill');
}

// Areas that currently show a half-width module lay their modules out in rows (CSS "halves").
function markHalves() {
  for (const region of grid.children) region.classList.toggle('halves', [...region.children].some((c) => c.matches('.half:not(.off):not(.no-content)')));
}

// Modules of an area in their order (same order: as in the configuration). Moves only what is
// out of place – moving an element restarts its animations and streams.
function sortRegion(region) {
  const want = [...region.children].sort((a, b) => a.dataset.order - b.dataset.order || a.dataset.seq - b.dataset.seq);
  let after = null;
  for (const el of want.reverse()) {
    if (el.nextSibling !== after) region.insertBefore(el, after);
    after = el;
  }
}

function place(inst, page) {
  // width and height can differ per page
  if (!misplaced(inst, page)) return;
  const { region, order, width, height } = placementOn(inst.mod, page.id);
  inst.wrap.classList.toggle('half', width === 'half');
  inst.wrap.classList.toggle('fill', height === 'fill');
  const target = grid.querySelector(`.region[data-region="${region}"]`);
  if (!target) return;
  inst.wrap.dataset.order = String(order);
  if (inst.wrap.parentElement !== target) target.append(inst.wrap);
  sortRegion(target);
}

// The area a module is in right now (its position on the current page).
const regionOf = (inst) => (pages[pageIndex] ? placementOn(inst.mod, pages[pageIndex].id).region : inst.mod.region);

function applyVisibility(immediate = false) {
  const page = pages[pageIndex];
  if (!page) return;
  const animate = !immediate && config.general.transition !== 'none';
  // modules that stay but sit somewhere else on this page move (fade out → move → fade in)
  const moves = (inst) => inst.visible && onPage(inst.mod, page) && misplaced(inst, page);
  const changes = instances.filter((inst) => onPage(inst.mod, page) !== inst.visible || moves(inst));
  const leaving = animate && changes.some((inst) => inst.visible);
  const delay = leaving ? FADE_OUT : 0;
  for (const inst of changes) {
    const moving = moves(inst);
    const want = moving || !inst.visible;
    inst.visible = want;
    // Timers (not requestAnimationFrame – paused in hidden tabs); always cancel the
    // other direction so fast page switches never leave a module half-faded.
    clearTimeout(inst.fadeTimer);
    const cls = inst.wrap.classList;
    if (want) {
      const every = refreshSeconds(inst);
      if (paused(inst)) inst.stale = true; // fetched when the screen comes back
      else if (!inst.lastFetch || inst.stale || (every && Date.now() - inst.lastFetch > every * 1000)) {
        inst.stale = false;
        loadData(inst);
      }
      const enter = () => {
        place(inst, page);
        cls.remove('off', 'leaving');
        markHalves();
        if (animate) {
          cls.add('entering');
          void inst.wrap.offsetWidth; // start the transition from the "entering" state
          inst.fadeTimer = setTimeout(() => cls.remove('entering'), 20);
        } else cls.remove('entering');
        if (!paused(inst)) {
          inst.api.show?.();
          inst.api.tick?.();
        }
      };
      if (delay) {
        cls.add(moving ? 'leaving' : 'off'); // a moving module fades out where it was
        markHalves();
        inst.fadeTimer = setTimeout(enter, delay);
      } else enter();
    } else {
      inst.api.hide?.();
      cls.remove('entering');
      if (!animate) {
        cls.add('off');
        markHalves();
      } else {
        cls.add('leaving');
        inst.fadeTimer = setTimeout(() => {
          cls.remove('leaving');
          if (!inst.visible) cls.add('off');
          markHalves();
        }, FADE_OUT);
      }
    }
  }
  if (!changes.length) return;
  clearTimeout(layoutTimer);
  if (delay) layoutTimer = setTimeout(layoutFill, delay);
  else layoutFill();
}

// Load the data of the next page's modules in the background shortly before it shows.
let prefetchTimer = null;
function prefetch(page) {
  for (const inst of instances) {
    if (inst.visible || !inst.api.update || !onPage(inst.mod, page)) continue;
    const every = refreshSeconds(inst);
    if (!inst.lastFetch || inst.stale || (every && Date.now() - inst.lastFetch > every * 1000)) {
      inst.stale = false;
      loadData(inst);
    }
  }
}

// Remote control "hold": keep the current page (until resumed or the time runs out).
let holdUntil = 0;
let holdTimer = null;
function hold(minutes) {
  clearTimeout(holdTimer);
  holdUntil = minutes > 0 ? Date.now() + minutes * 60000 : 0;
  if (holdUntil) holdTimer = setTimeout(() => hold(0), minutes * 60000);
  showPage(pageIndex, true);
}

// A page shown once on request although it does not rotate right now (always the last one).
let extraPage = null;

function showPage(index, immediate = false) {
  clearTimeout(pageTimer);
  if (!pages.length) return;
  pageIndex = ((index % pages.length) + pages.length) % pages.length;
  if (extraPage && pages[pageIndex].id !== extraPage.id) {
    const target = pages[pageIndex].id;
    pages = pages.filter((p) => p.id !== extraPage.id);
    extraPage = null;
    pageIndex = pages.findIndex((p) => p.id === target);
  }
  const page = pages[pageIndex];
  applyVisibility(immediate);
  setAmbient((screenMode === 'day' || screenMode === 'dim') && !config.general.ecoMode ? page.ambient : 'off');
  clearTimeout(prefetchTimer);
  const rotating = config.general.rotatePages && pages.length > 1 && !pinnedPage && !holdUntil && screenMode !== 'off';
  renderIndicator(rotating ? page.duration : 0);
  if (rotating) {
    pageTimer = setTimeout(() => showPage(pageIndex + 1), page.duration * 1000);
    const next = pages[(pageIndex + 1) % pages.length];
    prefetchTimer = setTimeout(() => prefetch(next), Math.max(0, page.duration * 1000 - 5000));
  }
}

// Page indicator: dots, a progress bar running until the next page, or both.
let barTimer = null;
function renderIndicator(seconds) {
  clearInterval(barTimer);
  const style = config.general.indicatorStyle || 'dots';
  const dots = config.general.pageIndicator && pages.length > 1 && style !== 'bar';
  indicator.hidden = !dots;
  if (dots) indicator.innerHTML = pages.map((p, i) => `<span class="${i === pageIndex ? 'active' : ''}" title="${esc(p.name)}"></span>`).join('');
  const bar = config.general.pageIndicator && pages.length > 1 && style !== 'dots';
  progress.hidden = !bar;
  if (!bar) return;
  const fill = progress.firstElementChild;
  fill.style.transition = 'none';
  fill.style.transform = 'scaleX(0)';
  void fill.offsetWidth;
  if (seconds && config.general.ecoMode) {
    // power saving: a small step every 2 s instead of an animation over the whole page
    const start = Date.now();
    barTimer = setInterval(() => (fill.style.transform = `scaleX(${Math.min(1, (Date.now() - start) / (seconds * 1000)).toFixed(3)})`), 2000);
  } else if (seconds) {
    fill.style.transition = `transform ${seconds}s linear`;
    fill.style.transform = 'scaleX(1)';
  } else fill.style.transform = 'scaleX(1)'; // not rotating: full bar
}

// ---- night mode & housekeeping ------------------------------------------------------
// Remote override from the admin / remote page ("screen off for 1 h", "night now" …).
let displayOverride = null;
let displaySensors = null; // presence / light from Home Assistant (via the server)

function updateDim() {
  const g = config?.general;
  if (!g) return;
  // the admin preview always shows the day view
  const state = preview ? { mode: 'day', brightness: 1 } : displayState(g, new Date(), displayOverride, displaySensors);
  dimLayer.style.opacity = String(1 - state.brightness);
  document.body.classList.toggle('night-clock', state.mode === 'clock');
  document.body.classList.toggle('screen-off', state.mode === 'off');
  if (state.mode !== screenMode) {
    const before = instances.filter((i) => i.visible && !paused(i));
    screenMode = state.mode;
    onPauseChange(before);
  }
}

// ---- pause while nobody can see it --------------------------------------------------
// Screen off: no data fetches, ticks, animations or page rotation. "Clock only": only
// clocks keep running. Everything catches up when the screen comes back.
let screenMode = 'day';
const paused = (inst) => screenMode === 'off' || (screenMode === 'clock' && inst.mod.type !== 'clock');

function onPauseChange(before) {
  for (const inst of instances) {
    if (!inst.visible) {
      // modules that decide about a page's visibility: their timer ended while the screen was off
      if (inst.stale && watched(inst) && !paused(inst)) {
        inst.stale = false;
        loadData(inst);
      }
      continue;
    }
    const was = before.includes(inst);
    if (paused(inst) && was) inst.api.hide?.();
    else if (!paused(inst) && !was) {
      const every = refreshSeconds(inst);
      if (inst.stale || !inst.lastFetch || (every && Date.now() - inst.lastFetch > every * 1000)) {
        inst.stale = false;
        loadData(inst);
      }
      inst.api.show?.();
      inst.api.tick?.();
    }
  }
  const page = pages[pageIndex];
  setAmbient((screenMode === 'day' || screenMode === 'dim') && !config.general.ecoMode ? page?.ambient : 'off');
  if (page) showPage(pageIndex, true); // stops / restarts the page rotation
}

let reloadTimer = null;
function scheduleReload() {
  clearTimeout(reloadTimer);
  const h = config.general.autoReloadHours;
  if (h > 0) reloadTimer = setTimeout(reloadWhenUp, h * 3600 * 1000);
}

// Never reload into a browser error page while the server is down (update, restart).
async function reloadWhenUp() {
  const up = await fetch('/api/display', { cache: 'no-store', signal: AbortSignal.timeout(5000) }).then((r) => r.ok, () => false);
  if (up) location.reload();
  else reloadTimer = setTimeout(reloadWhenUp, 60000);
}

async function init() {
  // screen state first, so a mirror starting at night does not fetch everything once
  await fetch('/api/display', { cache: 'no-store', signal: AbortSignal.timeout(3000) })
    .then((r) => r.json())
    .then((d) => {
      displayOverride = d.override || null;
      displaySensors = d.sensors || null;
    })
    .catch(() => {});
  try {
    const saved = await fetchConfig();
    if (previewConfig) return; // the admin's working copy arrived first – keep it
    config = saved;
    statusEl.hidden = true;
  } catch (err) {
    statusEl.hidden = false;
    statusEl.textContent = translator(langOf(navigator.language))('Server unreachable – retrying …');
    setTimeout(init, 10000);
    return;
  }
  applyTheme(config.general);
  screenMode = preview ? 'day' : displayState(config.general, new Date(), displayOverride, displaySensors).mode;
  build();
  updateDim();
  scheduleReload();
}

// Admin preview: the admin page posts its working copy (incl. unsaved changes).
let previewConfig = false;
if (preview) {
  let lastSig = '';
  window.addEventListener('message', (e) => {
    if (e.origin !== location.origin || e.data?.type !== 'mm-config') return;
    const sig = JSON.stringify(e.data.config);
    if (sig === lastSig) return;
    lastSig = sig;
    previewConfig = true;
    config = e.data.config;
    statusEl.hidden = true;
    applyTheme(config.general);
    build();
    updateDim();
  });
  window.parent?.postMessage({ type: 'mm-preview-ready' }, location.origin);
}

function buildGrid() {
  grid.innerHTML = REGIONS.map((r) => `<div class="region" data-region="${r.id}"></div>`).join('');
}

// ---- live updates (SSE) -------------------------------------------------------------
function connectEvents() {
  const es = new EventSource(preview ? '/api/events?preview=1' : '/api/events');
  let lastUpdate = null;
  es.addEventListener('config', async (e) => {
    if (preview) return; // the admin page sends the config itself
    const { updatedAt } = JSON.parse(e.data);
    if (updatedAt === lastUpdate) return;
    lastUpdate = updatedAt;
    try {
      config = await fetchConfig();
      applyTheme(config.general);
      build();
      updateDim();
      scheduleReload();
    } catch (err) {
      console.warn(err);
    }
  });
  let serverVersion = null;
  es.addEventListener('hello', (e) => {
    const { version } = JSON.parse(e.data);
    if (serverVersion && version !== serverVersion) location.reload();
    serverVersion = version;
  });
  es.addEventListener('reload', () => location.reload());
  es.addEventListener('notify', (e) => showNote(JSON.parse(e.data)));
  es.addEventListener('screenshot', (e) => {
    const { nonce, any } = JSON.parse(e.data);
    if (!preview && (params.has('kiosk') || any)) takeScreenshot(nonce);
  });
  es.addEventListener('display', (e) => {
    const d = JSON.parse(e.data);
    // remote control and presence switch at once; ambient light fades slowly
    const quick = JSON.stringify(d.override || null) !== JSON.stringify(displayOverride) || !!d.sensors?.absent !== !!displaySensors?.absent;
    displayOverride = d.override || null;
    displaySensors = d.sensors || null;
    if (quick) dimLayer.classList.add('quick');
    updateDim();
    if (quick) setTimeout(() => dimLayer.classList.remove('quick'), 1500);
  });
  // New data was pushed for a module (e.g. Apple Reminders) – fetch it now.
  es.addEventListener('refresh', (e) => {
    const { module } = JSON.parse(e.data);
    for (const inst of instances.filter((i) => i.mod.id === module)) {
      if (inst.visible || watched(inst)) loadData(inst);
      else inst.stale = true;
    }
  });
  es.addEventListener('nav', (e) => {
    const { action, minutes } = JSON.parse(e.data);
    if (action === 'next') showPage(pageIndex + 1);
    else if (action === 'prev') showPage(pageIndex - 1);
    else if (action === 'hold') hold(minutes || 60);
    else if (action === 'resume') hold(0);
  });
  es.addEventListener('page', (e) => {
    const { page } = JSON.parse(e.data);
    let i = pages.findIndex((p) => p.id === page);
    // "Show" from the admin also works for pages that are currently not rotating
    // (switched off, outside their schedule …): shown once, then rotation continues.
    if (i < 0) {
      const extra = config.pages.find((p) => p.id === page);
      if (!extra || !onDisplay(extra, display)) return; // page belongs to another mirror
      pages = [...pages.filter((p) => p.id !== extraPage?.id), extra];
      extraPage = extra;
      i = pages.length - 1;
    }
    showPage(i);
  });
  es.onopen = () => (statusEl.hidden = true);
}

// ---- notifications (control API, ntfy) -------------------------------------------------
// One card at a time on top of everything (also above the night dimming), queued.
const noteBox = document.createElement('div');
noteBox.id = 'notify';
noteBox.setAttribute('role', 'status');
document.body.append(noteBox);
const notes = [];
const NOTE_ICONS = { info: 'bell', success: 'check', warn: 'warning', alert: 'warning' };
const ALIASES = { package: 'cart', door: 'home', washing_machine: 'check', fire: 'warning', rain: 'rain', car: 'car' };
function showNote(n) {
  if (preview) return;
  notes.push(n);
  if (notes.length === 1) nextNote();
}
function nextNote() {
  const n = notes[0];
  if (!n) return;
  const key = ALIASES[n.icon] || n.icon;
  const pick = (k) => icons[k] || calIcons[k];
  const icon = pick(key) || pick(NOTE_ICONS[n.level]) || calIcons.bell;
  noteBox.className = `level-${n.level}`;
  noteBox.style.setProperty('--note-duration', `${n.duration}s`);
  noteBox.innerHTML = `<span class="note-icon">${icon}</span><div class="note-text">${n.title ? `<div class="note-title">${esc(n.title)}</div>` : ''}${n.message ? `<div class="note-msg">${esc(n.message)}</div>` : ''}</div><span class="note-bar"></span>`;
  void noteBox.offsetWidth;
  noteBox.classList.add('show');
  setTimeout(() => {
    noteBox.classList.remove('show');
    setTimeout(() => {
      notes.shift();
      nextNote();
    }, 500);
  }, n.duration * 1000);
}

// ---- screenshot for the admin -------------------------------------------------------
// Renders the page into a JPEG (as it is now: page, dimming, errors). Images from other
// servers without CORS (map tiles, some photos) may stay empty.
let shooting = false;
async function takeScreenshot(nonce) {
  if (shooting) return;
  shooting = true;
  try {
    const { domToJpeg } = await import('/vendor/modern-screenshot/index.mjs');
    const scale = Math.min(1, 1280 / Math.max(1, window.innerWidth));
    const url = await domToJpeg(document.body, { scale, quality: 0.8, backgroundColor: '#000', width: window.innerWidth, height: window.innerHeight, timeout: 15000 });
    const blob = await (await fetch(url)).blob();
    await fetch(`/api/screenshot?nonce=${encodeURIComponent(nonce)}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: blob });
  } catch (err) {
    console.warn('[screenshot]', err);
  } finally {
    shooting = false;
  }
}

// ---- manual navigation (keyboard, touch) ----------------------------------------------
document.addEventListener('keydown', (e) => {
  if (e.key === 'ArrowRight' || e.key === ' ') showPage(pageIndex + 1);
  if (e.key === 'ArrowLeft') showPage(pageIndex - 1);
});
let touchX = null;
document.addEventListener('touchstart', (e) => (touchX = e.touches[0].clientX), { passive: true });
document.addEventListener('touchend', (e) => {
  if (touchX === null) return;
  const dx = e.changedTouches[0].clientX - touchX;
  if (Math.abs(dx) > 60) showPage(pageIndex + (dx < 0 ? 1 : -1));
  touchX = null;
});
indicator.addEventListener('click', (e) => {
  const i = [...indicator.children].indexOf(e.target);
  if (i >= 0) showPage(i);
});

buildGrid();
init().then(connectEvents);
// Alive signal for the kiosk watchdog (restarts a frozen browser); ?kiosk=1 is added by the kiosk.
if (!preview) {
  const beat = () => fetch(`/api/heartbeat${params.has('kiosk') ? '?kiosk=1' : ''}`, { method: 'POST', keepalive: true }).catch(() => {});
  beat();
  setInterval(beat, 60000);
}
setInterval(() => {
  updateDim();
  if (!config) return;
  instances.forEach(applyContent); // time-based conditions (race weekend, match day …)
  instances.forEach(staleBadge);
  // Page schedules / date ranges: keep the current page if it is still active.
  if (!updatePages()) applyVisibility();
}, 60000);
