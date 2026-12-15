// Rain radar (src/providers/radar.js): a band of showers with a heavy core moving in from
// the west – it reaches the location 30 minutes from now. Built with the provider's own box
// and encoding, so the mirror paints it exactly like live data.
import { boxAround, rle } from '../../../src/providers/radar.js';
import { iso, addMin } from './index.js';

export default ({ now, settings = {}, general = {} }) => {
  const loc = settings.location || general.location || { name: 'Berlin', lat: 52.52, lon: 13.405 };
  const km = Math.max(15, Math.min(300, Number(settings.radiusKm) || 50));
  const box = boxAround(loc.lat, loc.lon, km);
  const n = box.size;
  const past = Number(settings.pastMinutes ?? 60);
  const ahead = Number(settings.forecastMinutes ?? 120);
  const step = Number(settings.step) || 10;
  const frames = [];
  for (let m = -past; m <= ahead; m += step) {
    const levels = new Uint8Array(n * n);
    // band centre: from the west edge (−60 min) over the location (+30 min) to the east
    const cx = 0.5 + (m - 30) / 240;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        const x = c / n - cx - (r / n - 0.5) * 0.35; // tilted band
        const y = r / n - 0.45;
        const v = Math.exp(-(x * x) / 0.006) * (0.6 + 0.4 * Math.cos(y * 9 + m / 40)) * 9 - 1 + Math.max(0, 4 - 60 * (x * x + y * y));
        levels[r * n + c] = Math.max(0, Math.min(8, Math.round(v)));
      }
    }
    frames.push({ t: iso(addMin(now, m)), fc: m > 0, d: rle(levels) });
  }
  return {
    location: loc.name || '',
    center: { lat: loc.lat, lon: loc.lon },
    bounds: { s: box.s, w: box.w, n: box.n, e: box.e },
    size: n,
    frames,
    now: frames.findIndex((f) => !f.fc && Date.parse(f.t) >= now.getTime() - 1000),
    measuredAt: iso(now),
    stale: false,
    summary: ahead > 0 ? { kind: 'starts', at: iso(addMin(now, 30)), intensity: 'moderate' } : { kind: 'none' },
  };
};
