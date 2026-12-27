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
