// Read-only personal research: request only known HTTPS Tauric endpoints, directly from this device.
// Never use a shared proxy, persist provider responses, or generate actionable trade alerts here.
import { validApiKey } from '../utils/localApiVault.js';
const ORIGIN='https://api.tauric.ai';
const PATHS={usage:'/v1/account/usage',quote:'/v1/futures/XCEC%3AGC/continuous/quote',context:'/v1/markets/cross-asset',positioning:'/v1/futures/XCEC%3AGC/positioning',news:'/v1/news/search'};
const clean=(s,n=180)=>typeof s==='string'?s.replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,n):'';
const finite=n=>typeof n==='number'&&Number.isFinite(n);
const instant=s=>typeof s==='string'&&/(?:Z|[+-]\d\d:\d\d)$/.test(s)?Date.parse(s):NaN;
const validTime=(n,now)=>Number.isFinite(n)&&n<=now&&n>0;
function failed(status){return status===401?'Invalid or expired API key.':status===403?'Your Tauric plan does not allow this request.':status===429?'Tauric limit reached. Try later.':'Tauric is unavailable right now.';}
export function quote(row, now, gold=false){
  const i=row?.instrument, time=instant(row?.price_time), key=clean(i?.key), name=clean(i?.name);
  if(!i||!key||!name||!finite(row.price)||!validTime(time,now)||!['snapshot','last_close','exchange_quote'].includes(row.quote_kind))throw Error('Unexpected quote');
  if(gold&&(key!=='future:XCEC:GC/continuous'||! /\bgold\b/i.test(name)||i.currency!=='USD'||i.price_scale!==1||row.price<=0))throw Error('Unexpected gold instrument');
  return {key,name,price:row.price,observedAt:time,kind:row.quote_kind,marketState:clean(row.market_state),changePct:finite(row.change?.percent)?row.change.percent:null};
}
export function contextQuotes(payload,now){
  const raw=payload?.indicators&&typeof payload.indicators==='object'?Object.values(payload.indicators):Array.isArray(payload?.data)?payload.data:null;
  if(!raw)throw Error('No market context');
  const seen=new Set();return raw.slice(0,20).flatMap(r=>{try{const q=quote(r,now);if(seen.has(q.key))return [];seen.add(q.key);return [q];}catch{return [];}}).slice(0,8);
}
export function positioning(payload,now){
  if(!Array.isArray(payload?.data))throw Error('No CFTC reports');
  const reports=payload.data.flatMap(r=>{const time=instant(r?.known_from),p=r?.positions?.find?.(x=>x.key==='managed_money');return validTime(time,now)&&Number.isSafeInteger(p?.long)&&Number.isSafeInteger(p?.short)&&p.long>=0&&p.short>=0?[{knownAt:time,long:p.long,short:p.short,net:p.long-p.short}]:[];}).sort((a,b)=>b.knownAt-a.knownAt);
  return reports[0]??null;
}
export function newsItems(payload,now){
  if(!Array.isArray(payload?.data))throw Error('No news');
  const seen=new Set();return payload.data.slice(0,50).flatMap(hit=>{const r=hit?.article??hit,id=clean(r?.story_id||r?.id),title=clean(r?.title,240),time=instant(r?.available_at);if(!id||!title||seen.has(id)||!validTime(time,now)||now-time>48*3600000)return [];let url;try{const u=new URL(r.url);if(u.protocol!=='https:'||u.username||u.password)return [];url=u.href;}catch{return [];}seen.add(id);return [{id,title,url,source:clean(r.publisher),availableAt:time,impact:clean(r.annotations?.impact),sentiment:clean(r.annotations?.sentiment)}];}).sort((a,b)=>b.availableAt-a.availableAt).slice(0,8);
}
export async function tauricGet(key, operation, {signal, now=Date.now(), fetcher=globalThis.fetch, capacitor=globalThis.Capacitor}={}){
  if(!validApiKey(key)||!Object.hasOwn(PATHS,operation))throw Error('Invalid research request');
  const url=new URL(PATHS[operation],ORIGIN);
  if(operation==='positioning')url.searchParams.set('limit','8');
  if(operation==='news'){url.searchParams.set('q','gold precious metals Federal Reserve inflation payrolls Treasury yields US dollar');url.searchParams.set('start',new Date(now-48*3600000).toISOString());url.searchParams.set('limit','25');}
  const headers={Authorization:'Bearer '+key,Accept:'application/json','Cache-Control':'no-store'};
  let response;
  try {
    if(capacitor?.isNativePlatform?.()){
      const plugin=capacitor.Plugins?.CapacitorHttp;
      if(!plugin?.request)throw Error('Native HTTP unavailable');
      if(signal?.aborted)throw Error('Cancelled');
      response=await plugin.request({url:url.href,method:'GET',headers,disableRedirects:true,connectTimeout:12000,readTimeout:15000,responseType:'json'});
      if(signal?.aborted)throw Error('Cancelled');
      if(response.url&&new URL(response.url).origin!==ORIGIN)throw Error('Redirect');
    }else{
      const res=await fetcher(url.href,{method:'GET',headers,credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal});
      response={status:res.status,data:res.ok?await res.json():null};
    }
  }catch{throw Error('Could not reach Tauric directly. Check connectivity; web access may be restricted.');}
  if(!Number.isInteger(response?.status)||response.status<200||response.status>=300)throw Error(failed(response?.status));
  if(!response.data||typeof response.data!=='object')throw Error('Unexpected Tauric response.');
  return response.data;
}
export async function verifyTauric(key,options){
  const r=await tauricGet(key,'usage',options);if(!r.account||typeof r.account!=='object'||!r.account.pools)throw Error('Could not verify the Tauric account.');
  return true; // Never retain account identifiers or response body.
}
export async function loadTauricResearch(key,options={}){
  const now=options.now??Date.now();
  const ops=['quote','context','positioning','news'];
  const settled=await Promise.allSettled(ops.map(async (op)=>{const r=await tauricGet(key,op,{...options,now});switch(op){case 'quote':return quote(r,now,true);case 'context':return contextQuotes(r,now);case 'positioning':return positioning(r,now);case 'news':return newsItems(r,now);}}));
  const [q,c,p,n]=settled;return {quote:q.status==='fulfilled'?q.value:null,context:c.status==='fulfilled'?c.value:[],positioning:p.status==='fulfilled'?p.value:null,news:n.status==='fulfilled'?n.value:[],unavailable:ops.filter((_,i)=>settled[i].status==='rejected'),retrievedAt:now,executionEligible:false};
}
