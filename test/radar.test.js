import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync } from 'node:zlib';
import { provider, toGrid, onGrid, boxAround, cellLatLon, gridWindow, sampleIndex, level, rle, unrle, decode, summarize, isForecast, shape } from '../src/providers/radar.js';
import schema from '../public/shared/modules/radar.js';
import { applyDefaults } from '../public/shared/modules.js';
import { CONDITIONS } from '../public/shared/conditions.js';
import de from '../public/shared/locales/de/modules/radar.js';
import fixture from './layout/fixtures/radar.js';

const CFG = { general: { timezone: 'Europe/Berlin', locale: 'en-GB', location: { name: 'Stuttgart', lat: 48.78, lon: 9.18 } }, modules: [] };
const settings = (o) => ({ ...applyDefaults(schema.fields, {}), ...o });

// Bright Sky answer for a window: value(row, col, minutes from the latest measurement)
function answer(win, latest, value, { past = 60, ahead = 120 } = {}) {
  const w = win.right - win.left + 1;
  const h = win.bottom - win.top + 1;
  const radar = [];
  for (let m = -past; m <= ahead; m += 5) {
    const buf = Buffer.alloc(w * h * 2);
    for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) buf.writeUInt16LE(value(r + win.top, c + win.left, m), (r * w + c) * 2);
    const at = new Date(latest + m * 60000).toISOString().replace('.000Z', '+00:00');
    const run = new Date(latest + Math.min(0, m) * 60000).toISOString().replace('.000Z', '+00:00');
    radar.push({ timestamp: at, source: `RADARCOMP::RV::${run}`, precipitation_5: deflateSync(buf).toString('base64') });
  }
  return { radar };
}

test('projection matches Bright Sky: grid corners and a known position', () => {
  const nw = toGrid(55.86208711, 1.46330151);
  const se = toGrid(45.68460578, 16.58086935);
  assert.ok(Math.abs(nw.col) < 0.01 && Math.abs(nw.row) < 0.01);
  assert.ok(Math.abs(se.col - 1100) < 0.01 && Math.abs(se.row - 1200) < 0.01);
  // Bright Sky: lat 48.78 / lon 9.18 lies at x 50.028, y 49.748 in bbox [811, 429, …] (pixel centres)
  const p = toGrid(48.78, 9.18);
  assert.ok(Math.abs(p.col - 0.5 - 479.028) < 0.05, `col ${p.col}`);
  assert.ok(Math.abs(p.row - 0.5 - 860.748) < 0.05, `row ${p.row}`);
  assert.equal(onGrid(toGrid(40.4, -3.7)), false); // Madrid
  assert.equal(onGrid(toGrid(52.52, 13.405)), true);
});

test('the box is square on the ground, Mercator-aligned and inside its grid window', () => {
  const box = boxAround(48.78, 9.18, 50);
  assert.equal(box.size, 100);
  assert.ok(box.n > 48.78 && box.s < 48.78 && box.e > 9.18 && box.w < 9.18);
  assert.equal(boxAround(48.78, 9.18, 300).size, 160); // capped
  const centre = cellLatLon(box, 49.5, 49.5);
  assert.ok(Math.abs(centre.lat - 48.78) < 0.01 && Math.abs(centre.lon - 9.18) < 0.01);
  const win = gridWindow(box);
  assert.ok(win.right - win.left >= 99 && win.bottom - win.top >= 99);
  const idx = sampleIndex(box, win);
  assert.ok(idx.every((i) => i >= 0)); // all of it on the grid
});

test('rates become colour levels; run-length encoding round-trips', () => {
  assert.equal(level(0), 0);
  assert.equal(level(1), 1); // 0.12 mm/h
  assert.equal(level(9), 3); // 1.08 mm/h
  assert.equal(level(1000), 8); // 120 mm/h
  const levels = new Uint8Array(1000);
  levels.fill(3, 100, 700);
  levels[999] = 8;
  assert.deepEqual(unrle(rle(levels), 1000), levels);
  assert.ok(rle(new Uint8Array(160 * 160)).length < 300); // dry = tiny
  const raw = Buffer.alloc(6);
  raw.writeUInt16LE(7, 0);
  raw.writeUInt16LE(300, 4);
  assert.deepEqual([...decode(deflateSync(raw).toString('base64'), 3)], [7, 0, 300]);
});

test('summary: starts, stops, continues, none – with intensity', () => {
  const at = (i) => `2026-12-15T15:${String(i * 5).padStart(2, '0')}:00+01:00`;
  const steps = (vals) => vals.map((v, i) => ({ t: at(i), v }));
  assert.deepEqual(summarize(steps([0, 0, 0])), { kind: 'none' });
  assert.deepEqual(summarize(steps([0, 0, 5, 9])), { kind: 'starts', at: at(2), intensity: 'light' });
  assert.deepEqual(summarize(steps([30, 10, 0])), { kind: 'stops', at: at(2), intensity: 'moderate' });
  assert.deepEqual(summarize(steps([70, 80])), { kind: 'continues', intensity: 'heavy' });
  assert.deepEqual(summarize([]), { kind: 'none' });
});

