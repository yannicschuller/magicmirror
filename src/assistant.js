// AI assistant in the admin: sets up pages and modules from a description ("a morning page
// with weather, my tram stop and the calendar"). Claude (Messages API, own API key from the
// general settings) works with tools on a copy of the configuration the admin sends; the
// result goes back to the admin as unsaved changes – nothing is saved or shown on the mirror
// until the user saves. Secret settings (keys, tokens, private URLs) never leave the server.
import { GENERAL_FIELDS, MODULE_TYPES, REGIONS, applyDefaults, normalizeConfig, placementOn, publicConfig, uid, validTimezone } from '../public/shared/modules.js';
import { translator, langOf, LANGUAGES } from '../public/shared/i18n.js';
import { searchStops } from './providers/transit.js';
import { searchPlaces } from './providers/route.js';

// Loaded with the first request: the SDK takes about 20 MB of memory and most of the time
// nobody talks to the assistant.
let Anthropic = null;

const MAX_STEPS = 30; // tool rounds per request
const SESSION_TTL = 2 * 3600 * 1000;
const MAX_SESSIONS = 20;
const sessions = new Map(); // id → { messages, at }

const clone = (v) => JSON.parse(JSON.stringify(v));

// General settings the assistant may change: name, place and language, appearance, page
// rotation and night mode. Not: system (shutdown/reboot times), sensors, notifications,
// backups, the list of mirrors, the assistant itself – and never a secret.
const GENERAL_GROUPS_ALLOWED = new Set(['basics', 'look', 'pages', 'night']);
export const GENERAL_ALLOWED = GENERAL_FIELDS.filter((f) => GENERAL_GROUPS_ALLOWED.has(f.group) && !f.secret && f.type !== 'list');

// USD per million tokens (input, output, cache read). Cache writes cost 1.25 × input.
const PRICES = {
  'claude-opus-5-5': [4, 20, 0.2],
  'claude-sonnet-5-5': [2, 10, 0.1],
  'claude-haiku-5-5': [0.1, 0.5, 0.01],
};
export function costOf(model, u) {
  const [inp, out, read] = PRICES[model] || PRICES['claude-opus-5-5'];
  return ((u.input_tokens || 0) * inp + (u.cache_creation_input_tokens || 0) * inp * 1.25 + (u.cache_read_input_tokens || 0) * read + (u.output_tokens || 0) * out) / 1e6;
}
const REGION_IDS = REGIONS.map((r) => r.id);

// ---- what Claude knows about the mirror (stable → prompt cache) ------------------------------

function catalog() {
  return Object.entries(MODULE_TYPES)
    .map(([type, t]) => `- ${type}: ${t.label} – ${t.description || ''} (default area ${t.defaultRegion})`)
    .join('\n');
}

export const SYSTEM = `You help set up a smart mirror (a screen behind a two-way mirror, usually a Raspberry Pi in portrait orientation) through its admin panel. You change its pages and modules and some general settings (name, place, language, appearance, page rotation, night mode) with the tools; the user then checks your changes and saves them.

How the mirror works:
- Pages rotate: each page is shown for "duration" seconds, then the next enabled one. A module appears on the pages listed in its "pages" (["*"] = every page).
- The screen has areas: top_bar and bottom_bar (full width), top/middle/bottom × left/center/right, and fullscreen (background, e.g. a camera). Modules in the same area stack in "order".
- width "half": two half-width modules sit side by side in one area. height "fill": the module takes the free height of its column (good for calendars, lists, maps).
- Side columns are narrow (about a third of the width): big tables or maps fit better in the center, a bar or with "fill".

Module types:
${catalog()}

How to work:
- Start with get_layout to see what is there. Call get_module_schema before setting a module's settings, and get_general_settings before changing general settings; use only keys and values from them.
- To build a page like an existing one ("like the morning page, but …"), duplicate it with duplicate_page and change the copy. Its modules are independent copies, so changing them does not touch the original page.
- Change only what the request asks for. Keep existing pages and modules unless the user wants them removed; to change a module, update it instead of removing and re-adding it.
- Make sensible choices yourself (areas, order, which page, a few useful settings) instead of asking; ask a question only when you cannot go on without the answer.
- Places and transit stops: look them up with find_place and search_transit_stops rather than guessing coordinates or stop ids.
- Never invent credentials, API keys, tokens or private URLs (iCal links, Home Assistant address, cameras). Leave those empty and tell the user which settings they have to fill in themselves in the "Modules" tab.
- Finish with a short summary in the user's language: what you changed, where, and what the user still has to fill in. Plain sentences or a short list, no tables, no code.`;

