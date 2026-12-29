import test from 'node:test';
import assert from 'node:assert/strict';
import {readTauricConfig,authorizedTauric,normalizeTauricHistory,normalizeTauricQuote,createTauricResearch} from '../research/tauric-research.js';
const now=Date.parse('2026-12-28T15:40:00Z'),step=900000,t=Date.parse('2026-12-28T15:15:00Z');
const cfg=readTauricConfig({TAURIC_RESEARCH_ENABLED:'true',TAURIC_API_KEY:'synthetic-credential',TAURIC_ACCESS_TOKEN:'12345678901234567890123456789012'});
const instrument={key:'future:XCEC:GC/continuous',name:'Gold',currency:'USD',price_scale:1};
const bar=(start,contract='GCG7',other={})=>({started_at:new Date(start).toISOString(),contract,status:'settled',open:4000,high:4010,low:3990,close:4005,volume:15,...other});
const history=(data,other={})=>({instrument,interval:'15m',price_basis:'unadjusted',data,...other});
const quote={instrument,quote_kind:'snapshot',market_state:'regular',price:4005,price_time:new Date(now-30000).toISOString(),change:{percent:0.3}};
const ok=data=>({ok:true,json:async()=>data});
test('credentials must be explicitly configured and private access authorized',()=>{
 assert.ok(cfg);assert.equal(readTauricConfig({TAURIC_API_KEY:'X'}),null);assert.equal(authorizedTauric('Bearer wrong',cfg),false);assert.equal(authorizedTauric('Bearer '+cfg.token,cfg),true);
 assert.equal(readTauricConfig({TAURIC_RESEARCH_ENABLED:'true',TAURIC_API_KEY:'x',TAURIC_ACCESS_TOKEN:cfg.token,TAURIC_GOLD_ROOT:'MGC'}),null);
});
test('gold bars enforce identity, finalized intervals, no synthetic volume, and exclude prior contracts',()=>{
 const bars=normalizeTauricHistory(history([bar(t-2*step,'GCZ6'),bar(t-step),bar(t),bar(t+step),bar(t-3*step,'GCZ6'),bar(t-step,'GCG7',{status:'unsettled'}),bar(t-4*step,'GCZ6',{volume:null})]),'15m',now,instrument.key);
 assert.deepEqual(bars.map(x=>x.time),[t-step,t]);
 assert.throws(()=>normalizeTauricHistory(history([bar(t),bar(t,'GCG7',{close:4001})]),'15m',now,instrument.key));
 assert.throws(()=>normalizeTauricHistory(history([bar(t)],{instrument:{...instrument,key:'future:XCEC:SI/continuous'}}),'15m',now,instrument.key));
 assert.throws(()=>normalizeTauricHistory(history([bar(t,'GCG7',{status:'unsettled'})]),'15m',now,instrument.key));
});
test('quote freshness is from observation, not retrieval or regular market status',()=>{
 assert.equal(normalizeTauricQuote(quote,now,true).ageSeconds,30);
 assert.equal(normalizeTauricQuote({...quote,price_time:new Date(now-3600000).toISOString()},now,true).stale,true);
 assert.equal(normalizeTauricQuote({...quote,quote_kind:'last_close'},now,true).stale,true);
 assert.throws(()=>normalizeTauricQuote({...quote,price_time:new Date(now+1000).toISOString()},now,true));
});
test('single private cached read, partial failures isolated, news future dates discarded, no execution',async()=>{
 let calls=[];let clock=now;
 const provider=createTauricResearch(cfg,{clock:()=>clock,fetcher:async(url,settings)=>{
  assert.equal(url.host,'api.tauric.ai');assert.equal(settings.redirect,'error');assert.equal(settings.headers.Authorization,'Bearer '+cfg.apiKey);calls.push(url.pathname);
  if(url.pathname.endsWith('/quote'))return ok(quote);
  if(url.pathname.endsWith('/history'))return ok(history([bar(t)]));
  if(url.pathname.endsWith('/cross-asset'))return ok({indicators:[quote]});
  if(url.pathname.endsWith('/positioning'))return {ok:false};
  if(url.pathname.endsWith('/search'))return ok({data:[{id:'a',title:'Gold news',publisher:'Fixture',url:'https://example.com/a',available_at:new Date(now-1000).toISOString()},{id:'b',title:'Future news',url:'https://example.com/b',available_at:new Date(now+1000).toISOString()}]});
  throw Error('unexpected path');
 }});
 const [a,b]=await Promise.all([provider('15m'),provider('15m')]);assert.equal(a.executionEligible,false);assert.deepEqual(a,b);assert.equal(a.news.length,1);assert.deepEqual(a.unavailable,['positioning']);assert.equal(JSON.stringify(a).includes(cfg.apiKey),false);assert.equal(calls.length,5);
 clock+=60000;await provider('15m');assert.equal(calls.length,5);
 await assert.rejects(()=>provider('5m'));
});
test('wrong gold source fails closed without fallback',async()=>{
 let calls=0;const bad=createTauricResearch(cfg,{clock:()=>now,fetcher:async()=>{calls++;return ok({...quote,instrument:{...instrument,key:'crypto:BTC-USDT'}});}});
 await assert.rejects(()=>bad('15m'));await assert.rejects(()=>bad('15m'));assert.equal(calls,1);
});

test('current API market views and wrapped semantic search articles normalize correctly',async()=>{
 const provider=createTauricResearch(cfg,{clock:()=>now,fetcher:async(url)=>{
  if(url.pathname.endsWith('/quote'))return ok(quote);
  if(url.pathname.endsWith('/history'))return ok(history([bar(t)]));
  if(url.pathname.endsWith('/cross-asset'))return ok({data:[{...quote,instrument:{key:'series:some_dxy',name:'US Dollar Index',currency:null},label:'US Dollar Index'}]});
  if(url.pathname.endsWith('/positioning'))return ok({data:[]});
  if(url.pathname.endsWith('/search')){assert.ok(url.searchParams.get('start'));return ok({data:[{score:.8,article:{id:'wrapped',title:'Gold research',publisher:'Fixture',url:'https://example.com/wrapped',available_at:new Date(now-60e3).toISOString()}},{article:{id:'future',title:'Future article',url:'https://example.com/future',available_at:new Date(now+60e3).toISOString()}}]});}
  throw Error('unexpected path');
 }});
 const result=await provider('15m');assert.equal(result.context.length,1);assert.equal(result.context[0].gaugeLabel,'US Dollar Index');assert.equal(result.news.length,1);assert.equal(result.news[0].id,'wrapped');assert.equal(result.executionEligible,false);
});
test('wrong COMEX venue and truncated bar rejected',()=>{
 assert.throws(()=>normalizeTauricQuote({...quote,instrument:{...instrument,key:'future:XNYM:GC/continuous'}},now,true));
 assert.throws(()=>normalizeTauricHistory(history([bar(t,'GCG7',{ended_at:new Date(t+step-60000).toISOString()})]),'15m',now,instrument.key));
});
