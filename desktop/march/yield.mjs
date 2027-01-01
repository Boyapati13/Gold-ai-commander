import {yieldProxy} from '../portfolio.js';
// Some snapshots omit percentage change and volume. Verify the last traded
// price against a completed positive-volume interval for this same contract.
export function fromYieldBars(a,now){
 const m=a?.meta,q=a?.indicators?.quote?.[0],t=m?.regularMarketTime;
 if(m?.dataGranularity!=='15m'||!Number.isSafeInteger(t)||!Number.isFinite(m.previousClose)||m.previousClose<=0||
    !Number.isFinite(m.regularMarketPrice)||!Array.isArray(a.timestamp)||!q)return null;
 const begin=Math.floor(t/900)*900,i=a.timestamp.lastIndexOf(begin),v=q.volume?.[i],c=q.close?.[i];
 if(i<0||(begin+900)*1000>now||!Number.isSafeInteger(v)||v<=0||!Number.isFinite(c)||Math.abs(c-m.regularMarketPrice)>0.00001)return null;
 const pct=100*(m.regularMarketPrice/m.previousClose-1);
 return yieldProxy({...m,regularMarketVolume:v,regularMarketChangePercent:pct},now);
}
export async function fillYield(m){
 if(!m||Date.now()-Date.parse(m.us10y?.updatedAt)<=14400000)return m;
 try{
  const res=await fetch('https://query1.finance.yahoo.com/v8/finance/chart/10Y=F?interval=15m&range=1mo',{signal:AbortSignal.timeout(8000)});
  if(res.ok){
   const y=fromYieldBars((await res.json()).chart.result[0],Date.now());
   if(y)return {...m,us10y:y};
  }
 }catch{}
 return m;
}
