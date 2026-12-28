import test from 'node:test';
import assert from 'node:assert/strict';
import { readMassiveConfig, authorizedMassiveFeed, normalizeMassiveBars, createMassiveFeed } from '../research/massive-futures.js';

const now=Date.parse('2026-12-28T15:40:30Z');
const minute=60000;
const bar=(time,ticker='GCG7',other={})=>({ticker,window_start:time*1e6,open:4200,high:4210,low:4195,close:4205,volume:22,...other});
const cfg=readMassiveConfig({MASSIVE_PRIVATE_FEED_ENABLED:'true',MASSIVE_GC_CONTRACT:'GCG7',MASSIVE_API_KEY:'synthetic-fixture-key',MASSIVE_FEED_ACCESS_TOKEN:'12345678901234567890123456789012',MASSIVE_FEED_MODE:'realtime'});
const lastTime=Math.floor(now/minute)*minute-minute;
const contract={ticker:'GCG7',product_code:'GC',type:'single',active:true,date:'2026-12-28',first_trade_date:'2025-01-01',last_trade_date:'2027-02-24'};
const response=results=>({ok:true,json:async()=>({status:'OK',results})});
test('private feed disabled unless explicitly enabled, exact contract and secure passcode present',()=>{
  assert.equal(readMassiveConfig({}),null);
  assert.ok(cfg);
  assert.equal(authorizedMassiveFeed('Bearer wrong',cfg),false);
  assert.equal(authorizedMassiveFeed('Bearer '+cfg.accessToken,cfg),true);
  assert.equal(readMassiveConfig({MASSIVE_PRIVATE_FEED_ENABLED:'true',MASSIVE_GC_CONTRACT:'GC=F',MASSIVE_API_KEY:'x',MASSIVE_FEED_ACCESS_TOKEN:cfg.accessToken}),null);
});
test('normalize only complete entitled one-minute candles of the exact GC contract',()=>{
  const rows=[bar(lastTime),bar(lastTime-minute),bar(lastTime+minute),bar(lastTime,'MGCJ7'),bar(lastTime-2*minute,'GCG7',{low:4300}),bar(lastTime-3*minute,'GCG7',{volume:-1})];
  assert.deepEqual(normalizeMassiveBars(rows,'GCG7','realtime',now).map(b=>b.time),[lastTime-minute,lastTime]);
  assert.equal(normalizeMassiveBars(rows,'GCG7','historical',now).length,0);
  assert.equal(normalizeMassiveBars([bar(lastTime-10*minute)],'GCG7','delayed',now).length,1);
  assert.throws(()=>normalizeMassiveBars([bar(lastTime),bar(lastTime,'GCG7',{close:4208})],'GCG7','realtime',now));
});
test('provider contract verified before candle query, authenticated HTTPS API, cached concurrent request',async()=>{
  let calls=[];
  const provider=createMassiveFeed(cfg,{clock:()=>now,fetcher:async(url,settings)=>{
    calls.push(url.pathname);assert.equal(url.hostname,'api.massive.com');
    assert.equal(settings.headers.Authorization,'Bearer '+cfg.apiKey);assert.equal(url.searchParams.has('apiKey'),false);
    if(url.pathname.endsWith('/contracts')){
      assert.equal(url.searchParams.get('ticker'),'GCG7');
      assert.equal(url.searchParams.get('date'),'2026-12-28');
      return response([contract]);
    }
    assert.equal(url.searchParams.get('resolution'),'1min');
    return response([bar(lastTime)]);
  }});
  const [a,b]=await Promise.all([provider(),provider()]);
  assert.deepEqual(a,b);assert.equal(a.status,'available');assert.equal(a.executionEnabled,false);assert.equal(a.stale,false);
  assert.equal(JSON.stringify(a).includes(cfg.apiKey),false);
  await provider();assert.equal(calls.length,2);
});
test('expired, unverified contract and stale bars cannot masquerade as fresh feed',async()=>{
  let count=0;
  const bad=createMassiveFeed(cfg,{clock:()=>now,fetcher:async()=>{count++;return response([{...contract,last_trade_date:'2026-12-27'}]);}});
  await assert.rejects(bad);await assert.rejects(bad);assert.equal(count,1);
  const stale=createMassiveFeed(cfg,{clock:()=>now,fetcher:async(url)=>response(url.pathname.endsWith('/contracts')?[contract]:[bar(lastTime-60*minute)])});
  assert.equal((await stale()).stale,true);
});
