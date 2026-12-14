// Traccar (src/providers/traccar.js): raw devices/positions as the Traccar API sends them,
// turned into the module's data by the provider's own shape() – a car at home, a phone on
// the move in a geofence, a bike offline, a tracker without a position yet.
import { shape } from '../../../src/providers/traccar.js';
import { iso, addMin, LONG } from './index.js';

export default ({ now, settings, general, long }) => {
  const home = { lat: general.location.lat, lon: general.location.lon };
  const devices = [
    { id: 1, name: 'Auto', status: 'online', lastUpdate: iso(addMin(now, -2)) },
    { id: 2, name: 'Annas Handy', status: 'online', lastUpdate: iso(addMin(now, -1)) },
    { id: 3, name: 'Fahrrad', status: 'offline', lastUpdate: iso(addMin(now, -2 * 24 * 60)) },
    { id: 4, name: 'Neuer Tracker', status: 'unknown', lastUpdate: null },
  ];
  const positions = [
    { deviceId: 1, latitude: home.lat + 0.0004, longitude: home.lon - 0.0003, speed: 0, fixTime: iso(addMin(now, -2)), attributes: { motion: false, batteryLevel: 88 } },
    { deviceId: 2, latitude: home.lat - 0.034, longitude: home.lon + 0.046, speed: 25.9, fixTime: iso(addMin(now, -1)), address: 'Prager Straße 120, 04317 Leipzig', geofenceIds: [7], attributes: { motion: true, batteryLevel: 12 } },
    { deviceId: 3, latitude: home.lat - 0.011, longitude: home.lon - 0.032, speed: 0, fixTime: iso(addMin(now, -2 * 24 * 60)), address: 'Karl-Heine-Straße 5, 04229 Leipzig', attributes: {} },
  ];
  const geofences = [{ id: 7, name: 'Büro' }];
  if (long) {
    for (let i = 0; i < 9; i++) {
      const id = 10 + i;
      devices.push({ id, name: i === 0 ? `${LONG} Tracker` : `Firmenwagen ${i} – Kennzeichen L-MM ${4100 + i * 37} (Außendienst Mitteldeutschland)`, status: i % 3 ? 'online' : 'offline', lastUpdate: iso(addMin(now, -(i + 1) * 37)) });
      positions.push({ deviceId: id, latitude: home.lat + 0.3 * Math.sin(i), longitude: home.lon + 0.5 * Math.cos(i), speed: i % 2 ? 62 : 0, fixTime: iso(addMin(now, -(i + 1) * 37)), address: `${LONG}straße ${i + 1}, 06217 Merseburg-Meuschau, Sachsen-Anhalt, Deutschland`, attributes: { motion: !!(i % 2), batteryLevel: (i * 23) % 100, charge: i === 4 } });
    }
  }
  return { home, devices: shape({ devices, positions, geofences }, settings, home) };
};
