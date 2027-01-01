import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
const raw=readFileSync(new URL('./frozen10.json',import.meta.url));
if(createHash('sha256').update(raw).digest('hex')!=='453a273b134cdb3375eb1e9675f9815ab36da3867ceb101a3433874edda1c46e') throw Error('Frozen reference changed');
const {channels,threshold}=JSON.parse(raw);
const ct=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hourCycle:'h23',hour:'2-digit',minute:'2-digit'});
const step=300000;
export function match(rows,t,open){
 const [hr,min]=ct.format(t).split(':').map(Number);
 const j=(hr*60+min+420)%1440;
 if(t%step||j<120||j>=1379||!Number.isFinite(open)||open<=0)return null;
 const n=24+(j%60)/5, bars=rows.slice(-n);
 if(bars.length!==n||bars.some(([time,o,h,l,c],i)=>time!==t-(n-1-i)*step||![o,h,l,c].every(x=>Number.isSafeInteger(x*4)&&x>0)||h<Math.max(c,o)||l>Math.min(c,o)))return null;
 const q=bars.slice(-11),d=Math.sign(q[10][4]-q[0][4]);
 const high=a=>Math.max(...a.map(x=>x[2])),low=a=>Math.min(...a.map(x=>x[3]));
 const a=bars.slice(0,12),b=bars.slice(12,24);
 const aligned=d!==0&&d*(high(b)-high(a))>0&&d*(low(b)-low(a))>0;
 let sum=0;
 for(let i=1;i<=10;i++){
  const [,o,h,l,c]=q[i],r=Math.max(.25,h-l);
  const x=[Math.min(1,Math.max(-1,(c-q[i-1][4])/r)),(c-o)/r,(h-Math.max(o,c))/r,(Math.min(o,c)-l)/r];
  x.forEach((v,k)=>sum+=(v-channels[k][i-1])**2);
 }
 const distance=Math.sqrt(sum/40),extreme=d>0?low(q.slice(1))-.25:high(q.slice(1))+.25;
 const structural=(open-extreme)*d*2;
 const pass=aligned&&distance<=+threshold&&structural>0&&structural+1<=150;
 return {bar:t,distance,threshold:+threshold,aligned,pass,side:d>0?'BUY':d<0?'SELL':'FLAT',structural:structural+1};
}
export function order(m){
 if(!m?.pass)return null;
 return {side:m.side,bar:m.bar,route:'NP',stop:200,target:400};
}
