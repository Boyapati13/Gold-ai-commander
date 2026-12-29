// Independent specialist-style, deterministic research. Never a vote to place orders.
const MIN = 60000;
const positive = n => typeof n === 'number' && Number.isFinite(n) && n > 0;
const finite = n => typeof n === 'number' && Number.isFinite(n);
const fmt = (n, d=2) => n.toFixed(d);
const signed = (n, d=2) => (n>0?'+':'')+fmt(n,d);

export function gaugeId(q) {
  const key=q?.key||'', name=q?.name||'', label=q?.gaugeLabel||'';
  if(key==='series:us.treasury.yield_index.10y')return 'us10y_yield';
  if(key==='series:us.treasury.yield_index.5y')return 'us5y_yield';
  if(key==='future:XCEC:SI/continuous'&&/\bsilver\b/i.test(name))return 'silver';
  // The documented cross-asset view has fixed gauges; names identify the series
  // when its precise canonical key has not yet been discovered.
  if(key.startsWith('series:')&&[name,label].some(n=>/^(?:US |U\.S\. )?Dollar Index$/i.test(n.trim())))return 'usd_index';
  if(key.startsWith('series:')&&[name,label].some(n=>/\bVIX\b|CBOE Volatility Index/i.test(n)&&!/\b(?:term|3m|9d|1d)\b/i.test(n)))return 'vix';
  if(/^future:XNYM:CL\/continuous$/.test(key)&&/oil/i.test(name))return 'oil';
  return null;
}
export function researchGauges(context){
  const found = new Map(), ambiguous = new Set();
  for(const q of context||[]){
    const k=gaugeId(q);if(!k||!positive(q.price))continue;
    if(found.has(k)&&found.get(k).key!==q.key){ambiguous.add(k);continue;}
    found.set(k,q);
  }
  for(const k of ambiguous)found.delete(k);
  return found;
}
const isFresh=(q,now)=>q&&!q.stale&&finite(q.observedAt)&&q.observedAt<=now&&now-q.observedAt<=15*MIN&&finite(q.changePct);
const average=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
const getMarketState=(research,now)=>{
  const last=research.bars?.at(-1), step=research.interval==='1h'?60*MIN:15*MIN;
  return {last,step,barFresh:!!last&&last.closeTime<=now&&now-last.closeTime<=Math.max(30*MIN,step*2),quoteFresh:!!research.quote&&!research.quote.stale&&now-research.quote.observedAt<=15*MIN};
};
function specialist(id,title,status,summary,evidence=[]){return {id,title,status,summary,evidence};}

