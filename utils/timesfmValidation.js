// Public and private forecasts have disjoint source tags. This is display validation, not trade authorization.
const DURATIONS={'15m':900000,'1h':3600000,'4h':14400000};
const MODEL='google/timesfm-2.5-200m-pytorch';
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const positive=n=>finite(n)&&n>0;
const stamp=t=>typeof t==='string'&&/(?:Z|[+-]\d\d:\d\d)$/.test(t)?Date.parse(t):NaN;
export function validForecast(data,source='COMEX_PUBLIC',now=Date.now()){
  if(!data||data.asset!=='GC=F'||data.marketSource!==source||data.horizonMode!=='trading-bars'||data.model!==MODEL||data.executionEligible===true||!data.timeframes||!Number.isFinite(stamp(data.updatedAt))||stamp(data.updatedAt)>now+5000)return false;
  const entries=Object.entries(data.timeframes);
  return entries.length>0&&entries.length<=3&&entries.every(([key,x])=>{
    const step=DURATIONS[key],last=stamp(x?.lastCandleTime);
    if(!step||!x||x.intervalKey!==key||!Number.isInteger(x.contextBars)||x.contextBars<32||x.contextBars>16000||!Number.isInteger(x.horizonBars)||x.horizonBars<1||x.horizonBars>64||!Number.isFinite(last)||last>stamp(data.updatedAt)||!positive(x.lastClose)||!positive(x.targetPrice)||!positive(x.targetQ10)||!positive(x.targetQ90)||x.targetQ10>x.targetPrice||x.targetPrice>x.targetQ90||![x.expectedMoveUsd,x.expectedMovePct,x.bandWidthPct].every(finite)||x.bandWidthPct<0||!['BULLISH','BEARISH','NEUTRAL'].includes(x.bias)||!Array.isArray(x.history)||!x.history.length||x.history.length>48||!Array.isArray(x.forecast)||x.forecast.length!==x.horizonBars)return false;
    if(source==='TAURIC_RESEARCH'&&(!/^GC[FGHJKMNQUVXZ]\d{1,4}$/.test(x.contract||'')||data.executionEligible!==false))return false;
    return x.history.every((h,i)=>positive(h.close)&&Number.isFinite(stamp(h.time))&&stamp(h.time)<=last&&(!i||stamp(x.history[i-1].time)<stamp(h.time)))&&stamp(x.history.at(-1).time)===last&&x.history.at(-1).close===x.lastClose&&x.forecast.every((p,i)=>p.step===i+1&&p.time===null&&[p.mean,p.q10,p.q50,p.q90].every(positive)&&p.q10<=p.q50&&p.q50<=p.q90)&&x.forecast.at(-1).q50===x.targetPrice&&x.forecast.at(-1).q10===x.targetQ10&&x.forecast.at(-1).q90===x.targetQ90;
  });
}
export function forecastFresh(data,frame,now=Date.now()){
  const t=stamp(data?.updatedAt),bar=stamp(frame?.lastCandleTime),step=DURATIONS[frame?.intervalKey];
  return Boolean(step&&Number.isFinite(t)&&Number.isFinite(bar)&&t<=now+5000&&bar<=t&&now-t<=90*60000&&now-bar<=Math.max(120*60000,2*step+30*60000));
}
export function validBacktest(x,now=Date.now()){
  if(!x||x.asset!=='GC=F'||x.marketSource!=='COMEX_PUBLIC'||x.model!==MODEL||x.executionEligible===true||!Number.isFinite(stamp(x.updatedAt))||stamp(x.updatedAt)>now+5000||!x.timeframes)return false;
  const entries=Object.entries(x.timeframes);
  return entries.length>0&&entries.length<=3&&entries.every(([k,f])=>DURATIONS[k]&&f?.intervalKey===k&&Number.isInteger(f.windows)&&f.windows>0&&f.windows<=500&&Number.isInteger(f.horizonBars)&&f.horizonBars>0&&f.horizonBars<=64&&['directionalHitRatePct','bandCoveragePct','winRatePct','maxDrawdownPct'].every(n=>finite(f[n])&&f[n]>=0&&f[n]<=100)&&['netReturnPct','buyHoldReturnPct','maeUsd','mapePct','thresholdPct','feePctRoundTrip','tradesTaken'].every(n=>finite(f[n]))&&(f.profitFactor===null||finite(f.profitFactor)&&f.profitFactor>=0)&&Number.isFinite(stamp(f.startTime))&&Number.isFinite(stamp(f.endTime))&&Array.isArray(f.equityCurve)&&f.equityCurve.length===f.windows+1&&f.equityCurve.every(e=>Number.isFinite(stamp(e.time))&&finite(e.equity))&&Array.isArray(f.windowsDetail)&&f.windowsDetail.length===f.windows&&f.windowsDetail.every(w=>Number.isFinite(stamp(w.entryTime))&&Number.isFinite(stamp(w.exitTime))&&['entryPrice','predQ50','actualExit','predMovePct','actualMovePct','tradeRetPct'].every(n=>finite(w[n]))&&['LONG','SHORT','SKIP'].includes(w.signal)&&typeof w.inBand==='boolean'));
}