// ---- tools -----------------------------------------------------------------------------------

const str = (description) => ({ type: 'string', description });
const placement = {
  region: { type: 'string', enum: REGION_IDS, description: 'Area of the screen' },
  pages: { type: 'array', items: { type: 'string' }, description: 'Page ids the module shows on, or ["*"] for every page' },
  title: str('Heading above the module; empty string = no heading'),
  width: { type: 'string', enum: ['full', 'half'] },
  height: { type: 'string', enum: ['auto', 'fill'] },
  order: { type: 'number', description: 'Position within its area (lower = higher up)' },
};

export const TOOLS = [
  { name: 'get_layout', description: 'The current pages and modules (without secret settings). Call this first.', input_schema: { type: 'object', properties: {} } },
  { name: 'get_module_schema', description: 'The settings of a module type: keys, types, allowed values, defaults and when a setting applies (showIf).', input_schema: { type: 'object', properties: { type: str('Module type, e.g. "weather"') }, required: ['type'] } },
  { name: 'add_page', description: 'Add a page. Returns its id.', input_schema: { type: 'object', properties: { name: str('Page name'), duration: { type: 'number', description: 'Seconds the page is shown (5–3600)' } }, required: ['name'] } },
  { name: 'update_page', description: 'Rename a page, change how long it is shown or switch it on/off.', input_schema: { type: 'object', properties: { id: str('Page id'), name: str('New name'), duration: { type: 'number' }, enabled: { type: 'boolean' } }, required: ['id'] } },
  { name: 'duplicate_page', description: 'Copy a page with all modules that are placed on it (modules shown on every page appear on the copy anyway). The copied modules are independent: changing them leaves the original page as it is. Returns the new page id and the ids of the copied modules.', input_schema: { type: 'object', properties: { id: str('Id of the page to copy'), name: str('Name of the new page') }, required: ['id', 'name'] } },
  { name: 'remove_page', description: 'Remove a page. Modules only on this page are kept but no longer shown.', input_schema: { type: 'object', properties: { id: str('Page id') }, required: ['id'] } },
  { name: 'add_module', description: 'Add a module. Returns its id. Settings not given keep their defaults.', input_schema: { type: 'object', properties: { type: str('Module type'), ...placement, settings: { type: 'object', description: 'Settings by key (see get_module_schema)' } }, required: ['type', 'region', 'pages'] } },
  { name: 'update_module', description: 'Change a module: its placement, title, whether it is on, or some of its settings (other settings stay).', input_schema: { type: 'object', properties: { id: str('Module id'), ...placement, enabled: { type: 'boolean' }, settings: { type: 'object', description: 'Only the settings to change' } }, required: ['id'] } },
  { name: 'remove_module', description: 'Remove a module.', input_schema: { type: 'object', properties: { id: str('Module id') }, required: ['id'] } },
  { name: 'get_general_settings', description: 'The general settings you may change (name, location, language, font size and colours, page rotation, night mode): current values, allowed values and help.', input_schema: { type: 'object', properties: {} } },
  { name: 'update_general_settings', description: 'Change general settings by key (see get_general_settings). Other settings stay.', input_schema: { type: 'object', properties: { settings: { type: 'object', description: 'Only the settings to change' } }, required: ['settings'] } },
  { name: 'find_place', description: 'Look up a town or address: name and coordinates (for location settings).', input_schema: { type: 'object', properties: { query: str('Town or address') }, required: ['query'] } },
  { name: 'search_transit_stops', description: 'Find public transport stops by name for the transit module. Uses the transit network of the given transit module, or the default network.', input_schema: { type: 'object', properties: { query: str('Stop name, e.g. "Leipzig Augustusplatz"'), module_id: str('Optional: id of a transit module whose network to use') }, required: ['query'] } },
];

