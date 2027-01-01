import {daytime} from './daytime.mjs';
const B=300000;
export function consecutive(a,b){
 if(b-a===B)return true;
 // Only a regular 16:00 close followed by the next 17:05 completed bar.
 return b-a===13*B && daytime(a-1).inSession && !daytime(a).inSession &&
   !daytime(b-B-1).inSession && daytime(b-B).inSession;
}
export function ready(rows,end){
 const r=rows.slice(-21);
 return r.length===21&&r.at(-1)[0]===end&&r.every(([t],i)=>Number.isSafeInteger(t)&&t%B===0&&(!i||consecutive(r[i-1][0],t)));
}
export function goldMarket(m,raw,now,age=90000){
 if(!m||now-Date.parse(m.comex?.updatedAt)>=0&&now-Date.parse(m.comex?.updatedAt)<=1800000)return m;
 const [name,time,price,volume]=raw.trim().split('|');
 if(name!=='GC 02-27'||!Number.isSafeInteger(+time)||+time>now||now-time>age||
    !(+price>0&&Number.isSafeInteger(+price*10)&&+volume>0&&Number.isSafeInteger(+volume)))return m;
 return {...m,comex:{price:+price,updatedAt:new Date(+time).toISOString(),source:'NinjaTrader GC 02-27'}};
}
