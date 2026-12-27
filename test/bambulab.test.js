import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { readFileSync } from 'node:fs';
import { provider, shape, merge, checkIdentity, setOptions, stopAll } from '../src/providers/bambulab.js';
import CA from '../src/providers/bambulab-ca.js';
import { X509Certificate } from 'node:crypto';
import { packet, parser } from '../src/mqtt.js';
import { CONDITIONS } from '../public/shared/conditions.js';
import { applyDefaults, defaultConfig, defaultModule, normalizeConfig, publicConfig } from '../public/shared/modules.js';
import schema from '../public/shared/modules/bambulab.js';
import de from '../public/shared/locales/de/modules/bambulab.js';

const SERIAL = '01P00A123456789';
const FULL = {
  command: 'push_status', msg: 0, gcode_state: 'RUNNING', stg_cur: 0, mc_percent: 40, mc_remaining_time: 90, layer_num: 12, total_layer_num: 100, spd_lvl: 2,
  subtask_name: 'Vase.gcode.3mf', nozzle_temper: 219.8, nozzle_target_temper: 220, bed_temper: 55.1, bed_target_temper: 55, chamber_temper: 5, print_error: 0, hms: [],
  ams: { ams_exist_bits: '1', tray_exist_bits: '3', tray_now: '1', ams: [{ id: '0', humidity: '4', tray: [
    { id: '0', tray_type: 'PLA', tray_color: '000000FF', remain: 80, tag_uid: 'A1B2C3D400000100', state: 11 },
    { id: '1', tray_type: 'PETG', tray_color: 'F95959FF', remain: 0, tag_uid: '0000000000000000', state: 11 },
    { id: '2' }, { id: '3' }] }] },
  vt_tray: { id: '254', tray_type: '', tray_color: '00000000' },
};

test('mqtt: packets in pieces, several at once, and nonsense', () => {
  const seen = [];
  const feed = parser((p) => seen.push([p.type, p.body.length]));
  const big = Buffer.concat([packet(0x30, Buffer.alloc(20000)), packet(0xd0), packet(0x30, Buffer.alloc(130))]);
  for (let i = 0; i < big.length; i += 777) feed(big.subarray(i, i + 777));
  for (const b of packet(0x30, Buffer.alloc(200))) feed(Buffer.from([b]));
  assert.deepEqual(seen, [[3, 20000], [13, 0], [3, 130], [3, 200]]);
  assert.throws(() => parser(() => {})(Buffer.from([0x30, 255, 255, 255, 255, 1])), /invalid/);
});

test('merge: partial reports of P1/A1, trays by id, an emptied tray', () => {
  let s = merge(null, FULL);
  s = merge(s, { msg: 1, mc_percent: 41, ams: { ams: [{ id: '0', tray: [{ id: '1', remain: 5 }] }] } });
  assert.equal(s.mc_percent, 41);
  assert.equal(s.gcode_state, 'RUNNING');
  assert.equal(s.ams.ams[0].tray.length, 4);
  assert.equal(s.ams.ams[0].tray[1].tray_type, 'PETG');
  s = merge(s, { ams: { ams: [{ id: '0', tray: [{ id: '0', state: 10 }] }] } });
  assert.equal(s.ams.ams[0].tray[0].tray_type, undefined);
  s = merge(s, { hms: [{ attr: 1, code: 2 }] });
  assert.deepEqual(merge(s, { hms: [] }).hms, []);
  assert.equal(FULL.mc_percent, 40, 'input untouched');
});