test('nowcast frames are told apart from measurements by their run time', () => {
  assert.equal(isForecast({ timestamp: '2026-12-15T14:10:00+00:00', source: 'RADARCOMP::RV::2026-12-15T14:05:00+00:00' }), true);
  assert.equal(isForecast({ timestamp: '2026-12-15T14:05:00+00:00', source: 'RADARCOMP::RV::2026-12-15T14:05:00+00:00' }), false);
});

test('shape: frames every step minutes, the latest measurement marked, rain at home found', () => {
  const box = boxAround(48.78, 9.18, 30);
  const win = gridWindow(box);
  const home = toGrid(48.78, 9.18);
  const latest = Date.parse('2026-12-15T14:05:00Z');
  // dry now, rain everywhere from +25 minutes on
  const json = answer(win, latest, (r, c, m) => (m >= 25 ? 40 : 0));
  const d = shape(json, { box, win, home, step: 10, pastMin: 60, forecastMin: 120, now: latest + 60000 });
  const times = d.frames.map((f) => f.t.slice(11, 16));
  assert.equal(times[0], '13:10');
  assert.equal(d.frames[d.now].t.slice(11, 16), '14:05');
  assert.equal(d.frames[d.now].fc, false);
  assert.ok(d.frames.slice(d.now + 1).every((f) => f.fc));
  assert.equal(times.at(-1), '16:00');
  assert.deepEqual(d.summary, { kind: 'starts', at: '2026-12-15T14:30:00+00:00', intensity: 'moderate' });
  assert.equal(d.stale, false);
  assert.equal(unrle(d.frames[d.now].d, d.size * d.size).some((x) => x), false);
  assert.ok(unrle(d.frames.at(-1).d, d.size * d.size).every((x) => x === 4)); // 4.8 mm/h
  // without forecast: stops at the latest measurement
  const noFc = shape(json, { box, win, home, step: 10, pastMin: 30, forecastMin: 0, now: latest });
  assert.equal(noFc.frames.at(-1).t.slice(11, 16), '14:05');
  assert.deepEqual(noFc.summary, { kind: 'none' });
});

test('provider: asks Bright Sky for the window in the mirror time zone, shares the answer', async () => {
  const calls = [];
  const latest = Math.floor(Date.now() / 300000) * 300000 - 300000;
  const fetchMock = mock.method(globalThis, 'fetch', async (url) => {
    calls.push(String(url));
    const q = new URL(url).searchParams;
    const [top, left, bottom, right] = q.get('bbox').split(',').map(Number);
    return new Response(JSON.stringify(answer({ top, left, bottom, right }, latest, (r, c, m) => (m <= 0 ? 12 : 0))), { status: 200 });
  });
  try {
    const d = await provider(settings({ radiusKm: 20 }), CFG);
    const again = await provider(settings({ radiusKm: 20 }), CFG);
    assert.equal(calls.length, 1);
    assert.equal(again.frames.length, d.frames.length);
    const q = new URL(calls[0]).searchParams;
    assert.equal(q.get('tz'), 'Europe/Berlin');
    assert.ok(q.get('date') && q.get('last_date'));
    assert.equal(d.location, 'Stuttgart');
    assert.deepEqual(d.summary, { kind: 'stops', at: new Date(latest + 300000).toISOString().replace('.000Z', '+00:00'), intensity: 'light' });
    assert.equal(d.size, 40);
  } finally {
    fetchMock.mock.restore();
  }
});

test('provider: outside the radar area and unreachable source give clear errors', async () => {
  await assert.rejects(provider(settings({ location: { name: 'Madrid', lat: 40.4, lon: -3.7 } }), CFG), /Germany/);
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response('down', { status: 503 }));
  try {
    await assert.rejects(provider(settings({ location: { name: 'Kiel', lat: 54.32, lon: 10.13 }, radiusKm: 17 }), { ...CFG, general: { ...CFG.general, locale: 'de-DE' } }), /Regenradar nicht erreichbar \(HTTP 503/);
  } finally {
    fetchMock.mock.restore();
  }
});

test('schema, condition, German strings and layout fixture fit together', () => {
  const s = applyDefaults(schema.fields, {});
  assert.equal(s.pastMinutes, '60');
  assert.equal(s.forecastMinutes, '120');
  assert.equal(s.step, '10');
  for (const f of schema.fields) {
    if (f.key !== 'location') assert.ok(de[f.label] || ['Map height (% of screen height, 0 = fit to free space)', 'Map style', 'Tile URL ({z}/{x}/{y})'].includes(f.label), `missing German label: ${f.label}`);
  }
  assert.ok(de[CONDITIONS.radar.label]);
  assert.equal(CONDITIONS.radar.test({ summary: { kind: 'none' } }), false);
  assert.equal(CONDITIONS.radar.test({ summary: { kind: 'starts' } }), true);
  const now = new Date('2026-12-15T14:00:00Z');
  const d = fixture({ now, settings: s, general: CFG.general });
  assert.equal(d.frames.length, 19);
  assert.equal(d.frames[d.now].t, now.toISOString());
  assert.ok(unrle(d.frames[9].d, d.size * d.size).some((x) => x >= 5));
});

test('renderer: an old picture is not called "now"', async () => {
  const src = (await import('node:fs')).readFileSync(new URL('../public/mirror/modules/radar.js', import.meta.url), 'utf8');
  assert.match(src, /data\.stale \? '' : t\('now'\)/);
  assert.match(src, /if \(data\.stale\) text = t\('Last update: \{when\}'/);
});
