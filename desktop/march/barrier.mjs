import {readFileSync} from 'node:fs';
const models=JSON.parse(readFileSync(new URL('./ratio-model.json',import.meta.url)));
const fmt=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
const soft=a=>{const x=a.map(v=>Math.exp(v-Math.max(...a))),n=x.reduce((s,v)=>s+v,0);return x.map(v=>v/n)};
export function evaluate(k,x){
 const m=models[k];
 if(!m||m.trees?.length!==192||x.length!==18||!x.every(Number.isFinite))throw Error('Missing XGB inputs');
 const z=m.bias.map(Math.fround);
 for(let i=0;i<192;i++){
  let n=m.trees[i];
  while(Array.isArray(n))n=n[x[n[0]]<Math.fround(n[1])?2:3];
  z[i%3]=Math.fround(z[i%3]+Math.fround(n))
 }
 const log=soft(z).map(v=>Math.log(Math.max(1e-6,v)));
 const [target,stop,expiry]=soft(m.w.map((w,i)=>w.reduce((s,v,j)=>s+v*log[j],m.b[i])));
 const idx=Math.round((1379-x[17]*1380)/5)-1;
 const ev=target*(x[7]*x[8]-2)+stop*(m.lossExtra-x[7])+expiry*x[7]*m.rates[Math.floor(idx/23)];
 if(!Number.isFinite(ev)||Math.abs(target+stop+expiry-1)>1e-6)throw Error('Invalid XGB output');
 return {target,stop,expiry,ev,pass:ev>0};
}
export function exactRatio(p){
 if(!Number.isSafeInteger(p.stop)||p.stop<1||p.stop>300)throw Error('Invalid stop distance');
 return {...p,target:2*p.stop};
}
export function barrier(k,rows,p){
 const [hr,min]=fmt.format(p.bar).split(':').map(Number),m=60*hr+min,elapsed=(m+420)%1440;
 const w=rows.slice(-21),gold=k==='mgc',unit=gold?1:.5,tick=gold?.1:.25;
 if(!['mgc','mnq'].includes(k)||p.route!==(gold?'GB':'NP')||!['BUY','SELL'].includes(p.side)||!Number.isInteger(p.stop)||p.stop<=0||!Number.isInteger(p.target)||p.target!==2*p.stop||p.target*unit>400||elapsed<105||elapsed>=1354||w.length!==21||w.some(([t,o,h,l,c,v],j)=>t!==p.bar-(20-j)*300000||![o,h,l,c,v].every(Number.isFinite)||l<=0||h<Math.max(o,c)||l>Math.min(o,c)||v<0)||w[20][5]<=0)throw Error('Barrier inputs unavailable');
 const [,o,h,l,c,v]=w[20],d=p.side==='BUY'?1:-1;
 let sum=0;
 for(let j=7;j<=20;j++)sum+=Math.max(w[j][2],w[j-1][4])-Math.min(w[j][3],w[j-1][4]);
 const atr=Math.max(tick,sum/14),angle=m*Math.PI/720;
 const x=[...[1,4,12].map(j=>d*(c-w[20-j][4])/atr),d*(c-o)/atr,(h-l)/atr,Math.log1p(v/(1+w.slice(0,20).reduce((s,r)=>s+r[5],0)/20)),atr/tick,p.stop*unit,p.target/p.stop,d,Math.sin(angle),Math.cos(angle),+gold,0,+!gold,0,0,(1379-elapsed)/1380].map(Math.fround);
 return {bar:p.bar,...evaluate(k,x)};
}
export function bothFresh(state){
 return state.account==='Sim101'&&['mgc','mnq'].every(k=>state[k]?.feedValid===true&&state[k].bar===Math.floor(state.at/300000)*300000)
}
