import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tauricGet,verifyTauric,loadTauricResearch,newsItems,quote,positioning} from '../services/tauricClient.js';
const key='fixture-key-not-real',now=Date.parse('2026-12-29T08:00:00Z'),time='2026-12-29T07:30:00Z';
const gold={instrument:{key:'future:XCEC:GC/continuous',name:'Gold',currency:'USD',price_scale:1},price:4231,price_time:time,quote_kind:'snapshot',market_state:'open'};
const article={id:'a',title:'Gold and rates',publisher:'Fixture',available_at:time,url:'https://example.com/a'};
const cot={data:[{known_from:time,positions:[{key:'managed_money',long:50,short:20}]}]};
const fake=(status,data)=>({status,ok:status>=200&&status<300,json:async()=>data});
test('web credentials are sent only to official allowlisted HTTPS GET routes, without cache or redirects',async()=>{
  let requests=[];const fetcher=async(url,opts)=>{requests.push([url,opts]);return fake(200,{account:{pools:{}}});};
  assert.equal(await verifyTauric(key,{fetcher}),true);assert.equal(requests.length,1);
  const [url,opts]=requests[0];assert.equal(url,'https://api.tauric.ai/v1/account/usage');assert.equal(opts.headers.Authorization,'Bearer '+key);assert.equal(opts.method,'GET');assert.equal(opts.redirect,'error');assert.equal(opts.cache,'no-store');assert.equal(opts.credentials,'omit');assert.ok(!url.includes(key));
  await assert.rejects(tauricGet(key,'https://evil.example/steal',{fetcher}));assert.equal(requests.length,1);
});
test('native transport explicitly forbids redirects and does not fall back to a proxy',async()=>{
  let calls=[];const capacitor={isNativePlatform:()=>true,Plugins:{CapacitorHttp:{request:async o=>{calls.push(o);return {status:200,url:o.url,data:{account:{pools:{}}}};}}}};
  assert.equal(await verifyTauric(key,{capacitor}),true);assert.equal(calls[0].disableRedirects,true);assert.equal(calls[0].url,'https://api.tauric.ai/v1/account/usage');assert.equal(calls[0].headers.Authorization,'Bearer '+key);
  await assert.rejects(verifyTauric(key,{capacitor:{isNativePlatform:()=>true,Plugins:{}}}));
});
test('reports invalid credentials and quota without exposing provider response body',async()=>{
  await assert.rejects(verifyTauric(key,{fetcher:async()=>fake(401,{echo:key})}),/Invalid or expired API key/);
  await assert.rejects(verifyTauric(key,{fetcher:async()=>fake(429,{echo:key})}),/limit reached/);
});
test('personal research validates source and publication timestamps; no execution eligibility',async()=>{
  const fetcher=async(url)=>url.includes('/continuous/quote')?fake(200,gold):url.includes('cross-asset')?fake(200,{indicators:{gold}}):url.includes('positioning')?fake(200,cot):fake(200,{data:[{article}]});
  const r=await loadTauricResearch(key,{now,fetcher});assert.equal(r.quote.price,4231);assert.equal(r.context.length,1);assert.equal(r.positioning.net,30);assert.equal(r.news.length,1);assert.equal(r.executionEligible,false);assert.deepEqual(r.unavailable,[]);
  assert.throws(()=>quote({...gold,price_time:'2027-01-01T00:00:00Z'},now,true));
  assert.throws(()=>quote({...gold,instrument:{...gold.instrument,key:'future:XCEC:SI/continuous'}},now,true));
  assert.equal(newsItems({data:[{...article,url:'javascript:alert(1)'},{...article,available_at:'2027-01-01T00:00:00Z'}]},now).length,0);
  assert.equal(positioning({data:[{known_from:'2027-01-01T00:00:00Z',positions:cot.data[0].positions}]},now),null);
  const partial=await loadTauricResearch(key,{now,fetcher:async()=>fake(503,{})});assert.equal(partial.quote,null);assert.equal(partial.unavailable.length,4);
});
