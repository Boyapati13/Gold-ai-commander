// Foreground-only notice builders. Never turn a delayed quote or a news headline
// into an executable trade signal; these types are intentionally separate.
const MIN = 60000;
const clean = value => String(value ?? '').trim().slice(0, 400);
const validTime = value => Number.isFinite(Date.parse(value));
const isFresh = (value, now, maxAge) => validTime(value) && Date.parse(value) <= now + 5000 && now - Date.parse(value) <= maxAge;
const safeUrl = value => {
  try { const u = new URL(value); return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : undefined; } catch { return undefined; }
};
const malta = ms => new Intl.DateTimeFormat('en-GB', {timeZone:'Europe/Malta', dateStyle:'medium', timeStyle:'short'}).format(ms);
const fingerprint = value => clean(value).toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const make = (kind,id,title,message,source,eventAt,now,url) => ({
  kind,id,title,message,source,eventAt:new Date(eventAt).toISOString(),createdAt:new Date(now).toISOString(),url:safeUrl(url),read:false,
});

export function collectNewsNotices(data, now = Date.now()) {
  if (!data?.sourcesUsed?.length || !isFresh(data.updatedAt, now, 5*MIN) || !Array.isArray(data.alerts)) return [];
  return data.alerts.filter(a => a && a.impact==='HIGH' && a.id && clean(a.title) && clean(a.source) &&
    safeUrl(a.url) && isFresh(a.publishedAt, now, 15*MIN) && Date.parse(a.publishedAt)<=now)
    .sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt))
    .map(a=>make('news','news:'+fingerprint(a.title),'High-impact gold news',clean(a.title)+' · Headline assessment, not a trade signal.',clean(a.source),Date.parse(a.publishedAt),now,a.url));
}
export function collectCalendarNotices(data, now = Date.now()) {
  if (!Array.isArray(data?.sources) || !data.sources.some(s=>s.ok) || !isFresh(data.updatedAt,now,30*MIN) || !Array.isArray(data.events)) return [];
  const sources = new Set(data.sources.filter(s=>s.ok).map(s=>s.source));
  return data.events.flatMap(e=>{
    if (!e?.id || !clean(e.title) || !sources.has(e.source) || !validTime(e.time) || !safeUrl(e.url)) return [];
    const when=Date.parse(e.time), delta=when-now;
    if (delta>15*MIN || delta< -5*MIN) return [];
    const due=delta<=0, id='calendar:'+e.id+':'+when+':'+(due?'due':'soon');
    return [make('calendar',id,due?'Scheduled release time':'High-impact calendar reminder',
      clean(e.title)+' · '+malta(when)+' Malta. '+(due?'Scheduled time reached; actual figures are not verified.':'Scheduled within 15 minutes. Check the official release.'),clean(e.source),when,now,e.url)];
  });
}
export function collectResearchWatch(scanner, previous = 'NONE', now=Date.now()) {
  const sig=scanner?.assets?.find(a=>a.asset==='GC=F')?.timeframes?.find(x=>x.intervalKey==='15m')?.signal;
  const valid=sig?.asset==='GC=F' && sig.sourceType==='COMEX_PUBLIC' && sig.marketStatus?.executionEligible===false &&
    sig.marketStatus?.isSpotOpen===true && sig.marketStatus?.isMacroStale===false &&
    isFresh(scanner.updatedAt,now,90000) && isFresh(sig.updatedAt,now,90000) &&
    isFresh(sig.quoteObservedAt,now,30*MIN) && isFresh(sig.candleCloseAt,now,45*MIN) && Date.parse(sig.candleCloseAt)<=now;
  const bias=valid && Number.isFinite(sig.score) && ((sig.verdict==='STRONG BUY'&&sig.score>=50)||(sig.verdict==='STRONG SELL'&&sig.score<=-50))
    ? sig.score>0?'BULLISH':'BEARISH':'NONE';
  if (bias==='NONE'||bias===previous) return {state:bias,notices:[]};
  return {state:bias,notices:[make('research','watch:15m:'+sig.candleCloseAt+':'+bias,
    'Gold research watch · '+(bias==='BULLISH'?'Bullish':'Bearish'),
    'Strong 15-minute technical bias ('+(sig.score>0?'+':'')+sig.score+'/100). Delayed research only — no confirmed entry.',
    'COMEX GC=F · delayed',Date.parse(sig.candleCloseAt),now)]};
}
export function mergeNotices(existing, incoming, now=Date.now(), seen={}) {
  const previous = {...seen};
  for (const [id,ts] of Object.entries(previous)) if (!Number.isFinite(ts)||now-ts>7*86400000) delete previous[id];
  const known=new Set(existing.map(a=>a.id));
  const added=[];
  for(const entry of incoming) {
    if(!entry?.id || known.has(entry.id) || Object.hasOwn(previous,entry.id)) continue;
    known.add(entry.id); previous[entry.id]=now; added.push(entry);
  }
  const bounded=Object.fromEntries(Object.entries(previous).sort((a,b)=>b[1]-a[1]).slice(0,1000));
  return {added,items:[...added,...existing].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,100),seen:bounded};
}
