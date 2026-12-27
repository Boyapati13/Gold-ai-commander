import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  easternToUtc,
  formatChicagoSession,
  formatMaltaTime,
  parseFed,
  parseIcs,
  recentReleasedEvents,
  upcomingEvents,
} from '../economicCalendar.js';
const bls = { id:'BLS', homepage:'https://www.bls.gov/schedule/' };
const bea = { id:'BEA', homepage:'https://www.bea.gov/news/schedule' };
const fed = { id:'Federal Reserve', homepage:'https://www.federalreserve.gov/newsevents/calendar.htm' };

test('Eastern time conversion handles winter, US daylight saving and nonexistent time', () => {
  assert.equal(easternToUtc(2027,1,13,8,30), '2027-01-13T13:30:00.000Z');
  assert.equal(easternToUtc(2027,3,17,8,30), '2027-03-17T12:30:00.000Z');
  assert.equal(easternToUtc(2027,3,14,2,30), null);
  assert.match(formatMaltaTime('2027-01-13T13:30:00Z'), /14:30/);
  assert.match(formatMaltaTime('2027-03-17T12:30:00Z'), /13:30/);
});

test('ICS parsing handles folded fields, UTC, Eastern and cancelled or all-day events', () => {
  const ics = ['BEGIN:VCALENDAR','BEGIN:VEVENT','SUMMARY:Consumer Price Index for',
    ' December 2026','DTSTART;TZID=America/New_York:20270113T083000','END:VEVENT',
    'BEGIN:VEVENT','SUMMARY:Employment Situation','DTSTART:20270108T133000Z','END:VEVENT',
    'BEGIN:VEVENT','SUMMARY:Producer Price Index','DTSTART;VALUE=DATE:20270109','END:VEVENT',
    'BEGIN:VEVENT','SUMMARY:Employment Situation','DTSTART:20270108T133000Z','STATUS:CANCELLED','END:VEVENT',
    'END:VCALENDAR'].join('\r\n');
  const events = parseIcs(ics, bls);
  assert.equal(events.length, 2);
  assert.equal(events[0].category, 'CPI inflation');
  assert.equal(events[0].time, '2027-01-13T13:30:00.000Z');
  assert.throws(() => parseIcs('<html>error</html>',bls));
  assert.equal(parseIcs('BEGIN:VCALENDAR\nBEGIN:VEVENT\nSUMMARY:Personal Income and Outlays\\, December\nDTSTART;VALUE=DATE-TIME:20270128T133000Z\nEND:VEVENT\nEND:VCALENDAR',bea)[0].category, 'PCE inflation');
});

test('Fed calendar uses explicit published release times and ignores unconfirmed dates', () => {
  const events = parseFed({ events: [
    { title:'FOMC Meeting', month:'2027-01', days:'27', time:'2:00 p.m.' },
    { title:'FOMC Press Conference', month:'2027-01', days:'27', time:'2:30 p.m.' },
    { title:'FOMC Minutes', month:'2027-02', days:'17', time:'' },
    { title:'Other stat', month:'2027-01', days:'23', time:'2:00 p.m.' },
  ] }, fed);
  assert.equal(events.length, 2);
  assert.equal(events[0].time, '2027-01-27T19:00:00.000Z');
  assert.equal(upcomingEvents([...events, ...events], Date.parse('2027-01-20')).length, 2);
});

test('recentReleasedEvents deduplicates and filters strictly to past lookback window with Chicago session DST label', () => {
  const now = Date.parse('2027-01-20T15:00:00Z');
  const list = [
    { id: 'too-old', time: '2026-12-01T13:30:00.000Z' },
    { id: 'recent-1', time: '2027-01-13T13:30:00.000Z' },
    { id: 'recent-1', time: '2027-01-13T13:30:00.000Z' },
    { id: 'recent-2', time: '2027-01-20T14:00:00.000Z' },
    { id: 'future', time: '2027-01-27T19:00:00.000Z' },
  ];
  const recent = recentReleasedEvents(list, 30, now);
  assert.deepEqual(recent.map((e) => e.id), ['recent-2', 'recent-1']);
  assert.match(formatChicagoSession('2027-01-13T13:30:00.000Z'), /07:30\s+CST/);
  assert.match(formatChicagoSession('2027-06-16T18:00:00.000Z'), /13:00\s+CDT/);
});
