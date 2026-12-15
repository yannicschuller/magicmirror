// Rain radar: DWD radar composite (RV product, 1 km, every 5 minutes) with the DWD's
// two-hour nowcast, through Bright Sky (no API key). The DWD grid is a polar stereographic
// projection; the map on the mirror is Web Mercator. So the server resamples a box around the
// location onto a grid that lines up with the map, turns rain rates into a few colour levels
// and sends each picture run-length encoded – the mirror only has to paint the cells.
import { inflateSync } from 'node:zlib';
import { translator, langOf } from '../../public/shared/i18n.js';
import { resolveLocation } from '../../public/shared/modules.js';
import { cached, fetchJson } from '../util.js';

const API = 'https://api.brightsky.dev/radar';
export const GRID = { rows: 1200, cols: 1100 };
const MAX_CELLS = 160; // per side of the picture sent to the mirror

// ---- projection (proj: +proj=stere +lat_0=90 +lat_ts=60 +lon_0=10 on the WGS84 ellipsoid) ----
const A = 6378137;
const B = 6356752.3142451802;
const E = Math.sqrt(1 - (B * B) / (A * A));
const D = Math.PI / 180;
const X0 = 543196.83521776402;
const Y0 = 3622588.8619310018;
const tf = (p) => Math.tan(Math.PI / 4 - p / 2) / ((1 - E * Math.sin(p)) / (1 + E * Math.sin(p))) ** (E / 2);
const MC = Math.cos(60 * D) / Math.sqrt(1 - E * E * Math.sin(60 * D) ** 2);
const TC = tf(60 * D);

// lat/lon → position on the DWD grid in pixels (fractional; pixel = floor of each)
export function toGrid(lat, lon) {
  const rho = (A * MC * tf(lat * D)) / TC;
  const l = (lon - 10) * D;
  return { col: (rho * Math.sin(l) + X0 + 500) / 1000, row: (500 + rho * Math.cos(l) - Y0) / 1000 };
}
export const onGrid = ({ col, row }) => col >= 0 && row >= 0 && col < GRID.cols && row < GRID.rows;

// ---- the box shown on the map -------------------------------------------------------------
const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * D) / 2));
const latOf = (y) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / D;

// A box reaching km to each side of the location, and its cell grid (rows evenly spaced in
// Mercator y, so it lies exactly on a Leaflet image overlay with these bounds).
export function boxAround(lat, lon, km) {
  const dLat = km / 111.32;
  const dLon = km / (111.32 * Math.cos(lat * D));
  const size = Math.max(16, Math.min(MAX_CELLS, Math.round((2 * km) / 1)));
  return { s: lat - dLat, n: lat + dLat, w: lon - dLon, e: lon + dLon, size };
}

export function cellLatLon(box, row, col) {
  const yN = mercY(box.n);
  const yS = mercY(box.s);
  const lat = latOf(yN + ((row + 0.5) / box.size) * (yS - yN));
  const lon = box.w + ((col + 0.5) / box.size) * (box.e - box.w);
  return { lat, lon };
}

// Pixel window of the DWD grid that covers the box (Bright Sky bbox: top, left, bottom, right).
export function gridWindow(box) {
  let top = Infinity;
  let left = Infinity;
  let bottom = -Infinity;
  let right = -Infinity;
  for (let i = 0; i <= 8; i++) {
    const f = i / 8;
    for (const [lat, lon] of [[box.n, box.w + f * (box.e - box.w)], [box.s, box.w + f * (box.e - box.w)], [box.s + f * (box.n - box.s), box.w], [box.s + f * (box.n - box.s), box.e]]) {
      const g = toGrid(lat, lon);
      top = Math.min(top, g.row);
      bottom = Math.max(bottom, g.row);
      left = Math.min(left, g.col);
      right = Math.max(right, g.col);
    }
  }
  const clamp = (v, max) => Math.max(0, Math.min(max - 1, Math.floor(v)));
  return { top: clamp(top, GRID.rows), left: clamp(left, GRID.cols), bottom: clamp(bottom, GRID.rows), right: clamp(right, GRID.cols) };
}

