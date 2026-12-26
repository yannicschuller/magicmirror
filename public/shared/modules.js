// Shared module/page/layout schema – used by the server (defaults, validation,
// secret stripping) and by the admin panel (form generation).
// Labels are English message ids; translations live in ./locales/.

import { translator, langOf } from './i18n.js';
import { locationFields } from './fields.js';
import { normalizeSchedule, normalizePageOptions } from './schedule.js';
import PLUGIN_MODULES from './modules/index.js';

export const DEFAULT_LOCALE = 'en-GB';

export const REGIONS = [
  { id: 'top_bar', label: 'Top – full width' },
  { id: 'top_left', label: 'Top left' },
  { id: 'top_center', label: 'Top center' },
  { id: 'top_right', label: 'Top right' },
  { id: 'middle_left', label: 'Middle left' },
  { id: 'middle_center', label: 'Center' },
  { id: 'middle_right', label: 'Middle right' },
  { id: 'bottom_left', label: 'Bottom left' },
  { id: 'bottom_center', label: 'Bottom center' },
  { id: 'bottom_right', label: 'Bottom right' },
  { id: 'bottom_bar', label: 'Bottom – full width' },
  { id: 'fullscreen', label: 'Fullscreen background' },
];
const REGION_IDS = new Set(REGIONS.map((r) => r.id));

export const EFA_PRESETS = [
  { value: 'vvs', label: 'VVS Stuttgart', url: 'https://www3.vvs.de/mngvvs/' },
  { value: 'bw', label: 'Baden-Württemberg (bwegt / NVBW)', url: 'https://www.efa-bw.de/nvbw/' },
  { value: 'mvv', label: 'MVV Munich', url: 'https://efa.mvv-muenchen.de/ng/' },
  { value: 'bayern', label: 'Bavaria (bahnland bayern)', url: 'https://bahnland-bayern.de/efa/' },
  { value: 'vgn', label: 'VGN Nuremberg', url: 'https://efa.vgn.de/vgnExt_oeffi/' },
  { value: 'vrr', label: 'VRR / NRW', url: 'https://efa.vrr.de/vrr/' },
  { value: 'sachsen', label: 'Saxony (VVO – incl. Leipzig/MDV, Dresden, Chemnitz)', url: 'https://efa.vvo-online.de/VMSSL3/' },
  { value: 'custom', label: 'Custom EFA URL', url: '' },
];

export const TRANSIT_CATEGORIES = [
  { value: 'train', label: 'Train (RE/RB/IC/ICE)' },
  { value: 'sbahn', label: 'S-Bahn' },
  { value: 'ubahn', label: 'Subway' },
  { value: 'tram', label: 'Tram / light rail' },
  { value: 'bus', label: 'Bus' },
  { value: 'ferry', label: 'Ferry' },
  { value: 'other', label: 'Other' },
];

export function transitBaseUrl(s) {
  if (s.provider === 'hafas') return (s.baseUrl || '').replace(/\/+$/, '');
  const preset = EFA_PRESETS.find((p) => p.value === s.efaPreset);
  let url = preset && preset.value !== 'custom' ? preset.url : s.baseUrl || '';
  if (url && !url.endsWith('/')) url += '/';
  return url;
}

export { CALENDAR_ICONS } from './calendar-icons.js';


// Keywords cover German and English collection calendars.
const defaultWasteTypes = (t) => [
  { name: t('General waste'), keywords: 'rest, restmüll, hausmüll, restabfall, general, residual, refuse, rubbish', color: '#9ca3af', enabled: true },
  { name: t('Organic waste'), keywords: 'bio, organic, food, compost', color: '#a16207', enabled: true },
  { name: t('Paper'), keywords: 'papier, pappe, altpapier, blaue, paper, cardboard', color: '#3b82f6', enabled: true },
  { name: t('Recycling (yellow bag)'), keywords: 'gelb, verpackung, wertstoff, leichtverpackung, lvp, recycling, packaging, plastic', color: '#facc15', enabled: true },
  { name: t('Glass'), keywords: 'glas, glass', color: '#22c55e', enabled: true },
  { name: t('Garden waste'), keywords: 'grün, grünschnitt, baum, garten, garden, green', color: '#4ade80', enabled: true },
  { name: t('Bulky waste'), keywords: 'sperr, bulky', color: '#c084fc', enabled: true },
  { name: t('Hazardous waste'), keywords: 'schadstoff, problemstoff, hazardous', color: '#ef4444', enabled: true },
];

