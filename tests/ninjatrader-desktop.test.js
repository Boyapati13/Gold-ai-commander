import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {readDesktopConfig,normalizeDesktopSnapshot,aggregateDesktopBars,createDesktopFeed} from '../research/ninjatrader-desktop.js';
import {authorizedMassiveFeed} from '../research/massive-futures.js';

const now=Date.UTC(2026,11,29,14,30,5),minute=60000,end=Math.floor(now/minute)*minute;
const instrument='GC 02-27',accessToken='synthetic-test-token-not-a-real-secret-1234';
const config=readDesktopConfig({AURUM_DESKTOP_FEED_ENABLED:'true',AURUM_DESKTOP_INSTRUMENT:instrument,AURUM_DESKTOP_ACCESS_TOKEN:accessToken,LOCALAPPDATA:process.cwd()});
const candles=(count)=>Array.from({length:count},(_,i)=>{const price=3000+i*.02+Math.sin(i/9)*3;return {time:end-(count-i)*minute,open:price,high:price+2,low:price-2,close:price+.2,volume:100+i%30};});
const sample=(count=240)=>({version:1,instrument,interval:'1min',generatedAt:now,last:3010,lastReceivedAt:now-1000,bid:3009.9,bidReceivedAt:now-1500,ask:3010.1,askReceivedAt:now-1500,bars:candles(count)});
test('desktop mode is opt-in, exact expiry and authenticated locally',()=>{
 assert.equal(readDesktopConfig({}),null);
 assert.ok(config.file.endsWith(path.join('AurumGoldDesk','ninjatrader','GC-02-27.json')));
 for(const patch of [{AURUM_DESKTOP_INSTRUMENT:'GC=F'},{AURUM_DESKTOP_INSTRUMENT:'../GC 02-27'},{AURUM_DESKTOP_ACCESS_TOKEN:'short'},{LOCALAPPDATA:'relative'}])
 assert.throws(()=>readDesktopConfig({AURUM_DESKTOP_FEED_ENABLED:'true',AURUM_DESKTOP_INSTRUMENT:instrument,AURUM_DESKTOP_ACCESS_TOKEN:accessToken,LOCALAPPDATA:process.cwd(),...patch}));
 assert.equal(authorizedMassiveFeed('Bearer wrong',config),false);
 assert.equal(authorizedMassiveFeed('Bearer '+accessToken,config),true);
});
test('recent read-only receipt snapshot includes completed candles but no claim of real-time entitlement',()=>{
 const feed=normalizeDesktopSnapshot(sample(),instrument,now);
 assert.equal(feed.source,'NinjaTrader Desktop');assert.equal(feed.stale,false);assert.equal(feed.delaySeconds,null);assert.equal(feed.executionEnabled,false);assert.equal(feed.quote.bid.price,3009.9);assert.equal(feed.bars.length,240);assert.equal(feed.research.length,0);
 assert.equal(JSON.stringify(feed).includes(accessToken),false);
});
test('rejects wrong contracts, future, malformed, duplicate or unclosed bars',()=>{
 for(const patch of [{instrument:'MGC 02-27'},{generatedAt:now+2001},{bars:[...candles(2),{...candles(1)[0],time:end}]},{bars:[...candles(2),candles(1)[0]]},{bars:[{...candles(1)[0],high:1}]},{bars:[{...candles(1)[0],volume:-1}]}])
 assert.throws(()=>normalizeDesktopSnapshot({...sample(),...patch},instrument,now));
});
test('old heartbeat, old last trade, crossed or old spread and timestamps fail closed',()=>{
 assert.equal(normalizeDesktopSnapshot({...sample(),generatedAt:now-11000},instrument,now).stale,true);
 const old=normalizeDesktopSnapshot({...sample(),lastReceivedAt:now-16000},instrument,now);
 assert.equal(old.stale,true);assert.equal(old.quote.last,null);assert.deepEqual(old.research,[]);
 assert.equal(normalizeDesktopSnapshot({...sample(),ask:3008},instrument,now).quote.bid,null);
 assert.equal(normalizeDesktopSnapshot({...sample(),bidReceivedAt:now+3000},instrument,now).quote.ask,null);
});
test('only exact UTC buckets with every minute included; 200 completed bars before research',()=>{
 const bars=candles(3600);
 assert.equal(aggregateDesktopBars(bars,5,now).length,720);
 assert.equal(aggregateDesktopBars(bars.slice(1),5,now).length,719);
 const result=normalizeDesktopSnapshot({...sample(),bars},instrument,now);
 assert.deepEqual(result.research.map(r=>r.interval),['5m','15m']);
 assert.ok(result.research.every(r=>r.barCount>=200&&Number.isFinite(r.rsi)&&r.asOf<now));
 assert.equal(result.bars.length,240);
});
test('reads exact paired snapshots, rejects mixed publisher revisions and oversized or nonfile',async()=>{
 const {bars,...base}=sample(),header={publisherId:'a'.repeat(32),barRevision:42};
 const quote={...base,...header},history={version:1,instrument,interval:'1min',...header,bars};
 let closed=0,opened=[];
 const opener=async(file,mode)=>{opened.push([file,mode]);const raw=Buffer.from(JSON.stringify(file===config.file?quote:history));return {stat:async()=>({isFile:()=>true,size:raw.length}),read:async(buf)=>{raw.copy(buf);return {bytesRead:raw.length}},close:async()=>{closed++}}};
 const load=createDesktopFeed(config,{clock:()=>now,opener});
 assert.equal((await load()).ticker,instrument);assert.deepEqual(opened,[[config.file,'r'],[config.barFile,'r']]);assert.equal(closed,2);
 history.barRevision=43;await assert.rejects(load,/snapshots do not match/);assert.equal(closed,4);
 await assert.rejects(createDesktopFeed(config,{clock:()=>now,opener:async()=>({stat:async()=>({isFile:()=>true,size:2e6}),close:async()=>{closed++}})})());
 assert.equal(closed,5);
});
