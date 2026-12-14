// Tracearr (src/providers/tracearr.js): an episode being transcoded, a paused movie on a
// profile, a music track, plus today's figures. "long": many streams with long titles.
// Posters are inline SVGs, so they also show in the admin preview (no server route needed).
import { iso, addMin, LONG, IMAGE_SVG } from './index.js';

const poster = `data:image/svg+xml,${encodeURIComponent(IMAGE_SVG)}`;

export default ({ now, settings = {}, long }) => {
  const at = iso(now);
  const base = { positionAt: at, server: 'Jellyfin', poster: settings.showPosters === false ? null : poster };
  let streams = [
    { ...base, id: 's1', user: 'anna', type: 'episode', title: 'Breaking Bad', sub: 'S05E16 · Felina', state: 'playing', progressMs: 1200000, durationMs: 3300000, decision: 'transcode', resolution: '1080p', device: 'Wohnzimmer-TV' },
    { ...base, id: 's2', user: 'carla', type: 'track', title: 'Time', sub: 'Pink Floyd – The Dark Side of the Moon', state: 'playing', progressMs: 60000, durationMs: 413000, decision: 'direct', resolution: null, device: 'iPhone' },
    { ...base, id: 's3', user: 'ben (Kids)', type: 'movie', title: 'Inception', sub: '2010', state: 'paused', progressMs: 3600000, durationMs: 8880000, decision: 'directplay', resolution: '4K', device: 'Infuse', poster: null },
  ];
  if (long) {
    for (let i = 0; i < 8; i++) {
      streams.push({ ...base, id: `l${i}`, user: i === 0 ? LONG : `Familienmitglied ${i + 1} (Gästeprofil Wohnzimmer)`, type: 'episode', title: i === 0 ? `${LONG} – Die Serie` : `Eine sehr lange Serie mit einem noch längeren Titel ${i + 1}`, sub: `S1${i}E2${i} · Die Folge mit dem allerlängsten Episodentitel der Fernsehgeschichte`, state: i % 3 ? 'playing' : 'paused', progressMs: (i + 1) * 300000, durationMs: 3600000, decision: ['transcode', 'audio', 'direct', 'directplay'][i % 4], resolution: i % 2 ? '4K' : '720p', device: `${LONG} Fernseher im Schlafzimmer` });
    }
  }
  if (settings.showPaused === false) streams = streams.filter((s) => s.state === 'playing');
  const shown = streams.slice(0, Math.max(1, Number(settings.maxStreams) || 5));
  return {
    streams: shown,
    total: streams.length,
    transcodes: streams.filter((s) => s.decision === 'transcode').length,
    bandwidth: '28.3 Mbps',
    today: settings.showStats === false ? null : { plays: long ? 1234 : 12, hours: long ? 987.5 : 5.5, viewers: long ? 42 : 3 },
  };
};
