import { fetchRecentEconomicReleases, formatChicagoSession, formatMaltaTime } from '../economicCalendar.js';
import { fetchHistoricalFuturesCandles } from '../historicalFutures.js';

// Research only. Input timestamps are UTC epoch milliseconds.
// Observations must be point-in-time quotes for one explicit futures contract.
export function eventReaction({event, quotes, horizons = [1,5,15,30,60], maxGapMs = 60000}) {
  if (!event || !Number.isSafeInteger(event.time) || !event.source ||
      !event.contract || !Array.isArray(quotes) ||
      !Number.isFinite(maxGapMs) || maxGapMs < 0 ||
      !Array.isArray(horizons) || horizons.some(h => !Number.isFinite(h) || h <= 0))
    throw new TypeError('Invalid event study input');
  const valid = quotes.filter(q => q && q.contract === event.contract &&
    q.source && Number.isSafeInteger(q.time) && Number.isSafeInteger(q.availableAt) &&
    q.availableAt >= q.time && Number.isFinite(q.price) && q.price > 0)
    .sort((a,b) => a.time-b.time || a.availableAt-b.availableAt);
  const before = valid.filter(q => q.time < event.time && q.availableAt <= event.time &&
    event.time-q.time <= maxGapMs).at(-1);
  return {eventTime:event.time, eventSource:event.source, contract:event.contract,
    baseline:before ?? null,
    reactions:horizons.map(minutes => {
      const target = event.time + minutes*60000;
      const after = valid.filter(q => q.time >= event.time && q.time <= target &&
        q.availableAt <= target && target-q.time <= maxGapMs).at(-1);
      return {minutes, observation:after ?? null,
        returnPct:before && after ? 100*(after.price/before.price-1) : null};
    })};
}

export function candlesToPointInTimeQuotes(candles = [], contract = 'GC=F', source = 'COMEX GC=F Real Futures OHLCV') {
  if (!Array.isArray(candles)) return [];
  const quotes = [];
  for (const c of candles) {
    if (!c) continue;
    const closeTime = Number(c.closeTime);
    const price = Number(c.close);
    if (!Number.isSafeInteger(closeTime) || !Number.isFinite(price) || price <= 0) continue;
    const high = Number.isFinite(Number(c.high)) ? Number(c.high) : price;
    const low = Number.isFinite(Number(c.low)) ? Number(c.low) : price;
    quotes.push({
      time: closeTime,
      availableAt: closeTime + 1,
      price,
      high,
      low,
      source,
      contract,
    });
  }
  return quotes.sort((a, b) => a.time - b.time || a.availableAt - b.availableAt);
}

