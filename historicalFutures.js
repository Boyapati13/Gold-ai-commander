// Public COMEX GC=F research history. Not a fixed-expiry GC/MGC contract, an
// executable bid/ask feed, or a verified roll-adjusted series. Never substitute PAXG.
const MINUTE = 60_000;
const RESOLUTIONS = Object.freeze({
  '5m': { upstream: '5m', range: '60d', step: 5 * MINUTE },
  '15m': { upstream: '15m', range: '60d', step: 15 * MINUTE },
  '1h': { upstream: '1h', range: '2y', step: 60 * MINUTE },
  '4h': { upstream: '1h', range: '2y', step: 60 * MINUTE },
  '1d': { upstream: '1d', range: '10y', step: 1440 * MINUTE },
});
const BASES = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
const CACHE_MS = 5 * MINUTE;
const cache = new Map();
const positive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;

export function parseGoldFuturesHistory(payload, interval, now = Date.now(), symbol = 'GC=F') {
  const spec = RESOLUTIONS[interval];
  if (!spec || !Number.isFinite(now)) throw new TypeError('Invalid futures timeframe or cutoff');
  const result = payload?.chart?.result?.[0];
  if (!result || result.meta?.symbol !== symbol) throw new Error(`Public feed did not return ${symbol}`);
  const times = result.timestamp;
  const quote = result.indicators?.quote?.[0];
  if (!Array.isArray(times) || !quote) throw new Error(`${symbol} history missing candle data`);
  const marketTime=result.meta?.regularMarketTime;
  const providerAsOf=typeof marketTime === 'number' && Number.isFinite(marketTime) && marketTime > 0 ? marketTime*1000 : null;
  const lastTimestamp=times.filter(t=>Number.isSafeInteger(t)&&t>0).reduce((max,t)=>Math.max(max,t*1000),0);
  // Delayed quotes may not yet include all observations in a wall-clock-closed bar.
  const cutoff=Math.min(now,providerAsOf??lastTimestamp);
  const byTime = new Map();
  let invalidBars = 0, emptyBars=0, irregularBars=0, snapshotRows=0, notClosed = 0, duplicateBars = 0;
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    const o = quote.open?.[i], h = quote.high?.[i], l = quote.low?.[i], c = quote.close?.[i];
    const v = quote.volume?.[i];
    if ([o,h,l,c].every(x=>x==null)) { emptyBars++; continue; }
    if (!Number.isSafeInteger(t) || t <= 0 || ![o,h,l,c].every(positive) || l > Math.min(o,c) || h < Math.max(o,c) || h < l) { invalidBars++; continue; }
    const time = t * 1000;
    // The provider can append a last-trade snapshot to the end of intraday history.
    // Interior session-shifted bars (e.g. holiday starts) remain valid observations.
    const irregular=interval !== '1d' && time % spec.step !== 0;
    if (irregular && time === lastTimestamp) { snapshotRows++; continue; }
    // A conservative 24h cutoff for daily bars avoids using today's partial bar.
    if (time + spec.step > cutoff) { notClosed++; continue; }
    if(irregular) irregularBars++;
    const candle = {time, closeTime:time+spec.step-1, open:o, high:h, low:l, close:c, volume:typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0};
    if (byTime.has(time)) { duplicateBars++; continue; }
    byTime.set(time, candle);
  }
  const raw = [...byTime.values()].sort((a,b)=>a.time-b.time);
  let candles = raw, partial4hBuckets = 0;
  if (interval === '4h') {
    const span = 4 * spec.step, groups = new Map();
    for (const bar of raw) {
      const bucket = Math.floor(bar.time / span) * span;
      if (bucket + span > cutoff) { notClosed++; continue; }
      const group = groups.get(bucket);
      if (group) { group.high = Math.max(group.high,bar.high); group.low = Math.min(group.low,bar.low); group.close=bar.close; group.volume += bar.volume; group.hourCount++; group.closeTime=Math.max(group.closeTime,bar.closeTime); }
      else groups.set(bucket,{...bar,bucketStart:bucket,hourCount:1,closeTime:Math.max(bucket+span-1,bar.closeTime)});
    }
    candles = [...groups.values()];
    partial4hBuckets = candles.filter(c=>c.hourCount!==4).length;
  }
  if (!candles.length) throw new Error('No completed GC=F candles returned');
  return {candles, quality:{rawBars:times.length,validHourlyOrNativeBars:raw.length,invalidBars,emptyBars,irregularBars,snapshotRows,notClosed,duplicateBars,partial4hBuckets}, quoteObservedAt:providerAsOf?new Date(providerAsOf).toISOString():null};
}

export async function fetchHistoricalFuturesCandles(interval='4h', targetBars=3000, fetchImpl=fetch) {
  const spec=RESOLUTIONS[interval];
  if (!spec || !Number.isFinite(targetBars)) throw new TypeError('Invalid futures history request');
  const requested=Math.max(300,Math.min(15000,Math.round(targetBars)));
  const key=interval;
  const now=Date.now();
  const hit=cache.get(key);
  const trim=data=>({...data,candles:data.candles.slice(-requested),quality:{...data.quality,availableBars:data.candles.length,requestedBars:requested}});
  if (fetchImpl===fetch && hit && now-hit.at<CACHE_MS) return trim(hit.data);
  let lastError;
  for (const base of BASES) {
    try {
      const url=`${base}/v8/finance/chart/GC%3DF?interval=${spec.upstream}&range=${spec.range}`;
      const response=await fetchImpl(url,{headers:{'User-Agent':'Mozilla/5.0'},signal:AbortSignal.timeout(15000)});
      if(!response.ok) throw new Error(`HTTP ${response.status}`);
      const data=parseGoldFuturesHistory(await response.json(),interval,Date.now());
      if(fetchImpl===fetch) cache.set(key,{at:now,data});
      return trim(data);
    } catch (error) { lastError=error; }
  }
  throw new Error(`GC=F history unavailable (${lastError?.message || 'feed error'}). No gold proxy was substituted.`);
}