// For each cell of the box: index into the window's pixels, or -1 outside the DWD grid.
const sampleCache = new Map();
export function sampleIndex(box, win) {
  const key = JSON.stringify([box, win]);
  if (sampleCache.has(key)) return sampleCache.get(key);
  const w = win.right - win.left + 1;
  const idx = new Int32Array(box.size * box.size);
  for (let r = 0; r < box.size; r++) {
    for (let c = 0; c < box.size; c++) {
      const { lat, lon } = cellLatLon(box, r, c);
      const g = toGrid(lat, lon);
      const row = Math.floor(g.row) - win.top;
      const col = Math.floor(g.col) - win.left;
      idx[r * box.size + c] = onGrid(g) && row >= 0 && col >= 0 && col < w && row <= win.bottom - win.top ? row * w + col : -1;
    }
  }
  if (sampleCache.size > 20) sampleCache.clear();
  sampleCache.set(key, idx);
  return idx;
}

// ---- rain rates ---------------------------------------------------------------------------
// Raw values are 0.01 mm per 5 minutes; ×0.12 = mm/h.
export const mmPerHour = (v) => v * 0.12;
// Colour levels 1…8 from these rates (mm/h); 0 = dry.
export const LEVELS = [0.1, 0.5, 1, 2, 5, 10, 20, 50];
export function level(v) {
  const mm = mmPerHour(v);
  let l = 0;
  while (l < LEVELS.length && mm >= LEVELS[l]) l++;
  return l;
}

// Run-length encoding as base64 of [level, count] byte pairs (count 1…255).
export function rle(levels) {
  const out = [];
  for (let i = 0; i < levels.length;) {
    const v = levels[i];
    let n = 1;
    while (n < 255 && i + n < levels.length && levels[i + n] === v) n++;
    out.push(v, n);
    i += n;
  }
  return Buffer.from(out).toString('base64');
}
export function unrle(b64, size) {
  const bytes = Buffer.from(b64, 'base64');
  const out = new Uint8Array(size);
  let p = 0;
  for (let i = 0; i < bytes.length; i += 2) {
    out.fill(bytes[i], p, p + bytes[i + 1]);
    p += bytes[i + 1];
  }
  return out;
}

export function decode(b64, count) {
  const buf = inflateSync(Buffer.from(b64, 'base64'));
  const out = new Uint16Array(count);
  for (let i = 0; i < count && i * 2 + 1 < buf.length; i++) out[i] = buf.readUInt16LE(i * 2);
  return out;
}

// Rain right at home: mean of the 3×3 km around it.
export function atHome(values, win, home) {
  const w = win.right - win.left + 1;
  const r0 = Math.floor(home.row) - win.top;
  const c0 = Math.floor(home.col) - win.left;
  let sum = 0;
  let n = 0;
  for (let r = r0 - 1; r <= r0 + 1; r++) {
    for (let c = c0 - 1; c <= c0 + 1; c++) {
      if (r < 0 || c < 0 || c >= w || r > win.bottom - win.top) continue;
      sum += values[r * w + c];
      n++;
    }
  }
  return n ? sum / n : 0;
}

const WET = 1; // mean raw value (0.12 mm/h) – below that it is dry
// steps: [{ t, v }] from the latest measurement on → what the text line says
export function summarize(steps) {
  if (!steps.length) return { kind: 'none' };
  const peak = mmPerHour(Math.max(...steps.map((s) => s.v)));
  const intensity = peak >= 7.6 ? 'heavy' : peak >= 2.5 ? 'moderate' : 'light';
  const wet = steps.map((s) => s.v >= WET);
  if (wet[0]) {
    const stop = wet.indexOf(false);
    return stop < 0 ? { kind: 'continues', intensity } : { kind: 'stops', at: steps[stop].t, intensity };
  }
  const start = wet.indexOf(true);
  return start < 0 ? { kind: 'none' } : { kind: 'starts', at: steps[start].t, intensity };
}