export const MODULE_TYPES = {
  clock: {
    label: 'Clock & date',
    description: 'Time, date and week number',
    defaultRegion: 'top_left',
    defaultTitle: '',
    refresh: 0,
    fields: [
      { key: 'format24', label: '24-hour format', type: 'bool', default: true },
      { key: 'showSeconds', label: 'Show seconds', type: 'bool', default: true },
      { key: 'showDate', label: 'Show date', type: 'bool', default: true },
      { key: 'dateStyle', label: 'Date format', type: 'select', default: 'full', options: [
        { value: 'full', label: 'Saturday, 24 October 2026' },
        { value: 'long', label: '24 October 2026' },
        { value: 'medium', label: '24/10/2026' },
      ] },
      { key: 'showWeek', label: 'Show week number', type: 'bool', default: true },
      { key: 'size', label: 'Size', type: 'select', default: 'large', options: [
        { value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }, { value: 'huge', label: 'Huge' },
      ] },
      { key: 'style', label: 'Clock style', type: 'select', default: 'digital', options: [
        { value: 'digital', label: 'Digital' }, { value: 'analog', label: 'Analog' }, { value: 'word', label: 'Word clock' }, { value: 'analogDigital', label: 'Analog + digital' },
      ] },
      { key: 'analogFace', label: 'Clock face', type: 'select', default: 'ticks', help: 'Analog styles only', options: [
        { value: 'minimal', label: 'Minimal' }, { value: 'ticks', label: 'Tick marks' }, { value: 'numbers', label: 'Numbers' }, { value: 'roman', label: 'Roman numerals' },
      ] },
      { key: 'showSecondHand', label: 'Second hand', type: 'bool', default: true, help: 'Analog styles only' },
      { key: 'wordStyle', label: 'Word clock layout', type: 'select', default: 'sentence', showIf: { style: 'word' }, options: [
        { value: 'sentence', label: 'Sentence' }, { value: 'grid', label: 'Letter grid' },
      ] },
      { key: 'wordDialect', label: 'Quarter hours (German)', type: 'select', default: 'standard', showIf: { style: 'word' }, options: [
        { value: 'standard', label: 'viertel nach drei / viertel vor vier' }, { value: 'east', label: 'viertel vier / dreiviertel vier (East German)' },
      ] },
    ],
  },

  weather: {
    label: 'Weather',
    description: 'Current weather, hourly and daily forecast (Open-Meteo)',
    defaultRegion: 'top_right',
    defaultTitle: '',
    refresh: 600,
    fields: [
      ...locationFields,
      { key: 'showCurrent', label: 'Current weather', type: 'bool', default: true },
      { key: 'showDetails', label: 'Feels like, wind & humidity', type: 'bool', default: true },
      { key: 'showSun', label: 'Sunrise and sunset', type: 'bool', default: true },
      { key: 'nowcast', label: 'Rain in the next 2 hours ("Rain from 15:45")', type: 'bool', default: true,
        help: 'In 15-minute steps (in Germany from the DWD high-resolution model). Shown only when rain is coming or falling.' },
      { key: 'nowcastDry', label: 'Also say "No rain in the next 2 hours"', type: 'bool', default: false, showIf: { nowcast: true } },
      { key: 'showHourly', label: 'Hourly forecast', type: 'bool', default: true },
      { key: 'hourlyCount', label: 'Number of hours', type: 'number', default: 6, min: 1, max: 24 },
      { key: 'hourlyStep', label: 'Hour step', type: 'number', default: 2, min: 1, max: 6 },
      { key: 'forecastDays', label: 'Forecast days (0 = off)', type: 'number', default: 5, min: 0, max: 7 },
      { key: 'units', label: 'Units', type: 'select', default: 'metric', options: [
        { value: 'metric', label: '°C, km/h, mm' }, { value: 'imperial', label: '°F, mph, inch' },
      ] },
      { key: 'layout', label: 'Layout', type: 'select', default: 'detailed', options: [
        { value: 'detailed', label: 'Detailed' }, { value: 'compact', label: 'Compact' },
      ] },
      { key: 'extras', label: 'Additional values', type: 'multiselect', default: ['uv', 'windDirection'], options: [
        { value: 'uv', label: 'UV index (now and today\'s maximum)' },
        { value: 'precipitation', label: 'Precipitation today (amount & probability)' },
        { value: 'windDirection', label: 'Wind direction' },
        { value: 'gusts', label: 'Wind gusts' },
        { value: 'pressure', label: 'Air pressure' },
        { value: 'visibility', label: 'Visibility' },
        { value: 'dewPoint', label: 'Dew point' },
        { value: 'cloudCover', label: 'Cloud cover' },
        { value: 'sunshine', label: 'Sunshine duration today' },
      ] },
      { key: 'airQuality', label: 'Air quality (European AQI)', type: 'bool', default: false },
      { key: 'pollen', label: 'Pollen (Europe only)', type: 'multiselect', default: [], options: [
        { value: 'alder', label: 'Alder' }, { value: 'birch', label: 'Birch' }, { value: 'grass', label: 'Grass' },
        { value: 'mugwort', label: 'Mugwort' }, { value: 'ragweed', label: 'Ragweed' },
      ] },
      { key: 'chartStyle', label: 'Hourly forecast display', type: 'select', default: 'icons', options: [
        { value: 'icons', label: 'Icons' },
        { value: 'line', label: 'Temperature curve' },
        { value: 'lineBars', label: 'Temperature curve + precipitation bars' },
      ] },
      { key: 'chartBars', label: 'Bars show', type: 'select', default: 'probability', showIf: { chartStyle: 'lineBars' }, options: [
        { value: 'probability', label: 'Precipitation probability' }, { value: 'amount', label: 'Precipitation amount' },
      ] },
      { key: 'dailyStyle', label: 'Daily forecast display', type: 'select', default: 'table', options: [
        { value: 'table', label: 'Table' }, { value: 'bars', label: 'Temperature range bars' },
      ] },
      { key: 'dailyUv', label: 'UV index per forecast day', type: 'bool', default: false },
      { key: 'animation', label: 'Animated weather icons', type: 'select', default: 'subtle', options: [
        { value: 'off', label: 'Off' },
        { value: 'subtle', label: 'Subtle (current weather only)' },
        { value: 'full', label: 'Full (all icons)' },
      ] },
      { key: 'animatedBackground', label: 'Background effect for rain & snow', type: 'bool', default: false, showIf: { animation: 'full' } },
    ],
  },

  weather_hints: {
    label: 'Weather hints',
    description: 'Umbrella, sunscreen, frost, heat, storm & DWD warnings',
    defaultRegion: 'top_center',
    defaultTitle: '',
    refresh: 600,
    fields: [
      ...locationFields,
      { key: 'lookaheadHours', label: 'Look-ahead (hours)', type: 'number', default: 12, min: 1, max: 48 },
      { key: 'rain', label: 'Rain → "Don\'t forget your umbrella"', type: 'bool', default: true },
      { key: 'rainProbability', label: 'Rain probability from (%)', type: 'number', default: 50, min: 0, max: 100, showIf: { rain: true } },
      { key: 'rainMinMm', label: 'Minimum amount per hour (mm)', type: 'number', default: 0.3, min: 0, max: 20, step: 0.1, showIf: { rain: true } },
      { key: 'uv', label: 'UV index → "Don\'t forget sunscreen"', type: 'bool', default: true },
      { key: 'uvThreshold', label: 'UV index from', type: 'number', default: 5, min: 1, max: 12, showIf: { uv: true } },
      { key: 'snow', label: 'Snowfall', type: 'bool', default: true },
      { key: 'frost', label: 'Frost / ice', type: 'bool', default: true },
      { key: 'frostTemp', label: 'Frost hint at (°C) and below', type: 'number', default: 1, min: -20, max: 10, showIf: { frost: true } },
      { key: 'heat', label: 'Heat', type: 'bool', default: true },
      { key: 'heatTemp', label: 'Heat hint from (°C)', type: 'number', default: 30, min: 20, max: 45, showIf: { heat: true } },
      { key: 'wind', label: 'Storm gusts', type: 'bool', default: true },
      { key: 'windGust', label: 'Gusts from (km/h)', type: 'number', default: 60, min: 20, max: 150, showIf: { wind: true } },
      { key: 'dwdWarnings', label: 'Official DWD warnings (Germany only)', type: 'bool', default: true },
      { key: 'showWhenNone', label: 'Show a positive message in good weather', type: 'bool', default: false },
    ],
  },

  // calendar: plug-in module, see ./modules/calendar.js

  waste: {
    label: 'Waste calendar',
    description: 'Collection dates from an iCal file or fixed intervals',
    defaultRegion: 'middle_right',
    defaultTitle: 'Waste collection',
    refresh: 3600,
    fields: [
      { key: 'service', label: 'Find by town / address (no iCal needed)', type: 'wasteService', default: null, secret: true, help: 'Search your town or waste management company, enter your address and test it. Needs the optional "waste" service (installer question or COMPOSE_PROFILES=waste). Collection types are mapped onto the waste types below via their keywords.' },
      { key: 'sources', label: 'iCal sources (from your waste management company)', type: 'list', itemLabel: 'Source', default: [], fields: [
        { key: 'name', label: 'Name', type: 'text', default: 'Abfuhrkalender' },
        { key: 'url', label: 'iCal URL', type: 'text', default: '', secret: true },
      ] },
      { key: 'manual', label: 'Fixed intervals (without iCal)', type: 'list', itemLabel: 'Interval', default: [], fields: [
        { key: 'type', label: 'Waste type (name as below)', type: 'text', default: 'General waste' },
        { key: 'startDate', label: 'First date', type: 'date', default: '' },
        { key: 'intervalWeeks', label: 'Every x weeks', type: 'number', default: 2, min: 1, max: 52 },
      ] },
      { key: 'types', label: 'Waste types & colors', type: 'list', itemLabel: 'Waste type', default: defaultWasteTypes, fields: [
        { key: 'name', label: 'Name', type: 'text', default: '' },
        { key: 'keywords', label: 'Keywords in entry (comma-separated)', type: 'text', default: '' },
        { key: 'color', label: 'Color', type: 'color', default: '#9ca3af' },
        { key: 'enabled', label: 'Show', type: 'bool', default: true },
      ] },
      { key: 'daysAhead', label: 'Days ahead', type: 'number', default: 21, min: 1, max: 120 },
      { key: 'maxEntries', label: 'Max. collection days', type: 'number', default: 4, min: 1, max: 20 },
      { key: 'showPastDays', label: 'Keep showing past collections for (days, 0 = off)', type: 'number', default: 0, min: 0, max: 7 },
      { key: 'showUnknown', label: 'Show unmatched entries', type: 'bool', default: true },
      { key: 'layout', label: 'Layout', type: 'select', default: 'list', options: [
        { value: 'list', label: 'List' }, { value: 'compact', label: 'Compact (one line per day)' }, { value: 'icons', label: 'Icons side by side' },
      ] },
      { key: 'reminderHour', label: '"Put the bin out today" reminder from hour (day before)', type: 'number', default: 15, min: 0, max: 23 },
    ],
  },

  f1: {
    label: 'Formula 1',
    description: 'Next race with sessions, countdown, track weather & standings',
    defaultRegion: 'middle_left',
    defaultTitle: 'Formula 1',
    refresh: 1800,
    fields: [
      { key: 'showCountdown', label: 'Countdown', type: 'bool', default: true },
      { key: 'showSessions', label: 'Schedule of all sessions', type: 'bool', default: true },
      { key: 'showTrackMap', label: 'Track layout', type: 'bool', default: true },
      { key: 'trackMapSize', label: 'Size of the track layout', type: 'select', default: 'medium', options: [
        { value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' },
      ], showIf: { showTrackMap: true } },
      { key: 'showTrackWeather', label: 'Track weather (race day)', type: 'bool', default: true },
      { key: 'showPreviousWinner', label: 'Last year\'s winner', type: 'bool', default: true },
      { key: 'showLastRace', label: 'Last race podium', type: 'bool', default: true },
      { key: 'showDriverStandings', label: 'Driver standings', type: 'bool', default: true },
      { key: 'showConstructorStandings', label: 'Constructor standings', type: 'bool', default: false },
      { key: 'standingsCount', label: 'Standings entries', type: 'number', default: 5, min: 1, max: 22 },
      { key: 'favoriteDrivers', label: 'Highlight favorite drivers (codes, e.g. VER, HAM)', type: 'text', default: '' },
      { key: 'layout', label: 'Layout', type: 'select', default: 'full', options: [
        { value: 'full', label: 'Full' }, { value: 'compact', label: 'Compact (one or two lines)' },
      ], help: 'Compact shows only the race, the next session with countdown and the leader while a session is live – for small areas.' },
      { key: 'liveTiming', label: 'Live positions during a session', type: 'bool', default: true,
        help: 'From OpenF1 (free). Real-time data during a session is reserved for OpenF1 sponsors – without it the classification appears about 30 minutes after the session ends (marked as delayed).' },
      { key: 'liveCount', label: 'Positions shown (live / qualifying)', type: 'number', default: 10, min: 1, max: 22 },
      { key: 'showQualifying', label: 'Qualifying / sprint result of the weekend', type: 'bool', default: true },
      { key: 'trackTime', label: 'Session times in track time', type: 'select', default: 'off', options: [
        { value: 'off', label: 'Off' }, { value: 'beside', label: 'Beside the local time' }, { value: 'only', label: 'Track time only' },
      ] },
      { key: 'showTrackInfo', label: 'Track info (laps, distance, lap record)', type: 'bool', default: true },
    ],
  },

  transit: {
    label: 'Public transport',
    description: 'Live departure board for a stop (EFA networks or HAFAS-REST)',
    defaultRegion: 'bottom_left',
    defaultTitle: 'Departures',
    refresh: 30,
    fields: [
      { key: 'provider', label: 'Provider', type: 'select', default: 'efa', options: [
        { value: 'efa', label: 'EFA (transit association)' }, { value: 'hafas', label: 'HAFAS-REST (e.g. db-rest / transport.rest)' },
      ] },
      { key: 'efaPreset', label: 'Transit network', type: 'select', default: 'vvs', options: EFA_PRESETS.map(({ value, label }) => ({ value, label })), showIf: { provider: 'efa' },
        help: 'Most networks also find stops all over Germany, but real-time data usually only comes from the network of your region.' },
      { key: 'baseUrl', label: 'Base URL', type: 'text', default: '', placeholder: 'https://v6.vbb.transport.rest', showIf: { _transitCustom: true },
        help: 'HAFAS-REST: e.g. https://v6.vbb.transport.rest (Berlin/Brandenburg) or your own db-rest instance. The public v6.db.transport.rest has been shut down. Outside Berlin, EFA is usually the better choice.' },
      { key: 'stop', label: 'Stop', type: 'transitStop', default: null },
      { key: 'limit', label: 'Number of departures', type: 'number', default: 8, min: 1, max: 30 },
      { key: 'walkMinutes', label: 'Walk to stop (min., hide earlier departures)', type: 'number', default: 0, min: 0, max: 60 },
      { key: 'categories', label: 'Modes of transport', type: 'multiselect', default: TRANSIT_CATEGORIES.map((c) => c.value), options: TRANSIT_CATEGORIES },
      { key: 'lines', label: 'Only these lines (comma-separated, empty = all)', type: 'text', default: '' },
      { key: 'excludeDestinations', label: 'Hide destinations (comma-separated)', type: 'text', default: '' },
      { key: 'viaStops', label: 'Only departures that stop at (comma-separated)', type: 'text', default: '', placeholder: 'Augustusplatz, Hauptbahnhof',
        help: 'Shows only departures that stop at one of these stops later on (part of the name is enough). Works with EFA networks that provide stop sequences (e.g. Saxony, Bavaria) and HAFAS.' },
      { key: 'showVia', label: 'Show the matching stop ("via …")', type: 'bool', default: true },
      { key: 'hideCancelled', label: 'Hide cancelled departures', type: 'bool', default: false },
      { key: 'showDisruptions', label: 'Disruptions and construction work of these lines', type: 'bool', default: true,
        help: 'Messages of the transport company (rail replacement buses, diversions, …) for the lines shown here.' },
      { key: 'disruptionsMax', label: 'Max. messages', type: 'number', default: 2, min: 1, max: 6, showIf: { showDisruptions: true } },
      { key: 'disruptionDetails', label: 'Show the message text (not only the title)', type: 'bool', default: false, showIf: { showDisruptions: true } },
      { key: 'timeMode', label: 'Time display', type: 'select', default: 'relative', options: [
        { value: 'relative', label: 'in x min' }, { value: 'absolute', label: 'Time' }, { value: 'both', label: 'Both' },
      ] },
      { key: 'showPlatform', label: 'Show platform', type: 'bool', default: true },
      { key: 'showDelay', label: 'Show delay', type: 'bool', default: true },
      { key: 'goNow', label: 'Leave-now indicator', type: 'bool', default: false, help: 'Traffic light based on the walking time to the stop' },
      { key: 'bufferMinutes', label: 'Buffer (min.)', type: 'number', default: 2, min: 0, max: 30, showIf: { goNow: true } },
      { key: 'rushMinutes', label: 'Time saved by hurrying (min.)', type: 'number', default: 3, min: 0, max: 30, showIf: { goNow: true } },
      { key: 'hideUnreachable', label: 'Hide unreachable departures', type: 'bool', default: true, showIf: { goNow: true } },
      { key: 'goNowStyle', label: 'Indicator style', type: 'select', default: 'dot', showIf: { goNow: true }, options: [
        { value: 'dot', label: 'Coloured dot' }, { value: 'row', label: 'Tinted row' }, { value: 'banner', label: 'Banner above the table' },
      ] },
      { key: 'goNowLines', label: 'Banner: only these lines (comma-separated, empty = all)', type: 'text', default: '', showIf: { goNow: true, goNowStyle: 'banner' } },
    ],
  },

  flights: {
    label: 'Aircraft map',
    description: 'Live map of nearby aircraft (own ADS-B stick or adsb.lol)',
    defaultRegion: 'middle_center',
    defaultTitle: 'Airspace',
    refresh: 5,
    fields: [
      { key: 'source', label: 'Data source', type: 'select', default: 'adsblol', options: [
        { value: 'local', label: 'Own ADS-B receiver (readsb / ultrafeeder)' },
        { value: 'adsblol', label: 'adsb.lol (online, no stick)' },
        { value: 'airplaneslive', label: 'airplanes.live (online, no stick)' },
      ] },
      { key: 'localUrl', label: 'aircraft.json URL', type: 'text', default: 'http://ultrafeeder/data/aircraft.json', showIf: { source: 'local' } },
      ...locationFields,
      { key: 'display', label: 'Display', type: 'select', default: 'map', options: [
        { value: 'map', label: 'Map with all aircraft' },
        { value: 'nearest', label: 'Nearest aircraft (photo, route, map)' },
        { value: 'both', label: 'Map with all aircraft + nearest aircraft' },
      ] },
      { key: 'radiusKm', label: 'Radius (km)', type: 'number', default: 40, min: 5, max: 400 },
      { key: 'zoom', label: 'Zoom level', type: 'number', default: 9, min: 4, max: 14 },
      { key: 'height', label: 'Map height (% of screen height, 0 = fit to free space)', type: 'number', default: 0, min: 0, max: 100 },
      { key: 'refreshSeconds', label: 'Refresh (sec.)', type: 'number', default: 5, min: 2, max: 600,
        help: 'Applies to your own receiver. Online sources are updated at most every 3 minutes (adsb.lol allows about 500 requests per day) – for a live map use your own ADS-B stick.' },
      { key: 'maxAltitudeFt', label: 'Max. altitude (ft, 0 = all)', type: 'number', default: 0, min: 0, max: 60000 },
      { key: 'showLabels', label: 'Callsigns on the map', type: 'bool', default: true },
      { key: 'showRings', label: 'Range rings', type: 'bool', default: true },
      { key: 'showList', label: 'List of nearest aircraft', type: 'bool', default: true },
      { key: 'listCount', label: 'Entries in list', type: 'number', default: 5, min: 1, max: 20 },
      { key: 'units', label: 'Units', type: 'select', default: 'ft_kmh', options: [
        { value: 'ft_kmh', label: 'ft, km/h, km' }, { value: 'metric', label: 'm, km/h, km' },
        { value: 'aviation', label: 'ft, kt, NM' }, { value: 'imperial', label: 'ft, mph, mi' },
      ] },
      { key: 'altUnit', label: 'Altitude in', type: 'select', default: 'auto', options: [
        { value: 'auto', label: 'As in "Units"' }, { value: 'ft', label: 'Feet (ft)' }, { value: 'm', label: 'Metres (m)' }, { value: 'km', label: 'Kilometres (km)' },
      ] },
      { key: 'vrateUnit', label: 'Climb / descent rate in', type: 'select', default: 'auto', options: [
        { value: 'auto', label: 'As in "Units"' }, { value: 'fpm', label: 'ft/min' }, { value: 'ms', label: 'm/s' }, { value: 'mmin', label: 'm/min' },
      ] },
      { key: 'showType', label: 'Aircraft type in plain text (e.g. Boeing 777-300ER)', type: 'bool', default: true },
      { key: 'showYear', label: 'Nearest aircraft: year of manufacture (when known)', type: 'bool', default: false,
        help: 'From the open tar1090 aircraft database (downloaded once, ~8 MB). Mostly known for US-registered aircraft.' },
      { key: 'spotAirborneOnly', label: 'Nearest aircraft: only airborne', type: 'bool', default: true },
      { key: 'spotMinAltitudeFt', label: 'Nearest aircraft: min. altitude (ft, 0 = any)', type: 'number', default: 0, min: 0, max: 40000 },
      { key: 'spotRequireCallsign', label: 'Nearest aircraft: ignore aircraft without callsign', type: 'bool', default: false },
      { key: 'showRoute', label: 'Nearest aircraft: route (adsb.lol)', type: 'bool', default: true },
      { key: 'routeOnMap', label: 'Nearest aircraft: flight path on the map (flown / remaining)', type: 'bool', default: true },
      { key: 'spotMapView', label: 'Nearest aircraft: map shows', type: 'select', default: 'near', options: [
        { value: 'near', label: 'Me and the aircraft (close-up)' }, { value: 'route', label: 'The whole route (origin → destination)' },
      ] },
      { key: 'showPhoto', label: 'Nearest aircraft: photo (planespotters.net)', type: 'bool', default: true },
      { key: 'showSquawk', label: 'Nearest aircraft: squawk', type: 'bool', default: false },
      { key: 'trailLength', label: 'Nearest aircraft: track trail (positions, 0 = off)', type: 'number', default: 20, min: 0, max: 120 },
      { key: 'tiles', label: 'Map style', type: 'select', default: 'esri_dark', options: [
        { value: 'esri_dark', label: 'Dark (Esri Dark Gray)' }, { value: 'osm_dark', label: 'OpenStreetMap dark' }, { value: 'osm', label: 'OpenStreetMap light' }, { value: 'custom', label: 'Custom tile URL' },
      ] },
      { key: 'tileUrl', label: 'Tile URL ({z}/{x}/{y})', type: 'text', default: '', placeholder: 'https://tile.example.com/{z}/{x}/{y}.png', showIf: { tiles: 'custom' } },
    ],
  },

  camera: {
    label: 'Camera (RTSP)',
    description: 'RTSP camera streams via go2rtc – live video or snapshot',
    defaultRegion: 'bottom_right',
    defaultTitle: '',
    refresh: 0,
    fields: [
      { key: 'streams', label: 'Streams', type: 'list', itemLabel: 'Stream', default: [], fields: [
        { key: 'name', label: 'Name', type: 'text', default: 'Kamera' },
        { key: 'url', label: 'RTSP URL', type: 'text', default: '', secret: true, placeholder: 'rtsp://user:pass@192.168.1.20:554/stream2' },
        { key: 'enabled', label: 'Enabled', type: 'bool', default: true },
      ] },
      { key: 'mode', label: 'Mode', type: 'select', default: 'snapshot', options: [
        { value: 'snapshot', label: 'Snapshot (easy on the Raspberry Pi)' }, { value: 'live', label: 'Live video (MSE/WebRTC)' },
      ] },
      { key: 'refreshSeconds', label: 'Snapshot refresh (sec.)', type: 'number', default: 5, min: 1, max: 600, showIf: { mode: 'snapshot' } },
      { key: 'width', label: 'Width (% of column)', type: 'number', default: 70, min: 20, max: 100 },
      { key: 'columns', label: 'Columns', type: 'number', default: 1, min: 1, max: 4 },
      { key: 'showName', label: 'Show names', type: 'bool', default: true },
    ],
  },

  greeting: {
    label: 'Greeting',
    description: 'Rotating messages depending on the time of day',
    defaultRegion: 'bottom_center',
    defaultTitle: '',
    refresh: 0,
    fields: [
      { key: 'name', label: 'Name (for {name})', type: 'text', default: '' },
      { key: 'morning', label: 'Morning (5–11 am), one line per message', type: 'textarea', default: (t) => t('Good morning{name}!\nHave a great day!\nHad your coffee yet?') },
      { key: 'afternoon', label: 'Afternoon (11 am–5 pm)', type: 'textarea', default: (t) => t('Good afternoon{name}!\nHalfway there – keep it up!') },
      { key: 'evening', label: 'Evening (5–10 pm)', type: 'textarea', default: (t) => t('Good evening{name}!\nTime to relax.\nNice to see you.') },
      { key: 'night', label: 'Night (10 pm–5 am)', type: 'textarea', default: (t) => t('Good night{name}!\nSleep well.') },
      { key: 'intervalSeconds', label: 'Change every (sec.)', type: 'number', default: 60, min: 5, max: 3600 },
      { key: 'size', label: 'Size', type: 'select', default: 'large', options: [
        { value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' },
      ] },
    ],
  },

  text: {
    label: 'Free text',
    description: 'Custom text, note or Wi-Fi info',
    defaultRegion: 'bottom_bar',
    defaultTitle: '',
    refresh: 0,
    fields: [
      { key: 'content', label: 'Text', type: 'textarea', default: '' },
      { key: 'align', label: 'Alignment', type: 'select', default: 'center', options: [
        { value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' },
      ] },
      { key: 'size', label: 'Size', type: 'select', default: 'medium', options: [
        { value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' },
      ] },
    ],
  },
};

for (const { type, ...schema } of PLUGIN_MODULES) MODULE_TYPES[type] = schema;

// `group` = tab in the admin's "General" view (see GENERAL_GROUPS).
export const GENERAL_GROUPS = [
  { id: 'basics', label: 'Basics' },
  { id: 'look', label: 'Appearance' },
  { id: 'pages', label: 'Page rotation' },
  { id: 'night', label: 'Night mode' },
  { id: 'system', label: 'System' },
  { id: 'sensors', label: 'Sensors' },
  { id: 'notify', label: 'Notifications' },
  { id: 'backup', label: 'Backup' },
  { id: 'assistant', label: 'AI assistant' },
];

export const GENERAL_FIELDS = [
  { group: 'basics', key: 'name', label: 'Mirror name', type: 'text', default: 'Magic Mirror' },
  { group: 'basics', key: 'location', label: 'Location (weather, flights, …)', type: 'location', default: { name: 'Berlin', lat: 52.52, lon: 13.405 } },
  { group: 'basics', key: 'timezone', label: 'Time zone', type: 'timezone', default: 'Europe/Berlin' },
  { group: 'basics', key: 'displays', label: 'Mirrors (several screens with their own pages)', type: 'list', itemLabel: 'Mirror', default: [], fields: [
    { key: 'name', label: 'Name', type: 'text', default: '', placeholder: 'Flur' },
    { key: 'id', label: 'URL name', type: 'text', default: '', placeholder: 'flur' },
  ], help: 'Open a mirror as http://<server>:8080/?display=<URL name> (kiosk: MIRROR_URL in .env). Each page can then be limited to some mirrors; without a URL name a mirror shows all pages.' },
  { group: 'basics', key: 'locale', label: 'Language & format', type: 'select', default: DEFAULT_LOCALE, options: [
    { value: 'de-DE', label: 'Deutsch (Deutschland)' }, { value: 'de-AT', label: 'Deutsch (Österreich)' }, { value: 'de-CH', label: 'Deutsch (Schweiz)' }, { value: 'en-GB', label: 'English (UK)' }, { value: 'en-US', label: 'English (US)' },
  ] },

  { group: 'look', key: 'fontScale', label: 'Font size (factor)', type: 'number', default: 1, min: 0.5, max: 3, step: 0.05,
    help: 'About 1 for reading from 1 m, 1.3–1.5 from 2 m.' },
  { group: 'look', key: 'fontFamily', label: 'Font', type: 'select', default: 'inter', options: [
    { value: 'inter', label: 'Inter (modern, default)' }, { value: 'system', label: 'System font' }, { value: 'serif', label: 'Serif' }, { value: 'mono', label: 'Monospace' },
  ] },
  { group: 'look', key: 'fontWeight', label: 'Font weight', type: 'select', default: '300', options: [
    { value: '200', label: 'Thin' }, { value: '300', label: 'Light (default)' }, { value: '400', label: 'Regular' }, { value: '500', label: 'Medium' },
  ] },
  { group: 'look', key: 'textColor', label: 'Text color', type: 'color', default: '#ffffff' },
  { group: 'look', key: 'accentColor', label: 'Accent color', type: 'color', default: '#7dd3fc' },
  { group: 'look', key: 'background', label: 'Background', type: 'color', default: '#000000' },
  { group: 'look', key: 'padding', label: 'Margin (% of screen size)', type: 'number', default: 3, min: 0, max: 15, step: 0.5 },
  { group: 'look', key: 'rotation', label: 'Rotate screen', type: 'select', default: '0', options: [
    { value: '0', label: '0°' }, { value: '90', label: '90° (portrait)' }, { value: '180', label: '180°' }, { value: '270', label: '270° (portrait)' },
  ] },
  { group: 'look', key: 'burnInShift', label: 'Burn-in protection (shift the content slightly)', type: 'bool', default: false,
    help: 'Moves everything a few pixels every few minutes, so static parts such as the clock do not burn into OLED, plasma or old screens. Hardly noticeable.' },
  { group: 'look', key: 'burnInPixels', label: 'Shift by up to (pixels)', type: 'number', default: 6, min: 2, max: 30, showIf: { burnInShift: true } },
  { group: 'look', key: 'burnInMinutes', label: 'Shift every (minutes)', type: 'number', default: 3, min: 1, max: 60, showIf: { burnInShift: true } },
  { group: 'look', key: 'showTitles', label: 'Show module titles', type: 'bool', default: true },
  { group: 'look', key: 'hideCursor', label: 'Hide mouse cursor', type: 'bool', default: true },

  { group: 'pages', key: 'rotatePages', label: 'Rotate pages automatically', type: 'bool', default: true },
  { group: 'pages', key: 'transition', label: 'Page transition', type: 'select', default: 'fade', options: [
    { value: 'fade', label: 'Fade' }, { value: 'slide', label: 'Slide' }, { value: 'none', label: 'None' },
  ] },
  { group: 'pages', key: 'pageIndicator', label: 'Show page indicator', type: 'bool', default: true },
  { group: 'pages', key: 'indicatorStyle', label: 'Page indicator style', type: 'select', default: 'dots', options: [
    { value: 'dots', label: 'Dots' }, { value: 'bar', label: 'Progress bar until the next page' }, { value: 'both', label: 'Dots and progress bar' },
  ], showIf: { pageIndicator: true } },

  { group: 'night', key: 'dimEnabled', label: 'Night mode', type: 'bool', default: false },
  { group: 'night', key: 'nightTrigger', label: 'Night begins', type: 'select', default: 'time', options: [
    { value: 'time', label: 'At fixed times' }, { value: 'sun', label: 'At sunset (until sunrise)' },
  ], showIf: { dimEnabled: true } },
  { group: 'night', key: 'dimFrom', label: 'Dim from', type: 'time', default: '23:00', showIf: { dimEnabled: true, nightTrigger: 'time' } },
  { group: 'night', key: 'dimTo', label: 'Dim until', type: 'time', default: '06:00', showIf: { dimEnabled: true, nightTrigger: 'time' } },
  { group: 'night', key: 'nightOffset', label: 'Minutes after sunset / before sunrise', type: 'number', default: 0, min: -180, max: 180, showIf: { dimEnabled: true, nightTrigger: 'sun' },
    help: 'Negative values start the night before sunset.' },
  { group: 'night', key: 'nightMode', label: 'At night', type: 'select', default: 'dim', options: [
    { value: 'dim', label: 'Dim everything' }, { value: 'clock', label: 'Show only the clock (dimmed)' }, { value: 'off', label: 'Switch the screen off' },
  ], showIf: { dimEnabled: true },
    help: 'With the kiosk on the Pi, "Switch the screen off" really switches it off: via HDMI-CEC on a TV, otherwise by stopping the HDMI signal so a monitor goes to standby (it then wakes a little slower because the browser restarts).' },
  { group: 'night', key: 'dimBrightness', label: 'Brightness at night (%)', type: 'number', default: 30, min: 0, max: 100, showIf: { dimEnabled: true, nightMode: ['dim', 'clock'] } },

  { group: 'system', key: 'ecoMode', label: 'Power-saving mode (Raspberry Pi 3)', type: 'bool', default: false,
    help: 'Less work for small hardware: aircraft map every 15 s instead of every 5 s, no weather animation, no blur or shadow effects, clocks without seconds, simple page changes, compressed transfers and a memory limit for the server (it restarts briefly when you switch).' },
  { group: 'system', key: 'autoReloadHours', label: 'Reload page automatically every x hours (0 = never)', type: 'number', default: 12, min: 0, max: 168 },
  { group: 'system', key: 'shutdownAt', label: 'Shut down the Raspberry Pi daily at (empty = never)', type: 'text', default: '', placeholder: '23:30',
    help: 'Needs the updater (profile "autoupdate"). A Raspberry Pi cannot switch itself back on – it starts again when its power returns, e.g. with a smart plug that switches off a few minutes later and on again in the morning. Usually "screen off" in the night mode is the better choice: it saves almost as much and is back at once.' },
  { group: 'system', key: 'rebootAt', label: 'Restart the Raspberry Pi daily at (empty = never)', type: 'text', default: '', placeholder: '04:30',
    help: 'A daily restart keeps a small Pi fresh (memory, browser). Needs the updater.' },
  { group: 'sensors', key: 'presenceEntity', label: 'Presence sensor (Home Assistant entity)', type: 'text', default: '', placeholder: 'binary_sensor.hallway_motion',
    help: 'Motion or presence sensor, a person ("home") or a helper (input_boolean). The screen switches off when nobody was there for the time below and on again as soon as someone comes (all updates pause meanwhile). Empty = off.' },
  { group: 'sensors', key: 'presenceOffMinutes', label: 'Screen off after x minutes without presence', type: 'number', default: 10, min: 1, max: 240 },
  { group: 'sensors', key: 'luxEntity', label: 'Light sensor (Home Assistant entity, lux)', type: 'text', default: '', placeholder: 'sensor.hallway_illuminance',
    help: 'The mirror gets darker in a dark room and fully bright in daylight. Combined with the night mode, the darker of both wins. Empty = off.' },
  { group: 'sensors', key: 'luxDark', label: 'Dark at (lux)', type: 'number', default: 5, min: 0, max: 1000 },
  { group: 'sensors', key: 'luxBright', label: 'Fully bright from (lux)', type: 'number', default: 300, min: 1, max: 100000 },
  { group: 'sensors', key: 'luxMinBrightness', label: 'Brightness when dark (%)', type: 'number', default: 25, min: 0, max: 100 },
  { group: 'sensors', key: 'sensorHaUrl', label: 'Home Assistant URL (empty = from the Home Assistant module)', type: 'text', default: '', secret: true, placeholder: 'http://homeassistant.local:8123' },
  { group: 'sensors', key: 'sensorHaToken', label: 'Long-lived access token (empty = from the Home Assistant module)', type: 'text', default: '', secret: true,
    help: 'Alternatively, a Home Assistant automation can switch the screen via the control API (General → System), e.g. screen/on on motion.' },
  { group: 'notify', key: 'notifyDuration', label: 'Show notifications for (seconds)', type: 'number', default: 15, min: 3, max: 600,
    help: 'Notifications appear as a card at the top of the mirror. Send them via the control API (General → System): <mirror address>/api/control/notify?title=Washing machine&message=done – optionally level=info|success|warn|alert, duration=30 and wake=true (switches a dark screen on; alerts do that by default).' },
  { group: 'notify', key: 'ntfyTopicUrl', label: 'ntfy topic (optional)', type: 'text', default: '', secret: true, placeholder: 'https://ntfy.sh/my-mirror-x7k2',
    help: 'Every message to this ntfy topic appears on the mirror – handy from scripts, Home Assistant or the ntfy app. Priority 4 = warning, 5 = alert. Use a long, random topic name on ntfy.sh (anyone who knows it can send).' },
  { group: 'notify', key: 'ntfyToken', label: 'ntfy access token (only for protected topics)', type: 'text', default: '', secret: true },
  { group: 'backup', key: 'backupEnabled', label: 'Back up automatically every night', type: 'bool', default: false,
    help: 'Saves the configuration, its history, the accounts and the module data as an archive (the last ones are kept on the Pi and can be downloaded under Import / Export). It contains your tokens and passwords – keep copies in a safe place.' },
  { group: 'backup', key: 'backupTime', label: 'Time', type: 'text', default: '03:30', placeholder: '03:30', showIf: { backupEnabled: true },
    help: 'If the mirror was off at that time, the backup follows after the next start.' },
  { group: 'backup', key: 'backupKeep', label: 'Number of backups to keep', type: 'number', default: 7, min: 1, max: 60 },
  { group: 'backup', key: 'backupUsb', label: 'Also copy to a USB stick on the Pi', type: 'bool', default: false,
    help: 'Uses a stick named "MMBACKUP" or else the first USB stick (FAT, exFAT or ext4) and saves into the folder "magicmirror-backups". Needs the updater (profile "autoupdate").' },
  { group: 'backup', key: 'backupSmb', label: 'Also copy to a network share (SMB / NAS)', type: 'bool', default: false },
  { group: 'backup', key: 'backupSmbShare', label: 'Share (//server/share/folder)', type: 'text', default: '', placeholder: '//nas.local/backup/magicmirror', showIf: { backupSmb: true },
    help: 'Needs the updater (profile "autoupdate").' },
  { group: 'backup', key: 'backupSmbUser', label: 'User name', type: 'text', default: '', secret: true, showIf: { backupSmb: true } },
  { group: 'backup', key: 'backupSmbPassword', label: 'Password', type: 'text', default: '', secret: true, showIf: { backupSmb: true } },
  { group: 'backup', key: 'backupWebdav', label: 'Also upload via WebDAV (Nextcloud, …)', type: 'bool', default: false },
  { group: 'backup', key: 'backupWebdavUrl', label: 'Folder URL', type: 'text', default: '', secret: true, placeholder: 'https://cloud.example.com/remote.php/dav/files/<user>/Backups/magicmirror', showIf: { backupWebdav: true },
    help: 'Nextcloud: Files → Settings (bottom left) shows the WebDAV address; append a folder. Use an app password (Settings → Security).' },
  { group: 'backup', key: 'backupWebdavUser', label: 'User name', type: 'text', default: '', secret: true, showIf: { backupWebdav: true } },
  { group: 'backup', key: 'backupWebdavPassword', label: 'Password / app password', type: 'text', default: '', secret: true, showIf: { backupWebdav: true } },
  { group: 'system', key: 'controlToken', label: 'Token for the control API (Homey, Shortcuts, Home Assistant …)', type: 'text', default: '', secret: true, generate: true,
    help: 'Switch the screen, change pages or shut down via HTTP: <mirror address>/api/control/… with the header "Authorization: Bearer <this token>" (or ?token=… for tools without headers). Commands: screen/on, screen/off, screen/night, screen/auto (optionally ?minutes=60), page/next, page/prev, page/<page name>, page/hold, page/resume, reload, power/shutdown, power/reboot, status. Empty = API off. Changing the token locks out old automations.' },
  // AI assistant in the admin (sets up pages and modules from a description)
  { group: 'assistant', key: 'assistantApiKey', label: 'Claude API key', type: 'text', default: '', secret: true, placeholder: 'sk-ant-…',
    help: 'Create a key at platform.claude.com (API keys). Each request is billed to your Anthropic account. The assistant sees your pages and modules without passwords, tokens or private URLs.' },
  { group: 'assistant', key: 'assistantModel', label: 'Model', type: 'select', default: 'claude-opus-5-5', options: [
    { value: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best results)' },
    { value: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5 (faster, cheaper)' },
    { value: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (fastest, cheapest)' },
  ] },
];

export function uid(prefix = 'm') {
  return prefix + '_' + Math.random().toString(36).slice(2, 10);
}

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

const identity = (s) => s;

// A time zone the runtime knows – with any other one all date formatting throws.
export function validTimezone(tz) {
  if (typeof tz !== 'string' || !tz) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// URL name of a mirror (general.displays): "Bad oben" → "bad-oben"; without one, from its name.
export const displaySlug = (s) => String(s || '').toLowerCase().replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const displayId = (d) => displaySlug(d?.id || d?.name);

function coerce(field, value, t) {
  const def = typeof field.default === 'function' ? field.default(t) : field.default;
  if (value === undefined || value === null) {
    return field.type === 'location' || field.type === 'transitStop' ? (value === null ? null : clone(def)) : clone(def);
  }
  switch (field.type) {
    case 'bool': return value === true || value === 'true';
    case 'number': {
      let n = Number(value);
      if (!Number.isFinite(n)) n = def;
      if (field.min !== undefined) n = Math.max(field.min, n);
      if (field.max !== undefined) n = Math.min(field.max, n);
      return n;
    }
    case 'timezone': return validTimezone(String(value).trim()) ? String(value).trim() : def;
    case 'select': return field.options.some((o) => o.value === String(value)) ? String(value) : def;
    case 'multiselect': return Array.isArray(value) ? value.filter((v) => field.options.some((o) => o.value === v)) : clone(def);
    case 'list': return Array.isArray(value) ? value.filter((v) => v && typeof v === 'object').map((item) => applyDefaults(field.fields, item, t)) : clone(def);
    case 'location': {
      const lat = Number(value.lat), lon = Number(value.lon);
      return Number.isFinite(lat) && Number.isFinite(lon) ? { name: String(value.name || ''), lat, lon } : null;
    }
    case 'transitStop': return value.id ? { id: String(value.id), name: String(value.name || value.id) } : null;
    case 'wasteService': {
      if (typeof value !== 'object' || !/^[a-z0-9_]+$/.test(String(value.source || ''))) return null;
      const obj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? clone(o) : {});
      return {
        source: String(value.source), title: String(value.title || value.source), args: obj(value.args), labels: obj(value.labels),
        // arguments that came with the picked service (not typed by the user) – the admin hides them
        ...(Array.isArray(value.presets) ? { presets: value.presets.map(String) } : {}),
      };
    }
    default: return String(value);
  }
}

export function applyDefaults(fields, values = {}, t = identity) {
  const out = {};
  for (const f of fields) out[f.key] = coerce(f, values[f.key], t);
  return out;
}

export function defaultModule(type, extra = {}, locale = DEFAULT_LOCALE) {
  const t = MODULE_TYPES[type];
  const tr = translator(langOf(locale));
  return {
    id: uid('m'),
    type,
    enabled: true,
    title: tr(t.defaultTitle),
    pages: ['*'],
    region: t.defaultRegion,
    order: 0,
    height: 'auto',
    width: 'full',
    onlyWithContent: false,
    placements: {},
    insteadOf: '',
    schedule: normalizeSchedule(null),
    settings: applyDefaults(t.fields, {}, tr),
    ...extra,
  };
}

export function defaultConfig(locale = DEFAULT_LOCALE) {
  const t = translator(langOf(locale));
  const m = (type, region, pages, order, extra = {}) => {
    const mod = defaultModule(type, { region, pages, order, ...extra }, locale);
    mod.id = 'm_' + type;
    return mod;
  };
  return {
    version: 1,
    general: applyDefaults(GENERAL_FIELDS, { locale }, t),
    pages: [
      { id: 'home', name: t('Home'), duration: 45, enabled: true },
      { id: 'more', name: t('On the go'), duration: 25, enabled: true },
    ],
    modules: [
      m('clock', 'top_left', ['*'], 0),
      m('weather', 'top_right', ['*'], 0),
      m('weather_hints', 'top_center', ['*'], 0),
      m('calendar', 'middle_left', ['home'], 0),
      m('waste', 'middle_right', ['home'], 0),
      m('greeting', 'bottom_center', ['home'], 0),
      m('f1', 'middle_left', ['more'], 0),
      m('flights', 'middle_center', ['more'], 0),
      m('transit', 'middle_right', ['more'], 0, { enabled: false }),
      m('camera', 'bottom_right', ['more'], 0, { enabled: false }),
    ],
  };
}

// fallbackLocale decides the language of defaults when the input has none.
// Older configs had a "use global location" switch next to the location.
function migrateSettings(settings) {
  if (!settings || typeof settings !== 'object' || !('useGlobalLocation' in settings)) return settings || {};
  const { useGlobalLocation, ...rest } = settings;
  return useGlobalLocation === false ? rest : { ...rest, location: null };
}

function normalizePlacements(p, pageIds) {
  const out = {};
  if (!p || typeof p !== 'object') return out;
  for (const [page, v] of Object.entries(p)) {
    if (!pageIds.has(page) || !v || !REGION_IDS.has(v.region)) continue;
    out[page] = { region: v.region, order: Number.isFinite(Number(v.order)) ? Number(v.order) : 0 };
    if (v.width === 'half' || v.width === 'full') out[page].width = v.width;
    if (v.height === 'fill' || v.height === 'auto') out[page].height = v.height;
  }
  return out;
}

// Where and how large a module is on a page: its own placement there, else its defaults.
export function placementOn(m, pageId) {
  const p = m.placements?.[pageId];
  const width = p?.width || m.width || 'full';
  const height = p?.height || m.height || 'auto';
  return p ? { region: p.region, order: p.order, width, height } : { region: m.region, order: m.order, width, height };
}

export function normalizeConfig(input, fallbackLocale = DEFAULT_LOCALE) {
  const c = input && typeof input === 'object' ? input : {};
  const d = defaultConfig(c.general?.locale || fallbackLocale);
  const tr = translator(langOf(d.general.locale));
  const general = applyDefaults(GENERAL_FIELDS, { ...d.general, ...(c.general || {}) }, tr);
  // mirrors: URL names become slugs ("Bad oben" → "bad-oben"), unique
  const displayIds = new Set();
  general.displays = general.displays
    .map((x) => ({ name: String(x.name || ''), id: displayId(x) }))
    .filter((x) => x.id && !displayIds.has(x.id) && displayIds.add(x.id));

  const seen = new Set();
  let pages = (Array.isArray(c.pages) && c.pages.length ? c.pages : d.pages)
    .filter((p) => p && typeof p === 'object')
    .map((p) => {
      let id = String(p.id || uid('p')).replace(/[^\w-]/g, '_');
      while (seen.has(id) || id === '*') id = uid('p');
      seen.add(id);
      const duration = Math.min(3600, Math.max(5, Number(p.duration) || 30));
      const options = normalizePageOptions(p);
      // the same URL names as above; mirrors that no longer exist do not hide the page
      options.displays = [...new Set(options.displays.map(displaySlug))].filter((x) => displayIds.has(x));
      return { id, name: String(p.name || tr('Page')), duration, enabled: p.enabled !== false, ...options };
    });
  if (!pages.length) pages = d.pages;
  const pageIds = new Set(pages.map((p) => p.id));

  const seenMods = new Set();
  const modules = (Array.isArray(c.modules) ? c.modules : d.modules)
    .filter((m) => m && MODULE_TYPES[m.type])
    .map((m, i) => {
      const t = MODULE_TYPES[m.type];
      let id = String(m.id || uid('m')).replace(/[^\w-]/g, '_');
      while (seenMods.has(id)) id = uid('m');
      seenMods.add(id);
      let mp = Array.isArray(m.pages) ? m.pages.filter((p) => p === '*' || pageIds.has(p)) : ['*'];
      if (mp.includes('*')) mp = ['*'];
      // no page (yet) is fine: the module waits in the list until it is placed on a page
      return {
        id,
        type: m.type,
        enabled: m.enabled !== false,
        title: typeof m.title === 'string' ? m.title : tr(t.defaultTitle),
        pages: mp,
        region: REGION_IDS.has(m.region) ? m.region : t.defaultRegion,
        order: Number.isFinite(Number(m.order)) ? Number(m.order) : i,
        // own position per page ({ pageId: { region, order } }); other pages use region/order
        placements: normalizePlacements(m.placements, pageIds),
        // "fill" = take all free space in its column (extends into empty areas below/above)
        height: m.height === 'fill' ? 'fill' : 'auto',
        // "half": two such modules sit side by side in their area
        width: m.width === 'half' ? 'half' : 'full',
        // "only show when …" (see ./conditions.js)
        onlyWithContent: m.onlyWithContent === true,
        // shown only while this other module is hidden (stand-in / fallback)
        insteadOf: typeof m.insteadOf === 'string' && m.insteadOf !== m.id ? m.insteadOf : '',
        schedule: normalizeSchedule(m.schedule),
        settings: applyDefaults(t.fields, migrateSettings(m.settings), tr),
      };
    });

  return { version: 1, general, pages, modules, updatedAt: c.updatedAt || null };
}

function stripFields(fields, values) {
  for (const f of fields) {
    if (f.secret) delete values[f.key];
    else if (f.type === 'list' && Array.isArray(values[f.key])) values[f.key].forEach((item) => stripFields(f.fields, item));
  }
}

// Config for the (unauthenticated) mirror – without URLs/credentials.
export function publicConfig(cfg) {
  const c = clone(cfg);
  for (const m of c.modules) stripFields(MODULE_TYPES[m.type].fields, m.settings);
  if (c.general) stripFields(GENERAL_FIELDS, c.general);
  return c;
}

export function resolveLocation(settings, general) {
  if (settings?.location) return settings.location;
  return general.location || { name: '', lat: 52.52, lon: 13.405 };
}