// Field list of a schema in a compact form for Claude.
function describeFields(fields) {
  return fields.map((f) => {
    const out = { key: f.key, type: f.type, label: f.label };
    if (f.secret) out.secret = 'the user fills this in – leave it empty';
    else if (f.default !== undefined && f.default !== '' && !(Array.isArray(f.default) && !f.default.length)) out.default = f.default;
    if (f.options) out.options = f.options.map((o) => (o.label && o.label !== o.value ? `${o.value} (${o.label})` : o.value));
    for (const k of ['min', 'max', 'showIf', 'help']) if (f[k] !== undefined) out[k] = f[k];
    if (f.type === 'list') out.itemFields = describeFields(f.fields);
    return out;
  });
}

// Settings without secrets and without values that equal the default (keeps the layout short).
function visibleSettings(type, settings) {
  const pub = publicConfig({ general: {}, modules: [{ type, settings }] }).modules[0].settings;
  const defaults = applyDefaults(MODULE_TYPES[type].fields, {});
  return Object.fromEntries(Object.entries(pub).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(defaults[k])));
}

// A list Claude changes (calendars, cameras …) never shows it the secret values of its
// entries: keep them from the entry with the same name, or – for a renamed entry – from the one
// at the same position. Each old entry is used once, so a new entry never gets another's secret.
function keepListSecrets(field, before, after) {
  const secrets = field.fields.filter((x) => x.secret).map((x) => x.key);
  if (!secrets.length || !Array.isArray(before)) return after;
  const free = new Set(before.keys());
  const from = new Map(); // new position → old position
  const take = (i, j) => j >= 0 && free.delete(j) && from.set(i, j);
  const sameName = (i, j) => free.has(j) && !!after[i]?.name && before[j]?.name === after[i].name;
  after.forEach((_, i) => sameName(i, i) && take(i, i));
  after.forEach((_, i) => from.has(i) || take(i, before.findIndex((_b, j) => sameName(i, j))));
  after.forEach((_, i) => from.has(i) || take(i, i));
  return after.map((item, i) => {
    if (!item || typeof item !== 'object') return item;
    const old = before[from.get(i)];
    const out = { ...item };
    for (const k of secrets) out[k] = old?.[k] ?? '';
    return out;
  });
}

// Settings from Claude merged into the module's settings; secret keys are refused, unknown
// keys reported back so Claude can correct itself.
function mergeSettings(mod, input) {
  const fields = MODULE_TYPES[mod.type].fields;
  const known = new Map(fields.map((f) => [f.key, f]));
  const ignored = [];
  const next = { ...mod.settings };
  for (const [k, v] of Object.entries(input || {})) {
    const f = known.get(k);
    if (!f) ignored.push(`${k} (unknown)`);
    else if (f.secret) ignored.push(`${k} (secret – the user fills it in)`);
    else if (f.type === 'list' && Array.isArray(v)) next[k] = keepListSecrets(f, mod.settings[k], v);
    else next[k] = v;
  }
  mod.settings = applyDefaults(fields, next);
  return ignored;
}

function applyPlacement(mod, input, pageIds) {
  if (input.region !== undefined) {
    if (!REGION_IDS.includes(input.region)) throw new Error(`unknown area "${input.region}"`);
    mod.region = input.region;
    mod.placements = {}; // one position on every page
  }
  if (input.pages !== undefined) {
    const bad = input.pages.filter((p) => p !== '*' && !pageIds.has(p));
    if (bad.length) throw new Error(`unknown page id(s): ${bad.join(', ')}`);
    mod.pages = input.pages.includes('*') ? ['*'] : [...new Set(input.pages)];
  }
  if (input.title !== undefined) mod.title = String(input.title);
  // also in its own placements on single pages – those win over the module's defaults
  const places = [mod, ...Object.values(mod.placements || {})];
  if (input.width !== undefined) for (const p of places) p.width = input.width === 'half' ? 'half' : 'full';
  if (input.height !== undefined) for (const p of places) p.height = input.height === 'fill' ? 'fill' : 'auto';
  if (input.order !== undefined && Number.isFinite(Number(input.order))) for (const p of places) p.order = Number(input.order);
  if (input.enabled !== undefined) mod.enabled = !!input.enabled;
}

const nextOrder = (cfg, region) => Math.max(-1, ...cfg.modules.filter((m) => m.region === region).map((m) => m.order)) + 1;

