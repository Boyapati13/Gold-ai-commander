import { createHash, timingSafeEqual } from 'node:crypto';

// Read-only private research. No trade eligibility or automatic source substitution.
const MIN = 60_000;
const STEPS = { '15m': 15 * MIN, '1h': 60 * MIN };
const ROOT = /^(?:XCEC:)?GC$/;
const GOLD = /^future:XCEC:GC\/continuous$/;
const CONTRACT = /^GC[FGHJKMNQUVXZ]\d{1,4}$/;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const positive = n => finite(n) && n > 0;
const ts = value => typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? Date.parse(value) : NaN;
const digest = value => createHash('sha256').update(value).digest();
const clean = (s, length = 140) => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, length) : '';

export function readTauricConfig(env = process.env) {
  const root = env.TAURIC_GOLD_ROOT || 'XCEC:GC';
  if (env.TAURIC_RESEARCH_ENABLED !== 'true' || !env.TAURIC_API_KEY || !ROOT.test(root) ||
    typeof env.TAURIC_ACCESS_TOKEN !== 'string' || env.TAURIC_ACCESS_TOKEN.length < 32) return null;
  return { apiKey: env.TAURIC_API_KEY, token: env.TAURIC_ACCESS_TOKEN, root, silverEnabled: env.TAURIC_SILVER_ENABLED === 'true', origin: env.TAURIC_APP_ORIGIN || '' };
}
export function authorizedTauric(header, cfg) {
  return typeof header === 'string' && header.startsWith('Bearer ') && timingSafeEqual(digest(header.slice(7)), digest(cfg.token));
}
function goldInstrument(x) {
  if (!x || !GOLD.test(x.key) || !/\bgold\b/i.test(x.name || '') || x.currency !== 'USD' || x.price_scale !== 1) throw new Error('Unverified gold instrument');
  return x.key;
}
export function normalizeTauricQuote(row, now, requireGold = false) {
  const i = row?.instrument;
  if (requireGold) goldInstrument(i);
  const observedAt = ts(row?.price_time);
  if (!i || !clean(i.key) || !clean(i.name) || !finite(row.price) || row.price <= 0 || !Number.isFinite(observedAt) || observedAt > now ||
      !['snapshot','last_close','exchange_quote'].includes(row.quote_kind)) throw new Error('Invalid quote');
  const change = row.change;
  return { key: clean(i.key), name: clean(i.name), price: row.price, observedAt, ageSeconds: Math.floor((now-observedAt)/1000),
    kind: row.quote_kind, marketState: clean(row.market_state)||null, currency: clean(i.currency)||null,
    gaugeLabel: clean(row.label)||null, changePct: finite(change?.percent) ? change.percent : null, stale: row.quote_kind==='last_close'||now-observedAt>15*MIN||row.market_state==='closed' };
}
export function normalizeTauricHistory(payload, interval, now, expectedKey) {
  const duration = STEPS[interval];
  if (!duration || goldInstrument(payload?.instrument) !== expectedKey || payload.interval !== interval ||
      payload.price_basis !== 'unadjusted' || !Array.isArray(payload.data)) throw new Error('Wrong gold history');
  const byTime = new Map();
  for (const raw of payload.data) {
    // Only finalized, full aligned intervals. Do not invent missing OHLCV or cross a contract roll.
    const time = ts(raw?.started_at ?? raw?.start);
    const {open, high, low, close, volume, contract} = raw || {};
    const explicitEnd = raw?.ended_at ?? raw?.end;
    if (explicitEnd != null && ts(explicitEnd) !== time+duration) continue;
    if (!Number.isFinite(time) || time % duration || time + duration > now || raw.status !== 'settled' || !CONTRACT.test(contract || '') ||
      ![open, high, low, close].every(positive) || low > Math.min(open, close) || high < Math.max(open, close) || low > high ||
      !Number.isSafeInteger(volume) || volume < 0 || Object.keys(raw.field_states || {}).some(k=>['open','high','low','close','volume','contract'].includes(k))) continue;
    const bar = {time, closeTime: time+duration, open, high, low, close, volume, contract};
    const previous = byTime.get(time);
    if (previous && JSON.stringify(previous) !== JSON.stringify(bar)) throw new Error('Conflicting gold bars');
    byTime.set(time, bar);
  }
  const sorted = [...byTime.values()].sort((a,b)=>a.time-b.time);
  if (!sorted.length) throw new Error('No finalized gold bars');
  const contract = sorted.at(-1).contract;
  // Use only the uninterrupted latest contract segment; no artificial roll gains.
  const roll = sorted.findLastIndex(x=>x.contract!==contract);
  return sorted.slice(roll+1).slice(-180);
}
export function normalizeCrossAsset(payload, now) {
  // Current API uses a data array; legacy responses used an indicators map.
  const items = Array.isArray(payload?.data) ? payload.data : payload?.indicators && typeof payload.indicators==='object' ? Object.values(payload.indicators) : null;
  if (!items) throw new Error('No market context');
  const seen=new Set();
  const normalized=items.flatMap(row=>{try { 
    const q=normalizeTauricQuote(row,now); 
    if(seen.has(q.key))return [];
    seen.add(q.key);return [q];
  } catch { return []; }}).slice(0,8);
  if(items.length&&!normalized.length)throw new Error('No valid market quotes');
  return normalized;
}
function normalizePositioning(payload, now) {
  if (!Array.isArray(payload?.data)) throw new Error('No CFTC reports');
  const reports = payload.data.flatMap(row=>{
    const observedAt=ts(row?.known_from);
    const data=row?.positions?.find(p=>p.key==='managed_money');
    if (!Number.isFinite(observedAt)||observedAt>now||!data||!Number.isSafeInteger(data.long)||!Number.isSafeInteger(data.short)||data.long<0||data.short<0) return [];
    return [{observedAt, long:data.long, short:data.short, net:data.long-data.short}];
  }).sort((a,b)=>b.observedAt-a.observedAt);
  if (!reports.length) return null;
  return {...reports[0], changeNet:reports.length>1?reports[0].net-reports[1].net:null};
}
export function normalizeNews(payload, now) {
  if (!Array.isArray(payload?.data)) throw new Error('No news');
  const seen=new Set();
  return payload.data.flatMap(hit=>{
    const row=hit?.article ?? hit; // Semantic search wraps the cited article.
    const title=clean(row?.title,240), availableAt=ts(row?.available_at), id=clean(row?.story_id||row?.id);
    if (!title||!id||seen.has(id)||!Number.isFinite(availableAt)||availableAt>now||now-availableAt>48*60*MIN) return [];
    let url; try { const u=new URL(row.url); if(u.protocol!=='https:'||u.username||u.password)return []; url=u.href; } catch{return [];}
    seen.add(id);
    return [{id,title,url,source:clean(row.publisher),availableAt,impact:clean(row.annotations?.impact)||null,sentiment:clean(row.annotations?.sentiment)||null}];
  }).sort((a,b)=>b.availableAt-a.availableAt).slice(0,8);
}
export function createTauricResearch(config,{fetcher=fetch,clock=Date.now}={}) {
  if (!ROOT.test(config.root)) throw new Error('Invalid gold root');
  const root=encodeURIComponent(config.root), base='/v1/futures/'+root;
  const cache=new Map();
  async function get(path,params={}) {
    const url=new URL(path,'https://api.tauric.ai');
    for (const [k,v] of Object.entries(params)) url.searchParams.set(k,String(v));
    const response=await fetcher(url,{headers:{Authorization:'Bearer '+config.apiKey,Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(10_000)});
    if (!response.ok) throw new Error('Research provider unavailable');
    return response.json();
  }
  // Cache even failures to avoid retry storms and quota exhaustion. All times are source times.
  function memo(key,ttl,load) {
    const previous=cache.get(key), now=clock();
    if(previous&&now-previous.started<ttl)return previous.promise;
    const promise=Promise.resolve().then(load); cache.set(key,{started:now,promise}); return promise;
  }
  return async interval=>{
    if(!Object.hasOwn(STEPS,interval))throw new Error('Unsupported interval');
    const quote=await memo('quote',5*MIN,async()=>normalizeTauricQuote(await get(base+'/continuous/quote'),clock(),true));
    const [bars,context,positioning,news,silver]=await Promise.allSettled([
      memo('bars:'+interval,5*MIN,async()=>normalizeTauricHistory(await get(base+'/continuous/history',{interval,limit:250}),interval,clock(),quote.key)),
      memo('context',5*MIN,async()=>normalizeCrossAsset(await get('/v1/markets/cross-asset'),clock())),
      memo('cot',60*MIN,async()=>normalizePositioning(await get(base+'/positioning',{limit:8}),clock())),
      memo('news',15*MIN,async()=>normalizeNews(await get('/v1/news/search',{q:'gold precious metals Federal Reserve inflation payrolls Treasury yields US dollar',start:new Date(clock()-48*60*MIN).toISOString(),limit:25}),clock())),
      config.silverEnabled ? memo('silver',5*MIN,async()=>{
        const q=normalizeTauricQuote(await get('/v1/futures/XCEC%3ASI/continuous/quote'),clock());
        if(q.key!=='future:XCEC:SI/continuous'||! /\bsilver\b/i.test(q.name)||q.currency!=='USD')throw new Error('Wrong silver instrument');
        return q;
      }) : Promise.resolve(null),
    ]);
    const now=clock();
    const value=(r,fallback)=>r.status==='fulfilled'?r.value:fallback;
    const actualBars=value(bars,[]);
    return {status:'available',source:'TAURIC_RESEARCH',executionEligible:false,interval,retrievedAt:now,
      quote:{...quote,ageSeconds:Math.floor((now-quote.observedAt)/1000),stale:quote.stale||now-quote.observedAt>15*MIN},
      bars:actualBars, barsStatus:bars.status==='fulfilled'?'available':'unavailable',
      latestBarEnd:actualBars.at(-1)?.closeTime??null, context:[...value(context,[]),...(value(silver,null)?[value(silver,null)]:[])].slice(0,8).map(q=>({...q,ageSeconds:Math.floor((now-q.observedAt)/1000),stale:q.stale||now-q.observedAt>15*MIN})),
      positioning:value(positioning,null),news:value(news,[]),
      unavailable:[['history',bars],['cross-asset',context],['positioning',positioning],['news',news],['silver',silver]].filter(([,r])=>r.status==='rejected').map(([name])=>name)};
  };
}