test('shape: a running print', () => {
  const d = shape(FULL, { endAt: Date.UTC(2026, 11, 27, 18, 0) });
  assert.equal(d.state, 'printing');
  assert.equal(d.title, 'Vase');
  assert.deepEqual([d.percent, d.remainingMin, d.endAt, d.layer], [40, 90, '2026-12-27T18:00:00.000Z', { now: 12, total: 100 }]);
  assert.deepEqual(d.temps, { nozzles: [{ now: 220, target: 220 }], bed: { now: 55, target: 55 }, chamber: null });
  assert.deepEqual(d.filament.units[0].trays, [
    { color: '#000000', type: 'PLA', remain: 80, active: false }, { color: '#f95959', type: 'PETG', remain: null, active: true }, null, null]);
  assert.equal(d.filament.external, null);
});

test('shape: faults, cancelled, idle, two nozzles', () => {
  const f = shape({ ...FULL, gcode_state: 'PAUSE', stg_cur: 6, hms: [{ attr: 0x03000100, code: 0x00010007 }, { attr: 1, code: 0x00040001 }] });
  assert.deepEqual([f.state, f.stage, f.faults], ['paused', 'runout', ['0300-0100-0001-0007']], 'information only is left out');
  const c = shape({ ...FULL, gcode_state: 'FAILED', print_error: 50348044 });
  assert.deepEqual([c.state, c.faults, c.percent], ['cancelled', [], null]);
  assert.equal(shape({ ...FULL, gcode_state: 'FAILED', print_error: 0x0300800a }).faults[0], '0300-800A');
  const i = shape({ gcode_state: 'IDLE', subtask_name: 'old' });
  assert.deepEqual([i.state, i.title, i.percent, i.temps], ['idle', '', null, { nozzles: [], bed: null, chamber: null }]);
  const h = shape({ ...FULL, nozzle_temper: 1, device: { extruder: { state: 0x12, info: [{ id: 0, temp: (220 << 16) | 219, snow: 0 }, { id: 1, temp: 30, snow: 1 }] }, ctc: { info: { temp: 45 } } } });
  assert.deepEqual(h.temps.nozzles, [{ now: 30, target: 0 }, { now: 219, target: 220 }]);
  assert.equal(h.temps.chamber, 45);
  assert.equal(h.filament.units[0].trays[1].active, true);
});

