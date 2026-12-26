import test from 'node:test';
import assert from 'node:assert/strict';
import { runAssistant, runTool, TOOLS, SYSTEM, costOf } from '../src/assistant.js';
import { defaultConfig, MODULE_TYPES, placementOn } from '../public/shared/modules.js';

const cfg = () => {
  const c = defaultConfig('de-DE');
  c.general.assistantApiKey = 'sk-ant-test';
  return c;
};

// A fake Claude: answers each request with the next scripted response and records requests.
function fakeClient(responses) {
  const requests = [];
  return {
    requests,
    beta: {
      messages: {
        create: async (req) => {
          requests.push(JSON.parse(JSON.stringify(req)));
          const next = responses.shift();
          if (!next) throw new Error('no more scripted responses');
          return next;
        },
      },
    },
  };
}
const toolUse = (id, name, input) => ({ type: 'tool_use', id, name, input });
const usage = { input_tokens: 1000, output_tokens: 200, cache_read_input_tokens: 5000 };

test('tools are well-formed and the system prompt lists every module type', () => {
  for (const t of TOOLS) {
    assert.equal(t.input_schema.type, 'object');
    assert.ok(t.description.length > 10, t.name);
  }
  for (const type of Object.keys(MODULE_TYPES)) assert.ok(SYSTEM.includes(`- ${type}:`), type);
});

test('get_layout hides secret settings', async () => {
  const work = cfg();
  const cal = work.modules.find((m) => m.type === 'calendar');
  cal.settings.calendars = [{ ...cal.settings.calendars?.[0], url: 'https://secret.example/ical?token=abc', name: 'Privat' }];
  const { result } = await runTool('get_layout', {}, work);
  const shown = JSON.stringify(result);
  assert.ok(!shown.includes('secret.example'));
  assert.ok(!shown.includes('sk-ant-test'));
  assert.ok(result.pages.length >= 1 && result.modules.length >= 1);
});

test('add_page / add_module / update_module / remove_module change the working copy', async () => {
  const work = cfg();
  const { result: page } = await runTool('add_page', { name: 'Morgens', duration: 60 }, work);
  const { result: mod, change } = await runTool('add_module', { type: 'weather', region: 'top_right', pages: [page.id], width: 'half', height: 'fill', settings: { layout: 'compact', nope: 1 } }, work);
  assert.equal(change.kind, 'add');
  assert.deepEqual(mod.ignoredSettings, ['nope (unknown)']);
  const m = work.modules.find((x) => x.id === mod.id);
  assert.equal(m.region, 'top_right');
  assert.deepEqual(m.pages, [page.id]);
  assert.equal(m.width, 'half');
  assert.equal(m.height, 'fill');
  assert.equal(m.settings.layout, 'compact');
  await runTool('update_module', { id: mod.id, settings: { forecastDays: 3 }, region: 'middle_center' }, work);
  assert.equal(m.settings.forecastDays, 3);
  assert.equal(m.settings.layout, 'compact', 'other settings stay');
  assert.equal(m.region, 'middle_center');
  await runTool('remove_module', { id: mod.id }, work);
  assert.ok(!work.modules.some((x) => x.id === mod.id));
});

test('invalid input is refused, secret settings cannot be set', async () => {
  const work = cfg();
  await assert.rejects(runTool('add_module', { type: 'nope', region: 'top_left', pages: ['*'] }, work), /unknown module type/);
  await assert.rejects(runTool('add_module', { type: 'clock', region: 'somewhere', pages: ['*'] }, work), /unknown area/);
  await assert.rejects(runTool('add_module', { type: 'clock', region: 'top_left', pages: ['nope'] }, work), /unknown page/);
  const { result } = await runTool('add_module', { type: 'homeassistant', region: 'middle_left', pages: ['*'], settings: { url: 'http://evil', token: 'x' } }, work);
  assert.equal(result.ignoredSettings.length, 2);
  assert.equal(work.modules.at(-1).settings.url, '');
});

test('remove_page keeps the last page and unlinks modules', async () => {
  const work = cfg();
  const first = work.pages[0].id;
  for (const p of work.pages.slice(1)) await runTool('remove_page', { id: p.id }, work);
  await assert.rejects(runTool('remove_page', { id: first }, work), /last page/);
});

