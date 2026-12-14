// Tracearr renderer: what is streaming right now on the media server, with poster, user,
// device, direct play / transcode and a progress bar, and a line with today's figures.
// The list is rebuilt only when the streams change; between updates only the bars move
// (transform – no layout) and the times count on.
import { esc } from '../renderers.js';

const PLAY = '<svg class="ico" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l10.5-6.5z"/></svg>';
const PAUSE = '<svg class="ico" viewBox="0 0 24 24" fill="currentColor"><rect x="6.5" y="5.5" width="4" height="13" rx="1"/><rect x="13.5" y="5.5" width="4" height="13" rx="1"/></svg>';

const mmss = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

export default function render(el, mod, ctx) {
  const s = mod.settings;
  const { t } = ctx.fmt;
  let data = null;
  let structure = '';

  const pos = (x) => {
    const moved = x.state === 'playing' ? Date.now() - Date.parse(x.positionAt) : 0;
    return Math.min(x.durationMs || Infinity, x.progressMs + Math.max(0, moved));
  };

  const decisionLabel = (x) => ({ directplay: t('Direct play'), direct: t('Direct stream'), audio: t('Transcode (audio)'), transcode: t('Transcode') }[x.decision] || '');

  const meta = (x) => {
    const out = [];
    if (s.showUser !== false && x.user) out.push(`<span class="ta-item ta-user">${esc(x.user)}</span>`);
    if (s.showDevice !== false && x.device) out.push(`<span class="ta-item">${esc(x.device)}</span>`);
    if (s.showQuality !== false) {
      const q = [decisionLabel(x), x.resolution].filter(Boolean).join(' ');
      if (q) out.push(`<span class="ta-item ta-q q-${esc(x.decision)}">${esc(q)}</span>`);
    }
    return `<div class="ta-meta small"><span class="ta-state">${x.state === 'playing' ? PLAY : PAUSE}</span>${out.join('')}</div>`;
  };

  const row = (x) => `<li class="ta-stream st-${esc(x.state)}${x.poster && s.showPosters !== false ? ' has-poster' : ''}" data-id="${esc(x.id)}">`
    + (x.poster && s.showPosters !== false ? `<div class="ta-poster${x.type === 'track' ? ' square' : ''}"><img src="${esc(x.poster)}" alt="" decoding="async"></div>` : '')
    + `<div class="ta-body"><div class="ta-title">${esc(x.title)}</div>${x.sub ? `<div class="ta-sub dim">${esc(x.sub)}</div>` : ''}${meta(x)}`
    + (s.showProgress !== false && x.durationMs ? '<div class="ta-prog"><div class="ta-bar"><i></i></div><span class="ta-time dim small"></span></div>' : '')
    + '</div></li>';

  const stats = (d) => {
    if (s.showStats === false || !d.today) return '';
    const hours = d.today.hours.toLocaleString(ctx.fmt.locale, { maximumFractionDigits: 1 });
    return `<div class="ta-stats dim small">${esc(t('Today: {plays} plays · {hours} h · {viewers} viewers', { plays: d.today.plays, hours, viewers: d.today.viewers }))}</div>`;
  };

  // bars and times only
  const progress = () => {
    if (!data) return;
    for (const x of data.streams) {
      const li = el.querySelector(`.ta-stream[data-id="${CSS.escape(x.id)}"]`);
      if (!li || !x.durationMs) continue;
      const p = pos(x);
      const bar = li.querySelector('.ta-bar i');
      if (bar) bar.style.transform = `scaleX(${Math.min(1, p / x.durationMs).toFixed(4)})`;
      const time = li.querySelector('.ta-time');
      if (time) time.textContent = `${mmss(p)} / ${mmss(x.durationMs)}`;
    }
  };

  const draw = () => {
    const d = data;
    if (!d) return;
    if (d.needsSetup) {
      el.innerHTML = `<div class="dim small">${esc(t('Enter the Tracearr URL and API key in the module settings.'))}</div>`;
      structure = '';
      return;
    }
    const sig = JSON.stringify([d.streams.map((x) => [x.id, x.title, x.sub, x.user, x.device, x.state, x.decision, x.resolution, x.poster, !!x.durationMs]), d.today, d.total]);
    if (sig !== structure) {
      structure = sig;
      const more = d.total > d.streams.length ? `<div class="ta-more dim small">${esc(t('+{n} more', { n: d.total - d.streams.length }))}</div>` : '';
      el.innerHTML = d.streams.length
        ? `<div class="ta"><ul class="ta-list">${d.streams.map(row).join('')}</ul>${more}${stats(d)}</div>`
        : `<div class="ta ta-idle"><div class="dim">${esc(t('Nothing playing right now'))}</div>${stats(d)}</div>`;
    }
    progress();
  };

  return {
    update(d) {
      data = d;
      draw();
    },
    tick: progress,
    tickEvery: 1000,
    show: draw,
  };
}
