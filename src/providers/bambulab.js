// Bambu Lab printers, read directly in the home network: the printer's own MQTT server
// (TLS, port 8883, user "bblp", password = access code) reports on device/<serial>/report.
// Read only – works with the Bambu cloud switched on, too; only controlling a printer needs
// its developer mode. One connection per printer, opened with the first request and closed
// again when no mirror has asked for a while.
//   X1/H2 … send the full status every time, P1/A1 only what changed → merged here.
import tls from 'node:tls';
import { randomBytes } from 'node:crypto';
import { MqttClient } from '../mqtt.js';
import CA from './bambulab-ca.js';

const OPTS = { firstWait: 7000, minDelay: 5000, maxDelay: 60000, refusedDelay: 5 * 60000, idle: 10 * 60000, grace: 90000, silent: 20000, connect: tlsConnect, readyEvent: 'secureConnect' };
export const setOptions = (o) => Object.assign(OPTS, o); // tests

const conns = new Map(); // host|serial|code|insecure → Printer

// The certificate is issued for the serial number, not for an address.
export function checkIdentity(serial, cert) {
  return cert?.subject?.CN === serial ? undefined : Object.assign(new Error('serial'), { code: 'BAMBU_SERIAL' });
}

function tlsConnect({ host, serial, insecure }) {
  return tls.connect({
    host,
    port: 8883,
    servername: serial,
    ca: CA,
    allowPartialTrustChain: true,
    checkServerIdentity: (_, cert) => checkIdentity(serial, cert),
    rejectUnauthorized: !insecure,
    maxVersion: 'TLSv1.2', // some firmware (P2S) never answers a TLS 1.3 hello
  });
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

// Partial report into the known state. Lists of things with an id (AMS units, trays,
// nozzles) are merged by id, all others replaced.
export function merge(old, next) {
  if (Array.isArray(next)) {
    if (!Array.isArray(old) || !next.length || !next.every((x) => isObj(x) && x.id !== undefined)) return next;
    const out = [...old];
    for (const x of next) {
      const i = out.findIndex((o) => String(o?.id) === String(x.id));
      // a tray that is only an id (and a state other than 11 = loaded) has been emptied
      const emptied = Object.keys(x).every((k) => k === 'id' || k === 'state') && x.state !== 11;
      if (i < 0) out.push(x);
      else out[i] = emptied ? x : merge(out[i], x);
    }
    return out;
  }
  if (!isObj(next)) return next;
  const out = isObj(old) ? { ...old } : {};
  for (const [k, v] of Object.entries(next)) if (k !== '__proto__') out[k] = merge(out[k], v);
  return out;
}

const message = (err) => {
  if (err?.refused === 4 || err?.refused === 5) return 'The printer refuses the access code';
  if (err?.code === 'BAMBU_SERIAL') return 'The serial number does not belong to this printer';
  if (/CERT|SELF_SIGNED|ISSUER|SIGNATURE/.test(err?.code || '')) return 'The printer\'s certificate could not be verified';
  return null; // not reachable: switched off
};

class Printer {
  constructor(target) {
    this.target = target;
    this.raw = null;
    this.error = null;
    this.attempt = 0;
    this.lostAt = null;
    this.endAt = null;
    this.finishedAt = null;
    this.waiters = new Set();
    this.settled = false; // a first answer (state or failure) exists
    this.connect();
  }

  connect() {
    this.timer = null;
    const { host, serial, code } = this.target;
    const c = new MqttClient(OPTS.connect(this.target), { username: 'bblp', password: code, clientId: `mirror-${randomBytes(4).toString('hex')}`, readyEvent: OPTS.readyEvent });
    this.client = c;
    c.on('connect', () => {
      c.subscribe(`device/${serial}/report`);
      c.publish(`device/${serial}/request`, JSON.stringify({ pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 } }));
      this.silence = setTimeout(() => this.settle('The printer sends no data – please check the serial number'), OPTS.silent);
      this.silence.unref?.();
    });
    c.on('message', (topic, payload) => {
      let print;
      try {
        print = JSON.parse(payload.toString('utf8')).print;
      } catch {
        return;
      }
      // answers to commands of other apps come on the same topic
      if (isObj(print) && (print.command === undefined || print.command === 'push_status')) this.report(print);
    });
    c.on('close', (err) => {
      if (this.client !== c) return;
      clearTimeout(this.silence);
      this.client = null;
      this.lostAt ??= Date.now();
      const problem = message(err);
      this.settle(problem);
      const delay = problem ? OPTS.refusedDelay : Math.min(OPTS.maxDelay, OPTS.minDelay * 2 ** this.attempt++);
      if (problem) console.warn(`[bambulab] ${host}: ${problem}`);
      this.timer = setTimeout(() => this.connect(), delay);
      this.timer.unref?.();
    });
  }

  report(print, now = Date.now()) {
    const before = this.raw?.gcode_state;
    // msg 0 = the complete status of a P1/A1
    this.raw = print.msg === 0 ? merge(null, print) : merge(this.raw, print);
    // a first partial report before the complete one says too little
    if (this.raw.gcode_state === undefined) return;
    clearTimeout(this.silence);
    this.attempt = 0;
    this.lostAt = null;
    const state = this.raw.gcode_state;
    const left = Number(this.raw.mc_remaining_time);
    if (print.mc_remaining_time !== undefined && (left !== this.left || !this.endAt)) {
      this.left = left;
      this.endAt = left > 0 ? Math.round((now + left * 60000) / 60000) * 60000 : null;
    }
    if (before && before !== state) this.finishedAt = state === 'FINISH' || state === 'FAILED' ? now : null;
    this.settle(null);
  }

  settle(error) {
    this.error = error;
    this.settled = true;
    for (const done of this.waiters) done();
    this.waiters.clear();
  }

  first() {
    if (this.settled) return null;
    return new Promise((resolve) => {
      const timer = setTimeout(resolve, OPTS.firstWait);
      this.waiters.add(() => { clearTimeout(timer); resolve(); });
    });
  }

  // Somebody looks at it: keep the connection for another while.
  touch() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stop(), OPTS.idle);
    this.idleTimer.unref?.();
  }

  stop() {
    for (const [k, p] of conns) if (p === this) conns.delete(k);
    clearTimeout(this.timer);
    clearTimeout(this.idleTimer);
    clearTimeout(this.silence);
    const c = this.client;
    this.client = null;
    c?.close();
    this.settle(this.error);
  }

  // The last status also through a short interruption (Wi-Fi), after that "offline".
  current() {
    return this.raw?.gcode_state !== undefined && (this.lostAt === null || Date.now() - this.lostAt < OPTS.grace) ? this.raw : null;
  }
}

