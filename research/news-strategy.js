import { fetchRecentEconomicReleases } from '../economicCalendar.js';
import { fetchHistoricalFuturesCandles } from '../historicalFutures.js';

// Fixed research hypothesis. Calendar times are schedules, not audited release
// arrival times; rolling GC=F is not executable XAUUSD or fixed-expiry GC.
export const NEWS_POLICY = Object.freeze({version:'news-confirmation-v1', barMinutes:5, preBars:6, confirmBars:2, latencyBars:1, holdMinutes:60, stopATR:1.5, rewardR:2, breakoutBufferATR:0.1, chaseATR:2, maxImpulseATR:4, maxEntryGapATR:0.5, feePct:0.08, stressFeePct:0.16});
const STEP=NEWS_POLICY.barMinutes*60000, WINDOW=NEWS_POLICY.holdMinutes*60000, PRE=NEWS_POLICY.preBars*STEP;
const sourceByCategory={'NFP / jobs':'BLS','CPI inflation':'BLS','PPI inflation':'BLS','PCE inflation':'BEA','US GDP':'BEA','FOMC':'Federal Reserve'};
const finite=x=>typeof x==='number'&&Number.isFinite(x);
const goodBar=b=>b&&Number.isSafeInteger(b.time)&&b.time%STEP===0&&b.closeTime===b.time+STEP-1&&[b.open,b.high,b.low,b.close].every(n=>finite(n)&&n>0)&&b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)&&b.high>=b.low;
const round=(x,n=3)=>Number.isFinite(x)?Number(x.toFixed(n)):null;
const strategies=['confirmation','momentum'];
function skipped(reason){return {status:'skip',reason};}
function simulate({direction,entry,exitBars,atr,feePct}){
  const risk=NEWS_POLICY.stopATR*atr, d=direction==='LONG'?1:-1;
  const stop=entry-d*risk,target=entry+d*risk*NEWS_POLICY.rewardR;
  if(stop<=0||target<=0)return skipped('invalid-levels');
  const cost=entry*feePct/100;
  let exit=exitBars.at(-1).close, exitReason='time', exitTime=exitBars.at(-1).closeTime, worstR=-cost/risk;
  for(const bar of exitBars){
    const gapStop=d*(bar.open-stop)<=0, gapTarget=d*(bar.open-target)>=0;
    if(gapStop){exit=bar.open;exitReason='gap-stop';exitTime=bar.time;worstR=Math.min(worstR,(d*(exit-entry)-cost)/risk);break;}
    if(gapTarget){exit=target;exitReason='target';exitTime=bar.time;break;}
    const adverse=d===1?bar.low:bar.high, favorable=d===1?bar.high:bar.low;
    const hitStop=d*(adverse-stop)<=0, hitTarget=d*(favorable-target)>=0;
    // Stop first on ambiguous candles; assume adverse extreme before target.
    worstR=Math.min(worstR,(d*((hitStop?stop:adverse)-entry)-cost)/risk);
    if(hitStop||hitTarget){exit=hitStop?stop:target;exitReason=hitStop?(hitTarget?'ambiguous-stop':'stop'):'target';exitTime=bar.closeTime;break;}
  }
  return {status:'trade',direction,entry,stop,target,exit,exitReason,entryAt:exitBars[0].time,exitAt:exitTime,netR:(d*(exit-entry)-cost)/risk,worstR};
}
function evaluate(bars,kind,feePct){
  const pre=bars.slice(0,NEWS_POLICY.preBars), confirm=bars.slice(NEWS_POLICY.preBars,NEWS_POLICY.preBars+NEWS_POLICY.confirmBars);
  const exitBars=bars.slice(NEWS_POLICY.preBars+NEWS_POLICY.confirmBars+NEWS_POLICY.latencyBars);
  const [first,second]=confirm;
  const atr=pre.reduce((s,b,i)=>s+Math.max(b.high-b.low,i?Math.abs(b.high-pre[i-1].close):0,i?Math.abs(b.low-pre[i-1].close):0),0)/pre.length;
  if(!finite(atr)||atr<=0)return skipped('no-pre-release-volatility');
  const high=Math.max(...pre.map(b=>b.high)),low=Math.min(...pre.map(b=>b.low));
  const anchor=pre.at(-1).close, impulse=second.close-anchor;
  const direction=impulse>0?'LONG':impulse<0?'SHORT':null;
  if(!direction)return skipped('no-direction');
  const d=direction==='LONG'?1:-1;
  if(kind==='confirmation'){
    const breakout=d===1?second.close-high:low-second.close;
    if(breakout<NEWS_POLICY.breakoutBufferATR*atr)return skipped('no-range-break');
    if(d*(first.close-anchor)<=0||d*(second.close-first.close)<=0)return skipped('no-follow-through');
    if(breakout>NEWS_POLICY.chaseATR*atr||confirm.some(b=>b.high-b.low>NEWS_POLICY.maxImpulseATR*atr))return skipped('extended-or-volatile');
  }
  // One complete latency bar following confirmation. Never fill at prior close.
  const entry=exitBars[0].open;
  if(kind==='confirmation'&&(d*(entry-second.close)>NEWS_POLICY.maxEntryGapATR*atr||(d===1?entry<high:entry>low)))return skipped('late-or-invalidated-entry');
  if(kind==='confirmation'&&entry*NEWS_POLICY.feePct/100>0.5*NEWS_POLICY.stopATR*atr)return skipped('cost-too-high');
  return simulate({direction,entry,exitBars,atr,feePct});
}
function metrics(rows,key,scenario){
  let equity=0,peak=0,drawdown=0,adverseDrawdown=0,grossProfit=0,grossLoss=0,wins=0;const trades=[];
  for(const row of rows){const t=row[scenario]?.[key];if(t?.status!=='trade')continue;
    adverseDrawdown=Math.max(adverseDrawdown,peak-(equity+t.worstR));equity+=t.netR;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,peak-equity);adverseDrawdown=Math.max(adverseDrawdown,peak-equity);
    if(t.netR>0){wins++;grossProfit+=t.netR;}else grossLoss-=t.netR;trades.push(t);
  }
  return {events:rows.length,trades:trades.length,netR:trades.length?round(equity):null,expectancyR:trades.length?round(equity/trades.length):null,netRPerEvent:rows.length?round(equity/rows.length):null,winRatePct:trades.length?round(100*wins/trades.length,1):null,profitFactor:grossLoss>0?round(grossProfit/grossLoss):null,maxClosedDrawdownR:trades.length?round(drawdown):null,adverseDrawdownR:trades.length?round(adverseDrawdown):null};
}
export function buildNewsStrategyStudy({events=[],candles=[],now=Date.now(),calendarSources=[]}={}){
  if(!Array.isArray(events)||!Array.isArray(candles)||!Number.isSafeInteger(now))throw new TypeError('Invalid news strategy input');
  // Cluster conflicts are excluded rather than cherry-picking the best release.
  const schedule=events.map(e=>({...e,eventTime:typeof e.time==='number'?e.time:Date.parse(e.time)})).filter(e=>Number.isSafeInteger(e.eventTime)&&e.eventTime<=now&&e.id&&e.source).sort((a,b)=>a.eventTime-b.eventTime);
  const seen=new Set(), candidates=schedule.filter(e=>Object.hasOwn(sourceByCategory,e.category)&&e.source===sourceByCategory[e.category]&&!seen.has(e.id)&&seen.add(e.id));
  const byTime=new Map(), duplicates=new Set();
  for(const bar of candles){if(!goodBar(bar)||bar.closeTime>=now)continue;if(byTime.has(bar.time))duplicates.add(bar.time);else byTime.set(bar.time,bar);}
  const rows=candidates.map(e=>{
    const t=e.eventTime, base={id:e.id,title:e.title,category:e.category,time:new Date(t).toISOString(),source:e.source};
    if(t%STEP!==0)return {...base,excluded:'not-aligned-to-5m'};
    if(t+WINDOW>now)return {...base,excluded:'event-horizon-incomplete'};
    if(schedule.some(other=>other.id!==e.id&&Math.abs(other.eventTime-t)<WINDOW+PRE))return {...base,excluded:'overlapping-release'};
    const range=[];for(let p=t-PRE;p<t+WINDOW;p+=STEP){if(duplicates.has(p)||!byTime.has(p))return {...base,excluded:'missing-or-duplicate-bars'};range.push(byTime.get(p));}
    const baseCase={},stressCase={};for(const kind of strategies){baseCase[kind]=evaluate(range,kind,NEWS_POLICY.feePct);stressCase[kind]=evaluate(range,kind,NEWS_POLICY.stressFeePct);}
    return {...base,excluded:null,baseCase,stressCase};
  });
  const eligible=rows.filter(r=>!r.excluded),split=Math.floor(eligible.length*0.6),train=eligible.slice(0,split),holdout=eligible.slice(split);
  const summary=Object.fromEntries(strategies.map(key=>[key,{full:metrics(eligible,key,'baseCase'),development:metrics(train,key,'baseCase'),holdout:metrics(holdout,key,'baseCase'),stressHoldout:metrics(holdout,key,'stressCase')}]));
  const exclusionCounts={}, skipCounts={};for(const row of rows){if(row.excluded)exclusionCounts[row.excluded]=(exclusionCounts[row.excluded]||0)+1;else if(row.baseCase.confirmation.status==='skip'){const reason=row.baseCase.confirmation.reason;skipCounts[reason]=(skipCounts[reason]||0)+1;}}
  const allSourcesAvailable=['BLS','BEA','Federal Reserve'].every(source=>calendarSources.some(s=>s.source===source&&s.ok===true));
  return {policy:NEWS_POLICY,executionEligible:false,marketSource:'COMEX_PUBLIC',updatedAt:new Date(now).toISOString(),calendarSources,allSourcesAvailable,candles:byTime.size,scheduledEvents:rows.length,eligibleEvents:eligible.length,developmentEvents:train.length,holdoutEvents:holdout.length,exclusionCounts,skipCounts,summary,rows,validationStatus:!allSourcesAvailable?'INCOMPLETE_CALENDAR':summary.confirmation.holdout.trades<30?'INSUFFICIENT_HOLDOUT_TRADES':'RESEARCH_REVIEW_REQUIRED'};
}
let cache=null,pending=null;
export async function computeNewsStrategyStudy(){
  if(cache&&Date.now()-Date.parse(cache.updatedAt)<300000)return cache;
  if(pending)return pending;
  pending=(async()=>{const [cal,history]=await Promise.all([fetchRecentEconomicReleases(60),fetchHistoricalFuturesCandles('5m',15000)]);cache=buildNewsStrategyStudy({events:cal.events,candles:history.candles,calendarSources:cal.sources});return cache;})();
  try{return await pending;}finally{pending=null;}
}

