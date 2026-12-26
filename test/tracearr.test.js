import { test, mock } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { provider, posterFor, normalizeUrl, decision, titles } from '../src/providers/tracearr.js';
import schema from '../public/shared/modules/tracearr.js';
import { applyDefaults } from '../public/shared/modules.js';
import { CONDITIONS } from '../public/shared/conditions.js';
import de from '../public/shared/locales/de/modules/tracearr.js';

const FIX = JSON.parse(readFileSync(new URL('./fixtures/tracearr.json', import.meta.url), 'utf8'));
const CFG = { general: { timezone: 'Europe/Berlin' }, modules: [] };
const settings = (o) => ({ ...applyDefaults(schema.fields, {}), url: 'http://tracearr.local:3000', token: 'trr_pub_test', ...o });

const withApi = async (fn, answer = (path) => (path.endsWith('/streams') ? FIX.streams : FIX.today)) => {
  const calls = [];
  const fetchMock = mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push([String(url), opts.headers.Authorization]);
    const r = answer(new URL(url).pathname);
    return typeof r === 'number' ? new Response('no', { status: r }) : new Response(JSON.stringify(r), { status: 200 });
  });
  try {
    return await fn(calls);
  } finally {
    fetchMock.mock.restore();
  }
};

test('URL, transcode decision and titles', () => {
  assert.equal(normalizeUrl('http://tracearr.local:3000/'), 'http://tracearr.local:3000');
  assert.equal(normalizeUrl('https://example.org/tracearr/api/v1/public'), 'https://example.org/tracearr');
  assert.throws(() => normalizeUrl('file:///x'), /Only http/);
  const [ep, movie, track] = FIX.streams.data;
  assert.equal(decision(ep), 'transcode');
  assert.equal(decision(movie), 'directplay');
  assert.equal(decision(track), 'direct');
  assert.equal(decision({ isTranscode: true, videoDecision: 'copy', audioDecision: 'transcode' }), 'audio');
  assert.deepEqual(titles(ep), { title: 'Breaking Bad', sub: 'S05E16 · Felina' });
  assert.deepEqual(titles(movie), { title: 'Inception', sub: '2010' });
  assert.deepEqual(titles(track), { title: 'Time', sub: 'Pink Floyd – The Dark Side of the Moon' });
});

test('provider: streams, today, posters through the mirror server, nothing secret', async () => {
  await withApi(async (calls) => {
    const d = await provider(settings({ token: 'trr_pub_secret1' }), CFG, { id: 'ta1' }, { now: Date.parse('2026-12-14T20:40:00Z') });
    assert.deepEqual(calls.map(([u]) => u).sort(), ['http://tracearr.local:3000/api/v1/public/stats/today?timezone=Europe%2FBerlin', 'http://tracearr.local:3000/api/v1/public/streams']);
    assert.ok(calls.every(([, a]) => a === 'Bearer trr_pub_secret1'));
    assert.deepEqual(d.streams.map((s) => s.title), ['Time', 'Breaking Bad', 'Inception'], 'playing first (newest first), then paused; stopped left out');
    const [track, ep, movie] = d.streams;
    assert.equal(ep.user, 'anna');
    assert.equal(movie.user, 'ben (Kids)');
    assert.equal(movie.device, 'Infuse');
    assert.equal(ep.resolution, '1080p');
    assert.equal(movie.poster, null);
    assert.match(ep.poster, /^\/api\/module\/ta1\/poster\/[0-9a-f]{12}$/);
    assert.equal(posterFor('ta1', ep.poster.split('/').pop()), `http://tracearr.local:3000${FIX.streams.data[0].posterUrl}`);
    assert.equal(posterFor('ta1', 'nope'), null);
    assert.equal(track.positionAt, '2026-12-14T20:40:00.000Z');
    assert.deepEqual(d.today, { plays: 12, hours: 5.5, viewers: 3 });
    assert.equal(d.bandwidth, '28.3 Mbps');
    const json = JSON.stringify(d);
    assert.equal(json.includes('trr_pub_secret1') || json.includes('tracearr.local'), false, 'key and address stay on the server');
    assert.equal(CONDITIONS.tracearr.test(d), true);
    assert.equal(CONDITIONS.tracearr.test({ streams: [movie] }), false, 'paused only');
  });
});

test('provider: options – fewer streams, no paused, no posters, no stats', async () => {
  await withApi(async (calls) => {
    const d = await provider(settings({ token: 'trr_pub_secret2', maxStreams: 1, showPaused: false, showPosters: false, showStats: false }), CFG, { id: 'ta2' });
    assert.deepEqual(d.streams.map((s) => s.title), ['Time']);
    assert.equal(d.streams[0].poster, null);
    assert.equal(d.today, null);
    assert.equal(calls.length, 1, 'no stats request');
  });
});

test('provider: not set up, wrong key, old Tracearr', async () => {
  assert.deepEqual(await provider(settings({ token: '' }), CFG, {}), { needsSetup: true });
  await withApi(() => assert.rejects(provider(settings({ token: 'trr_pub_wrong' }), CFG, {}), /invalid API key/), () => 401);
  await withApi(() => assert.rejects(provider(settings({ token: 'trr_pub_old' }), CFG, {}), /1\.4\.6/), () => 404);
});

test('schema, renderer and error strings have German translations', () => {
  const ids = [schema.label, schema.description, schema.defaultTitle, CONDITIONS.tracearr.label];
  for (const f of schema.fields) {
    ids.push(f.label);
    if (f.help) ids.push(f.help);
    for (const o of f.options || []) ids.push(o.label);
  }
  for (const file of ['../public/mirror/modules/tracearr.js', '../src/providers/tracearr.js']) {
    const src = readFileSync(new URL(file, import.meta.url), 'utf8');
    for (const m of src.matchAll(/\bt\('([^']+)'/g)) ids.push(m[1]);
    for (const m of src.matchAll(/new Error\('([^']+)'\)/g)) ids.push(m[1]);
  }
  for (const id of ids) assert.ok(de[id], `missing German: ${id}`);
});

test('a module without statistics does not hide them in another one; streams are fetched once', async () => {
  await withApi(async (calls) => {
    const s = settings({ token: 'trr_pub_shared' });
    assert.equal((await provider({ ...s, showStats: false }, CFG, { id: 'a' })).today, null);
    assert.ok((await provider({ ...s, showStats: true }, CFG, { id: 'b' })).today);
    assert.equal(calls.length, 2);
  });
});
