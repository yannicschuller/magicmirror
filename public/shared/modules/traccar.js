// Traccar – where your GPS trackers, phones or cars are, from your own Traccar server
// (traccar.org, REST API: devices + latest positions).

export const TRACCAR_TILES = [
  { value: 'esri_dark', label: 'Dark (Esri)' },
  { value: 'osm_dark', label: 'OpenStreetMap, darkened' },
  { value: 'osm', label: 'OpenStreetMap' },
];

export default {
  type: 'traccar',
  label: 'Traccar (GPS tracking)',
  description: 'Where your trackers, phones or cars are right now – list and map from your own Traccar server',
  defaultRegion: 'middle_right',
  defaultTitle: 'Where is …',
  refresh: 30,
  fields: [
    { key: 'url', label: 'Traccar URL', type: 'text', default: '', secret: true, placeholder: 'http://traccar.local:8082' },
    { key: 'token', label: 'API token', type: 'text', default: '', secret: true,
      help: 'Traccar → Settings → your user → Token: generate one and paste it here. Alternatively enter e-mail and password below.' },
    { key: 'email', label: 'E-mail (only without token)', type: 'text', default: '', secret: true },
    { key: 'password', label: 'Password (only without token)', type: 'text', default: '', secret: true },
    { key: 'devices', label: 'Devices (names or IDs, comma-separated – empty = all)', type: 'text', default: '', placeholder: 'Auto, Anna’s phone' },
    { key: 'showMap', label: 'Map', type: 'bool', default: true },
    { key: 'tiles', label: 'Map style', type: 'select', default: 'esri_dark', options: TRACCAR_TILES, showIf: { showMap: true } },
    { key: 'showHome', label: 'Show home on the map', type: 'bool', default: true, showIf: { showMap: true } },
    { key: 'showAddress', label: 'Address or place', type: 'bool', default: true },
    { key: 'showDistance', label: 'Distance from home', type: 'bool', default: true },
    { key: 'showSpeed', label: 'Speed while moving', type: 'bool', default: true },
    { key: 'showBattery', label: 'Battery', type: 'bool', default: true },
    { key: 'showLastUpdate', label: 'Last update', type: 'bool', default: true },
    { key: 'homeRadius', label: '"At home" within (metres)', type: 'number', default: 300, min: 50, max: 5000,
      help: 'Within this distance of the mirror\'s location a device shows "At home" instead of the address.' },
    { key: 'hideOffline', label: 'Hide devices that are offline', type: 'bool', default: false },
  ],
};
