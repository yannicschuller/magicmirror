import { AsyncLocalStorage } from 'node:async_hooks';

const UA = 'MagicMirror/1.0 (+https://github.com/yannicschuller/magicmirror)';

// Error messages end up on the mirror: they never contain the URL (private calendar links,
// passwords) – fetch() itself would put it there.
export async function fetchRaw(url, { timeout = 15000, headers = {}, ...opts } = {}) {
  let u;
  try {
    u = new URL(url);
  } catch {
    throw new Error('Invalid URL');
  }
  const auth = {};
  if (u.username || u.password) {
    // https://user:password@host – fetch() refuses such URLs
    auth.Authorization = `Basic ${Buffer.from(`${decodeURIComponent(u.username)}:${decodeURIComponent(u.password)}`).toString('base64')}`;
    u.username = u.password = '';
  }
  const res = await fetch(u.href, {
    ...opts,
    headers: { 'User-Agent': UA, ...auth, ...headers },
    signal: AbortSignal.timeout(timeout),
  });
  if (!res.ok) {
    res.body?.cancel?.().catch(() => {}); // free the connection
    throw new Error(`HTTP ${res.status} from ${u.host}`);
  }
  return res;
}

export async function fetchJson(url, opts) {
  return (await fetchRaw(url, { ...opts, headers: { Accept: 'application/json', ...(opts?.headers || {}) } })).json();
}

export async function fetchText(url, opts) {
  const res = await fetchRaw(url, opts);
  const bytes = Buffer.from(await res.arrayBuffer());
  // feeds in ISO-8859-1 / windows-1252: from the header or the XML declaration
  const charset = /charset=["']?([\w-]+)/i.exec(res.headers.get('content-type') || '')?.[1]
    || /^\s*<\?xml[^>]*encoding=["']([\w-]+)/i.exec(bytes.subarray(0, 200).toString('latin1'))?.[1];
  try {
    return new TextDecoder(charset || 'utf-8').decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes); // unknown charset
  }
}

// Small TTL cache that deduplicates concurrent requests and can serve stale
// values when the upstream fails.
const store = new Map();

// Which data of the current request is stale: a provider run inside withFreshness() reports the
// age of old values that cached() served because the source is down – so the mirror can show
// "As of …" and the admin the problem, although the provider itself succeeded.
const freshness = new AsyncLocalStorage();
const SLOW_TTL = 6 * 3600; // reference data (holidays, station lists …) may be old
const markStale = (hit, ttlSeconds) => {
  const run = freshness.getStore();
  if (!run || ttlSeconds > SLOW_TTL || !hit.staleError) return;
  if (!run.staleAt || hit.stored < run.staleAt) Object.assign(run, { staleAt: hit.stored, error: hit.staleError });
};

// → { value, staleAt: ms or null, error }
export async function withFreshness(fn) {
  const run = { staleAt: null, error: null };
  const value = await freshness.run(run, fn);
  return { value, ...run };
}

// retry: after a failure, wait at least this many seconds before asking again (sources with a
// tight request limit); without it a failure without older data is retried with the next call.
export async function cached(key, ttlSeconds, fn, { retry = 0 } = {}) {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.value !== undefined && hit.expires > now) {
    markStale(hit, ttlSeconds);
    return hit.value;
  }
  if (hit && hit.failed && hit.expires > now) throw hit.failed;
  if (hit && hit.pending) {
    const value = await hit.pending;
    markStale(store.get(key) || hit, ttlSeconds);
    return value;
  }
  const pending = (async () => {
    try {
      // built from older data itself (a cached() inside fn): passes its age on
      const { value, staleAt, error } = await withFreshness(fn);
      const fresh = { value, expires: Date.now() + ttlSeconds * 1000, stored: staleAt || Date.now(), staleError: error };
      store.set(key, fresh);
      markStale(fresh, ttlSeconds);
      return value;
    } catch (err) {
      if (hit && hit.value !== undefined) {
        const old = { ...hit, pending: null, expires: Date.now() + (retry || Math.min(ttlSeconds, 60)) * 1000, staleError: err.message };
        store.set(key, old);
        markStale(old, ttlSeconds);
        console.warn(`[cache] ${key}: ${err.message} – serving stale data`);
        return hit.value;
      }
      if (retry) store.set(key, { failed: err, expires: Date.now() + retry * 1000, stored: Date.now() });
      else store.delete(key);
      throw err;
    }
  })();
  store.set(key, { ...(hit || {}), failed: undefined, pending });
  return pending;
}

// Forget cached values whose key starts with `prefix` (after a change, e.g. a task ticked off).
export function uncache(prefix) {
  for (const k of store.keys()) if (k.startsWith(prefix)) store.delete(k);
}

// Drop old cache entries now and then so the Pi's memory stays small.
setInterval(() => {
  const limit = Date.now() - 6 * 3600 * 1000;
  for (const [k, v] of store) if (!v.pending && v.stored < limit && v.expires < Date.now()) store.delete(k);
}, 3600 * 1000).unref();

export function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(a));
}

// YYYY-MM-DD for a Date in a given IANA time zone.
export function dateKey(date, timeZone) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

export function splitList(text) {
  return String(text || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}
