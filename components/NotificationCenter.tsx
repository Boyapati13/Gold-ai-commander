import { useEffect, useRef, useState } from 'react';
import { Activity, Bell, BellRing, CalendarClock, CheckCircle2, ChevronRight, ExternalLink, Newspaper, ShieldCheck, X, Volume2, VolumeX } from 'lucide-react';
import type { MonitorStatus, ScreenNoticeKind } from '../types';
import type { NotificationCenterState } from '../hooks/useNotificationCenter';
import { unlockAudioContext } from '../utils/alertAudio';
const META={
  news:{icon:Newspaper,label:'News',tone:'notice-amber'},
  calendar:{icon:CalendarClock,label:'Calendar',tone:'notice-amber'},
  research:{icon:Activity,label:'Research watch',tone:'notice-blue'},
  confirmed:{icon:ShieldCheck,label:'Confirmed setup',tone:'notice-green'},
  test:{icon:CheckCircle2,label:'Test',tone:'notice-green'},
} as const;
const malta=(value:string)=>new Date(value).toLocaleString('en-GB',{timeZone:'Europe/Malta',day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit'});
const safeLink=(s?:string)=>{try {const u=new URL(s||'');return ['https:','http:'].includes(u.protocol)&&!u.username&&!u.password?u.href:undefined;}catch{return undefined;}};
export function NoticeIcon({kind}:{kind:ScreenNoticeKind}) {
  const meta=META[kind]||META.test; const Icon=meta.icon;
  return <span className={'notice-icon '+meta.tone}><Icon aria-hidden="true" className="h-5 w-5"/></span>;
}
export function statusLabel(status:MonitorStatus) {
  if(status.state==='available')return 'Connected';
  if(status.state==='unavailable')return 'Unavailable';
  if(status.state==='paused')return 'Paused';
  return 'Checking…';
}
export function NotificationPreview({center}:{center:NotificationCenterState}) {
  const latest=center.items[0];
  return <section className="desk-notice-preview rounded-2xl p-4 sm:p-5">
    <div className="flex items-center justify-between gap-2">
      <div className="flex items-center gap-2"><BellRing className="h-4 w-4 text-gold-300"/><h2 className="font-display text-sm font-bold">Notifications</h2>{center.unread>0&&<span className="unread-chip">{center.unread} new</span>}</div>
      <button onClick={center.openInbox} className="flex items-center gap-1 text-xs font-semibold text-gold-300">View all <ChevronRight className="h-4 w-4"/></button>
    </div>
    {latest?<button type="button" className="mt-3 flex w-full items-start gap-3 text-left" onClick={center.openInbox}><NoticeIcon kind={latest.kind}/><div className="min-w-0 flex-1"><div className="text-sm font-semibold text-slate-100">{latest.title}</div><p className="line-clamp-2 mt-1 text-xs text-slate-400">{latest.message}</p><p className="mt-1 text-[11px] text-slate-500">{malta(latest.createdAt)} Malta</p></div></button>:
      <div className="mt-3 flex items-start gap-3"><span className="notice-icon notice-blue"><Bell className="h-5 w-5"/></span><div><div className="text-sm font-semibold">No recent notifications</div><p className="mt-1 text-xs text-slate-400">New headlines, release reminders and research watches appear here when available.</p></div></div>}
    <div className="mt-3 flex flex-wrap gap-2 border-t border-white/[.07] pt-3">
      {(['news','calendar'] as const).map(key=><span key={key} className="monitor-mini"><span className={'status-dot '+center.status[key].state}/>{key==='news'?'News':'Calendar'} · {statusLabel(center.status[key])}</span>)}
    </div>
  </section>;
}
export default function NotificationCenter({center,soundEnabled,newsEnabled,onSound,onNews}:{center:NotificationCenterState;soundEnabled:boolean;newsEnabled:boolean;onSound:(v:boolean)=>void;onNews:(v:boolean)=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const previousFocus=useRef<HTMLElement|null>(null);
  const [filter,setFilter]=useState<'all'|'unread'|ScreenNoticeKind>('all');
  useEffect(()=>{
    const el=dialog.current;if(!el)return;
    if(center.open&&!el.open){previousFocus.current=document.activeElement as HTMLElement;el.showModal();}
    else if(!center.open&&el.open){el.close();previousFocus.current?.focus();}
  },[center.open]);
  const filtered=center.items.filter(a=>filter==='all'||(filter==='unread'?!a.read:a.kind===filter));
  const first=center.toast[0];
  const runTest=()=>{center.test();};
  const toggleSound=async()=>{if(!soundEnabled)await unlockAudioContext();onSound(!soundEnabled);};
  return <>
    <dialog ref={dialog} className="notification-dialog" aria-label="Notification inbox" onCancel={e=>{e.preventDefault();center.setOpen(false);}} onClick={e=>{if(e.target===e.currentTarget)center.setOpen(false);}}>
      <div className="notice-dialog-inner">
        <header className="flex items-start justify-between gap-3 border-b border-white/10 p-5">
          <div><p className="text-xs font-semibold text-gold-300">Alert centre</p><h2 className="mt-1 text-2xl font-display font-bold">Notifications</h2><p className="mt-1 text-xs text-slate-400">{center.unread} unread · saved on this device</p></div>
          <button autoFocus onClick={()=>center.setOpen(false)} aria-label="Close notification inbox" className="icon-btn"><X className="h-5 w-5"/></button>
        </header>
        <div className="space-y-3 border-b border-white/10 p-4 sm:p-5">
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={runTest} className="primary-btn"><BellRing className="h-4 w-4"/> Test notification</button>
            <button type="button" onClick={toggleSound} aria-pressed={soundEnabled} className="secondary-btn">{soundEnabled?<Volume2 className="h-4 w-4"/>:<VolumeX className="h-4 w-4"/>} Sound {soundEnabled?'on':'off'}</button>
            <button type="button" disabled={!center.unread} onClick={()=>center.markRead()} className="secondary-btn"><CheckCircle2 className="h-4 w-4"/> Mark all read</button>
          </div>
          <label className="flex items-center justify-between gap-3 text-sm text-slate-300 rounded-lg bg-white/[.035] p-3"><span>News & calendar reminders</span><input type="checkbox" className="h-5 w-5 accent-amber-400" checked={newsEnabled} onChange={e=>onNews(e.target.checked)}/></label>
          <p className="text-xs text-slate-400">Screen alerts work while Aurum is open; muting sound does not hide them. Background delivery while the app is closed is not guaranteed. Confirmed trading alerts remain blocked unless execution requirements are met.</p>
          <div className="flex items-center gap-2 overflow-x-auto py-1" role="group" aria-label="Notification filter">
            {(['all','unread','news','calendar','research','confirmed'] as const).map(f=><button key={f} type="button" aria-pressed={filter===f} onClick={()=>setFilter(f)} className={'notice-filter '+(filter===f?'active':'')}>{f==='all'?'All':f==='unread'?'Unread':META[f].label}</button>)}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5 space-y-3">
          {!filtered.length?<div className="py-12 text-center"><Bell className="mx-auto mb-4 h-10 w-10 text-slate-500"/><p className="font-semibold">{filter==='all'?'No notifications yet':'No matching notifications'}</p><p className="mt-2 text-sm text-slate-400">News and scheduled-release alerts will appear here as they are detected.</p></div>:
            filtered.map(a=><article key={a.id} className={'notice-entry '+(!a.read?'unread':'')}>
              <div className="flex gap-3"><NoticeIcon kind={a.kind}/><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold text-slate-400"><span>{META[a.kind].label}</span>{!a.read&&<span className="unread-chip">New</span>}</div><h3 className="mt-1 text-sm font-bold">{a.title}</h3><p className="mt-1 text-sm leading-relaxed text-slate-300 break-words">{a.message}</p><p className="mt-2 text-[11px] text-slate-400">{a.source} · {malta(a.createdAt)} Malta</p>
              <div className="mt-2 flex flex-wrap gap-3">{safeLink(a.url)&&<a href={safeLink(a.url)} onClick={()=>center.markRead(a.id)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 text-xs font-semibold text-gold-300">Open source <ExternalLink className="h-3 w-3"/></a>}{!a.read&&<button className="text-xs text-slate-300 underline" onClick={()=>center.markRead(a.id)}>Mark read</button>}</div></div></div>
            </article>)}
        </div>
      </div>
    </dialog>
    {first&&!center.open&&<div className="screen-toast" role="status" aria-live="polite">
      <div className="flex items-start gap-3"><NoticeIcon kind={first.kind}/><div className="min-w-0 flex-1"><h3 className="text-sm font-bold">{first.title}</h3><p className="mt-1 text-xs leading-relaxed text-slate-300">{first.message}</p>{center.toast.length>1&&<p className="mt-1 text-xs text-gold-300">+{center.toast.length-1} more notifications</p>}<button type="button" onClick={center.openInbox} className="mt-2 text-xs font-semibold text-gold-300">Open notification inbox</button></div><button type="button" className="rounded-lg p-2 text-slate-400 hover:bg-white/10" onClick={center.dismiss} aria-label="Dismiss notification"><X className="h-4 w-4"/></button></div>
    </div>}
  </>;
}
