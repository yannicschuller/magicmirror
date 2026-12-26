import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { cached, withFreshness, fetchRaw, fetchText } from '../src/util.js';

test('cached: old data of a failing source is marked with its age until the source is back', async (t) => {
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  t.mock.method(console, 'warn', () => {});
  let ok = true;
  const get = () => withFreshness(() => cached('test:stale', 300, async () => {
    if (!ok) throw new Error('HTTP 503');
    return 'data';
  }));
  const start = clock;
  assert.deepEqual(await get(), { value: 'data', staleAt: null, error: null });
  ok = false;
  clock += 20 * 60000;
  assert.deepEqual(await get(), { value: 'data', staleAt: start, error: 'HTTP 503' });
  clock += 1000; // answered from memory, still marked
  assert.equal((await get()).error, 'HTTP 503');
  ok = true;
  clock += 61000;
  assert.deepEqual(await get(), { value: 'data', staleAt: null, error: null });
});

test('cached: "retry" spares a source that answers with errors', async (t) => {
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  let calls = 0;
  for (let i = 0; i < 12; i++) {
    await assert.rejects(cached('test:retry', 5, async () => { calls++; throw new Error('HTTP 429'); }, { retry: 180 }), /429/);
    clock += 5000;
  }
  assert.equal(calls, 1);
});

test('fetchRaw: an invalid address does not appear in the error (private calendar links)', async () => {
  await assert.rejects(fetchRaw('calendar.example.com/private-SECRET/basic.ics'), (err) => err.message === 'Invalid URL');
});

test('fetchText: login from the address and the charset of the answer', async () => {
  const srv = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/xml; charset=ISO-8859-1');
    res.end(Buffer.from(`${req.headers.authorization} grüßt`, 'latin1'));
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  try {
    assert.equal(await fetchText(`http://user:p%40ss@127.0.0.1:${srv.address().port}/`), `Basic ${Buffer.from('user:p@ss').toString('base64')} grüßt`);
  } finally {
    srv.close();
    srv.closeAllConnections();
  }
});
