// Append-only Sim101 journal. Never infer a fill from a submitted order.
import {session} from './session.js';
const day=t=>session(t).day;
function metrics(rows){
  let equity=0,peak=0,drawdown=0,gains=0,losses=0,wins=0;
  for(const {net} of rows){
    equity+=net;peak=Math.max(peak,equity);drawdown=Math.max(drawdown,peak-equity);
    if(net>0){wins++;gains+=net;} else losses-=net;
  }
  return {trades:rows.length,winPct:rows.length?100*wins/rows.length:null,
    profitFactor:losses?gains/losses:null,net:equity,drawdown};
}
export function ledger(text,now){
  const trades=[],ids=new Set(),bars=new Set();
  let active=null,attempts=0,lines=0,lastBar=0;
  for(const line of text.split(/\r?\n/).filter(Boolean)){
    const [kind,ts,key,side,px,cost,id,route="GB",...extra]=line.split('|');
    const t=Number(ts),price=Number(px),fee=Number(cost);
    if(!["GB","GM","NP"].includes(route)||extra.length||!id||ids.has(id)||!Number.isSafeInteger(t)||t<=0||t>now+5000||
      !Number.isSafeInteger(+key)||+key<=0||!['BUY','SELL'].includes(side)||
      !Number.isFinite(fee)||fee<0||!cost||!Number.isFinite(price))throw Error('Journal integrity failure');
    ids.add(id);lines++;
    if(kind==='REQUEST'&&!active&&!bars.has(key)){
      active={key,side,t,route};bars.add(key);lastBar=Math.max(lastBar,+key);
      if(day(t)===day(now))attempts++;
    }else if(active?.key===key&&active.side===side&&active.route===route&&price>0&&kind==='ENTRY'&&!active.entry){
      Object.assign(active,{entry:price,fee,opened:t});
    }else if(active?.key===key&&active.side===side&&active.route===route&&price>0&&kind==='EXIT'&&active.entry){
      const gross=(price-active.entry)*(side==='BUY'?1:-1)*(route==='NP'?2:10);
      const hour=new Date(active.opened).getUTCHours();
      trades.push({...active,closed:t,exit:price,fees:fee+active.fee,net:+(gross-fee-active.fee).toFixed(2),
        session:hour<7?'00–07':hour<13?'07–13':hour<21?'13–21':'21–24'});
      active=null;
    }else throw Error('Journal mismatch. Inspect Sim101 executions');
  }
  const today=trades.filter(r=>day(r.closed)===day(now));
  const daily=metrics(today);
  const blocked=active?'Pending or unmatched execution':
    daily.net<=-300?'Daily loss limit':today.length>=2&&today.slice(-2).every(t=>t.net<0)?'Two consecutive losses':null;
  return {attempts,lines,lastBar,blocked,active,daily,total:metrics(trades),
    sessions:Object.fromEntries([...new Set(trades.map(t=>t.session))].map(k=>[k,metrics(trades.filter(t=>t.session===k))])),
    recent:trades.slice(-25).reverse()};
}