// Runs one tool on the working copy. Returns { result, change? } – change is a short line for
// the admin's progress list. Throws on invalid input (sent back to Claude as an error).
// lang: language of the mirror (place search); uiLang: language of the admin (change labels).
export async function runTool(name, input, work, { lang = 'en', uiLang = lang, settingsFor = () => ({}) } = {}) {
  const pageIds = new Set(work.pages.map((p) => p.id));
  const page = (id) => work.pages.find((p) => p.id === id) || (() => { throw new Error(`no page with id "${id}"`); })();
  const mod = (id) => work.modules.find((m) => m.id === id) || (() => { throw new Error(`no module with id "${id}"`); })();
  const typeLabel = (type) => translator(uiLang)(MODULE_TYPES[type].label);
  switch (name) {
    case 'get_layout':
      return {
        result: {
          pages: work.pages.map(({ id, name: n, duration, enabled }) => ({ id, name: n, duration, enabled })),
          modules: work.modules.map((m) => ({
            id: m.id, type: m.type, title: m.title, enabled: m.enabled, pages: m.pages, region: m.region, order: m.order, width: m.width, height: m.height,
            ...(Object.keys(m.placements || {}).length ? { otherPlacements: m.placements } : {}),
            settings: visibleSettings(m.type, m.settings),
          })),
          mirrorLocation: work.general.location?.name,
        },
      };
    case 'get_module_schema': {
      const t = MODULE_TYPES[input.type];
      if (!t) throw new Error(`unknown module type "${input.type}"`);
      return { result: { type: input.type, label: t.label, description: t.description, defaultRegion: t.defaultRegion, settings: describeFields(t.fields) } };
    }
    case 'add_page': {
      const p = { id: uid('p'), name: String(input.name || 'Page'), duration: Math.min(3600, Math.max(5, Number(input.duration) || 30)), enabled: true };
      work.pages.push(p);
      return { result: { id: p.id }, change: { kind: 'add', what: 'page', name: p.name } };
    }
    case 'update_page': {
      const p = page(input.id);
      if (input.name !== undefined) p.name = String(input.name);
      if (input.duration !== undefined) p.duration = Math.min(3600, Math.max(5, Number(input.duration) || p.duration));
      if (input.enabled !== undefined) p.enabled = !!input.enabled;
      return { result: { ok: true }, change: { kind: 'update', what: 'page', name: p.name } };
    }
    case 'duplicate_page': {
      const src = page(input.id);
      const copy = { ...clone(src), id: uid('p'), name: String(input.name || `${src.name} 2`) };
      work.pages.splice(work.pages.indexOf(src) + 1, 0, copy);
      // modules on every page: same place on the copy as on the original
      for (const m of work.modules) if (m.pages.includes('*') && m.placements?.[src.id]) m.placements[copy.id] = clone(m.placements[src.id]);
      const copied = [];
      for (const m of work.modules.filter((x) => !x.pages.includes('*') && x.pages.includes(src.id))) {
        const place = placementOn(m, src.id);
        const c = { ...clone(m), id: uid('m'), pages: [copy.id], placements: {}, region: place.region, order: place.order, width: place.width, height: place.height, insteadOf: '' };
        work.modules.push(c);
        copied.push({ from: m.id, id: c.id, type: c.type, title: c.title, insteadOf: m.insteadOf });
      }
      // "instead of" between modules of the page points to the copies
      for (const c of copied) {
        const target = copied.find((x) => x.from === c.insteadOf);
        if (target) work.modules.find((x) => x.id === c.id).insteadOf = target.id;
        delete c.insteadOf;
      }
      return { result: { id: copy.id, modules: copied }, change: { kind: 'add', what: 'page', name: copy.name } };
    }
    case 'remove_page': {
      const p = page(input.id);
      if (work.pages.length === 1) throw new Error('the last page cannot be removed');
      work.pages = work.pages.filter((x) => x !== p);
      for (const m of work.modules) m.pages = m.pages.filter((x) => x !== p.id);
      return { result: { ok: true }, change: { kind: 'remove', what: 'page', name: p.name } };
    }
    case 'add_module': {
      const t = MODULE_TYPES[input.type];
      if (!t) throw new Error(`unknown module type "${input.type}"`);
      const m = normalizeConfig({ general: work.general, pages: work.pages, modules: [{ type: input.type }] }).modules[0];
      m.id = uid('m');
      m.order = nextOrder(work, input.region);
      applyPlacement(m, input, pageIds);
      const ignored = mergeSettings(m, input.settings);
      work.modules.push(m);
      return { result: { id: m.id, ...(ignored.length ? { ignoredSettings: ignored } : {}) }, change: { kind: 'add', what: 'module', name: m.title || typeLabel(m.type) } };
    }
    case 'update_module': {
      const m = mod(input.id);
      applyPlacement(m, input, pageIds);
      const ignored = input.settings ? mergeSettings(m, input.settings) : [];
      return { result: { ok: true, ...(ignored.length ? { ignoredSettings: ignored } : {}) }, change: { kind: 'update', what: 'module', name: m.title || typeLabel(m.type) } };
    }
    case 'remove_module': {
      const m = mod(input.id);
      work.modules = work.modules.filter((x) => x !== m);
      for (const x of work.modules) if (x.insteadOf === m.id) x.insteadOf = '';
      return { result: { ok: true }, change: { kind: 'remove', what: 'module', name: m.title || typeLabel(m.type) } };
    }
    case 'get_general_settings':
      return { result: describeFields(GENERAL_ALLOWED).map((f) => ({ ...f, value: work.general[f.key] })) };
    case 'update_general_settings': {
      const allowed = new Map(GENERAL_ALLOWED.map((f) => [f.key, f]));
      const ignored = [];
      const changed = [];
      for (const [k, v] of Object.entries(input.settings || {})) {
        const f = allowed.get(k);
        if (!f) {
          ignored.push(`${k} (${GENERAL_FIELDS.some((x) => x.key === k) ? 'not changeable by the assistant' : 'unknown'})`);
          continue;
        }
        if (f.type === 'timezone' && !validTimezone(v)) {
          ignored.push(`${k} (not a known time zone, use e.g. Europe/Berlin)`);
          continue;
        }
        const next = applyDefaults([f], { [k]: v })[k];
        if (JSON.stringify(next) !== JSON.stringify(work.general[k])) {
          work.general[k] = next;
          changed.push(k);
        }
      }
      const t = translator(uiLang);
      return {
        result: { changed, ...(ignored.length ? { ignoredSettings: ignored } : {}) },
        change: changed.length ? { kind: 'update', what: 'settings', name: changed.map((k) => t(allowed.get(k).label)).join(', ') } : undefined,
      };
    }
    case 'find_place': {
      const found = await searchPlaces(String(input.query || ''), { near: work.general.location, lang }).catch(() => []);
      return { result: found.slice(0, 5).map((p) => ({ name: p.name, region: p.region, lat: p.lat, lon: p.lon })) };
    }
    case 'search_transit_stops': {
      const base = input.module_id ? mod(input.module_id).settings : settingsFor('transit');
      const stops = await searchStops(base, String(input.query || ''));
      return { result: stops.slice(0, 8) };
    }
    default:
      throw new Error(`unknown tool "${name}"`);
  }
}