// Private, user-supplied archived data. No network, upload or calendar-coverage claim.
export function studyPrivateNewsHistory(input,now=Date.now()){
  const {candles,events,provenance}=input??{};
  if(typeof provenance!=='string'||!provenance.trim()||provenance.length>500||!Array.isArray(candles)||!Array.isArray(events)||candles.length>500000||events.length>10000||!candles.length||!events.length)throw new Error('Provide provenance, 1–500,000 candles and 1–10,000 calendar events.');
  if(candles.some(b=>!goodBar(b)||b.closeTime>=now))throw new Error('Each candle must be valid, completed 5m OHLC with UTC epoch milliseconds.');
  const ids=new Set();
  for(const e of events){
    if(!e||typeof e.id!=='string'||!e.id||ids.has(e.id)||typeof e.title!=='string'||!e.title||typeof e.source!=='string'||!e.source||!Number.isFinite(Date.parse(e.time))||!e.time.endsWith('Z')||Date.parse(e.time)>now)throw new Error('Events require unique IDs, titles, sources and historical UTC ISO timestamps.');
    ids.add(e.id);
  }
  const report=buildNewsStrategyStudy({candles,events,now,calendarSources:[]});
  const eligible=report.rows.filter(r=>!r.excluded),split=Math.floor(eligible.length*0.6),archiveById=new Map(events.map(e=>[e.id,e]));
  // Predeclared directional hypothesis for comparable headline macro releases only.
  // Higher-than-expected print = bearish gold hypothesis, NOT a deterministic reaction.
  const allowedMetrics={'NFP / jobs':'nonfarm-payrolls-change','CPI inflation':'headline-cpi-mom','PPI inflation':'headline-ppi-mom','PCE inflation':'headline-pce-mom','US GDP':'real-gdp-qoq-annualized'};
  const matched=(rows)=>{
    const common=[],overlay=[];
    for(const row of rows){
      const event=archiveById.get(row.id),s=event.surprise,t=Date.parse(row.time);
      if(!s||!Object.hasOwn(allowedMetrics,row.category)||s.metric!==allowedMetrics[row.category]||!finite(s.actual)||!finite(s.consensus)||typeof s.source!=='string'||!s.source.trim()||typeof s.consensusKnownAt!=='string'||typeof s.actualKnownAt!=='string'||!s.consensusKnownAt.endsWith('Z')||!s.actualKnownAt.endsWith('Z'))continue;
      const ck=Date.parse(s.consensusKnownAt),ak=Date.parse(s.actualKnownAt);
      if(!finite(ck)||!finite(ak)||ck>=t||ak<t||ak>t+2*STEP)continue;
      common.push(row);
      const sign=Math.sign(s.actual-s.consensus);
      const agrees=sign!==0&&row.baseCase.momentum.direction===(sign>0?'SHORT':'LONG');
      overlay.push(agrees?row:{...row,baseCase:{...row.baseCase,momentum:skipped('surprise-not-aligned')},stressCase:{...row.stressCase,momentum:skipped('surprise-not-aligned')}});
    }
    return {matched:common.length,eligible:rows.length,baseline:metrics(common,'momentum','baseCase'),aligned:metrics(overlay,'momentum','baseCase'),stressBaseline:metrics(common,'momentum','stressCase'),stressAligned:metrics(overlay,'momentum','stressCase')};
  };
  return {...report,marketSource:'USER_PROVIDED_HISTORY',provenance,validationStatus:'USER_DATA_REVIEW_REQUIRED',surpriseComparison:{development:matched(eligible.slice(0,split)),holdout:matched(eligible.slice(split))},executionEligible:false};
}