export function buildGoldIntelligence(research,forecast=null,calendar=null,now=Date.now()){
  const {last,barFresh,quoteFresh}=getMarketState(research,now);
  const gauges=researchGauges(research.context), macroEvidence=[];
  let up=0,down=0;
  for(const [id,title] of [['usd_index','US dollar'],['us10y_yield','US 10Y yield']]){
    const q=gauges.get(id);
    if(!isFresh(q,now))continue;
    // Dollar/yield direction is a contextual hypothesis, not a causal model or signal.
    if(q.changePct>0)down++;else if(q.changePct<0)up++;
    macroEvidence.push({label:title,value:signed(q.changePct)+'% vs prior close',observedAt:q.observedAt});
  }
  const macro=macroEvidence.length<2?'Insufficient fresh dollar and yield observations.':
    up===2?'Dollar and yield changes both suggest potential supportive context for gold.':
    down===2?'Dollar and yield changes both suggest potential headwinds for gold.':'Dollar and yield changes are mixed or flat.';
  const macroCard=specialist('macro','Macro context',macroEvidence.length<2?'limited':'observed',macro,macroEvidence);
  const news=Array.isArray(research.news)?research.news.filter(n=>finite(n.availableAt)&&n.availableAt<=now&&now-n.availableAt<=24*60*MIN):[];
  // A bounded semantic search is not comprehensive. No sentiment inferred from headline keywords.
  const validCalendar=calendar&&finite(Date.parse(calendar.updatedAt))&&Date.parse(calendar.updatedAt)<=now&&now-Date.parse(calendar.updatedAt)<=60*MIN&&Array.isArray(calendar.sources)&&calendar.sources.some(s=>s.ok===true)&&Array.isArray(calendar.events);
  const completeCalendar=validCalendar&&calendar.sources.every(s=>s.ok===true);
  const next=validCalendar?calendar.events.filter(e=>finite(Date.parse(e.time))&&Date.parse(e.time)>=now&&Date.parse(e.time)-now<=24*60*MIN).sort((a,b)=>Date.parse(a.time)-Date.parse(b.time))[0]:null;
  const closeNews=!!next&&Date.parse(next.time)-now<=30*MIN;
  const newsAvailable=!research.unavailable?.includes('news');
  const newsCard=specialist('news','News & events',closeNews?'caution':newsAvailable?'observed':'limited',
    closeNews?'A scheduled economic event is within 30 minutes. Check the release and actual market response; no direction inferred.':
    next?'An economic release is scheduled in the next 24 hours. Headline matches are research context, not a release-surprise feed.':
    validCalendar?(completeCalendar?'No upcoming event returned within 24 hours; this is not proof of a quiet market.':'Some calendar sources are missing. Do not assume there are no events.'):'Economic calendar unavailable; do not assume there are no events.',
    [...(next?[{label:'Next scheduled release',value:next.title,observedAt:Date.parse(next.time),scheduled:true}]:[]),...(newsAvailable?[{label:'Recent search matches',value:String(news.length)}]:[])]);
  let technical=specialist('technical','Technical structure','limited','Not enough recent same-contract finalized bars.');
  const bars=research.bars||[];
  if(barFresh&&bars.length>=21){
    const sample=bars.slice(-21), anchor=sample.at(-1), historical=sample.slice(0,-1);
    if(sample.every(b=>b.contract===anchor.contract&&[b.close,b.high,b.low].every(positive))){
      const mean=average(historical.map(b=>b.close));
      const range=average(historical.map(b=>b.high-b.low));
      const change=100*(anchor.close/sample[0].close-1);
      technical=specialist('technical','Technical structure','observed',
        anchor.close>mean?'Latest settled close is above its previous 20-bar average.':anchor.close<mean?'Latest settled close is below its previous 20-bar average.':'Latest settled close equals its previous 20-bar average.',
        [{label:'20-bar close move',value:signed(change)+'%',observedAt:anchor.closeTime},{label:'Average bar range',value:'$'+fmt(range),observedAt:anchor.closeTime}]);
    }
  }
  const quant=forecast&&quoteFresh&&barFresh&&Date.parse(forecast.lastCandleTime)===last.closeTime&&finite(Date.parse(forecast.updatedAt))&&now-Date.parse(forecast.updatedAt)<=90*MIN
    ?specialist('quant','Quantitative forecast','observed','TimesFM 2.5 research projection. Directional trading edge remains unvalidated.',[{label:'Projected bias',value:forecast.bias,observedAt:Date.parse(forecast.updatedAt)},{label:'Forecast range',value:'$'+fmt(forecast.targetQ10)+' – $'+fmt(forecast.targetQ90)}])
    :specialist('quant','Quantitative forecast','limited','No fresh private forecast matching this contract and candle.');
  const risk=specialist('risk','Risk review','caution','Do not treat research as an entry signal. No synchronized executable XAUUSD quote, verified prop-firm rules or measured fills are available in this research panel.',
    [{label:'Research quote',value:quoteFresh?'Recent snapshot; not verified live':'Stale / unavailable'},{label:'Finalized bar',value:barFresh?'Recent':'Stale / unavailable'},{label:'News window',value:closeNews?'Event within 30 minutes':validCalendar?'Calendar observed; restrictions unverified':'Calendar unavailable'}]);
  return {version:'gold-specialists-v1',source:'TAURIC_RESEARCH',generatedAt:now,executionEligible:false,verdict:'RESEARCH_ONLY',cards:[macroCard,newsCard,technical,quant,risk]};
}
