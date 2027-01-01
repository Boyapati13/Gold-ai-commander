import {session} from '../session.js';
import {select} from '../portfolio.js';
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hourCycle:'h23',weekday:'short',hour:'2-digit',minute:'2-digit'});
export const policy={start:1020,cutoff:934,flatten:959,max:150,daily:300};
export function daytime(t,p=policy){
 const parts=Object.fromEntries(clock.formatToParts(t).map(x=>[x.type,x.value]));
 const m=60*Number(parts.hour)+Number(parts.minute),business=!['Sat','Sun'].includes(parts.weekday);
 const base=session(t);
 if(p.start>p.cutoff){
  const closed=parts.weekday==='Sat'||(parts.weekday==='Sun'&&m<p.start)||(parts.weekday==='Fri'&&m>=960);
  const inSession=!closed&&(m>=p.start||m<960);
  return {...base,inSession,allowEntry:inSession&&(m>=p.start||m<p.cutoff),flatten:!inSession||(m>=p.flatten&&m<p.start)};
 }
 return {...base,allowEntry:business&&m>=p.start&&m<p.cutoff,flatten:!business||m<p.start||m>=p.flatten};
}
export function eligible(options,book,now,p=policy){
 if(!daytime(now,p).allowEntry||!Number.isFinite(book?.daily?.net))return null;
 const budget=Math.min(p.max,p.daily+Math.min(0,book.daily.net)-10);
 const candidates=options.filter(x=>x&&daytime(x.bar,p).allowEntry&&x.bar<=now&&now-x.bar<=30000&&x.stop*(x.route==='NP'?.5:1)<=budget);
 return select(candidates,book,'Flat')??null;
}
