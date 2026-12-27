// Bambu Lab renderer: one block per printer – state, print, progress, time left, layer,
// temperatures and filament. Nothing moves between updates, unchanged data is not redrawn.
import { esc, setHtml } from '../renderers.js';

const STATE = { printing: 'Printing', preparing: 'Preparing', paused: 'Paused', finished: 'Finished', failed: 'Print failed', cancelled: 'Cancelled', idle: 'Ready', offline: 'Switched off' };
const STAGE = {
  leveling: 'Levelling the bed', heating_bed: 'Heating the bed', heating_nozzle: 'Heating the nozzle', heating_chamber: 'Heating the chamber', vibration: 'Vibration compensation',
  filament: 'Changing filament', calibrating: 'Calibrating', scanning: 'Checking the plate', inspecting: 'Checking the first layer', homing: 'Homing', cleaning: 'Cleaning the nozzle', cooling: 'Cooling down',
  runout: 'Filament ran out', paused_user: 'Paused', cover: 'Front cover fell off', first_layer: 'First layer faulty', clog: 'Nozzle clogged',
};

export default function render(el, mod, ctx) {
  const s = mod.settings;
  const { t } = ctx.fmt;

  const duration = (min) => {
    const h = Math.floor(min / 60);
    return h ? t('{h} h {m} min', { h, m: min % 60 }) : t('{m} min', { m: min });
  };
  const items = (list) => list.filter(Boolean).map((x) => `<span class="bl-item">${x}</span>`).join('');

  const temp = (label, x) => `${esc(label)} ${x.now}${x.target > 0 ? `<span class="bl-target">/${x.target}</span>` : ''}°`;
  const temps = (p) => {
    const { nozzles, bed, chamber } = p.temps;
    const html = items([
      ...nozzles.map((n, i) => temp(nozzles.length < 2 ? t('Nozzle') : i ? t('Right nozzle') : t('Left nozzle'), n)),
      bed && temp(t('Bed'), bed),
      chamber !== null && `${esc(t('Chamber'))} ${chamber}°`,
    ]);
    return html && `<div class="bl-line bl-temps dim small">${html}</div>`;
  };

  const spool = (x) => (x
    ? `<span class="bl-spool${x.active ? ' on' : ''}"><i class="bl-dot${x.color ? '' : ' none'}"${x.color ? ` style="background:${esc(x.color)}"` : ''}></i>${esc(x.type)}${x.remain !== null ? ` <span class="bl-remain">${x.remain} %</span>` : ''}</span>`
    : '');
  const filament = (p) => {
    const html = [...p.filament.units.flatMap((u) => u.trays), p.filament.external].map(spool).join('');
    return html && `<div class="bl-spools small">${html}</div>`;
  };

  const block = (p) => {
    const busy = p.percent !== null && p.percent !== undefined && p.state !== 'finished';
    const stage = p.stage && STAGE[p.stage] ? t(STAGE[p.stage]) : '';
    // an error instead of a status: reachable, but wrong code, serial number …
    const state = p.error ? t('Not connected') : t(STATE[p.state] || STATE.idle);
    const head = `<div class="bl-head">${p.name ? `<span class="bl-name">${esc(p.name)}</span>` : ''}<span class="bl-state">${esc(stage || state)}</span></div>`;
    if (p.state === 'offline') return `<li class="bl-printer st-offline">${head}${p.error ? `<div class="bl-fault small">${esc(t(p.error))}</div>` : ''}</li>`;
    let end = '';
    if (s.showFinish !== false && p.endAt) {
      const at = new Date(p.endAt);
      const key = ctx.fmt.dayKey(at);
      // over night: with the day
      const day = key === ctx.fmt.dayKey(new Date()) ? '' : `${ctx.fmt.weekdayShort(key)} `;
      end = t('done at {time}', { time: `${day}${ctx.fmt.time(at)}` });
    }
    return `<li class="bl-printer st-${esc(p.state)}">${head}`
      + (s.showTitle !== false && p.title ? `<div class="bl-title">${esc(p.title)}</div>` : '')
      + (busy ? `<div class="bl-prog"><div class="bl-bar"><i style="transform:scaleX(${p.percent / 100})"></i></div><span class="bl-pct">${p.percent} %</span></div>` : '')
      + (busy ? `<div class="bl-line small">${items([
        p.remainingMin !== null && esc(t('{time} left', { time: duration(p.remainingMin) })),
        esc(end),
        s.showLayers !== false && p.layer && `<span class="dim">${esc(t('Layer {n} of {total}', { n: p.layer.now, total: p.layer.total }))}</span>`,
      ])}</div>` : '')
      + (s.showFaults !== false && p.faults.length ? `<div class="bl-fault small">${esc(t('Printer reports error {code}', { code: p.faults[0] }))}${p.faults.length > 1 ? ` (+${p.faults.length - 1})` : ''}</div>` : '')
      + (s.showTemps !== false ? temps(p) : '')
      + (s.showFilament !== false ? filament(p) : '')
      + '</li>';
  };

  return {
    update(d) {
      if (d.needsSetup) return setHtml(el, `<div class="dim small">${esc(t('Add your printer in the module settings (IP address, serial number and access code).'))}</div>`);
      const list = d.printers.filter((p) => s.hideOffline !== true || p.state !== 'offline' || p.error);
      return setHtml(el, list.length ? `<ul class="bl">${list.map(block).join('')}</ul>` : `<div class="dim">${esc(t('No printer is switched on'))}</div>`);
    },
  };
}
