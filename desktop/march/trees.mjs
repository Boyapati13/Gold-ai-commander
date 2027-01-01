import {readFileSync} from 'node:fs';
import {minute} from './signals.mjs';
import {daytime} from './daytime.mjs';
import {ready} from './continuity.mjs';
const m=JSON.parse(readFileSync(new URL('./mnq-model.json',import.meta.url)));
if(m.contract!=='MNQ 03-27'||m.et.length!==96||m.xb.length!==48||m.n!==211||m.through!=='2026-12-21')throw Error('Incorrect MNQ model');
export const strategy='Commander GB + MNQ NP · XGBoost / ExtraTrees · 2026-12-21';
function volatility(rows,t){
 const elapsed=(minute(t)+420)%1440;
 if(elapsed<5||elapsed>=1380)throw Error('Outside model session');
 const closes=new Map(rows.map(r=>[r[0],r[4]]));
 let p=m.start,hot;
 const n=Math.min(240,elapsed/5);
 for(let i=0;i<n;i++){
  const ts=t-(n-1-i)*300000,c=closes.get(ts),prev=closes.get(ts-300000);
  const z=i&&prev&&c?Math.log1p(Math.abs(c-prev)*4):0;
  const ll=m.mu.map((a,j)=>-.5*((z-a)**2/m.var[j]+Math.log(m.var[j])));
  const w=p.map((v,j)=>v*Math.exp(ll[j]-Math.max(...ll)));
  const post=w.map(v=>v/(w[0]+w[1]));
  hot=post[+(m.mu[1]>m.mu[0])];
  p=[0,1].map(j=>post[0]*m.trans[0][j]+post[1]*m.trans[1][j]);
 }
 return hot;
}
export function score(rows,plan){
 const {bar,stop,target,side}=plan;
 if(plan.route!=='NP'||!['BUY','SELL'].includes(side)||!Number.isInteger(stop)||stop<1||stop>300||!Number.isInteger(target)||target<2*stop||target>800||rows.at(-1)?.[0]!==bar||rows.length<Math.min(21,((minute(bar)+420)%1440)/5)||(((minute(bar)+420)%1440)>=105&&!ready(rows,bar)))throw Error('Invalid MNQ inputs');
 const w=rows.slice(-21),[,o,h,l,c,v]=w.at(-1),d=side==='BUY'?1:-1;
 if(w.some(r=>r.length!==6||!r.every(Number.isFinite)||r[5]<0||r[4]<=0))throw Error('Invalid MNQ bar');
 const early=(minute(bar)+420)%1440<105;
 let sum=0;
 for(let i=7;!early&&i<=20;i++)sum+=Math.max(w[i][2],w[i-1][4])-Math.min(w[i][3],w[i-1][4]);
 const atr=Math.max(.25,sum/14),angle=minute(bar)*Math.PI/720,risk=stop*.5;
 const hot=volatility(rows,bar);
 const features=early?Array(7).fill(0):[...[1,4,12].map(j=>d*(c-w[20-j][4])/atr),d*(c-o)/atr,(h-l)/atr,Math.log1p(v/(1+w.slice(0,20).reduce((s,r)=>s+r[5],0)/20)),atr*4];
 const x=[...features,risk,target/stop,d,Math.sin(angle),Math.cos(angle),0,0,1,0,0,hot].map(Math.fround);
 if(x.length!==18||!x.every(Number.isFinite))throw Error('Invalid MNQ features');
 function leaf(node,boost){
  while(Array.isArray(node)){
   const [key,cut]=node;
   if(!Number.isFinite(x[key])||!Number.isFinite(cut))throw Error('Invalid model node');
   node=node[(boost?x[key]<Math.fround(cut):x[key]<=cut)?2:3];
  }
  if(!Number.isFinite(node))throw Error('Invalid model leaf');
  return node;
 }
 const et=m.et.reduce((s,n)=>s+leaf(n,false),0)/m.et.length;
 const xb=1/(1+Math.exp(-m.xb.reduce((s,n)=>s+leaf(n,true),m.bias)));
 const probability=(et+xb)/2,threshold=(risk+2.5)/(risk+target*.5)+.05;
 if(![et,xb,probability,threshold].every(x=>Number.isFinite(x)&&x>=0&&x<=1))throw Error('Invalid model output');
 return {bar,et,xb,probability,threshold,pass:probability>=threshold};
}
export function safeguards(book,now){
 const last=book.recent[0];
 const loss=last?.net<0&&daytime(last.closed).day===daytime(now).day;
 const until=loss?last.closed+1800000:0;
 return {riskCap:loss?100:150,cooldownUntil:until>now?until:null};
}
export function permitted(k,route,guard,model,bar){
 if(guard.cooldownUntil)return false;
 return k==='mgc'?route==='GB':k==='mnq'&&route==='NP'&&model?.bar===bar&&model.pass===true;
}
