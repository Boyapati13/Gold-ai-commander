import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEventReactionStudy,
  candlesToPointInTimeQuotes,
  classifyTradingSession,
  eventReaction,
} from '../research/event-reactions.js';

const event={time:120000,source:'fixture',contract:'GC-test'};
const quote=(time,price,extra={})=>({time,availableAt:time,price,source:'fixture',contract:event.contract,...extra});

test('computes observed return without using future data',()=>{
  const r=eventReaction({event,quotes:[quote(119000,100),quote(180000,101),quote(181000,200)],horizons:[1]});
  assert.ok(Math.abs(r.reactions[0].returnPct-1)<1e-9);
});
test('rejects stale, late and wrong-contract observations',()=>{
  const r=eventReaction({event,quotes:[quote(119000,100),quote(180000,101,{availableAt:181000}),quote(180000,200,{contract:'other'})],horizons:[1,60]});
  assert.deepEqual(r.reactions.map(x=>x.returnPct),[null,null]);
});
test('missing baseline yields null',()=>{
  assert.equal(eventReaction({event,quotes:[quote(180000,101)],horizons:[1]}).reactions[0].returnPct,null);
});

test('candlesToPointInTimeQuotes sets availableAt strictly after bar closeTime', () => {
  const t0 = Date.UTC(2026, 11, 10, 13, 25, 0);
  const quotes = candlesToPointInTimeQuotes([
    { time: t0, closeTime: t0 + 5 * 60_000 - 1, open: 2600, high: 2610, low: 2595, close: 2605, volume: 100 },
  ], 'GC=F');
  assert.equal(quotes.length, 1);
  assert.equal(quotes[0].time, t0 + 5 * 60_000 - 1);
  assert.equal(quotes[0].availableAt, t0 + 5 * 60_000);
  assert.equal(quotes[0].price, 2605);
});

test('buildEventReactionStudy computes honest returns, excursions, and excludes overlapping events from aggregate summary', () => {
  const rel1 = Date.UTC(2026, 11, 10, 13, 30, 0); // clean non-overlapping CPI
  const rel2a = Date.UTC(2026, 11, 11, 19, 0, 0); // FOMC Statement
  const rel2b = Date.UTC(2026, 11, 11, 19, 30, 0); // FOMC Press Conference (overlaps within 60m)
  const makeBar = (startMs, close, high = close + 5, low = close - 5) => ({
    time: startMs,
    closeTime: startMs + 5 * 60_000 - 1,
    open: close,
    high,
    low,
    close,
  });

  const bars = [
    makeBar(rel1 - 5 * 60_000, 3000),
    makeBar(rel1, 3015, 3020, 2995),
    makeBar(rel1 + 10 * 60_000, 3030, 3045, 2990),
    makeBar(rel1 + 25 * 60_000, 3015, 3020, 3000),
    makeBar(rel1 + 55 * 60_000, 3060, 3065, 3010),
    // Overlap pair quotes
    makeBar(rel2a - 5 * 60_000, 3050),
    makeBar(rel2a, 3040),
    makeBar(rel2b - 5 * 60_000, 3040),
    makeBar(rel2b, 3080),
  ];
  const quotes5m = candlesToPointInTimeQuotes(bars, 'GC=F');

  const study = buildEventReactionStudy({
    events: [
      { id: 'cpi', title: 'CPI', category: 'CPI inflation', source: 'BLS', url: 'https://bls.gov', time: new Date(rel1).toISOString() },
      { id: 'fomc', title: 'FOMC Statement', category: 'FOMC', source: 'Federal Reserve', url: 'https://federalreserve.gov', time: new Date(rel2a).toISOString() },
      { id: 'presser', title: 'FOMC Press Conference', category: 'FOMC', source: 'Federal Reserve', url: 'https://federalreserve.gov', time: new Date(rel2b).toISOString() },
    ],
    quotes5m,
    contract: 'GC=F',
    now: rel2b + 120 * 60_000,
  });

  assert.equal(study.summary.totalEventsConsidered, 3);
  assert.equal(study.summary.overlappingCount, 2);
  assert.equal(study.summary.nonOverlappingObservedCount, 1);

  const cpiRow = study.events.find((e) => e.id === 'cpi');
  assert.equal(cpiRow.status, 'observed');
  assert.equal(cpiRow.overlapping, false);
  assert.equal(cpiRow.baselinePrice, 3000);
  assert.equal(cpiRow.reactions.find((r) => r.minutes === 15).returnPct, 1); // 3030 vs 3000 = +1%
  assert.equal(cpiRow.reactions.find((r) => r.minutes === 60).returnPct, 2); // 3060 vs 3000 = +2%
  assert.ok(Math.abs(cpiRow.excursionHighPct - ((3065 - 3000) / 3000) * 100) < 0.01);

  const h15 = study.summary.horizons.find((h) => h.minutes === 15);
  assert.equal(h15.sampleCount, 1); // Overlapping pair excluded cleanly
  assert.equal(h15.medianReturnPct, 1);
});

test('buildEventReactionStudy keeps empty or off-window studies strictly null (never fabricated)', () => {
  const study = buildEventReactionStudy({
    events: [
      { id: 'old', title: 'GDP', category: 'US GDP', source: 'BEA', url: 'https://bea.gov', time: '2026-11-01T12:30:00.000Z' },
    ],
    quotes5m: [],
    quotes15m: [],
    contract: 'GC=F',
    now: Date.parse('2026-12-01T00:00:00.000Z'),
  });
  assert.equal(study.summary.observedCount, 0);
  assert.equal(study.summary.missingBaselineCount, 1);
  assert.equal(study.events[0].status, 'closed_or_outside_window');
  assert.equal(study.events[0].baselinePrice, null);
  assert.equal(study.summary.horizons[0].meanReturnPct, null);
});

test('classifyTradingSession buckets America/Chicago COMEX futures windows accurately', () => {
  // Winter (CST = UTC-6): 07:30 CT = 13:30 UTC (BLS/BEA release window)
  assert.equal(classifyTradingSession(Date.UTC(2026, 11, 10, 13, 30, 0)), 'NY COMEX Core');
  // Winter 13:00 CT = 19:00 UTC (FOMC Statement)
  assert.equal(classifyTradingSession(Date.UTC(2026, 11, 11, 19, 0, 0)), 'NY Afternoon / FOMC');
  // Winter 16:15 CT = 22:15 UTC (Daily Settlement Break)
  assert.equal(classifyTradingSession(Date.UTC(2026, 11, 11, 22, 15, 0)), 'Settlement Break');
  // Winter 03:00 CT = 09:00 UTC (London / Europe)
  assert.equal(classifyTradingSession(Date.UTC(2026, 11, 11, 9, 0, 0)), 'London / Europe');
  // Winter 20:00 CT = 02:00 UTC (Asia / Globex)
  assert.equal(classifyTradingSession(Date.UTC(2026, 11, 11, 2, 0, 0)), 'Asia / Globex');
});
