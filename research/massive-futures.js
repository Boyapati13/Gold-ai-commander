import { timingSafeEqual, createHash } from 'node:crypto';

const DELAYS = { historical: 8 * 3600000, delayed: 600000, realtime: 0 };
const MINUTE = 60000;
const CACHE_MS = 30000;
const hash = value => createHash('sha256').update(value).digest();

export function readMassiveConfig(env = process.env) {
  const mode = env.MASSIVE_FEED_MODE || 'historical';
  const ticker = env.MASSIVE_GC_CONTRACT || '';
  if (env.MASSIVE_PRIVATE_FEED_ENABLED !== 'true' || !env.MASSIVE_API_KEY ||
      !env.MASSIVE_FEED_ACCESS_TOKEN || env.MASSIVE_FEED_ACCESS_TOKEN.length < 32 ||
      !Object.hasOwn(DELAYS, mode) || !/^GC[FGHJKMNQUVXZ][0-9]{1,4}$/.test(ticker)) return null;
  return { mode, ticker, apiKey: env.MASSIVE_API_KEY, accessToken: env.MASSIVE_FEED_ACCESS_TOKEN };
}
export function authorizedMassiveFeed(header, config) {
  return typeof header === 'string' && header.startsWith('Bearer ') &&
    timingSafeEqual(hash(header.slice(7)), hash(config.accessToken));
}
const exchangeDate = now => new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit'
}).format(now);

export function normalizeMassiveBars(rows, ticker, mode, now) {
  const result = new Map();
  const cutoff = now - DELAYS[mode] - 5000;
  for (const row of rows) {
    if (!row || row.ticker !== ticker) continue;
    const time = Math.floor(row.window_start / 1000000);
    const {open, high, low, close, volume} = row;
    if (!Number.isSafeInteger(time) || time <= 0 || time % MINUTE !== 0 || time + MINUTE > cutoff ||
        ![open, high, low, close].every(x => typeof x === 'number' && Number.isFinite(x) && x > 0) ||
        low > Math.min(open, close) || high < Math.max(open, close) || high < low ||
        !Number.isSafeInteger(volume) || volume < 0) continue;
    if (result.has(time)) {
      const prev = result.get(time);
      if ([open,high,low,close,volume].some((v,i)=>v!==[prev.open,prev.high,prev.low,prev.close,prev.volume][i])) {
        throw new Error('conflicting bars');
      }
    }
    result.set(time, { time, open, high, low, close, volume });
  }
  return [...result.values()].sort((a,b) => a.time-b.time).slice(-120);
}

export function createMassiveFeed(config, {fetcher = fetch, clock = Date.now} = {}) {
  let contractDate = '', contract = null, cache = null, pending = null, lastAttempt = -Infinity;
  async function get(path, params) {
    const url = new URL(path, 'https://api.massive.com');
    for (const [k,v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const res = await fetcher(url, {headers: {Authorization: 'Bearer ' + config.apiKey, Accept: 'application/json'}, redirect:'error', signal: AbortSignal.timeout(12000)});
    if (!res.ok) throw new Error('provider unavailable');
    const json = await res.json();
    if (!Array.isArray(json.results) || (json.status && json.status !== 'OK')) throw new Error('invalid provider response');
    return json.results;
  }
  async function load() {
    const now = clock(), date = exchangeDate(now);
    if (!contract || contractDate !== date) {
      // The exact expiry is chosen explicitly; never guess which contract is active.
      const rows = await get('/futures/v1/contracts', {ticker: config.ticker, product_code:'GC', date, active:true, type:'single', limit:10});
      contract = rows.find(row=>row.ticker===config.ticker && row.product_code==='GC' &&
        row.type==='single' && row.active===true && row.date===date &&
        row.first_trade_date<=date && row.last_trade_date>=date);
      if (!contract) throw new Error('contract verification failed');
      contractDate = date;
    }
    const rows = await get('/futures/v1/aggs/'+config.ticker, {resolution:'1min', sort:'window_start.desc', limit:180});
    const bars = normalizeMassiveBars(rows, config.ticker, config.mode, clock());
    if (!bars.length) throw new Error('no completed bars');
    const lastBarEnd = bars.at(-1).time+MINUTE;
    const retrievedAt = clock();
    // Freshness is measured against the configured entitlement, not retrieval time.
    return { status:'available', source:'Massive', product:'COMEX Gold futures', ticker:config.ticker,
      expiry:contract.last_trade_date, mode:config.mode, interval:'1min', bars, lastBarEnd, retrievedAt,
      delaySeconds:DELAYS[config.mode]/1000, stale:retrievedAt-lastBarEnd>DELAYS[config.mode]+180000,
      executionEnabled:false };
  }
  return async () => {
    if (pending) return pending;
    if (clock()-lastAttempt<CACHE_MS) {
      if (cache) return {...cache, stale:clock()-cache.lastBarEnd>DELAYS[config.mode]+180000};
      throw new Error('retry later');
    }
    lastAttempt=clock();
    cache=null;
    pending=load().then(result=>(cache=result)).finally(()=>{pending=null;});
    return pending;
  };
}
