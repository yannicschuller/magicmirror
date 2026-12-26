// Tasks & shopping list renderer.
import { esc, setHtml } from '../renderers.js';

const box = '<svg class="ico tasks-box" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="4" y="4" width="16" height="16" rx="3.5"/></svg>';
const PRIO_CLASS = ['', 'p1', 'p2', 'p3'];

export default function render(el, mod, ctx) {
  const s = mod.settings;
  const { t } = ctx.fmt;
  let last = null;

  // Long overdue: "vor 3 Wochen" instead of a date that looks like a future one.
  const ago = (key) => {
    const days = -ctx.fmt.keyDiff(ctx.fmt.dayKey(new Date()), key);
    if (days <= 2) return null; // Gestern / Vorgestern
    const rtf = new Intl.RelativeTimeFormat(ctx.fmt.locale, { numeric: 'always' });
    return days < 14 ? rtf.format(-days, 'day') : days < 60 ? rtf.format(-Math.floor(days / 7), 'week') : rtf.format(-Math.floor(days / 30), 'month');
  };

  const dueLabel = (item) => {
    const late = item.due && ago(item.allDay ? item.due : ctx.fmt.dayKey(new Date(item.due)));
    if (late) return late;
    if (item.allDay) return ctx.fmt.dayLabel(item.due);
    const d = new Date(item.due);
    const key = ctx.fmt.dayKey(d);
    const today = ctx.fmt.dayKey(new Date());
    return key === today ? ctx.fmt.time(d) : `${ctx.fmt.dayLabel(key)} ${ctx.fmt.time(d)}`;
  };

  const overdue = (item, now) => {
    if (!item.due) return false;
    if (item.allDay) return item.due < ctx.fmt.dayKey(now);
    return Date.parse(item.due) < now.getTime();
  };

  const draw = () => {
    const d = last;
    if (!d) return;
    const staleNote = d.stale ? `<div class="tasks-stale dim small">${esc(t('Last update: {when}', { when: `${ctx.fmt.dayLabel(ctx.fmt.dayKey(new Date(d.receivedAt)))} ${ctx.fmt.time(new Date(d.receivedAt))}` }))}</div>` : '';
    if (!d.items.length) {
      setHtml(el, `<div class="dim">${esc(t('Nothing to do'))}</div>${staleNote}`);
      return;
    }
    const now = new Date();
    const today = ctx.fmt.dayKey(now);
    const rows = d.items
      .map((item) => {
        const late = s.highlightOverdue && overdue(item, now);
        const isToday = item.due && (item.allDay ? item.due === today : ctx.fmt.dayKey(new Date(item.due)) === today);
        const prio = s.showPriority ? PRIO_CLASS[item.priority] || '' : '';
        const marker = s.listStyle === 'checkbox' ? box : s.listStyle === 'bullet' ? '<span class="tasks-dot"></span>' : '';
        const due = s.showDue && item.due ? `<span class="tasks-due${late ? ' late' : isToday ? ' today' : ''}">${esc(dueLabel(item))}</span>` : '';
        return `<li class="tasks-item${late ? ' overdue' : ''}${prio ? ' ' + prio : ''}">${marker ? `<span class="tasks-mark">${marker}</span>` : ''}<span class="tasks-title">${esc(item.title)}</span>${due}</li>`;
      })
      .join('');
    const more = s.showCount && d.total > d.items.length ? `<div class="tasks-more dim small">${esc(t('+ {n} more', { n: d.total - d.items.length }))}</div>` : '';
    setHtml(el, `<ul class="tasks-list style-${esc(s.listStyle)} layout-${esc(s.layout || 'list')}">${rows}</ul>${more}${staleNote}`);
  };

  return {
    update(data) {
      last = data;
      draw();
    },
    tick: draw,
    tickEvery: 60000,
  };
}
