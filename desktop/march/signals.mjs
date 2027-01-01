import {consecutive,ready} from './continuity.mjs';
import {extra} from '../portfolio.js';
import {daytime as session} from './daytime.mjs';
const B=300000,tick={G:.1,N:.25};
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
export function minute(t){const [h,m]=clock.format(t).split(':').map(Number);return h*60+m}
export function signal(rows,s,now){
 const bar=rows.at(-1)?.[0],m=minute(now);
 if(!session(now).allowEntry||!Number.isSafeInteger(bar)||bar%B||bar>now||now-bar>30000||s==='N'&&m>=510&&m<525)return null;
 const needed=m>=525&&m<960?(m-420)/5:21;
 if(rows.length<needed||rows.slice(-needed).some(([t,o,h,l,c,v],i,window)=>(i>0&&!consecutive(window[i-1][0],t))||![o,h,l,c].every(x=>Number.isFinite(x)&&x>0)||h<Math.max(o,c)||l>Math.min(o,c)||!Number.isSafeInteger(v)||v<0))return null;
 const p=setup(rows,s,m);
 return p?{...p,bar,route:s==='G'?'GM':'NP',close:rows.at(-1)[4]}:null;
}
function setup(rows,s,m){
 const us=m>=525&&m<960;
 if(us&&m<840){
  if(s==='G')return extra(rows,false,rows.at(-1)[0]);
  if(m>=540)return extra(rows,true,rows.at(-1)[0]);
 }
 const a=us?rows.slice(-(m-420)/5):rows.slice(-60);
 if(!ready(a,a.at(-1)?.[0]))return;
 let fast=a[0][4],slow=fast,prev,pv=0,v=0;
 for(const [t,o,h,l,c,vol] of a){
  prev=fast;fast+=(c-fast)*.2;slow+=(c-slow)*2/22;
  if(!us||t>a.at(-1)[0]-(m-510)*60000){v+=vol;pv+=vol*(h+l+c)/3}
 }
 const [,o,,,c,vol]=a.at(-1),last=a.at(-2),d=Math.sign(fast-slow);
 if(!d||!v||!vol||d*(c-fast)<=0||d*(c-o)<=0||d*(c-pv/v)<=0)return;
 const atr=a.slice(-15,-1).reduce((z,r,i)=>z+Math.max(r[2]-r[3],Math.abs(r[2]-a.at(i-16)[4]),Math.abs(r[3]-a.at(i-16)[4])),0)/14;
 const six=a.slice(-7,-1);
 if(s==='N'){
 if(!(d===1?last[3]<=prev:last[2]>=prev)||d*(c-last[4])<=0)return;
 }else if(vol<six.reduce((z,r)=>z+r[5],0)/6||Math.abs(c-o)<atr*.5||!(d===1?c>Math.max(...six.map(r=>r[2])):c<Math.min(...six.map(r=>r[3]))))return;
 const stop=Math.ceil(Math.max(atr*1.5/tick[s],s==='N'?40:20));
 return {side:d===1?'BUY':'SELL',stop,target:2*stop};
}
