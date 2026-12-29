// Private point-in-time market evidence. No credentials, account state or raw headlines persisted.
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { researchGauges } from './gold-intelligence.js';
const REPO=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const MIN=60000;
const SCHEMA='tauric-evidence-v1';
const MAX_DAILY_BYTES=4*1024*1024;

export function makeEvidenceSnapshot(research, capturedAt=Date.now()){
  if(research?.source!=='TAURIC_RESEARCH'||research.executionEligible!==false||research.interval!=='15m'||!Number.isSafeInteger(capturedAt)||capturedAt<research.retrievedAt)throw new Error('Invalid source capture');
  const features={};
  function put(key,value,observedAt,unit){
    if(Number.isFinite(value)&&Number.isSafeInteger(observedAt)&&observedAt>0&&observedAt<=capturedAt)features[key]={value,observedAt,unit};
  }
  for(const [id,q] of researchGauges(research.context)){
    // Even a previous-session reference can be a past covariate; source age is explicit,
    // never a live price. Alignment applies a bounded age and records age as a feature.
    put(id,q.price,q.observedAt,q.key);
  }
  if(research.positioning)put('cot_net',research.positioning.net,research.positioning.observedAt,'contracts');
  if(Array.isArray(research.news)&&!research.unavailable?.includes('news')){
    const matches=new Set(research.news.filter(n=>Number.isSafeInteger(n.availableAt)&&n.availableAt<=capturedAt&&capturedAt-n.availableAt<=24*60*MIN).map(n=>n.id));
    put('news_matches',matches.size,research.retrievedAt,'bounded-search-matches');
  }
  const bar=research.bars?.at(-1);
  return {schemaVersion:SCHEMA,capturedAt,source:'TAURIC_RESEARCH',executionEligible:false,features,
    goldBar:bar&&bar.closeTime<=capturedAt?{end:bar.closeTime,contract:bar.contract,close:bar.close}:null};
}
export async function writeEvidence(directory,snapshot){
  if(!path.isAbsolute(directory))throw new Error('Private directory must be absolute');
  const target=path.resolve(directory);
  if(target===REPO||target.startsWith(REPO+path.sep))throw new Error('Evidence must be stored outside the repository');
  await fs.mkdir(target,{recursive:true,mode:0o700});
  const real=await fs.realpath(target);
  if(real===REPO||real.startsWith(REPO+path.sep))throw new Error('Evidence must be stored outside the repository');
  const ds=await fs.stat(real);
  if(!ds.isDirectory()||(ds.mode&0o077)!==0)throw new Error('Evidence directory must be private (mode 0700)');
  const filename=path.join(real,'snapshot-'+new Date(snapshot.capturedAt).toISOString().slice(0,10)+'.jsonl');
  const line=JSON.stringify(snapshot)+'\n';
  const file=await fs.open(filename,constants.O_WRONLY|constants.O_APPEND|constants.O_CREAT|constants.O_NOFOLLOW,0o600);
  try{
    const stat=await file.stat();
    if(!stat.isFile()||(stat.mode&0o077)!==0||stat.size+Buffer.byteLength(line)>MAX_DAILY_BYTES)throw new Error('Private capture file unusable');
    await file.appendFile(line,'utf8');
  } finally {await file.close();}
}
export function startTauricCapture(provider,directory,{minutes=15,clock=Date.now,writer=writeEvidence}={}){
  if(!Number.isInteger(minutes)||minutes<15||minutes>120||!path.isAbsolute(directory))throw new Error('Invalid private capture setup');
  const state={status:'waiting',lastCapture:null,features:0};
  let running=false,stopped=false;
  async function collect(){
    if(running||stopped)return;
    running=true;
    try{
      const data=await provider('15m');
      const snapshot=makeEvidenceSnapshot(data,clock());
      if(!Object.keys(snapshot.features).length)throw new Error('No observed features');
      await writer(directory,snapshot);
      Object.assign(state,{status:'collecting',lastCapture:snapshot.capturedAt,features:Object.keys(snapshot.features).length});
    }catch{state.status='unavailable';}
    finally{running=false;}
  }
  void collect();const timer=setInterval(()=>void collect(),minutes*MIN);timer.unref?.();
  return {getStatus:()=>({...state}),stop(){stopped=true;clearInterval(timer);},collect};
}
