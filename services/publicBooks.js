const MONTHS = 'FGHJKMNQUVXZ';

export function goldContract(month) {
  const match = /^(\d{4})-(\d{2})$/.exec(String(month || ''));
  if (!match) return 'GC';
  const monthIndex = Number(match[2]) - 1;
  if (monthIndex < 0 || monthIndex > 11) return 'GC';
  return `GC${MONTHS[monthIndex]}${match[1].slice(-2)}`;
}

function price(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

export function goldBook(payload) {
  const last = price(payload?.price);
  if (!last || payload?.exchange !== 'COMEX') return null;
  const closed = payload.state === 'closed';
  const minutes = Number(payload.delayed_minutes);
  return {
    symbol: goldContract(payload.contract_month),
    micro: null,
    last,
    bid: price(payload.bid),
    ask: price(payload.ask),
    observedAt: typeof payload.timestamp === 'string' ? payload.timestamp : null,
    delayed: closed || payload.delayed !== false || (Number.isFinite(minutes) && minutes > 0),
    microLast: null,
    state: closed ? 'closed' : 'open',
    nextOpen: typeof payload.next_open === 'string' ? payload.next_open : null,
  };
}

export function nasdaqBook(payload) {
  const meta = payload?.chart?.result?.[0]?.meta;
  const last = price(meta?.regularMarketPrice);
  if (!last || meta?.symbol !== 'NQ=F') return null;
  const seconds = Number(meta.regularMarketTime);
  return {
    symbol: 'NQ=F',
    micro: null,
    last,
    bid: null,
    ask: null,
    observedAt: Number.isFinite(seconds) ? new Date(seconds * 1000).toISOString() : null,
    delayed: true,
    microLast: null,
  };
}

async function readJson(url, fetchImpl) {
  const cap = globalThis.window?.Capacitor || globalThis.Capacitor;
  const http = !fetchImpl && cap?.isNativePlatform?.() ? cap.Plugins?.CapacitorHttp : null;
  if (http?.get) {
    const response = await http.get({ url, headers: { Accept: 'application/json' } });
    const data = typeof response.data === 'string' ? JSON.parse(response.data || '{}') : (response.data ?? {});
    if (response.status >= 400) throw new Error('The public quote did not answer.');
    return data;
  }
  const response = await (fetchImpl || fetch)(url, { headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' } });
  if (!response.ok) throw new Error('The public quote did not answer.');
  return response.json();
}

export async function fetchPublicBooks(fetchImpl) {
  const empty = { gold: null, nasdaq: null };
  const [goldResult, nasdaqResult] = await Promise.all([
    readJson('https://api.goldprice.dev/v1/futures/XAU', fetchImpl).then(goldBook).catch(() => null),
    readJson('https://query1.finance.yahoo.com/v8/finance/chart/NQ=F?interval=1m&range=1d', fetchImpl).then(nasdaqBook).catch(() => null),
  ]);
  const gold = goldResult;
  const nasdaq = nasdaqResult;
  const closed = gold?.state === 'closed';
  const note = closed
    ? `Last public price. Not the NinjaTrader book. The market is closed until ${gold.nextOpen || 'the next session'}.`
    : 'Last public price. Not the NinjaTrader book.';
  return {
    linked: false,
    updatedAt: new Date().toISOString(),
    note: gold || nasdaq ? note : undefined,
    error: gold || nasdaq ? undefined : 'The public gold and Nasdaq quotes did not answer.',
    books: { ...empty, gold, nasdaq },
  };
}