function median(nums) {
  if (!nums.length) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const chicagoHourMinute = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

export function classifyTradingSession(timeMs) {
  const parts = Object.fromEntries(
    chicagoHourMinute.formatToParts(new Date(timeMs)).map(p => [p.type, p.value])
  );
  const totalMin = Number(parts.hour) * 60 + Number(parts.minute);
  if (totalMin >= 16 * 60 && totalMin < 17 * 60) return 'Settlement Break';
  if (totalMin >= 7 * 60 + 20 && totalMin < 12 * 60 + 30) return 'NY COMEX Core';
  if (totalMin >= 12 * 60 + 30 && totalMin < 16 * 60) return 'NY Afternoon / FOMC';
  if (totalMin >= 60 && totalMin < 7 * 60 + 20) return 'London / Europe';
  return 'Asia / Globex';
}

const ALL_HORIZONS = [5, 15, 30, 60];

export function buildEventReactionStudy({
  events = [],
  quotes5m = [],
  quotes15m = [],
  contract = 'GC=F',
  maxEvents = 25,
  now = Date.now(),
}) {
  const normalizedEvents = [...events]
    .map(ev => ({
      ...ev,
      eventMs: typeof ev.time === 'number' ? ev.time : Date.parse(ev.time),
    }))
    .filter(ev => Number.isSafeInteger(ev.eventMs) && ev.eventMs <= now - 5 * 60_000)
    .sort((a, b) => b.eventMs - a.eventMs)
    .slice(0, maxEvents);

  const overlapIds = new Set();
  for (let i = 0; i < normalizedEvents.length; i++) {
    for (let j = i + 1; j < normalizedEvents.length; j++) {
      if (Math.abs(normalizedEvents[i].eventMs - normalizedEvents[j].eventMs) <= 60 * 60_000) {
        overlapIds.add(normalizedEvents[i].id);
        overlapIds.add(normalizedEvents[j].id);
      }
    }
  }

  const min5m = quotes5m[0]?.time ?? Infinity;
  const max5m = quotes5m.at(-1)?.time ?? -Infinity;

  const studies = normalizedEvents.map(ev => {
    const overlapping = overlapIds.has(ev.id);
    const in5mWindow = quotes5m.length > 0 && ev.eventMs >= min5m - 10 * 60_000 && ev.eventMs <= max5m + 10 * 60_000;

    let resolution = null;
    let rawStudy = null;
    let selectedQuotes = [];

    if (in5mWindow) {
      const study5m = eventReaction({
        event: { time: ev.eventMs, source: ev.source, contract },
        quotes: quotes5m,
        horizons: [5, 15, 30, 60],
        maxGapMs: 10 * 60_000,
      });
      if (study5m.baseline) {
        resolution = '5m';
        rawStudy = study5m;
        selectedQuotes = quotes5m;
      }
    }

    if (!rawStudy && quotes15m.length > 0) {
      const study15m = eventReaction({
        event: { time: ev.eventMs, source: ev.source, contract },
        quotes: quotes15m,
        horizons: [15, 30, 60],
        maxGapMs: 20 * 60_000,
      });
      if (study15m.baseline) {
        resolution = '15m';
        rawStudy = study15m;
        selectedQuotes = quotes15m;
      }
    }

    const reactionsByMinute = new Map(
      (rawStudy?.reactions || []).map(r => [r.minutes, r])
    );

    const reactions = ALL_HORIZONS.map(minutes => {
      const match = reactionsByMinute.get(minutes);
      return {
        minutes,
        price: match?.observation ? Number(match.observation.price.toFixed(2)) : null,
        observedAt: match?.observation ? new Date(match.observation.availableAt).toISOString() : null,
        returnPct: typeof match?.returnPct === 'number' ? Number(match.returnPct.toFixed(3)) : null,
      };
    });

    // Max 60m excursion from completed bars only (never future leakage)
    let excursionHighPct = null;
    let excursionLowPct = null;
    if (rawStudy?.baseline?.price) {
      const base = rawStudy.baseline.price;
      const horizonBars = selectedQuotes.filter(
        q => q.contract === contract && q.time >= ev.eventMs && q.availableAt <= ev.eventMs + 60 * 60_000
      );
      if (horizonBars.length > 0) {
        const maxHigh = Math.max(...horizonBars.map(b => b.high ?? b.price));
        const minLow = Math.min(...horizonBars.map(b => b.low ?? b.price));
        excursionHighPct = Number((((maxHigh - base) / base) * 100).toFixed(3));
        excursionLowPct = Number((((minLow - base) / base) * 100).toFixed(3));
      }
    }

    const hasObservedHorizon = reactions.some(r => r.returnPct !== null);
    const status = !rawStudy?.baseline
      ? 'closed_or_outside_window'
      : hasObservedHorizon
        ? 'observed'
        : 'awaiting_horizon';

    return {
      id: ev.id,
      title: ev.title,
      category: ev.category,
      source: ev.source,
      url: ev.url,
      timeUtc: new Date(ev.eventMs).toISOString(),
      maltaTime: formatMaltaTime(ev.eventMs),
      exchangeSession: formatChicagoSession(ev.eventMs),
      sessionBucket: classifyTradingSession(ev.eventMs),
      contract,
      resolution,
      overlapping,
      status,
      baselinePrice: rawStudy?.baseline ? Number(rawStudy.baseline.price.toFixed(2)) : null,
      baselineAt: rawStudy?.baseline ? new Date(rawStudy.baseline.availableAt).toISOString() : null,
      excursionHighPct,
      excursionLowPct,
      reactions,
    };
  });

  const nonOverlappingObserved = studies.filter(s => s.status === 'observed' && !s.overlapping);
  const horizonStats = ALL_HORIZONS.map(minutes => {
    const vals = nonOverlappingObserved
      .map(s => s.reactions.find(r => r.minutes === minutes)?.returnPct)
      .filter(v => typeof v === 'number' && Number.isFinite(v));
    const sampleCount = vals.length;
    const mean = sampleCount > 0 ? vals.reduce((a, b) => a + b, 0) / sampleCount : null;
    const med = median(vals);
    return {
      minutes,
      sampleCount,
      missingCount: Math.max(0, studies.length - sampleCount),
      positiveCount: vals.filter(v => v > 0).length,
      negativeCount: vals.filter(v => v < 0).length,
      meanReturnPct: mean !== null ? Number(mean.toFixed(3)) : null,
      medianReturnPct: med !== null ? Number(med.toFixed(3)) : null,
    };
  });

  return {
    summary: {
      totalEventsConsidered: studies.length,
      observedCount: studies.filter(s => s.status === 'observed').length,
      nonOverlappingObservedCount: nonOverlappingObserved.length,
      missingBaselineCount: studies.filter(s => s.status === 'closed_or_outside_window').length,
      overlappingCount: studies.filter(s => s.overlapping).length,
      horizons: horizonStats,
    },
    events: studies,
  };
}

export async function computeLiveGoldEventReactions(lookbackDays = 30) {
  const [recentCal, fut5m, fut15m] = await Promise.all([
    fetchRecentEconomicReleases(lookbackDays),
    fetchHistoricalFuturesCandles('5m', 15000).catch(() => null),
    fetchHistoricalFuturesCandles('15m', 15000).catch(() => null),
  ]);

  const quotes5m = fut5m?.candles
    ? candlesToPointInTimeQuotes(fut5m.candles, 'GC=F', 'COMEX GC=F 5m Completed Bars')
    : [];
  const quotes15m = fut15m?.candles
    ? candlesToPointInTimeQuotes(fut15m.candles, 'GC=F', 'COMEX GC=F 15m Completed Bars')
    : [];

  const study = buildEventReactionStudy({
    events: recentCal.events,
    quotes5m,
    quotes15m,
    contract: 'GC=F',
    maxEvents: 25,
  });

  return {
    updatedAt: new Date().toISOString(),
    contract: 'GC=F',
    lookbackDays,
    exchangeTimezone: 'America/Chicago',
    calendarSources: recentCal.sources,
    candles5mCount: quotes5m.length,
    candles15mCount: quotes15m.length,
    ...study,
  };
}