test('certificates: Bambu Lab only, bound to the serial number', () => {
  for (const pem of CA) {
    const x = new X509Certificate(pem);
    assert.match(x.subject, /O=("?)BBL Technologies/);
    assert.equal(x.ca, true);
  }
  assert.equal(checkIdentity(SERIAL, { subject: { CN: SERIAL } }), undefined);
  assert.ok(checkIdentity(SERIAL, { subject: { CN: 'other' } }) instanceof Error);
});

// A printer: answers "pushall" with a complete report, then sends what the test wants.
async function printer(code) {
  const state = { sockets: [], requests: [], logins: 0 };
  const srv = net.createServer((sock) => {
    state.sockets.push(sock);
    sock.on('error', () => {});
    const feed = parser(({ type, body }) => {
      if (type === 1) {
        state.logins++;
        const ok = body.includes(Buffer.from('bblp')) && body.includes(Buffer.from(code));
        sock.write(packet(0x20, Buffer.from([0, ok ? 0 : 5])));
      } else if (type === 8) sock.write(packet(0x90, Buffer.from([body[0], body[1], 0])));
      else if (type === 3) {
        state.requests.push(body.toString());
        state.send(FULL);
      }
    });
    sock.on('data', feed);
  });
  state.send = (print) => {
    const topic = Buffer.from(`device/${SERIAL}/report`);
    state.sockets.at(-1).write(packet(0x30, Buffer.from([0, topic.length]), topic, Buffer.from(JSON.stringify({ print }))));
  };
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  setOptions({ connect: () => net.connect(srv.address().port, '127.0.0.1'), readyEvent: 'connect', firstWait: 2000 });
  state.close = () => { stopAll(); for (const s of state.sockets) s.destroy(); srv.close(); };
  return state;
}
const settings = (...printers) => ({ ...applyDefaults(schema.fields, {}), printers: printers.map((p) => ({ enabled: true, name: 'P1S', host: '192.168.1.50', serial: SERIAL, code: 'geheim12', ...p })) });

test('provider: one connection, changes arrive, secrets stay on the server', async () => {
  const p = await printer('geheim12');
  try {
    const d = await provider(settings({}));
    assert.equal(d.printers[0].percent, 40);
    assert.ok(Math.abs(Date.parse(d.printers[0].endAt) - Date.now() - 90 * 60000) <= 31000);
    assert.equal(CONDITIONS.bambulab.test(d, new Date()), true);
    assert.equal(/geheim12|192\.168|01P00A/.test(JSON.stringify(d)), false);
    p.send({ command: 'push_status', msg: 1, gcode_state: 'FINISH', mc_percent: 100, mc_remaining_time: 0 });
    p.send({ command: 'gcode_line', gcode_state: 'IDLE' }); // answer to another app's command
    await new Promise((r) => setTimeout(r, 50));
    const e = await provider(settings({}));
    assert.equal(e.printers[0].state, 'finished');
    assert.equal(CONDITIONS.bambulab.test(e, new Date()), true, 'just finished');
    assert.equal(CONDITIONS.bambulab.test(e, new Date(Date.now() + 40 * 60000)), false);
    assert.equal(p.logins, 1);
    assert.equal(p.requests.length, 1, 'the complete report is asked for only once');
    assert.match(p.requests[0], new RegExp(`device/${SERIAL}/request`));
  } finally {
    p.close();
  }
});

test('provider: wrong code, switched off, invalid serial, not set up', async () => {
  const p = await printer('geheim12');
  try {
    await assert.rejects(provider(settings({ code: 'falsch' })), /refuses the access code/);
    const d = await provider(settings({}, { name: 'B', serial: 'a/#' }));
    assert.deepEqual([d.printers[0].state, d.printers[1].error], ['printing', 'Invalid serial number']);
  } finally {
    p.close();
  }
  setOptions({ connect: () => net.connect(1, '127.0.0.1') });
  assert.deepEqual(await provider(settings({})), { printers: [{ name: 'P1S', state: 'offline', error: null }] });
  stopAll();
  assert.deepEqual(await provider(settings()), { needsSetup: true });
  assert.deepEqual(await provider(settings({ code: '' })), { needsSetup: true });
});

test('address, serial number and access code never reach the mirror', () => {
  const mod = { ...defaultModule('bambulab'), id: 'b' };
  mod.settings.printers = settings({}).printers;
  const cfg = publicConfig(normalizeConfig({ ...defaultConfig('de-DE'), modules: [mod] }));
  assert.equal(/geheim12|192\.168|01P00A/.test(JSON.stringify(cfg)), false);
});

test('all strings have German translations', () => {
  const ids = [schema.label, schema.description, schema.defaultTitle, CONDITIONS.bambulab.label];
  for (const f of [...schema.fields, ...schema.fields[0].fields]) ids.push(f.label, ...(f.help ? [f.help] : []), ...(f.itemLabel ? [f.itemLabel] : []));
  const src = readFileSync(new URL('../public/mirror/modules/bambulab.js', import.meta.url), 'utf8');
  for (const m of src.matchAll(/\bt\('([^']+)'/g)) ids.push(m[1]);
  for (const block of src.matchAll(/const STA(?:TE|GE) = \{([\s\S]*?)\};/g)) for (const m of block[1].matchAll(/: '([^']+)'/g)) ids.push(m[1]);
  const prov = readFileSync(new URL('../src/providers/bambulab.js', import.meta.url), 'utf8');
  for (const m of prov.matchAll(/(?:return|settle\(|error:) '((?:[^'\\]|\\.)+)'/g)) ids.push(m[1].replace(/\\'/g, "'"));
  assert.ok(ids.includes("The printer's certificate could not be verified"));
  for (const id of ids) assert.ok(de[id], `missing German: ${id}`);
});
