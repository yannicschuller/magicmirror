// Bambu Lab (src/providers/bambulab.js): a P1S printing with an AMS, a finished A1 mini and one
// that is switched off. "long": two nozzles, two AMS, long names, faults.
import { iso, addMin, LONG } from './index.js';

const tray = (color, type, remain = null, active = false) => ({ color, type, remain, active });

export default ({ now, long }) => {
  const printers = [
    { name: 'P1S', state: 'printing', stage: null, title: 'Kabelhalter Schreibtisch', percent: 62, remainingMin: 83, endAt: iso(addMin(now, 83)), finishedAt: null, layer: { now: 118, total: 190 }, speed: 'standard',
      temps: { nozzles: [{ now: 220, target: 220 }], bed: { now: 55, target: 55 }, chamber: null },
      filament: { units: [{ humidity: 24, trays: [tray('#000000', 'PLA', 80), tray('#f95959', 'PLA', 45, true), tray('#dfe2e3', 'PETG'), null] }], external: null }, faults: [], error: null },
    { name: 'A1 mini', state: 'finished', stage: null, title: 'Vase', percent: 100, remainingMin: null, endAt: null, finishedAt: iso(addMin(now, -12)), layer: null, speed: null,
      temps: { nozzles: [{ now: 41, target: 0 }], bed: { now: 32, target: 0 }, chamber: null }, filament: { units: [], external: tray('#7dd3fc', 'PLA', null, false) }, faults: [], error: null },
  ];
  if (long) {
    printers.push(
      { name: `H2D ${LONG}`, state: 'paused', stage: 'runout', title: `${LONG}_v2_final_Platte_12`, percent: 100, remainingMin: 5999, endAt: iso(addMin(now, 5999)), finishedAt: null, layer: { now: 12345, total: 12999 }, speed: 'ludicrous',
        temps: { nozzles: [{ now: 350, target: 350 }, { now: 320, target: 350 }], bed: { now: 120, target: 120 }, chamber: 65 },
        filament: { units: [1, 2].map((u) => ({ humidity: 60, trays: [tray('#101010', 'PA6-CF', 100, u === 1), tray('#ffffff', 'Support for PLA/PETG', 5), tray(null, 'PPS-CF', 50), tray('#ffaa00', 'TPU for AMS', 75)] })), external: null },
        faults: ['0300-0100-0001-0007', '0700-2000-0002-0001'], error: null },
      { name: 'X1C Werkstatt', state: 'offline', error: 'The serial number does not belong to this printer' },
    );
  }
  printers.push({ name: 'X1C', state: 'offline', error: null });
  return { printers };
};
