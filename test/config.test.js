import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mm-config-'));
process.env.DATA_DIR = dir;
process.env.TZ = 'America/New_York';
const { loadConfig, saveConfig, getConfig, listHistory } = await import('../src/config.js');
const { defaultConfig, normalizeConfig, publicConfig } = await import('../public/shared/modules.js');
after(() => fs.rm(dir, { recursive: true, force: true }));

test('a new configuration takes the time zone from TZ, an existing one keeps its own', async () => {
  assert.equal((await loadConfig()).general.timezone, 'America/New_York');
  const c = structuredClone(getConfig());
  c.general.timezone = 'Europe/London';
  await saveConfig(c);
  assert.equal((await loadConfig()).general.timezone, 'Europe/London');
});

test('an unknown time zone never gets into the configuration', () => {
  for (const timezone of ['Europe/Berln', '', 5]) assert.equal(normalizeConfig({ general: { timezone } }).general.timezone, 'Europe/Berlin');
  assert.equal(normalizeConfig({ general: { timezone: ' Asia/Tokyo ' } }).general.timezone, 'Asia/Tokyo');
});

test('saves at the same moment run one after another', async () => {
  const before = (await listHistory()).length;
  const base = structuredClone(getConfig());
  const out = await Promise.all([1, 2, 3, 4, 5].map((n) => saveConfig({ ...base, general: { ...base.general, name: `Mirror ${n}` } })));
  assert.deepEqual(out.map((c) => c.general.name), [1, 2, 3, 4, 5].map((n) => `Mirror ${n}`));
  assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'config.json'), 'utf8')).general.name, 'Mirror 5');
  assert.equal(getConfig().general.name, 'Mirror 5');
  assert.ok((await listHistory()).length > before);
});

test('a failed save does not block the next one', async () => {
  const name = path.join(dir, 'config.json.tmp');
  await fs.mkdir(name); // writing the temporary file fails
  await assert.rejects(saveConfig(getConfig()));
  await fs.rmdir(name);
  await saveConfig(getConfig());
});

test('page mirrors: URL names as stored, unknown mirrors do not hide the page', () => {
  const c = defaultConfig('de-DE');
  c.general.displays = [{ name: 'Bad', id: 'Bad Oben' }, { name: 'Flur', id: '' }];
  c.pages[0].displays = ['Bad Oben', 'bad-oben', 'flur'];
  c.pages[1].displays = ['gone'];
  const n = normalizeConfig(c);
  assert.deepEqual(n.general.displays.map((d) => d.id), ['bad-oben', 'flur']);
  assert.deepEqual(n.pages[0].displays, ['bad-oben', 'flur']);
  assert.deepEqual(n.pages[1].displays, []);
});

test('backup addresses and user names stay off the public configuration, but are saved', () => {
  const c = defaultConfig();
  const secret = { backupWebdavUrl: 'https://cloud/files/anna', backupWebdavUser: 'anna', backupSmbUser: 'nas' };
  Object.assign(c.general, secret);
  const n = normalizeConfig(c);
  for (const [k, v] of Object.entries(secret)) {
    assert.equal(n.general[k], v);
    assert.ok(!(k in publicConfig(n).general), k);
  }
});

test('waste service: remembers which arguments came with the service', () => {
  const c = defaultConfig();
  c.modules.find((m) => m.type === 'waste').settings.service = { source: 'abc_de', title: 'ABC', args: { key: 'x', street: 'y' }, labels: {}, presets: ['key'] };
  assert.deepEqual(normalizeConfig(c).modules.find((m) => m.type === 'waste').settings.service.presets, ['key']);
});
