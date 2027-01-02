export function sessionOf(time) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(time)).map((part) => [part.type, part.value]));
  const key = `${parts.year}-${parts.month}-${parts.day}`;
  if (Number(parts.hour) >= 18) return key;
  const previous = new Date(`${key}T16:00:00Z`);
  previous.setUTCDate(previous.getUTCDate() - 1);
  return previous.toISOString().slice(0, 10);
}

export function ema(values, period) {
  const out = new Array(values.length).fill(null);
  if (values.length < period || period < 1) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i += 1) seed += values[i];
  let prev = seed / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i += 1) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function sessionVwap(bars) {
  let session = null;
  let pv = 0;
  let volume = 0;
  return bars.map((bar) => {
    const key = sessionOf(bar.time);
    if (key !== session) {
      session = key;
      pv = 0;
      volume = 0;
    }
    const typical = (bar.high + bar.low + bar.close) / 3;
    const weight = bar.volume > 0 ? bar.volume : 1;
    pv += typical * weight;
    volume += weight;
    return pv / volume;
  });
}

export function parseIntradayBars(payload) {
  const result = payload?.chart?.result?.[0];
  const stamps = result?.timestamp || [];
  const quote = result?.indicators?.quote?.[0] || {};
  const bars = [];
  for (let i = 0; i < stamps.length; i += 1) {
    const open = Number(quote.open?.[i]);
    const high = Number(quote.high?.[i]);
    const low = Number(quote.low?.[i]);
    const close = Number(quote.close?.[i]);
    const volume = Number(quote.volume?.[i]);
    if (![open, high, low, close].every((value) => Number.isFinite(value) && value > 0)) continue;
    bars.push({ time: stamps[i] * 1000, open, high, low, close, volume: Number.isFinite(volume) && volume > 0 ? volume : 0 });
  }
  return bars;
}

export function vwapEmaDecision(bars, now = Date.now(), intervalMs = 5 * 60 * 1000) {
  const done = bars.filter((bar) => now - bar.time >= intervalMs);
  const flat = (note) => ({ verdict: 'NEUTRAL', note, close: null, vwap: null, ema: null, stop: null, target: null, time: null });
  if (done.length < 9) return flat('Need nine completed 5-minute bars.');
  const closes = done.map((bar) => bar.close);
  const averages = ema(closes, 9);
  const vwap = sessionVwap(done);
  const i = done.length - 1;
  const close = closes[i];
  const line = averages[i];
  const anchor = vwap[i];
  if (!Number.isFinite(line) || !Number.isFinite(anchor)) return flat('VWAP or the 9 EMA is not ready.');
  const above = close > anchor && close > line;
  const below = close < anchor && close < line;
  const distance = above ? close - line : below ? line - close : 0;
  if (!above && !below) return { ...flat('Close is between VWAP and the 9 EMA. Staying flat.'), close, vwap: anchor, ema: line, time: new Date(done[i].time).toISOString() };
  if (distance < close * 0.0003) return { ...flat('The 9 EMA is too close to the close. Staying flat.'), close, vwap: anchor, ema: line, time: new Date(done[i].time).toISOString() };
  return {
    verdict: above ? 'BUY' : 'SELL',
    note: above ? 'Close is above VWAP and the 9 EMA.' : 'Close is below VWAP and the 9 EMA.',
    close,
    vwap: anchor,
    ema: line,
    stop: above ? close - distance : close + distance,
    target: above ? close + distance * 2 : close - distance * 2,
    time: new Date(done[i].time).toISOString(),
  };
}

export async function fetchVwapEma(symbol, fetchImpl) {
  const read = async (range) => {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=5m&range=${range}`;
    const response = await (fetchImpl || fetch)(url, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' } });
    if (!response.ok) throw new Error(`${symbol} 5-minute bars did not answer.`);
    return parseIntradayBars(await response.json());
  };
  let bars = await read('5d');
  if (bars.length < 9) bars = await read('60d');
  const decision = vwapEmaDecision(bars);
  const point = symbol === 'NQ=F' ? 20 : 100;
  const distance = decision.stop == null || decision.close == null ? 0 : Math.abs(decision.close - decision.stop);
  return { ...decision, symbol, point, riskUsd: distance * point };
}