export function stopAll() {
  for (const p of [...conns.values()]) p.stop();
}

// ---- What the mirror shows ---------------------------------------------------------------
const STATES = { RUNNING: 'printing', PREPARE: 'preparing', SLICING: 'preparing', INIT: 'preparing', PAUSE: 'paused', FINISH: 'finished', FAILED: 'failed', IDLE: 'idle' };
const SPEEDS = { 1: 'silent', 2: 'standard', 3: 'sport', 4: 'ludicrous' };
// stg_cur → what the printer does before or between the layers
const STAGES = {
  1: 'leveling', 2: 'heating_bed', 3: 'vibration', 4: 'filament', 7: 'heating_nozzle', 8: 'calibrating', 9: 'scanning', 10: 'inspecting', 11: 'scanning', 12: 'calibrating', 13: 'homing', 14: 'cleaning',
  18: 'calibrating', 19: 'calibrating', 22: 'filament', 24: 'filament', 25: 'calibrating', 29: 'cooling', 39: 'calibrating', 40: 'leveling', 47: 'leveling', 48: 'leveling', 49: 'heating_chamber', 50: 'cooling', 51: 'calibrating', 54: 'heating_bed', 64: 'heating_nozzle', 69: 'cooling',
  6: 'runout', 16: 'paused_user', 17: 'cover', 30: 'paused_user', 34: 'first_layer', 35: 'clog',
};
const CANCELLED = 0x0300400c; // print_error after stopping a print by hand – not a fault

const num = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const deg = (v) => (num(v) === null ? null : Math.round(num(v)));
const hex = (n) => (num(n) >>> 0).toString(16).toUpperCase().padStart(8, '0').replace(/(.{4})(.{4})/, '$1-$2');
const packed = (v) => (num(v) === null ? null : { now: num(v) & 0xffff, target: (num(v) >>> 16) & 0xffff }); // two temperatures in one number
const bit = (bits, i) => bits === undefined || !/^[0-9a-f]+$/i.test(String(bits)) || ((BigInt(`0x${bits}`) >> BigInt(i)) & 1n) === 1n;

function temperatures(p) {
  const info = p.device?.extruder?.info;
  const nozzles = Array.isArray(info) && info.some((x) => x?.temp !== undefined)
    ? [...info].sort((a, b) => b.id - a.id).map((x) => packed(x?.temp)).filter(Boolean) // left (1), right (0)
    : deg(p.nozzle_temper) === null ? [] : [{ now: deg(p.nozzle_temper), target: deg(p.nozzle_target_temper) ?? 0 }];
  const bed = deg(p.bed_temper) !== null ? { now: deg(p.bed_temper), target: deg(p.bed_target_temper) ?? 0 } : packed(p.device?.bed?.info?.temp);
  // P1/A1 have no chamber sensor and report a constant 5
  const ctc = packed(p.device?.ctc?.info?.temp);
  const chamber = ctc ? ctc.now : deg(p.chamber_temper);
  return { nozzles, bed, chamber: chamber !== null && chamber > 5 ? chamber : null };
}

