import React,{useEffect,useRef,useState} from 'react';
import {Globe,LockKeyhole,RefreshCw,ShieldCheck,Trash2} from 'lucide-react';
import {openApiKey,sealApiKey,validApiKey,vaultStorageKey} from '../utils/localApiVault.js';
import {loadTauricResearch,verifyTauric} from '../services/tauricClient.js';

type Quote={key:string;name:string;price:number;observedAt:number;kind:string;marketState:string;changePct:number|null};
type Research={quote:Quote|null;context:Quote[];positioning:{knownAt:number;long:number;short:number;net:number}|null;news:{id:string;title:string;url:string;source:string;availableAt:number;impact:string;sentiment:string}[];unavailable:string[];retrievedAt:number;executionEligible:false};
const field='w-full rounded-lg border border-white/10 bg-[#0b0e12] px-3 py-2.5 text-sm text-slate-100';
const malta=(n:number)=>new Date(n).toLocaleString('en-GB',{timeZone:'Europe/Malta',dateStyle:'short',timeStyle:'short'});
const num=(n:number)=>n.toLocaleString('en-GB',{maximumFractionDigits:2});
function savedRecord(key:string){try{return window.localStorage.getItem(key);}catch{return null;}}

export default function TauricResearchPanel({profile}:{profile:string}){
  const storageKey=vaultStorageKey(profile);
  const [saved,setSaved]=useState(()=>!!savedRecord(storageKey));
  const [apiKey,setApiKey]=useState(''),[phrase,setPhrase]=useState(''),[confirm,setConfirm]=useState('');
  const [unlocked,setUnlocked]=useState(false),[busy,setBusy]=useState(false),[verified,setVerified]=useState(false);
  const [status,setStatus]=useState(''),[data,setData]=useState<Research|null>(null),[lastAttempt,setLastAttempt]=useState(0),[now,setNow]=useState(Date.now());
  const secret=useRef<string|null>(null),generation=useRef(0),abort=useRef<AbortController|null>(null),last=useRef(0);
  const secure=typeof globalThis.crypto?.subtle!=='undefined';
  function lock(message='Key locked. Unlock to reconnect.'){
    ++generation.current;abort.current?.abort();secret.current=null;last.current=0;
    setUnlocked(false);setVerified(false);setData(null);setBusy(false);setApiKey('');setPhrase('');setConfirm('');setLastAttempt(0);setStatus(message);
  }
  useEffect(()=>{
    const hidden=()=>{if(document.hidden)lock('Key locked when the app went into the background.');};
    const changed=(e:StorageEvent)=>{if(e.key===storageKey||e.key===null){lock('Local key changed. Unlock or add a new key.');setSaved(!!savedRecord(storageKey));}};
    document.addEventListener('visibilitychange',hidden);window.addEventListener('storage',changed);
    const timer=window.setInterval(()=>setNow(Date.now()),15000);
    return()=>{++generation.current;abort.current?.abort();secret.current=null;document.removeEventListener('visibilitychange',hidden);window.removeEventListener('storage',changed);window.clearInterval(timer);};
  },[storageKey]);
  async function refresh(key:string,checkAccount=false){
    if(Date.now()-last.current<60000&&!checkAccount)return;
    const id=++generation.current;abort.current?.abort();const controller=new AbortController();abort.current=controller;
    const timer=window.setTimeout(()=>controller.abort(),35000);
    last.current=Date.now();setLastAttempt(last.current);setNow(last.current);setBusy(true);setStatus(checkAccount?'Checking your Tauric key…':'Refreshing research…');setData(null);
    try{
      if(checkAccount)await verifyTauric(key,{signal:controller.signal});
      if(id!==generation.current)return;
      setVerified(true);
      const next=await loadTauricResearch(key,{signal:controller.signal}) as Research;
      if(id!==generation.current)return;
      setData(next);setStatus(next.unavailable.length===4?'Key verified, but research data unavailable.':'Personal research ready.');
    }catch(error){if(id===generation.current){setVerified(false);setStatus(error instanceof Error?error.message:'Connection unavailable.');}}
    finally{window.clearTimeout(timer);if(id===generation.current)setBusy(false);}
  }
  useEffect(()=>{
    if(!unlocked)return;
    const timer=window.setInterval(()=>{if(!document.hidden&&secret.current)void refresh(secret.current,!verified);},5*60000);
    return()=>window.clearInterval(timer);
  },[unlocked,verified]);
  async function submit(e:React.FormEvent){
    e.preventDefault();if(busy)return;
    if(!secure){setStatus('Secure local storage requires HTTPS or the Android app.');return;}
    if(phrase.length<12){setStatus('Choose an unlock passphrase of at least 12 characters.');return;}
    if(!saved&&(!validApiKey(apiKey.trim())||phrase!==confirm)){setStatus('Enter a valid API key and matching passphrases.');return;}
    const id=++generation.current;setBusy(true);setStatus(saved?'Unlocking…':'Encrypting your key…');
    const password=phrase,keyInput=apiKey.trim();setApiKey('');setPhrase('');setConfirm('');
    try{
      let key:string;
      if(saved){const raw=savedRecord(storageKey);if(!raw)throw Error('Missing local vault');key=await openApiKey(raw,password,profile);}
      else{key=keyInput;const sealed=await sealApiKey(key,password,profile);if(id!==generation.current)return;
        // Do not fall back to plaintext or silently overwrite an existing profile vault.
        if(window.localStorage.getItem(storageKey))throw Error('Vault already exists');window.localStorage.setItem(storageKey,sealed);setSaved(true);}
      if(id!==generation.current)return;
      secret.current=key;setUnlocked(true);void refresh(key,true);
    }catch{if(id===generation.current){setStatus(saved?'Could not unlock the saved key. Check your passphrase.':'Could not save your encrypted key on this device.');setBusy(false);setSaved(!!savedRecord(storageKey));}}
  }
  function remove(){if(!window.confirm('Remove the encrypted Tauric key from this app profile on this device?'))return;
    lock('');try{window.localStorage.removeItem(storageKey);setSaved(false);setStatus('Local key removed.');}catch{setStatus('Could not remove the saved key.');}}
  const stale=!!data&&now-data.retrievedAt>6*60000;
  return <section className="market-summary rounded-2xl p-4 sm:p-6 space-y-4" aria-label="Tauric personal research">
    <header className="flex items-start justify-between gap-3 flex-wrap"><div><p className="text-xs text-gold-400 flex gap-2 items-center"><Globe className="h-4 w-4"/> MARKET INTELLIGENCE</p><h2 className="mt-1 font-display text-xl font-bold text-slate-100">Tauric · Personal API key</h2><p className="mt-1 text-xs text-slate-400">Gold futures research, cross-market context, positioning and news.</p></div><span className={'rounded-full border px-3 py-1 text-xs '+(verified?'border-emerald-500/30 text-emerald-300':'border-amber-500/30 text-amber-300')}>{busy?'Working…':verified?'Key verified':unlocked?'Not verified':saved?'Key saved · locked':'Not configured'}</span></header>
    {!unlocked&&<form onSubmit={submit} className="space-y-3 rounded-xl border border-white/10 bg-[#0b111b] p-4 max-w-xl">
      {!saved&&<label className="block text-xs text-slate-400">Tauric API key<input className={field+' mt-1'} type="password" autoComplete="off" autoCapitalize="none" spellCheck={false} value={apiKey} onChange={e=>setApiKey(e.target.value)} required maxLength={512} placeholder="Paste your personal API key"/></label>}
      <label className="block text-xs text-slate-400">{saved?'Unlock passphrase':'Create an unlock passphrase'}<input className={field+' mt-1'} type="password" autoComplete={saved?'current-password':'new-password'} value={phrase} onChange={e=>setPhrase(e.target.value)} required minLength={12} maxLength={256}/></label>
      {!saved&&<label className="block text-xs text-slate-400">Confirm unlock passphrase<input className={field+' mt-1'} type="password" autoComplete="new-password" value={confirm} onChange={e=>setConfirm(e.target.value)} required minLength={12} maxLength={256}/></label>}
      <div className="flex flex-wrap gap-2"><button className="primary-btn" type="submit" disabled={busy||!secure}><LockKeyhole className="h-4 w-4"/>{saved?'Unlock & connect':'Save key & connect'}</button>{saved&&<button className="secondary-btn" type="button" onClick={remove}><Trash2 className="h-4 w-4"/> Remove key</button>}</div>
      <p className="text-xs text-slate-400">{saved?'Use your personal passphrase to unlock the key on this device.':'Encrypted on this device with your passphrase. It is not synced to your account or sent to our server.'} Forgetting the passphrase requires removing and re-entering the key.</p>
      {!secure&&<p className="text-xs text-amber-300">Open the HTTPS site or the Android app to use secure local storage.</p>}
      {!saved&&<a href="https://tauric.ai/settings/api-keys" target="_blank" rel="noopener noreferrer" className="inline-block text-xs text-gold-300 underline">Get your Tauric API key</a>}
    </form>}
    {status&&<p className="rounded-lg border border-white/10 bg-[#0b111b] px-3 py-2 text-sm text-slate-300" role="status">{status}</p>}
    {unlocked&&<div className="flex flex-wrap gap-2"><button className="secondary-btn" type="button" disabled={busy||now-lastAttempt<60000} onClick={()=>secret.current&&void refresh(secret.current,!verified)}><RefreshCw className="h-4 w-4"/> {verified?'Refresh research':'Retry connection'}</button><button className="secondary-btn" type="button" onClick={()=>lock()}><LockKeyhole className="h-4 w-4"/> Lock</button><button className="secondary-btn" type="button" onClick={remove}><Trash2 className="h-4 w-4"/> Remove key</button></div>}
    {data&&<div className="space-y-3">
      <p className="text-xs text-amber-300">{stale?'Research snapshot is stale.':'Research snapshot only · not an execution feed.'} Retrieved {malta(data.retrievedAt)} Malta.</p>
      {data.quote&&<div className="rounded-xl border border-white/10 bg-[#0b111b] p-4"><p className="text-xs text-slate-400">COMEX continuous gold · {data.quote.kind==='last_close'?'Last close':'Held quote'}</p><p className="mt-1 font-display text-3xl font-bold text-gold-300">${num(data.quote.price)}</p><p className="mt-1 text-xs text-slate-400">{malta(data.quote.observedAt)} Malta · {Math.max(0,Math.floor((now-data.quote.observedAt)/60000))} min old</p></div>}
      {data.context.length>0&&<div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{data.context.map(q=><div key={q.key} className="macro-tile min-w-0"><p className="text-xs text-slate-400 break-words">{q.name}</p><p className="mt-1 font-mono text-lg text-slate-100">{num(q.price)}</p><p className="text-[10px] text-slate-400">{malta(q.observedAt)} Malta</p></div>)}</div>}
      {data.positioning&&<div className="rounded-xl border border-white/10 p-4"><h3 className="text-sm font-semibold">CFTC managed money</h3><div className="grid grid-cols-3 gap-2 mt-3">{(['long','short','net'] as const).map(x=><div key={x}><p className="text-xs capitalize text-slate-400">{x}</p><p className={'font-mono '+(x==='long'?'text-emerald-300':x==='short'?'text-red-300':'text-slate-100')}>{num(data.positioning![x])}</p></div>)}</div><p className="mt-2 text-xs text-slate-400">Weekly report · Available {malta(data.positioning.knownAt)} Malta</p></div>}
      {data.news.length>0&&<div className="space-y-2"><h3 className="text-sm font-semibold">Gold news research</h3>{data.news.map(n=><a key={n.id} href={n.url} target="_blank" rel="noopener noreferrer" className="block rounded-lg border border-white/10 p-3 hover:border-gold-500/40"><p className="text-sm font-medium text-slate-200 break-words">{n.title}</p><p className="mt-1 text-xs text-slate-400">{n.source} · Available {malta(n.availableAt)} Malta{n.impact?' · '+n.impact:''}</p></a>)}</div>}
      {data.unavailable.length>0&&<p className="text-xs text-amber-300">Unavailable: {data.unavailable.join(', ')}. No substituted values were used.</p>}
    </div>}
    <p className="text-xs text-slate-400"><ShieldCheck className="inline h-4 w-4 text-gold-300"/> Your key is sent only to Tauric over HTTPS. Research is fetched while unlocked and open; it does not change trade signals or TimesFM forecasts.</p>
  </section>;
}
