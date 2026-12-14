import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { provider, normalizeUrl, authHeader, deviceFilter, shape, distanceKm } from '../src/providers/traccar.js';
import schema from '../public/shared/modules/traccar.js';
import { applyDefaults } from '../public/shared/modules.js';
import { CONDITIONS } from '../public/shared/conditions.js';
import de from '../public/shared/locales/de/modules/traccar.js';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/traccar.json', import.meta.url), 'utf8'));
const HOME = { lat: 51.3397, lon: 12.3731 }; // Leipzig, Augustusplatz
const settings = (o) => ({ ...applyDefaults(schema.fields, {}), url: 'http://traccar.local:8082', token: 'tok', ...o });

test('URL, auth and device filter', () => {
  assert.equal(normalizeUrl('http://traccar.local:8082/api/'), 'http://traccar.local:8082');
  assert.equal(normalizeUrl('https://example.org/traccar/'), 'https://example.org/traccar');
  assert.throws(() => normalizeUrl(''), /No Traccar URL/);
  assert.throws(() => normalizeUrl('ftp://x'), /Only http/);
  assert.equal(authHeader({ token: ' abc ' }), 'Bearer abc');
  assert.equal(authHeader({ email: 'a@b.c', password: 'pw' }), `Basic ${Buffer.from('a@b.c:pw').toString('base64')}`);
  assert.throws(() => authHeader({}), /API token/);
  const f = deviceFilter(' auto, 3 ');
  assert.deepEqual(FIX.devices.filter(f).map((d) => d.id), [1, 3]);
  assert.equal(FIX.devices.filter(deviceFilter('')).length, 5);
  assert.ok(Math.abs(distanceKm(HOME, { lat: 51.3061, lon: 12.4189 }) - 4.91) < 0.05);
});

test('shape: positions, home, geofence names, speed in km/h, order of the filter', () => {
  const all = shape(FIX, settings(), HOME);
  assert.deepEqual(all.map((d) => d.name), ['Annas Handy', 'Auto', 'Fahrrad', 'Neuer Tracker'], 'disabled devices are left out, the rest by name');
  const [anna, car, bike, fresh] = all;
  assert.equal(car.atHome, true);
  assert.equal(car.moving, false);
  assert.equal(car.position.battery, 88);
  assert.equal(anna.atHome, false);
  assert.equal(anna.moving, true);
  assert.equal(anna.position.speed, 48, '25.9 kn → 48 km/h');
  assert.deepEqual(anna.position.geofences, ['Büro']);
  assert.equal(anna.position.address, 'Prager Straße 120, Leipzig');
  assert.equal(bike.status, 'offline');
  assert.equal(fresh.position, null);
  assert.equal(fresh.distanceKm, null);
  assert.deepEqual(shape(FIX, settings({ devices: 'Fahrrad, auto' }), HOME).map((d) => d.name), ['Fahrrad', 'Auto']);
  assert.deepEqual(shape(FIX, settings({ hideOffline: true }), HOME).map((d) => d.name), ['Annas Handy', 'Auto']);
  assert.equal(shape(FIX, settings(), null)[0].atHome, false, 'no location → never "at home"');
});

test('provider: fetches devices, positions and geofences; nothing secret in the result', async () => {
  const calls = [];
  const fetchMock = mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([String(url), opts.headers.Authorization]);
    const path = new URL(url).pathname.replace('/api/', '');
    return new Response(JSON.stringify(FIX[path]), { status: 200 });
  });
  try {
    const cfg = { general: { location: { name: 'Leipzig', ...HOME } }, modules: [] };
    const d = await provider(settings({ token: 'secret-token-1' }), cfg);
    assert.deepEqual(calls.map(([u]) => u).sort(), ['http://traccar.local:8082/api/devices', 'http://traccar.local:8082/api/geofences', 'http://traccar.local:8082/api/positions']);
    assert.ok(calls.every(([, a]) => a === 'Bearer secret-token-1'));
    assert.equal(d.devices.length, 4);
    assert.deepEqual(d.home, HOME);
    assert.equal(JSON.stringify(d).includes('secret-token-1'), false);
    assert.equal(JSON.stringify(d).includes('traccar.local'), false, 'the server address stays on the server');
    assert.equal(CONDITIONS.traccar.test(d), true, 'a device is away');
    assert.equal(CONDITIONS.traccar.test({ devices: [d.devices[1]] }), false, 'only the car at home');
  } finally {
    fetchMock.mock.restore();
  }
});

test('provider: wrong token → readable error', async () => {
  const fetchMock = mock.method(globalThis, 'fetch', async () => new Response('Unauthorized', { status: 401 }));
  try {
    await assert.rejects(provider(settings({ token: 'wrong-token-2' }), { general: {} }), /invalid token or password/);
  } finally {
    fetchMock.mock.restore();
  }
});

test('schema, renderer and error strings have German translations', () => {
  const ids = [schema.label, schema.description, schema.defaultTitle, CONDITIONS.traccar.label];
  for (const f of schema.fields) {
    ids.push(f.label);
    if (f.help) ids.push(f.help);
    for (const o of f.options || []) ids.push(o.label);
  }
  for (const file of ['../public/mirror/modules/traccar.js', '../src/providers/traccar.js']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const m of src.matchAll(/\bt\('([^']+)'/g)) ids.push(m[1]);
    for (const m of src.matchAll(/new Error\('([^']+)'\)/g)) ids.push(m[1]);
  }
  for (const id of ids) assert.ok(de[id], `missing German: ${id}`);
});
