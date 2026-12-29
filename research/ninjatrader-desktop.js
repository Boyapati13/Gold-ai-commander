import path from 'node:path';
import {open} from 'node:fs/promises';
import {computeTechnicalConfluence} from '../signalEngine.js';

const CONTRACT=/^(GC|MGC) (0[1-9]|1[0-2])-\d{2}$/;
const positive=n=>typeof n==='number'&&Number.isFinite(n)&&n>0;
const timestamp=n=>Number.isSafeInteger(n)&&n>0;
const minute=60000;

export function readDesktopConfig(env=process.env){
  if(env.AURUM_DESKTOP_FEED_ENABLED!=='true')return null;
  const instrument=String(env.AURUM_DESKTOP_INSTRUMENT??'').trim().toUpperCase();
  const accessToken=String(env.AURUM_DESKTOP_ACCESS_TOKEN??'');
  if(!CONTRACT.test(instrument)||accessToken.length<32||!env.LOCALAPPDATA||!path.isAbsolute(env.LOCALAPPDATA))throw new Error('Desktop feed requires an exact GC/MGC contract, local application directory and private access token.');
  const base=path.join(env.LOCALAPPDATA,'AurumGoldDesk','ninjatrader',instrument.replace(' ','-'));
  return {instrument,accessToken,file:base+'.json',barFile:base+'.bars.json'};
}

// UTC aligned, contiguous minute groups only. Never synthesize missing minutes.
export function aggregateDesktopBars(bars,minutes,now){
  const step=minutes*minute,groups=new Map();
  for(const bar of bars){
    const t=Math.floor(bar.time/step)*step;
    if(t+step>now)continue;
    const group=groups.get(t)||[];
    group.push(bar);groups.set(t,group);
  }
  return [...groups].flatMap(([t,rows])=>rows.length===minutes&&rows.every((b,i)=>b.time===t+i*minute)?[{
    time:t,closeTime:t+step-1,open:rows[0].open,high:Math.max(...rows.map(b=>b.high)),low:Math.min(...rows.map(b=>b.low)),close:rows.at(-1).close,volume:rows.reduce((n,b)=>n+b.volume,0)
  }]:[]);
}
export function normalizeDesktopSnapshot(payload,instrument,now=Date.now()){
  if(!CONTRACT.test(instrument)||payload?.version!==1||payload.instrument!==instrument||payload.interval!=='1min'||!timestamp(payload.generatedAt)||payload.generatedAt>now+2000||!Array.isArray(payload.bars)||!payload.bars.length||payload.bars.length>3600)throw Error('Invalid desktop snapshot');
  const bars=payload.bars.map((b,i)=>{
    if(!b||!timestamp(b.time)||b.time%minute!==0||b.time+minute>now||i&&b.time<=payload.bars[i-1].time||![b.open,b.high,b.low,b.close].every(positive)||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||!Number.isSafeInteger(b.volume)||b.volume<0)throw Error('Invalid completed desktop candle');
    return {time:b.time,open:b.open,high:b.high,low:b.low,close:b.close,volume:b.volume};
  });
  const readQuote=(price,at)=>positive(price)&&timestamp(at)&&at<=payload.generatedAt+1000&&at<=now+2000?{price,receivedAt:at}:null;
  const last=readQuote(payload.last,payload.lastReceivedAt),bid=readQuote(payload.bid,payload.bidReceivedAt),ask=readQuote(payload.ask,payload.askReceivedAt);
  const recent=q=>q&&now-q.receivedAt>=0&&now-q.receivedAt<=15000;
  const freshSpread=recent(bid)&&recent(ask)&&ask.price>=bid.price;
  const lastBarEnd=bars.at(-1).time+minute;
  const stale=now-payload.generatedAt>10000||now-lastBarEnd>180000||!recent(last);
  const research=stale?[]:[5,15].flatMap(minutes=>{
    const grouped=aggregateDesktopBars(bars,minutes,now);
    if(grouped.length<200||now-grouped.at(-1).closeTime>(minutes+3)*minute)return [];
    const a=computeTechnicalConfluence(grouped.slice(-240),minutes+'M');
    return [{interval:minutes+'m',barCount:grouped.length,asOf:grouped.at(-1).closeTime,verdict:a.verdict,score:a.score,rsi:a.indicators.rsi}];
  });
  return {status:'available',source:'NinjaTrader Desktop',product:'COMEX Gold futures',ticker:instrument,expiry:null,mode:'desktop',interval:'1min',
    bars:bars.slice(-240),lastBarEnd,research,retrievedAt:now,generatedAt:payload.generatedAt,delaySeconds:null,stale,executionEnabled:false,
    quote:{last:recent(last)?last:null,bid:freshSpread?bid:null,ask:freshSpread?ask:null},notice:'Desktop receipt times; exchange delay, entitlement and playback status are unverified.'};
}

export function createDesktopFeed(config,{clock=Date.now,opener=open}={}){
  async function load(path,maxBytes){
    const handle=await opener(path,'r');
    try{
      const meta=await handle.stat();
      if(!meta.isFile()||meta.size>maxBytes||meta.size<2)throw Error('Invalid desktop feed file');
      const buffer=Buffer.alloc(meta.size);
      const {bytesRead}=await handle.read(buffer,0,meta.size,0);
      if(bytesRead!==meta.size)throw Error('Incomplete desktop snapshot');
      return JSON.parse(buffer.toString('utf8'));
    }finally{await handle.close();}
  }
  return async()=>{
    const quote=await load(config.file,4096);
    const history=await load(config.barFile,1024*1024);
    if(quote?.version!==1||history?.version!==1||quote.instrument!==config.instrument||history.instrument!==config.instrument||quote.interval!=='1min'||history.interval!=='1min'||!(/^[a-f0-9]{32}$/.test(quote.publisherId))||history.publisherId!==quote.publisherId||!Number.isSafeInteger(quote.barRevision)||quote.barRevision<1||history.barRevision!==quote.barRevision)throw Error('Desktop snapshots do not match');
    return normalizeDesktopSnapshot({...quote,bars:history.bars},config.instrument,clock());
  };
}
