import {overlay,extra,select,refreshGold,macroStatus} from './portfolio.js';
import fs from 'node:fs/promises';
import path from 'node:path';
import {computeTechnicalConfluence,fetchGoldMacro,buildMacroAssessment} from '../signalEngine.js';
import {fetchEconomicCalendar} from '../economicCalendar.js';
import {assessCalendarRisk} from '../utils/newsTradeGuard.js';
import {evaluateDesktopSimulation} from '../utils/signalFormulaCore.js';
import {withGoldTrend} from './trend.js';
import {fetchYahooFuturesCandles} from '../signalEngine.js';
import {session} from './session.js';
import {ledger} from './ledger.js';

const frames=['5m','15m','1h','4h','1d'],iso=t=>new Date(t).toISOString();
export function scan(s,history,macro,calendar,now){
  const guard=assessCalendarRisk(calendar,now);
  if(!guard.allowed)throw Error(guard.reason);
  if(!macro.isSpotOpen||macro.isMacroStale||macro.sessionBreak||macro.isWeekendClosed)throw Error('Closed session or stale macro data');
  if(s.generatedAt>now||now-s.generatedAt>5000||now-s.lastBarEnd>90000)throw Error('Desktop heartbeat or candle stale');
  const updatedAt=iso(now);
  const timeframes=frames.map((intervalKey,i)=>{
    const rows=history[i];
    if(!Array.isArray(rows)||rows.length<200||rows.length>240)throw Error('Need 200 closed bars on '+intervalKey);
    const candles=rows.map(([t,open,high,low,close,volume],j)=>{
      if(!Number.isSafeInteger(t)||t<=0||t>now||(j&&t<=rows[j-1][0])||
        ![open,high,low,close].every(x=>Number.isFinite(x)&&x>0)||low>Math.min(open,close)||
        high<Math.max(open,close)||!Number.isSafeInteger(volume)||volume<0)throw Error('Invalid '+intervalKey+' history');
      return {time:t-[5,15,60,240,1440][i]*60000,closeTime:t,open,high,low,close,volume};
    });
    const a=computeTechnicalConfluence(candles,intervalKey.toUpperCase(),macro.flowFactor);
    const side=a.direction==='LONG'?'ask':'bid';
    const signal={...a,sourceType:i===4?'GC_DAILY_TREND':'SIM101',asset:i===4?'GC=F':s.ticker,intervalKey,interval:intervalKey,updatedAt,
      marketStatus:macro,quoteObservedAt:i===4?undefined:iso(s.quote[side]?.receivedAt||0),quotePrice:i===4?undefined:s.quote[side]?.price,
      candleCloseAt:iso(candles.at(-1).closeTime),candleClose:candles.at(-1).close};
    return {intervalKey,signal,verdict:a.verdict};
  });
  const scanner={updatedAt,assets:[{asset:s.ticker,timeframes}]};
  const signal=timeframes[0].signal;
  const result=evaluateDesktopSimulation(signal,scanner,now,s);
  const stop=Math.ceil(signal.levels.stopDistance*10);
  const target=Math.round(Math.abs(signal.levels.tp2-signal.levels.entry)*10);
  const bar=Date.parse(signal.candleCloseAt);
  return {bar,stop,target,side:signal.direction==='LONG'?'BUY':'SELL',quote:signal.quotePrice,
    dailyBias:timeframes[4].verdict,score:result.dispatchScore,blockers:result.blockers,gates:result.gates.map(g=>[g.name,g.status,g.score]),
    ready:result.actionable&&result.dispatchScore>=70&&now-bar<=30000&&target>=2*stop};
}
export function riskCheck(book,plan){
  if(book.blocked)return book.blocked;
  if(plan.bar<=book.lastBar)return 'Already submitted';
  if(!Number.isInteger(plan.stop)||plan.stop<1||plan.stop>150||plan.stop+10>300+Math.min(0,book.daily.net))return 'Stop exceeds risk budget';
  return null;
}
export function startSim(feed,dir){
  const file=name=>path.join(dir,name);
  let status={},macro,calendar,continuous,previous='',candidate=null;
  async function refresh(){
    const results=await Promise.allSettled([fetchGoldMacro().then(overlay).then(refreshGold),fetchEconomicCalendar(true),fetchYahooFuturesCandles('GC=F','1d')]);
    macro=results[0].value;calendar=results[1].value;continuous=results[2].value;
    const ctx=buildMacroAssessment(macro,0,new Date());
    const retry=macroStatus(ctx)!=='Fresh'||!assessCalendarRisk(calendar,Date.now()).allowed||!continuous;
    setTimeout(refresh,retry?45000:120000).unref();
  }
  async function retryIO(run){
    for(let i=0;;i++){
      try{return await run()}catch(e){
        if(i>=4||!['EPERM','EACCES','EBUSY','ENOENT'].includes(e.code))throw e;
        await new Promise(resolve=>setTimeout(resolve,25));
      }
    }
  }
  async function read(name){return retryIO(()=>fs.readFile(file(name),'utf8'));}
  async function tick(){
    const now=Date.now();
    const view={at:now,contract:'MGC 02-27',account:'Sim101'};
    let cmd='WAIT',nonce='-',lines=0;
    try{
      await fs.mkdir(dir,{recursive:true});
      const raw=await read('sim101.log').catch(e=>{if(e.code==='ENOENT')return '';throw e;});
      const book=view.book=ledger(raw,now);lines=book.lines;
      const context=buildMacroAssessment(macro,0,new Date(now));
      view.macro=macroStatus(context);
      view.goldQuoteAt=macro?.comex?.updatedAt;
      view.goldSource=macro?.comex?.alternate?'GC=F 5m':'GC=F 1h';
      view.yieldSource=macro?.us10y?.proxy?'10Y=F futures proxy':'^TNX cash';
      view.yieldAt=macro?.us10y?.updatedAt;
      view.calendar=assessCalendarRisk(calendar,now).reason||'Clear';
      const files=await fs.readdir(dir);
      if(files.includes('STOP'))throw Error('Emergency stop latched');
      const s=await feed().catch(()=>{throw Error('Waiting for AurumGoldDesktopFeed');});
      view.quote=s.quote;view.lastBar=s.lastBarEnd;
      if(s.stale || !s.quote.last || !s.quote.bid || !s.quote.ask)throw Error('Desktop feed stale');
      const [id,ts,position]= (await read('sim101.pulse')).trim().split('|');
      if(!/^[a-f0-9]{32}$/.test(id)||!(now-ts>=-1000&&now-ts<6000))throw Error('Strategy heartbeat stale');
      nonce=id;view.position=position;
      const history=JSON.parse(await read('sim101.history'));
      if(history.id!==nonce)throw Error('Waiting for matching strategy history');
      view.feedReady=true;
      const ct=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
      const checkRows=rows=>{
        const t=rows?.at(-1)?.[0];if(!t)return 'No history';
        const [h,m]=ct.format(t).split(':').map(Number);
        const size=(60*h+m-420)/5;
        if(size<=0||size>84)return 'Outside setup window';
        return rows.slice(-size).length===size&&rows.slice(-size).every(([end],i)=>end===t-300000*(size-i-1))?'Complete':'Missing 5m candles';
      };
      view.historyCheck={gold:checkRows(history.rows[0]),mnq:checkRows(history.rows[5])};
      view.bars=history.rows.map(rows=>rows.length);
      const schedule=session(now);
      view.session=schedule.day;
      if(position==='HALTED')throw Error('Strategy halted. Inspect Sim101 before restarting.');
      if(!schedule.allowEntry){
        if(schedule.flatten)cmd='FLAT';
        previous='';
        throw Error('Chicago session cutoff. Entries paused until next open.');
      }
      if(view.calendar!=='Clear'||view.macro!=='Fresh')throw Error('Calendar or macro unavailable: '+view.calendar+' / '+view.macro);
      if(s.generatedAt>now+500||now-s.generatedAt>5000||now-s.lastBarEnd>90000)throw Error('Stale desktop');
      const inputs=withGoldTrend(history.rows,continuous,now);
      view.trend={symbol:'GC=F',end:inputs[4].at(-1)[0],nativeCount:history.rows[4].length};
      view.bars=inputs.map(rows=>rows.length);
      const plan=view.plan=scan(s,inputs,buildMacroAssessment(macro,s.quote.last?.price,new Date(now)),calendar,now);
      const nq=history.rows[5];
      view.portfolio={mnqBars:nq?.length,latest:nq?.at(-1)?.[0],active:book.active?.route};
      if(!nq?.length)throw Error('Waiting for portfolio strategy');
      const options=[plan.ready?{...plan,route:'GB'}:null,extra(inputs[0],false,now),extra(nq,true,now)];
      if(!plan.ready&&now-plan.bar<=30000){previous='';candidate=null}
      if(previous===plan.side&&candidate!==plan.bar)options[0]=null;
      const pick=select(options,book,position);
      view.reason=book.active?.entry && position===(book.active.side==='BUY'?'Long':'Short')?'Position open':book.blocked||(position!=='Flat'?'Position mismatch':'Waiting for eligible signal');
      if(pick){
        if(pick.route==='GB'){previous=pick.side;candidate=pick.bar}
        view.portfolio.candidate=pick.route;
        cmd=[pick.side,pick.bar,pick.stop,pick.target,pick.quote??pick.close,pick.route].join('|');
        view.reason='Checking execution conditions '+pick.route;
      }
    }catch(e){if(!view.feedReady)cmd='FAULT';view.reason=e.code==='ENOENT'?'Waiting for AurumSimGold':e.message;candidate=null;}
    try{
      await fs.writeFile(file('sim101.tmp'),[nonce,now,lines,cmd].join('|'));
      await retryIO(()=>fs.rename(file('sim101.tmp'),file('sim101.command')));
    }catch{view.reason='Cannot publish heartbeat';}
    status=view;setTimeout(tick,1500).unref();
  }
  void refresh();void tick();
  return ()=>status;
}
