// Yahoo labels daily GC=F bars by trading date. NinjaTrader supplies the
// completed session end. Never splice prices or use the rolling quote for orders.
const date=t=>new Date(t).toISOString().slice(0,10);
export function withGoldTrend(rows,source,now,confirmation=null){
  if(source?.ticker?.symbol!=='GC=F'||!Array.isArray(source.candles))throw Error('Continuous GC trend unavailable');
  const observed=Date.parse(source.ticker.observedAt);
  // Sim101 can confirm the current market separately. All daily bar checks
  // below still use the continuous provider's original observation time.
  const at=Date.parse(confirmation?.updatedAt);
  const confirmed=confirmation?.source==='NinjaTrader GC 02-27'&&Number.isFinite(confirmation.price)&&confirmation.price>0&&
    at<=now&&now-at<=90000&&observed<=at&&now-observed<=3600000;
  if(!Number.isFinite(observed)||observed>now||(now-observed>1800000&&!confirmed))throw Error('Continuous GC snapshot stale');
  const end=rows?.[4]?.at(-1)?.[0];
  if(!Number.isSafeInteger(end)||end>now||now-end>86460000)throw Error('MGC daily session not current');
  const candles=source.candles.slice(-240);
  if(candles.length<200)throw Error('Need 200 completed GC daily bars');
  const last=candles.at(-1);
  if(date(last.time)!==date(end)||observed<end)throw Error('Waiting for aligned GC and MGC trading dates');
  const daily=candles.map((c,i)=>{
    if(!Number.isSafeInteger(c.time)||!Number.isSafeInteger(c.closeTime)||
       c.closeTime<c.time||c.closeTime>=now||c.closeTime>=observed||
       (i&&date(c.time)<=date(candles[i-1].time)))throw Error('Invalid or unfinished GC daily history');
    return [c===last?end:c.closeTime+1,c.open,c.high,c.low,c.close,c.volume];
  });
  return [...rows.slice(0,4),daily];
}
