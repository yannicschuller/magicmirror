// "Rain radar" – animated DWD radar of the last hour and the DWD nowcast for the next two
// hours on a map, plus a line saying when rain starts or stops at your location.
import { locationFields } from '../fields.js';

export default {
  type: 'radar',
  label: 'Rain radar',
  description: 'Animated rain radar on a map: the last hour and the forecast for the next two hours, and when rain starts or stops where you are (DWD, Germany and its neighbours, no API key)',
  defaultRegion: 'top_right',
  defaultTitle: 'Rain radar',
  refresh: 300,
  fields: [
    ...locationFields,
    { key: 'radiusKm', label: 'Distance to the map edge (km)', type: 'number', default: 50, min: 15, max: 300 },
    { key: 'pastMinutes', label: 'Past', type: 'select', default: '60', options: [
      { value: '0', label: 'No past pictures' }, { value: '30', label: '30 minutes' }, { value: '60', label: '1 hour' }, { value: '120', label: '2 hours' },
    ] },
    { key: 'forecastMinutes', label: 'Forecast', type: 'select', default: '120', options: [
      { value: '0', label: 'No forecast' }, { value: '60', label: '1 hour' }, { value: '120', label: '2 hours' },
    ] },
    { key: 'animate', label: 'Animation', type: 'bool', default: true,
      help: 'Off: only the latest radar picture. In power-saving mode the map never animates.' },
    { key: 'step', label: 'Animation step', type: 'select', default: '10', options: [
      { value: '5', label: '5 minutes' }, { value: '10', label: '10 minutes' }, { value: '15', label: '15 minutes' },
    ], showIf: { animate: true } },
    { key: 'speed', label: 'Animation speed', type: 'select', default: 'normal', options: [
      { value: 'slow', label: 'Slow' }, { value: 'normal', label: 'Normal' }, { value: 'fast', label: 'Fast' },
    ], showIf: { animate: true } },
    { key: 'showSummary', label: 'Rain at your location (text)', type: 'bool', default: true },
    { key: 'showTimeline', label: 'Timeline', type: 'bool', default: true },
    { key: 'showLegend', label: 'Legend (light → heavy)', type: 'bool', default: false },
    { key: 'height', label: 'Map height (% of screen height, 0 = fit to free space)', type: 'number', default: 0, min: 0, max: 100 },
    { key: 'tiles', label: 'Map style', type: 'select', default: 'esri_dark', options: [
      { value: 'esri_dark', label: 'Dark (Esri Dark Gray)' }, { value: 'osm_dark', label: 'OpenStreetMap dark' }, { value: 'osm', label: 'OpenStreetMap light' }, { value: 'none', label: 'No map (radar only)' }, { value: 'custom', label: 'Custom tile URL' },
    ] },
    { key: 'tileUrl', label: 'Tile URL ({z}/{x}/{y})', type: 'text', default: '', placeholder: 'https://tile.example.com/{z}/{x}/{y}.png', showIf: { tiles: 'custom' } },
  ],
};