function activeSlot(p) {
  const info = p.device?.extruder?.info;
  if (Array.isArray(info) && info.some((x) => x?.snow !== undefined)) {
    // the nozzle in use: bits 4–7 of the extruder state
    const x = info.find((e) => Number(e?.id) === ((num(p.device.extruder.state) ?? 0) >> 4 & 15)) || info[0];
    const snow = num(x?.snow);
    // 255 and 65535: nothing loaded
    return snow === null || snow === 0xff || snow === 0xffff ? null : { unit: snow >> 8, tray: snow & 0xff };
  }
  const now = num(p.ams?.tray_now);
  if (now === null || now === 255) return null;
  if (now === 254) return { unit: 255, tray: 0 };
  return now >= 80 ? { unit: now, tray: 0 } : { unit: now >> 2, tray: now & 3 };
}

const spool = (t, active) => ({
  color: /^[0-9A-F]{8}$/i.test(t.tray_color || '') && !/00$/.test(t.tray_color) ? `#${t.tray_color.slice(0, 6).toLowerCase()}` : null,
  type: String(t.tray_type || ''),
  remain: num(t.remain) !== null && num(t.remain) >= 0 && /[1-9a-f]/i.test(t.tag_uid || '') ? num(t.remain) : null, // only known for spools with a tag
  active,
});

function filament(p) {
  const act = activeSlot(p);
  const units = (Array.isArray(p.ams?.ams) ? p.ams.ams : [])
    .filter((u) => Number(u.id) >= 128 || bit(p.ams.ams_exist_bits, Number(u.id)))
    .map((u) => {
      const id = Number(u.id);
      return {
        humidity: num(u.humidity_raw),
        trays: (Array.isArray(u.tray) ? u.tray : []).map((t) =>
          (t.tray_type && (id >= 128 || bit(p.ams.tray_exist_bits, id * 4 + Number(t.id))) ? spool(t, act?.unit === id && act.tray === Number(t.id)) : null)),
      };
    });
  const ext = p.vt_tray || (Array.isArray(p.vir_slot) ? p.vir_slot[0] : null);
  const external = ext?.tray_type && (!units.length || act?.unit >= 254) ? spool(ext, act?.unit >= 254) : null;
  return { units, external };
}

export function shape(p, extra = {}) {
  let state = STATES[p.gcode_state] || 'idle';
  const active = ['printing', 'preparing', 'paused'].includes(state);
  const job = active || state === 'finished' || state === 'failed';
  const error = num(p.print_error);
  if (state === 'failed' && error === CANCELLED) state = 'cancelled';
  const hms = (Array.isArray(p.hms) ? p.hms : [])
    .filter((h) => { const level = num(h?.code) >>> 16; return level >= 1 && level <= 3; }) // 4 = information
    .map((h) => `${hex(h.attr)}-${hex(h.code)}`);
  const layers = num(p.total_layer_num);
  return {
    state,
    stage: active ? STAGES[num(p.stg_cur)] || null : null,
    title: job ? String(p.subtask_name || p.gcode_file || '').split('/').pop().replace(/(\.gcode)?\.3mf$|\.gcode$/i, '') : '',
    percent: active ? Math.min(100, Math.max(0, num(p.mc_percent) ?? 0)) : state === 'finished' ? 100 : null,
    remainingMin: active && num(p.mc_remaining_time) > 0 ? num(p.mc_remaining_time) : null,
    endAt: active && extra.endAt ? new Date(extra.endAt).toISOString() : null,
    finishedAt: extra.finishedAt ? new Date(extra.finishedAt).toISOString() : null,
    layer: active && layers > 0 ? { now: num(p.layer_num) ?? 0, total: layers } : null,
    speed: active ? SPEEDS[num(p.spd_lvl)] || null : null,
    temps: temperatures(p),
    filament: filament(p),
    faults: [...(error && error !== CANCELLED ? [hex(error)] : []), ...hms],
  };
}

function targetOf(s) {
  const host = String(s.host || '').trim().replace(/^\w+:\/\//, '').replace(/[/:].*$/, '');
  const serial = String(s.serial || '').trim().toUpperCase();
  const code = String(s.code || '').trim();
  if (!host || !serial || !code) return null;
  // the serial number becomes part of the topic
  if (!/^[A-Z0-9]{8,24}$/.test(serial)) return { error: 'Invalid serial number' };
  return { host, serial, code, insecure: !!s.insecure };
}

export async function provider(settings) {
  const list = (settings.printers || []).filter((p) => p.enabled !== false).map((p) => ({ name: String(p.name || ''), target: targetOf(p) })).filter((x) => x.target);
  if (!list.length) return { needsSetup: true };
  const printers = await Promise.all(list.map(async ({ name, target }) => {
    if (target.error) return { name, state: 'offline', error: target.error };
    const key = JSON.stringify(target);
    if (!conns.has(key)) conns.set(key, new Printer(target));
    const c = conns.get(key);
    c.touch();
    await c.first();
    const raw = c.current();
    if (raw) return { name, ...shape(raw, c), error: null };
    return { name, state: 'offline', error: c.error };
  }));
  // nothing but problems: a real error (visible on the mirror and in the admin's health report)
  if (printers.every((p) => p.error)) throw new Error(printers[0].error);
  return { printers };
}