// Bright Sky marks nowcast frames by the run they come from: "RADARCOMP::RV::<run time>".
export function isForecast(rec) {
  const run = Date.parse(String(rec.source || '').split('::').pop());
  return Number.isFinite(run) && Date.parse(rec.timestamp) > run;
}

// Bright Sky answer → what the mirror gets
export function shape(json, { box, win, home, step = 10, pastMin = 60, forecastMin = 120, now = Date.now() }) {
  const recs = (json?.radar || []).filter((r) => r?.timestamp && r.precipitation_5).sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  if (!recs.length) throw new Error('No radar data');
  const count = (win.right - win.left + 1) * (win.bottom - win.top + 1);
  const measured = recs.filter((r) => !isForecast(r));
  const latest = Date.parse((measured.at(-1) || recs[0]).timestamp);
  const idx = sampleIndex(box, win);
  const frames = [];
  const steps = [];
  for (const rec of recs) {
    const at = Date.parse(rec.timestamp);
    const fc = isForecast(rec);
    if (at < latest - pastMin * 60000 || at > latest + forecastMin * 60000) continue;
    const keep = at === latest || (new Date(at).getUTCMinutes() % step === 0);
    const needHome = home && at >= latest;
    if (!keep && !needHome) continue;
    const values = decode(rec.precipitation_5, count);
    if (needHome) steps.push({ t: rec.timestamp, v: atHome(values, win, home) });
    if (!keep) continue;
    const levels = new Uint8Array(box.size * box.size);
    for (let i = 0; i < levels.length; i++) levels[i] = idx[i] < 0 ? 0 : level(values[idx[i]]);
    frames.push({ t: rec.timestamp, fc, d: rle(levels) });
  }
  return {
    bounds: { s: box.s, w: box.w, n: box.n, e: box.e },
    size: box.size,
    frames,
    now: frames.findIndex((f) => Date.parse(f.t) === latest),
    measuredAt: new Date(latest).toISOString(),
    stale: now - latest > 30 * 60000,
    summary: summarize(steps),
  };
}

export async function provider(settings, cfg) {
  const t = translator(langOf(cfg.general.locale));
  const loc = resolveLocation(settings, cfg.general);
  const km = Math.max(15, Math.min(300, Number(settings.radiusKm) || 50));
  const home = toGrid(loc.lat, loc.lon);
  if (!onGrid(home)) throw new Error(t('The rain radar covers Germany and its neighbouring regions only'));
  const pastMin = Math.max(0, Math.min(120, Number(settings.pastMinutes ?? 60)));
  const forecastMin = Math.max(0, Math.min(120, Number(settings.forecastMinutes ?? 120)));
  const step = [5, 10, 15].includes(Number(settings.step)) ? Number(settings.step) : 10;
  const box = boxAround(loc.lat, loc.lon, km);
  const win = gridWindow(box);

  // the radar is updated every 5 minutes; mirrors with the same box share one request
  const now = Date.now();
  const from = new Date(now - (pastMin + 15) * 60000).toISOString();
  const to = new Date(now + 130 * 60000).toISOString();
  const bbox = [win.top, win.left, win.bottom, win.right].join(',');
  // times in the mirror's time zone ("2026-12-15T15:05:00+01:00"), as the mirror shows them
  const tz = cfg.general.timezone || 'Europe/Berlin';
  const json = await cached(`radar:${bbox}:${pastMin}:${tz}`, 240, async () => {
    try {
      return await fetchJson(`${API}?bbox=${bbox}&date=${encodeURIComponent(from)}&last_date=${encodeURIComponent(to)}&tz=${encodeURIComponent(tz)}`, { timeout: 30000 });
    } catch (err) {
      throw new Error(t('Rain radar not reachable ({reason})', { reason: err.message }));
    }
  });
  return { location: loc.name || '', center: { lat: loc.lat, lon: loc.lon }, ...shape(json, { box, win, home, step, pastMin, forecastMin, now }) };
}

export const radar = provider;