// ---- the conversation ---------------------------------------------------------------------

function sessionFor(id) {
  const now = Date.now();
  for (const [k, s] of sessions) if (now - s.at > SESSION_TTL) sessions.delete(k);
  let s = id && sessions.get(id);
  if (!s) {
    while (sessions.size >= MAX_SESSIONS) sessions.delete(sessions.keys().next().value);
    s = { id: uid('a'), messages: [] };
    sessions.set(s.id, s);
  }
  s.at = now;
  return s;
}

export function resetSession(id) {
  sessions.delete(id);
}

// Errors carry an English message id; the admin translates it.
function friendlyError(err) {
  if (!Anthropic) return err.message;
  if (err instanceof Anthropic.AuthenticationError) return 'The Claude API key is not valid.';
  if (err instanceof Anthropic.PermissionDeniedError) return 'The Claude API key may not use this model.';
  if (err instanceof Anthropic.RateLimitError) return 'Too many requests to Claude – try again in a minute.';
  if (err instanceof Anthropic.APIConnectionError) return 'Claude cannot be reached – is the mirror online?';
  if (err instanceof Anthropic.APIError) return `Claude reported an error: ${err.message}`;
  return err?.message || String(err);
}

/**
 * One user message → Claude works on the posted configuration with the tools.
 * onEvent receives { type: 'step', change } while it works.
 * Returns { sessionId, reply, config ({ pages, modules, general } – null when nothing changed), changes, cost (USD) }.
 */
