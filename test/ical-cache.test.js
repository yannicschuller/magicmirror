import test from 'node:test';
import assert from 'node:assert/strict';
import { cachedExpansion, within } from '../src/providers/ical.js';

const ics = (summary) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'UID:a@test', 'DTSTAMP:20261201T080000Z', 'DTSTART:20261210T080000Z', 'DTEND:20261210T090000Z', 'RRULE:FREQ=DAILY', `SUMMARY:${summary}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
const expand = (calls) => (text, from, to) => {
  calls.push([from.toISOString(), to.toISOString()]);
  const out = [];
  for (let t = Date.parse('2026-12-10T08:00:00Z'); t < to.getTime(); t += 86400000) if (t + 3600000 > from.getTime()) out.push({ title: text.match(/SUMMARY:(.*)/)[1], allDay: false, start: new Date(t).toISOString(), end: new Date(t + 3600000).toISOString() });
  return out;
};

test('the same feed and day window is expanded once', () => {
  const calls = [];
  const a = cachedExpansion('t1', ics('A'), new Date('2026-12-14T10:15:00Z'), new Date('2026-12-20T10:15:00Z'), expand(calls));
  const b = cachedExpansion('t1', ics('A'), new Date('2026-12-14T10:47:00Z'), new Date('2026-12-20T10:47:00Z'), expand(calls));
  assert.equal(calls.length, 1, 'second call served from the cache');
  assert.deepEqual(calls[0], ['2026-12-14T00:00:00.000Z', '2026-12-21T00:00:00.000Z'], 'window rounded to whole days');
  // cut to the exact window: the 14th 08:00–09:00 lies before 10:15 and is gone
  assert.equal(a[0].start, '2026-12-15T08:00:00.000Z');
  assert.equal(a.at(-1).start, '2026-12-20T08:00:00.000Z');
  assert.deepEqual(a, b);
});

test('a changed feed is expanded again', () => {
  const calls = [];
  cachedExpansion('t2', ics('A'), new Date('2026-12-14T10:00:00Z'), new Date('2026-12-16T00:00:00Z'), expand(calls));
  const b = cachedExpansion('t2', ics('B'), new Date('2026-12-14T10:00:00Z'), new Date('2026-12-16T00:00:00Z'), expand(calls));
  assert.equal(calls.length, 2);
  assert.equal(b[0].title, 'B');
});

test('within: all-day events by date, timed by instant', () => {
  const items = [
    { allDay: true, start: '2026-12-13', end: '2026-12-14' },
    { allDay: true, start: '2026-12-14', end: '2026-12-15' },
    { allDay: false, start: '2026-12-14T09:00:00Z', end: '2026-12-14T10:00:00Z' },
    { allDay: false, start: '2026-12-14T11:00:00Z', end: '2026-12-14T12:00:00Z' },
  ];
  const out = within(items, new Date('2026-12-14T10:30:00Z'), new Date('2026-12-15T00:00:00Z'));
  assert.deepEqual(out.map((x) => x.start), ['2026-12-13', '2026-12-14', '2026-12-14T11:00:00Z']);
});
