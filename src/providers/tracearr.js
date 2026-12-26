// Tracearr (tracearr.com, github.com/connorgallopo/Tracearr): current streams and today's
// figures from its public API v1 (Tracearr ≥ 1.4.6), Bearer API key "trr_pub_…".
//   GET /api/v1/public/streams       active sessions with media, user, device, transcode details
//   GET /api/v1/public/stats/today   plays, watch time and viewers of today (in our time zone)
// Posters are served by Tracearr's image proxy (/api/v1/images/proxy?…); the mirror never
// learns the Tracearr address, so they go through /api/module/<id>/poster/<key> here.
import { createHash } from 'node:crypto';
import { cached, fetchRaw } from '../util.js';

const posters = new Map(); // module id → Map(key → absolute poster URL)
export const posterFor = (id, key) => posters.get(id)?.get(key) || null;

export function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) throw new Error('No Tracearr URL configured');
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error('Invalid Tracearr URL');
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) URLs are allowed');
  return `${u.origin}${u.pathname.replace(/\/+$/, '').replace(/\/api(\/v1)?(\/public)?$/, '')}`;
}

// directplay, direct stream (container/remux only) or transcode (audio only or video too)
export function decision(s) {
  if (s.isTranscode || s.videoDecision === 'transcode' || s.audioDecision === 'transcode') {
    return s.videoDecision === 'transcode' ? 'transcode' : 'audio';
  }
  if (s.videoDecision === 'copy' || s.audioDecision === 'copy') return 'direct';
  return 'directplay';
}

const pad = (n) => String(n).padStart(2, '0');

// Title and the line below it, by media type.
export function titles(s) {
  if (s.mediaType === 'episode' && s.showTitle) {
    const se = s.seasonNumber != null && s.episodeNumber != null ? `S${pad(s.seasonNumber)}E${pad(s.episodeNumber)}` : '';
    return { title: s.showTitle, sub: [se, s.mediaTitle].filter(Boolean).join(' · ') };
  }
  if (s.mediaType === 'track') return { title: s.mediaTitle, sub: [s.artistName, s.albumName].filter(Boolean).join(' – ') };
  return { title: s.mediaTitle, sub: s.year ? String(s.year) : '' };
}

const clean = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const int = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : null);

// One API stream → what the mirror shows. posterKey: the key of its poster (or null).
export function shapeStream(s, posterKey, now) {
  const { title, sub } = titles(s);
  const device = clean(s.device) || clean(s.product) || clean(s.player) || clean(s.platform);
  return {
    id: s.id,
    user: clean(s.profile?.name) ? `${s.username} (${s.profile.name})` : s.username,
    type: s.mediaType,
    title,
    sub,
    state: s.state,
    progressMs: int(s.progressMs) ?? 0,
    durationMs: int(s.durationMs),
    positionAt: new Date(now).toISOString(),
    decision: decision(s),
    resolution: clean(s.resolution),
    device,
    server: clean(s.serverName),
    poster: posterKey,
  };
}

async function getJson(base, path, token) {
  try {
    return await (await fetchRaw(`${base}${path}`, { timeout: 10000, headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } })).json();
  } catch (err) {
    if (/HTTP 401|HTTP 403/.test(err.message)) throw new Error('Tracearr: invalid API key');
    if (/HTTP 404/.test(err.message)) throw new Error('Tracearr: no public API at this address (Tracearr 1.4.6 or newer needed)');
    throw err;
  }
}

export async function provider(settings, cfg, mod = {}, { now = Date.now() } = {}) {
  const token = String(settings.token || '').trim();
  if (!String(settings.url || '').trim() || !token) return { needsSetup: true };
  const base = normalizeUrl(settings.url);
  const tz = cfg.general?.timezone || 'UTC';
  // two entries: modules with and without statistics share the streams
  const [streams, today] = await Promise.all([
    cached(`tracearr:${base}:${token}`, 10, async () => {
      const j = await getJson(base, '/api/v1/public/streams', token);
      if (!Array.isArray(j?.data)) throw new Error('Unexpected answer from Tracearr');
      return j;
    }),
    settings.showStats === false ? null : cached(`tracearr:today:${base}:${token}:${tz}`, 10, () => getJson(base, `/api/v1/public/stats/today?timezone=${encodeURIComponent(tz)}`, token).catch(() => null)),
  ]);

  const keep = new Map();
  const list = streams.data
    .filter((s) => s.state !== 'stopped' && (settings.showPaused !== false || s.state === 'playing'))
    // playing first, then the most recently started
    .sort((a, b) => (a.state === 'playing' ? 0 : 1) - (b.state === 'playing' ? 0 : 1) || Date.parse(b.startedAt || 0) - Date.parse(a.startedAt || 0))
    .slice(0, Math.max(1, Number(settings.maxStreams) || 5))
    .map((s) => {
      let key = null;
      if (settings.showPosters !== false && clean(s.posterUrl)?.startsWith('/')) {
        key = createHash('sha1').update(s.posterUrl).digest('hex').slice(0, 12);
        keep.set(key, `${base}${s.posterUrl}`);
      }
      const out = shapeStream(s, key, now);
      if (key) out.poster = `/api/module/${encodeURIComponent(mod.id || '')}/poster/${key}`;
      return out;
    });
  if (mod.id) posters.set(mod.id, keep);

  const sum = streams.summary || {};
  const t = today;
  return {
    streams: list,
    total: int(sum.total) ?? list.length,
    transcodes: int(sum.transcodes) ?? 0,
    bandwidth: clean(sum.totalBitrate),
    today: t ? { plays: int(t.todayPlays) ?? 0, hours: typeof t.watchTimeHours === 'number' ? Math.round(t.watchTimeHours * 10) / 10 : 0, viewers: int(t.activeUsersToday) ?? 0 } : null,
  };
}