export async function runAssistant({ config, sessionId, text, adminLang = 'en', client, onEvent = () => {} }) {
  const apiKey = config?.general?.assistantApiKey || process.env.ANTHROPIC_API_KEY;
  if (!apiKey && !client) throw new Error('Please enter a Claude API key in General → AI assistant first.');
  const model = config.general.assistantModel || 'claude-opus-5-5';
  Anthropic ||= (await import('@anthropic-ai/sdk')).default;
  client ||= new Anthropic({ apiKey });
  const work = normalizeConfig(clone(config));
  const session = sessionFor(sessionId);
  const language = LANGUAGES.find((l) => l.value === langOf(adminLang))?.label || 'English';
  // Claude sees the layout through get_layout; a note tells it the user may have changed it by hand
  session.messages.push({ role: 'user', content: `${text}\n\n(Reply in ${language}. The layout may have changed since your last turn – check it with get_layout.)` });

  const settingsFor = (type) => work.modules.find((m) => m.type === type)?.settings || applyDefaults(MODULE_TYPES[type].fields, {});
  const changes = [];
  const lang = langOf(work.general.locale);
  // server-side fallback on a refusal (not offered for Haiku)
  const fallback = model === 'claude-haiku-5-5' ? {} : { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' };
  let reply = '';
  let cost = 0;
  try {
    for (let step = 0; step < MAX_STEPS; step++) {
      const res = await client.beta.messages.create({
        model,
        max_tokens: 16000,
        system: SYSTEM,
        tools: TOOLS,
        messages: session.messages,
        output_config: { effort: 'medium' },
        cache_control: { type: 'ephemeral' },
        ...fallback,
      });
      if (res.usage) cost += costOf(res.model || model, res.usage);
      // whole content back, unchanged (thinking blocks must stay as they came); an empty turn
      // may not be sent back later
      if (res.content.length) session.messages.push({ role: 'assistant', content: res.content });
      const calls = res.content.filter((b) => b.type === 'tool_use');
      if (res.stop_reason !== 'tool_use' || !calls.length) {
        if (res.stop_reason === 'refusal') reply = 'The assistant declined this request.';
        else {
          reply = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
          if (res.stop_reason === 'max_tokens') reply ||= 'The answer was too long – please ask for less at once.';
        }
        // cut off in the middle of tool calls: not run, but the next request needs their results
        if (calls.length) session.messages.push({ role: 'user', content: calls.map((c) => ({ type: 'tool_result', tool_use_id: c.id, content: 'Not run: the answer was cut off.', is_error: true })) });
        break;
      }
      const results = [];
      for (const call of calls) {
        try {
          const { result, change } = await runTool(call.name, call.input || {}, work, { lang, uiLang: langOf(adminLang), settingsFor });
          if (change) {
            changes.push(change);
            onEvent({ type: 'step', change });
          }
          results.push({ type: 'tool_result', tool_use_id: call.id, content: JSON.stringify(result) });
        } catch (err) {
          results.push({ type: 'tool_result', tool_use_id: call.id, content: String(err.message || err), is_error: true });
        }
      }
      // all results of one turn in one message
      session.messages.push({ role: 'user', content: results });
      if (step === MAX_STEPS - 1) reply = 'The assistant needed too many steps and stopped – the changes so far are kept.';
    }
  } catch (err) {
    // the conversation cannot continue from a half-finished turn
    sessions.delete(session.id);
    const e = new Error(friendlyError(err));
    e.changes = changes;
    e.cost = cost;
    throw e;
  }
  // pages, modules and only the general settings the assistant may change go back
  const done = changes.length ? normalizeConfig(work) : null;
  const general = done && Object.fromEntries(GENERAL_ALLOWED.map((f) => [f.key, done.general[f.key]]));
  return { sessionId: session.id, reply, config: done && { pages: done.pages, modules: done.modules, general }, changes, cost };
}
