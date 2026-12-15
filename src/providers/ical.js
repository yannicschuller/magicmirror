import { createHash } from 'node:crypto';
import IcalExpander from 'ical-expander';
import { cached, fetchText, dateKey } from '../util.js';

function normalizeUrl(url) {
  return String(url).trim().replace(/^webcals?:\/\//i, 'https://');
}

async function loadIcs(url) {
  return cached(`ics:${url}`, 600, () => fetchText(normalizeUrl(url), { timeout: 20000, headers: { Accept: 'text/calendar, */*' } }));
}

function toItem(src) {
  const allDay = src.startDate.isDate;
  const start = allDay ? src.startDate.toString().slice(0, 10) : src.startDate.toJSDate().toISOString();
  let end = null;
  if (src.endDate) end = allDay ? src.endDate.toString().slice(0, 10) : src.endDate.toJSDate().toISOString();
  return { allDay, start, end };
}

// Expanding a feed is slow on a Pi (a calendar used for years: several seconds), and the same
// feed is asked for again and again (each mirror, the admin preview, every refresh). The result
// is kept per feed content and day-rounded window – a changed feed has a new hash – and cut to
// the exact window on the way out.
const DAY = 86400000;
const expansions = new Map(); // key → items
const MAX_EXPANSIONS = 40;
export function cachedExpansion(kind, ics, from, to, expand) {
  const f = Math.floor(from.getTime() / DAY) * DAY;
  const t = Math.ceil(to.getTime() / DAY) * DAY;
  const key = `${kind}|${createHash('sha1').update(ics).digest('hex')}|${f}|${t}`;
  let items = expansions.get(key);
  if (!items) {
    items = expand(ics, new Date(f), new Date(t));
    expansions.set(key, items);
    while (expansions.size > MAX_EXPANSIONS) expansions.delete(expansions.keys().next().value);
  }
  return within(items, from, to);
}

// Items overlapping [from, to) – timed by instant, all-day by date.
export function within(items, from, to) {
  const fromKey = from.toISOString().slice(0, 10);
  const toKey = to.toISOString().slice(0, 10);
  return items.filter((it) => (it.allDay
    ? it.start <= toKey && (it.end || it.start) >= fromKey
    : Date.parse(it.start) < to.getTime() && Date.parse(it.end || it.start) >= from.getTime()));
}

function expandRaw(ics, from, to) {
  const expander = new IcalExpander({ ics, maxIterations: 5000, skipInvalidDates: true });
  const { events, occurrences } = expander.between(from, to);
  const items = [];
  for (const e of events) {
    items.push({ title: e.summary || '', location: e.location || '', description: e.description || '', ...toItem(e) });
  }
  for (const o of occurrences) {
    items.push({ title: o.item.summary || '', location: o.item.location || '', description: o.item.description || '', ...toItem(o) });
  }
  return items;
}

// Expands one ICS feed (incl. recurrences, exceptions, EXDATEs) into a flat list.
export async function expandIcs(url, from, to) {
  return cachedExpansion('ics', await loadIcs(url), from, to, expandRaw);
}

// Day key (YYYY-MM-DD) of an event start in the mirror's time zone.
export function eventDay(item, timeZone) {
  return item.allDay ? item.start : dateKey(new Date(item.start), timeZone);
}
