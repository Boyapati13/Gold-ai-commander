export function yieldProxy(m,now){
 if(m?.symbol!=='10Y=F'||m.exchangeName!=='CBT'||m.instrumentType!=='FUTURE'||!/^10-Year Yield/i.test(m.shortName)||!(m.regularMarketVolume>0))return null;
 const t=m.regularMarketTime*1000,price=m.regularMarketPrice,changePct=m.regularMarketChangePercent;
 if(!Number.isFinite(t)||t>now||now-t>14400000||!Number.isFinite(price)||price<=0||!Number.isFinite(changePct))return null;
 return {price,changePct,updatedAt:new Date(t).toISOString(),proxy:true};
}
export async function overlay(m){
 if(!m||Date.now()-Date.parse(m.us10y?.updatedAt)<=14400000)return m;
 try{
 const r=await fetch('https://query1.finance.yahoo.com/v8/finance/chart/10Y=F?interval=1h&range=1d',{signal:AbortSignal.timeout(10000)});
 const proxy=yieldProxy((await r.json()).chart.result[0].meta,Date.now());
 if(proxy)return {...m,us10y:proxy};
 }catch{}
 return m;
}
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
export function extra(rows,nq,now){
 if(!Array.isArray(rows)||!rows.length)return null;
 const t=rows.at(-1)[0], [h,m]=clock.format(t).split(':').map(Number),minute=h*60+m;
 if(!Number.isSafeInteger(t)||t>now||now-t>30000||minute<495||minute>=840||nq&&minute<540||minute%5)return null;
 const a=rows.slice(-(minute-420)/5);
 if(a.length!==(minute-420)/5||a.some(([time,o,h,l,c,v],j)=>time!==t-300000*(a.length-j-1)||![o,h,l,c].every(x=>Number.isFinite(x)&&x>0)||h<Math.max(o,c)||l>Math.min(o,c)||!Number.isSafeInteger(v)||v<0))return null;
 let fast=a[0][4],slow=fast,prior,pv=0,vol=0;
 for(const [time,o,h,l,c,v] of a){
 prior=fast;fast+=(c-fast)*2/10;slow+=(c-slow)*2/22;
 if(!nq||time>a[17][0]){pv+=(h+l+c)*v/3;vol+=v}
 }
 const [,o,,,c,v]=a.at(-1),last=a.at(-2),d=Math.sign(fast-slow);
 if(!v||!vol||!d||d*(c-pv/vol)<=0||d*(c-o)<=0||d*(c-fast)<=0)return null;
 const atr=a.slice(-15,-1).reduce((sum,[,open,h,l],i)=>{const prev=a[a.length+i-16]?.[4]??open;return sum+Math.max(h-l,Math.abs(h-prev),Math.abs(l-prev))},0)/14;
 const six=a.slice(-7,-1);
 if(nq? !((d===1?last[3]<=prior:last[2]>=prior)&&d*(c-last[4])>0):
 !(v>=six.reduce((z,x)=>z+x[5],0)/6&&Math.abs(c-o)>=.5*atr&&(d===1?c>Math.max(...six.map(x=>x[2])):c<Math.min(...six.map(x=>x[3])))))return null;
 const stop=Math.ceil(Math.max(atr*1.5/(nq?.25:.1),nq?40:20));
 return {bar:t,route:nq?'NP':'GM',side:d>0?'BUY':'SELL',stop,target:2*stop,close:c};
}
export function select(plans,book,position){
 if(position!=='Flat'||book.blocked||book.active)return null;
 return plans.find(p=>p&&p.bar>book.lastBar&&Number.isInteger(p.stop)&&p.stop>0&&p.stop*(p.route==='NP'?.5:1)<=Math.min(150,290+Math.min(0,book.daily.net))&&p.target>=2*p.stop&&p.target<=(p.route==='NP'?800:400))??null;
}

export function freshGold(meta,now){
 const t=meta?.regularMarketTime*1000,price=meta?.regularMarketPrice,prev=meta?.chartPreviousClose;
 if(meta?.symbol!=='GC=F'||meta.exchangeName!=='CMX'||meta.instrumentType!=='FUTURE'||
    !Number.isFinite(t)||t>now||now-t>1800000||!Number.isFinite(price)||price<=0||
    !Number.isFinite(prev)||prev<=0||!(meta.regularMarketVolume>0))return null;
 return {price,changePct:(price/prev-1)*100,updatedAt:new Date(t).toISOString(),marketState:meta.marketState||'',alternate:true};
}
export function macroStatus(context){
 if(context.isWeekendClosed||context.sessionBreak)return 'Closed';
 if(context.isMacroStale)return 'Stale or unavailable';
 return context.isSpotOpen?'Fresh':'GC=F quote missing or stale';
}
export async function refreshGold(m){
 const age=Date.now()-Date.parse(m?.comex?.updatedAt);
 if(!m||(age>=0&&age<1500000))return m;
 try{
  const res=await fetch('https://query1.finance.yahoo.com/v8/finance/chart/GC%3DF?interval=5m&range=5d',{signal:AbortSignal.timeout(6000)});
  if(!res.ok)return m;
  const meta=(await res.json()).chart.result[0].meta;
  const q=freshGold(meta,Date.now());
  if(q&&(!Number.isFinite(age)||age<0||Date.parse(q.updatedAt)>Date.parse(m.comex.updatedAt)))return {...m,comex:q};
 }catch{}
 return m;
}
