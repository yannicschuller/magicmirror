// Traccar (traccar.org): devices and their latest positions from the user's own server.
// REST API: GET /api/devices, /api/positions (latest position of every device) and, when
// a device is inside a geofence, /api/geofences for the names. Auth: an API token
// (Bearer, Traccar ≥ 5.10) or e-mail + password (Basic). Nothing secret leaves the server.
import { cached, fetchRaw } from '../util.js';

const KNOTS_TO_KMH = 1.852;

export function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) throw new Error('No Traccar URL configured');
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error('Invalid Traccar URL');
  }
  if (!/^https?:$/.test(u.protocol)) throw new Error('Only http(s) URLs are allowed');
  return `${u.origin}${u.pathname.replace(/\/+$/, '').replace(/\/api$/, '')}`;
}

export function authHeader(settings) {
  const token = String(settings.token || '').trim();
  if (token) return `Bearer ${token}`;
  const email = String(settings.email || '').trim();
  if (email && settings.password) return `Basic ${Buffer.from(`${email}:${settings.password}`).toString('base64')}`;
  throw new Error('Enter a Traccar API token (or e-mail and password) in the module settings.');
}

// Great-circle distance in km.
export function distanceKm(a, b) {
  const rad = (x) => (x * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// "Auto, 12" → matches by name (case-insensitive) or by id; empty → everything.
export function deviceFilter(spec) {
  const wanted = String(spec || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (!wanted.length) return () => true;
  return (d) => wanted.includes(String(d.id)) || wanted.includes(String(d.name || '').trim().toLowerCase());
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// Raw API answers → what the mirror shows, in the order of the filter (else by name).
export function shape({ devices, positions, geofences = [] }, settings, home) {
  const byDevice = new Map(positions.map((p) => [p.deviceId, p]));
  const fenceName = new Map(geofences.map((g) => [g.id, g.name]));
  const pick = deviceFilter(settings.devices);
  const order = String(settings.devices || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  const rank = (d) => {
    const i = order.findIndex((w) => w === String(d.id) || w === String(d.name || '').trim().toLowerCase());
    return i < 0 ? order.length : i;
  };
  const radiusKm = (Number(settings.homeRadius) || 300) / 1000;
  return devices
    .filter((d) => !d.disabled && pick(d))
    .filter((d) => !settings.hideOffline || d.status === 'online')
    .sort((a, b) => rank(a) - rank(b) || String(a.name).localeCompare(String(b.name)))
    .map((d) => {
      const p = byDevice.get(d.id) || (d.positionId ? positions.find((x) => x.id === d.positionId) : null);
      const pos = p && num(p.latitude) !== null && num(p.longitude) !== null
        ? {
          lat: p.latitude,
          lon: p.longitude,
          speed: num(p.speed) !== null ? Math.round(p.speed * KNOTS_TO_KMH) : null,
          course: num(p.course),
          fixTime: p.fixTime || p.deviceTime || null,
          address: typeof p.address === 'string' && p.address.trim() ? p.address.trim() : null,
          battery: num(p.attributes?.batteryLevel),
          charging: p.attributes?.charge === true,
          motion: typeof p.attributes?.motion === 'boolean' ? p.attributes.motion : null,
          geofences: (p.geofenceIds || []).map((id) => fenceName.get(id)).filter(Boolean),
        }
        : null;
      const dist = pos && home ? distanceKm(home, pos) : null;
      return {
        id: d.id,
        name: String(d.name || `#${d.id}`),
        status: ['online', 'offline'].includes(d.status) ? d.status : 'unknown',
        category: d.category || null,
        lastUpdate: d.lastUpdate || pos?.fixTime || null,
        position: pos,
        distanceKm: dist === null ? null : Math.round(dist * 100) / 100,
        atHome: dist !== null && dist <= radiusKm,
        moving: !!pos && (pos.motion ?? (pos.speed ?? 0) >= 3),
      };
    });
}

async function getJson(base, path, auth) {
  try {
    return await (await fetchRaw(`${base}${path}`, { timeout: 12000, headers: { Accept: 'application/json', Authorization: auth } })).json();
  } catch (err) {
    if (/HTTP 401|HTTP 403/.test(err.message)) throw new Error('Traccar: invalid token or password');
    throw err;
  }
}

export async function provider(settings, cfg) {
  const base = normalizeUrl(settings.url);
  const auth = authHeader(settings);
  const raw = await cached(`traccar:${base}:${auth}`, 20, async () => {
    const [devices, positions] = await Promise.all([getJson(base, '/api/devices', auth), getJson(base, '/api/positions', auth)]);
    if (!Array.isArray(devices) || !Array.isArray(positions)) throw new Error('Unexpected answer from Traccar');
    // geofence names only when a device is inside one; a missing permission is no error
    const geofences = positions.some((p) => p.geofenceIds?.length) ? await getJson(base, '/api/geofences', auth).catch(() => []) : [];
    return { devices, positions, geofences: Array.isArray(geofences) ? geofences : [] };
  });
  const loc = cfg.general?.location;
  const home = loc && Number.isFinite(loc.lat) && Number.isFinite(loc.lon) ? { lat: loc.lat, lon: loc.lon } : null;
  return { home, devices: shape(raw, settings, home) };
}
