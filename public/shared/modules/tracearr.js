// Tracearr (tracearr.com) – who is watching what on your Jellyfin, Plex or Emby server right
// now, via Tracearr's public API (v1), plus a line with today's figures.

export default {
  type: 'tracearr',
  label: 'Tracearr (Jellyfin, Plex, Emby)',
  description: 'Who is watching what on your media server right now – poster, progress, direct play or transcode – and today\'s plays, from your own Tracearr',
  defaultRegion: 'bottom_left',
  defaultTitle: 'Now streaming',
  refresh: 15,
  fields: [
    { key: 'url', label: 'Tracearr URL', type: 'text', default: '', secret: true, placeholder: 'http://tracearr.local:3000' },
    { key: 'token', label: 'API key', type: 'text', default: '', secret: true, placeholder: 'trr_pub_…',
      help: 'Tracearr → Settings → General → API key: generate one and paste it here.' },
    { key: 'maxStreams', label: 'Streams at most', type: 'number', default: 5, min: 1, max: 20 },
    { key: 'showPosters', label: 'Posters', type: 'bool', default: true },
    { key: 'showUser', label: 'Who is watching', type: 'bool', default: true },
    { key: 'showProgress', label: 'Progress', type: 'bool', default: true },
    { key: 'showQuality', label: 'Direct play / transcode and resolution', type: 'bool', default: true },
    { key: 'showDevice', label: 'Device', type: 'bool', default: true },
    { key: 'showPaused', label: 'Paused streams', type: 'bool', default: true },
    { key: 'showStats', label: 'Today: plays, watch time, viewers', type: 'bool', default: true },
  ],
};
