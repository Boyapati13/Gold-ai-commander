import {barrier,bothFresh,exactRatio} from './barrier.mjs';
import fs from 'node:fs/promises';
import {join} from 'node:path';
import {ready,goldMarket} from './continuity.mjs';
import {fillYield} from './yield.mjs';
import {retrySharing} from './sharing.mjs';
import {ledger} from '../ledger.js';
import {safeguards,permitted} from './trees.mjs';
import {match,order} from './frozen10.mjs';
const strategy='Commander GB dynamic 1:2 + frozen MNQ STUMPY 10 M5 / H1 · $100 stop / $200 target';
import {refreshGold,overlay,macroStatus} from '../portfolio.js';
import {scan} from '../sim.js';
import {daytime,eligible,policy} from './daytime.mjs';
import {withGoldTrend} from '../trend.js';
import {fetchGoldMacro,fetchYahooFuturesCandles,buildMacroAssessment} from '../../signalEngine.js';
import {fetchEconomicCalendar} from '../../economicCalendar.js';
import {assessCalendarRisk} from '../../utils/newsTradeGuard.js';
export const instruments={mgc:'MGC 02-27',mnq:'MNQ 03-27'};
const B=300000;
export function repair(k,h,provider,now){
 const original=h.rows[0],end=original.at(-1)[0],start=original[0][0];
 if(provider?.contract!==instruments[k])return 0;
 const index=new Map(original.map(r=>[r[0],r]));
 let count=0;
 for(const r of provider.rows){
  const [t,o,high,low,c,v]=r;
  if(!Number.isSafeInteger(t)||t%B||t<start||t>end||t>now-900000||
    ![o,high,low,c].every(x=>Number.isFinite(x)&&x>0)||high<Math.max(o,c)||low>Math.min(o,c)||!Number.isSafeInteger(v)||v<1)continue;
  if(!index.has(t))count++;
  index.set(t,r);
 }
 h.rows[0]=[...index.values()].sort((a,b)=>a[0]-b[0]).slice(-240);
 return count;
}
export function recoverStartup(k,h,source,now){
 if(k!=='mnq'||source?.contract!==instruments.mnq||!Array.isArray(source?.rows))return 0;
 // Only use a complete block of exchange trade aggregates with two exact left anchors.
 const index=new Map(h.rows[0].map(r=>[r[0],r]));
 const match=r=>JSON.stringify(index.get(r[0]))===JSON.stringify(r);
 const bars=source.rows.filter(r=>r[0]<=now-900000&&r[0]<=h.rows[0].at(-1)[0]);
 const i=bars.findIndex((r,j)=>j>=3&&!index.has(r[0])&&match(bars[j-3])&&match(bars[j-2]));
 if(i<0||i+2>=bars.length)return 0;
 const block=bars.slice(i-1);
 if(block.some(([t,o,high,low,c,v],j)=>t!==block[0][0]+j*B||t%B||![o,high,low,c].every(x=>Number.isFinite(x)&&x>0&&Number.isInteger(4*x))||high<Math.max(o,c)||low>Math.min(o,c)||!Number.isSafeInteger(v)||v<1))return 0;
 const end=block.at(-1),after=index.get(end[0]);
 if(!after||Math.abs(end[4]-after[4])>0.25)return 0;
 return repair(k,h,{contract:source.contract,rows:block},now);
}
export function permits(p,ai,contract,id,rows){
 const x=rows.slice(-121,-1),d=p.side==='BUY'?1:-1;
 if(!ai||ai.source!=='TimesFM 3.0 + live TradingAgents ChatGPT'||!Number.isSafeInteger(ai.reviewed)||!Number.isSafeInteger(ai.generated)||ai.reviewed<ai.bar||ai.generated<ai.reviewed||ai.generated>=p.bar||ai.id!==id||ai.contract!==contract||ai.bar!==p.bar-B||ai.bar!==x.at(-1)?.[0]||
    ai.context?.length!==120||x.length!==120||x.some((r,i)=>r[4]!==ai.context[i])||
    !Number.isFinite(ai.forecast)||ai.forecast<=0||!['UP','DOWN','MIXED'].includes(ai.vote))return false;
 return !(d*(ai.forecast-x.at(-1)[4])<0&&ai.vote===(d>0?'DOWN':'UP'));
}
export function validate(k,pulse,quotes,h,now){
 const [id,ts,pos]=pulse.trim().split('|');
 const [qid,contract,...q]=quotes.trim().split('|'),[bid,bt,ask,at,last,lt,lastBarEnd]=q.map(Number);
 if(!/^[a-f0-9]{32}$/.test(id)||id!==qid||h.id!==id||contract!==instruments[k]||!['Flat','Long','Short'].includes(pos))throw Error('Identity or position unavailable');
 if(![+ts,bt,at,lt].every(t=>Number.isSafeInteger(t)&&t<=now&&now-t<=5000)||!(ask>=bid&&bid>0&&last>0&&ask-bid<=(k==='mgc'?.300001:.750001))||!Number.isSafeInteger(lastBarEnd)||lastBarEnd>now||now-lastBarEnd>90000)throw Error('Stale feed or wide spread');
 const rows=h.rows[0];
 if(!ready(rows,Math.floor(now/B)*B))throw Error('Missing recent 5m bars');
 return {id,pos,rows,desk:{mode:'desktop',ticker:contract,generatedAt:+ts,stale:false,lastBarEnd,quote:{bid:{price:bid,receivedAt:bt},ask:{price:ask,receivedAt:at},last:{price:last,receivedAt:lt}}}};
}
export async function start(dir,armed=false){
 const files=n=>join(dir,n),read=n=>retrySharing(()=>fs.readFile(files(n),'utf8'));
 async function put(n,v){const tmp=files(n+'.'+process.pid+'.tmp');await fs.writeFile(tmp,v);await retrySharing(()=>fs.rename(tmp,files(n)))}
 let calendar,macro,gc;
 async function refresh(){
  await Promise.allSettled([fetchEconomicCalendar(true).then(x=>calendar=x,()=>calendar=null),
   fetchGoldMacro().then(overlay).then(fillYield).then(refreshGold).then(x=>macro=x,()=>macro=null),
   fetchYahooFuturesCandles('GC=F','1d').then(x=>gc=x,()=>gc=null)]);
  setTimeout(refresh,60000);
 }
 void refresh();
 let lastEvent='',lastModel=null;
 async function tick(){
  const now=Date.now(),state={at:now,armed,account:'Sim101'},s=daytime(now),options=[],ids={},positions={};
  let book,pick;state.policy=policy;state.inSession=s.inSession;state.allowEntry=s.allowEntry;state.exitRequired=s.flatten;
  try{
   book=ledger(await read('sim101.log'),now);
   const guard=safeguards(book,now);
   state.strategy=strategy;state.barrierGate='Waiting for both feeds';state.guard=guard;
   state.daily=book.daily;state.limit=book.blocked||(book.daily.net<=-policy.daily?'Daily loss pause':null);
   if(guard.cooldownUntil&&!state.limit)state.limit='30-minute cooldown';
   state.allowEntry=s.allowEntry&&!state.limit;
   const filesHere=await fs.readdir(dir);
   if(filesHere.includes('STOP'))throw Error('Emergency stop');
   const old=(await read('sim101.pulse').catch(()=>'')).split('|');
   if(+old[1]>now-15000)throw Error('Original controller active');
   const cal=assessCalendarRisk(calendar,now);
   state.calendar=cal.reason||'Clear';const localGold=goldMarket(goldMarket(macro,await read('sim101.gc.last').catch(()=>''),now),await read('sim101.gc.minute').catch(()=>''),now,90000);
   state.yieldSource=localGold?.us10y?.proxy?'10Y=F':'^TNX';state.yieldAt=localGold?.us10y?.updatedAt;state.goldSource=localGold?.comex?.source||'GC=F';state.goldAt=localGold?.comex?.updatedAt;
   state.macro=macroStatus(buildMacroAssessment(localGold,0,new Date(now)));
   for(const [k,contract] of Object.entries(instruments)){
    const a=state[k]={contract},base='sim101.'+k+'.';
    try{
     const [pulse,q,raw]=await Promise.all(['pulse','quote','history'].map(n=>read(base+n)));
     const h=JSON.parse(raw);
     const pr=await read(base+'provider').then(JSON.parse).catch(()=>null);
     a.repaired=repair(k,h,pr,now);
     if(k==='mnq')a.repaired+=recoverStartup(k,h,await read(base+'seconds.provider').then(JSON.parse).catch(()=>null),now);
     a.bar=h.rows[0].at(-1)?.[0];
     a.spread=+(+q.split('|')[4]-q.split('|')[2]).toFixed(3);
     const fields=pulse.trim().split('|');
     if(Number(fields[1])<=now&&now-fields[1]<5500&&fields[0]===h.id&&q.split('|')[0]===h.id&&q.split('|')[1]===contract){
      a.position=fields[2];
      if(fields[2]==='Flat')await put(base+'context',JSON.stringify({id:h.id,contract,continuous:ready(h.rows[0],Math.floor(now/B)*B),rows:h.rows[0].slice(-120)}));
     }
     const ai=await read(base+'ai').then(JSON.parse).catch(()=>null);
     if(ai?.id===h.id&&ai.contract===contract&&ai.source==='TimesFM 3.0 + live TradingAgents ChatGPT'){
      a.aiBar=ai.bar;a.vote=ai.vote;a.forecast=ai.forecast;a.reviewed=ai.reviewed;
     }
     const {id,rows,pos,desk}=validate(k,pulse,q,h,now);
     a.feedValid=true;ids[k]=id;positions[k]=pos;a.position=pos;a.bar=rows.at(-1)[0];
     if(!s.allowEntry)throw Error(s.flatten?(s.inSession?'Scheduled exit':'Daily or weekend break'):'Exit only');if(!cal.allowed)throw Error(cal.reason||'Calendar unavailable');

     const plans=[];
     if(k==='mgc'){
      const ctx=buildMacroAssessment(localGold,desk.quote.last.price,new Date(now));
      if(macroStatus(ctx)!=='Fresh')throw Error('Gold macro stale');
      try{
       const gb=scan(desk,withGoldTrend(h.rows,gc,now,localGold?.comex),ctx,calendar,now);
       if(gb.ready)plans.push(exactRatio({...gb,route:'GB'}));
      }catch(e){a.commander=e.message}
     }
     if(k==='mnq'){
      const t=rows.at(-1)[0];
      if(lastModel?.bar!==t||lastModel?.publisher!==id){
       const m=match(rows,t,desk.quote.last.price);
       lastModel=m?{...m,publisher:id}:null;
      }
      a.pattern=lastModel;
      const p=order(lastModel);
      if(p && now-t<=30000)plans.push({...p,quote:desk.quote[p.side==='BUY'?'ask':'bid'].price});
      else a.status=!lastModel?'Waiting for complete H1 history':!lastModel.aligned?'H1 not aligned':!lastModel.pass?'Pattern or structure declined':'Entry window closed';

     }
     if(k==='mgc')a.status=plans.length?'AI missing or veto':'Waiting for signal';
     for(const plan of plans){
      if(k==='mnq'){
       if(!guard.cooldownUntil&&plan.route==='NP'&&plan.stop===200&&plan.target===400){
        options.push({...plan,k});a.status='Frozen pattern candidate';
       }else a.status='Cooldown';
       continue;
      }
      if(!permitted(k,plan.route,guard,lastModel,plan.bar)){
       a.status=guard.cooldownUntil?'Cooldown':'Tree filter declined';continue;
      }
      if(permits(plan,ai,contract,id,rows)){
       a.barrier=barrier(k,rows,plan);
       if(!a.barrier.pass){a.status='XGBoost net EV declined';continue}
       options.push({...plan,k});a.status='Candidate'}
     }
    }catch(e){a.status=e.code==='ENOENT'?'Waiting for native publisher':e.message}
   }
   state.lastModel=lastModel;
   if(!bothFresh(state))state.allowEntry=false;
   else state.barrierGate='Both feeds validated. Gold EV gate only';
   if(state.allowEntry&&state.mgc?.position==='Flat'&&state.mnq?.position==='Flat'){
    pick=eligible(options,book,now,{...policy,max:guard.riskCap});
   }
   state.selected=pick?.route;
  }catch(e){pick=null;state.error=e.message;state.allowEntry=false}
  for(const k of Object.keys(instruments)){
   const cmd=armed&&s.flatten?'FLAT':armed&&pick?.k===k&&pick.target===2*pick.stop?[pick.side,pick.bar,pick.stop,pick.target,pick.quote??pick.close,pick.route].join('|'):'WAIT';
   await put('sim101.'+k+'.command',[ids[k]??'-',now,book?.lines??0,cmd].join('|')).catch(e=>state[k+'Write']=e.message);
  }
  const event=JSON.stringify([book?.lines,book?.active?.entry,state.limit,state.selected,state.lastModel?.bar,state.error,state.mgcWrite,state.mnqWrite]);
  if(event!==lastEvent){
   const rec={at:new Date(now).toISOString(),account:'Sim101',strategy,lines:book?.lines,active:book?.active,last:book?.recent[0],guard:state.guard,limit:state.limit,selected:state.selected,model:state.lastModel,error:state.error||state.mgcWrite||state.mnqWrite};
   try{await fs.appendFile(files('sim101.mixed.events.jsonl'),JSON.stringify(rec)+'\n');lastEvent=event}
   catch(e){state.monitorError=e.message}
  }
  await put('sim101.dual.json',JSON.stringify(state,null,2)).catch(()=>{});
  setTimeout(tick,1000);
 }
 await tick();
}
