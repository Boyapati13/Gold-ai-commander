// Display-only snapshot provenance. Never means executable, entitled or live streaming.
export function assessBrokerSnapshot(feed,now=Date.now()){
  const snap=feed?.snapshots?.gc;
  const observed=Date.parse(snap?.observedAt??'');
  const spread=Number.isFinite(snap?.bid)&&Number.isFinite(snap?.ask)&&snap.bid>0&&snap.ask>=snap.bid?snap.ask-snap.bid:null;
  const age=Number.isFinite(observed)?(now-observed)/1000:null;
  const base={spread,ageSeconds:age,executionEligible:false};
  if(!snap||!feed?.contracts?.gc||snap.symbol!==feed.contracts.gc||age===null||age<0||spread===null)return {...base,state:'UNVERIFIED',label:'Incomplete or unverified quote'};
  if(snap.delayed===true)return {...base,state:'DELAYED',label:'Provider reports delayed data'};
  if(snap.delayed!==false)return {...base,state:'UNVERIFIED',label:'Data delay not confirmed'};
  if(age>15)return {...base,state:'STALE',label:'Snapshot older than 15 seconds'};
  return {...base,state:'FRESH_READ_ONLY',label:'Recent read-only snapshot'};
}