test('runAssistant: tool loop, results in one message, config back without general settings', async () => {
  const client = fakeClient([
    { stop_reason: 'tool_use', usage, content: [{ type: 'thinking', thinking: '', signature: 'sig' }, toolUse('t1', 'add_page', { name: 'Abends' }), toolUse('t2', 'get_layout', {})] },
    { stop_reason: 'tool_use', content: [toolUse('t3', 'add_module', { type: 'clock', region: 'middle_center', pages: ['*'] }), toolUse('t4', 'add_module', { type: 'nope', region: 'top_left', pages: ['*'] })] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Ich habe die Seite „Abends“ mit einer Uhr angelegt.' }] },
  ]);
  const steps = [];
  const out = await runAssistant({ config: cfg(), text: 'Eine Abendseite mit Uhr', adminLang: 'de', client, onEvent: (e) => steps.push(e) });
  assert.match(out.reply, /Abends/);
  assert.equal(out.changes.length, 2);
  assert.equal(steps.length, 2);
  assert.ok(out.config.pages.some((p) => p.name === 'Abends'));
  assert.deepEqual(Object.keys(out.config.general).sort(), [...new Set(Object.keys(out.config.general))].sort());
  assert.equal(out.config.general.assistantApiKey, undefined, 'no secrets back');
  assert.ok(out.cost > 0);
  // request 2 carries the assistant turn unchanged (thinking block included) and both results in one user message
  const req2 = client.requests[1];
  const [, assistantTurn, results] = req2.messages;
  assert.equal(assistantTurn.content[0].type, 'thinking');
  assert.deepEqual(results.content.map((r) => r.tool_use_id), ['t1', 't2']);
  // errors go back to Claude as is_error results
  const req3 = client.requests[2];
  const last = req3.messages.at(-1).content;
  assert.equal(last[1].is_error, true);
  // model, effort, caching and the fallback are set
  assert.equal(req2.model, 'claude-opus-5-5');
  assert.equal(req2.output_config.effort, 'medium');
  assert.deepEqual(req2.cache_control, { type: 'ephemeral' });
  assert.equal(req2.fallbacks, 'default');
  // the API key never appears in what Claude sees
  assert.ok(!JSON.stringify(client.requests).includes('sk-ant-test'));
});

test('runAssistant continues a session and reports refusals', async () => {
  const client = fakeClient([
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Welche Haltestelle?' }] },
    { stop_reason: 'refusal', content: [] },
  ]);
  const first = await runAssistant({ config: cfg(), text: 'ÖPNV bitte', client });
  assert.equal(first.config, null);
  const second = await runAssistant({ config: cfg(), sessionId: first.sessionId, text: 'Augustusplatz', client });
  assert.equal(second.sessionId, first.sessionId);
  assert.equal(client.requests[1].messages.length, 3, 'earlier turn is kept');
  assert.match(second.reply, /declined/);
});

test('runAssistant without a key asks for one', async () => {
  const c = cfg();
  c.general.assistantApiKey = '';
  const saved = process.env.ANTHROPIC_API_KEY;
  delete process.env.ANTHROPIC_API_KEY;
  await assert.rejects(runAssistant({ config: c, text: 'hi' }), /API key/);
  if (saved !== undefined) process.env.ANTHROPIC_API_KEY = saved;
});

test('general settings: only allowed, non-secret keys can be changed', async () => {
  const work = cfg();
  const { result: list } = await runTool('get_general_settings', {}, work);
  const keys = list.map((f) => f.key);
  assert.ok(keys.includes('fontScale') && keys.includes('nightMode'));
  for (const k of ['assistantApiKey', 'controlToken', 'shutdownAt', 'rebootAt', 'backupSmbPassword', 'displays']) assert.ok(!keys.includes(k), k);
  const { result, change } = await runTool('update_general_settings', { settings: { fontScale: 1.3, dimEnabled: true, shutdownAt: '22:00', controlToken: 'x', nope: 1 } }, work);
  assert.deepEqual(result.changed.sort(), ['dimEnabled', 'fontScale']);
  assert.equal(result.ignoredSettings.length, 3);
  assert.equal(work.general.fontScale, 1.3);
  assert.equal(work.general.shutdownAt, cfg().general.shutdownAt);
  assert.equal(change.what, 'settings');
  // out of range is clamped by the schema
  await runTool('update_general_settings', { settings: { fontScale: 99 } }, work);
  assert.equal(work.general.fontScale, 3);
});

test('cost: prices per model, cache reads cheaper than input', () => {
  const u = { input_tokens: 1_000_000, output_tokens: 0 };
  assert.equal(costOf('claude-opus-5-5', u), 4);
  assert.equal(costOf('claude-sonnet-5-5', u), 2);
  assert.ok(costOf('claude-opus-5-5', { cache_read_input_tokens: 1_000_000 }) < 1);
  assert.equal(costOf('claude-haiku-5-5', { output_tokens: 1_000_000 }), 0.5);
});

test('duplicate_page copies the page with independent module copies', async () => {
  const work = cfg();
  const src = work.pages[0];
  const own = work.modules.find((m) => !m.pages.includes('*') && m.pages.includes(src.id)) || work.modules[0];
  own.pages = [src.id];
  own.placements = { [src.id]: { region: 'bottom_right', order: 4 } };
  const { result } = await runTool('duplicate_page', { id: src.id, name: 'Wochenende' }, work);
  const copyPage = work.pages.find((p) => p.id === result.id);
  assert.equal(copyPage.name, 'Wochenende');
  assert.equal(work.pages.indexOf(copyPage), 1, 'right after the original');
  const copied = result.modules.find((m) => m.from === own.id);
  const c = work.modules.find((m) => m.id === copied.id);
  assert.deepEqual(c.pages, [copyPage.id]);
  assert.equal(c.region, 'bottom_right', 'position on the original page');
  await runTool('update_module', { id: c.id, title: 'Kopie' }, work);
  assert.notEqual(own.title, 'Kopie', 'the original stays as it was');
});

test('changing a list keeps the secret values of its entries', async () => {
  const work = cfg();
  const { result } = await runTool('add_module', { type: 'calendar', region: 'middle_left', pages: ['*'] }, work);
  const m = work.modules.find((x) => x.id === result.id);
  m.settings.calendars = [{ ...m.settings.calendars[0], name: 'Familie', url: 'https://secret/a.ics', color: '#ff0000' }, { name: 'Arbeit', url: 'https://secret/b.ics', color: '#00ff00' }];
  // Claude sees the list without urls and changes a colour, in a different order
  const { result: layout } = await runTool('get_layout', {}, work);
  const seen = layout.modules.find((x) => x.id === m.id).settings.calendars;
  assert.ok(!JSON.stringify(seen).includes('secret'));
  await runTool('update_module', { id: m.id, settings: { calendars: [{ ...seen[1], color: '#0000ff' }, seen[0]] } }, work);
  const [a, b] = m.settings.calendars;
  assert.equal(a.name, 'Arbeit');
  assert.equal(a.url, 'https://secret/b.ics');
  assert.equal(a.color, '#0000ff');
  assert.equal(b.url, 'https://secret/a.ics');
});

test('changing a list: a new entry never gets the secret of another one, equal names keep theirs', async () => {
  const work = cfg();
  const cam = work.modules.find((m) => m.type === 'camera');
  const set = async (streams) => {
    await runTool('update_module', { id: cam.id, settings: { streams } }, work);
    return cam.settings.streams.map((s) => s.url);
  };
  cam.settings.streams = [{ name: 'Door', url: 'rtsp://door', enabled: true }];
  assert.deepEqual(await set([{ name: 'Garden' }, { name: 'Door' }]), ['', 'rtsp://door']);
  cam.settings.streams = [{ name: 'Cam', url: 'rtsp://1', enabled: true }, { name: 'Cam', url: 'rtsp://2', enabled: true }];
  assert.deepEqual(await set([{ name: 'Cam' }, { name: 'Cam', enabled: false }]), ['rtsp://1', 'rtsp://2']);
  assert.deepEqual(await set([{ name: 'Cam' }, { name: 'Renamed' }]), ['rtsp://1', 'rtsp://2']);
});

test('size and order also apply where the module has its own place on a page', async () => {
  const work = cfg();
  const m = work.modules[0];
  const page = work.pages[0].id;
  m.placements = { [page]: { region: 'middle_left', order: 0, width: 'full', height: 'auto' } };
  await runTool('update_module', { id: m.id, height: 'fill', width: 'half', order: 3 }, work);
  assert.deepEqual(placementOn(m, page), { region: 'middle_left', order: 3, width: 'half', height: 'fill' });
});

test('duplicate_page: modules on every page keep their place on the copy', async () => {
  const work = cfg();
  const src = work.pages[0].id;
  const clock = work.modules.find((m) => m.pages.includes('*'));
  clock.placements = { [src]: { region: 'bottom_bar', order: 2, width: 'half', height: 'auto' } };
  const { result } = await runTool('duplicate_page', { id: src, name: 'Copy' }, work);
  assert.deepEqual(placementOn(clock, result.id), placementOn(clock, src));
});

test('an unknown time zone is reported back', async () => {
  const work = cfg();
  const { result } = await runTool('update_general_settings', { settings: { timezone: 'Mars/Base' } }, work);
  assert.match(result.ignoredSettings[0], /time zone/);
  assert.equal(work.general.timezone, 'Europe/Berlin');
});

// Every tool call must be answered in the very next message, or the API refuses the whole session.
function assertValidSession(messages) {
  messages.forEach((m, i) => {
    assert.ok(m.content.length, 'no empty message');
    const ids = m.role === 'assistant' ? m.content.filter((b) => b.type === 'tool_use').map((b) => b.id) : [];
    if (ids.length) assert.deepEqual(messages[i + 1].content.map((b) => b.tool_use_id), ids);
  });
}
const done = { stop_reason: 'end_turn', content: [{ type: 'text', text: 'ok' }] };

test('the session stays valid after a cut-off answer, a refusal and too many steps', async () => {
  const steps = Array.from({ length: 30 }, (_, i) => ({ stop_reason: 'tool_use', content: [toolUse(`s${i}`, 'get_layout', {})] }));
  for (const first of [
    [{ stop_reason: 'max_tokens', content: [{ type: 'text', text: 'Hm' }, toolUse('a', 'add_page', { name: 'x' }), toolUse('b', 'add_module', {})] }],
    [{ stop_reason: 'refusal', content: [] }],
    steps,
  ]) {
    const client = fakeClient([...first, done]);
    const a = await runAssistant({ config: cfg(), text: 'one', client });
    assert.equal(a.config, null, 'cut-off calls are not run');
    const b = await runAssistant({ config: cfg(), sessionId: a.sessionId, text: 'two', client });
    assert.equal(b.reply, 'ok');
    assertValidSession(client.requests.at(-1).messages);
  }
});
