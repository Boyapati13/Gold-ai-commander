import { useCallback, useEffect, useRef, useState } from 'react';
import { mergeNotices } from '../utils/screenNotifications.js';
import type { MonitorChannel, MonitorStatus, ScreenNotice } from '../types';

const KEY='aurum_in_app_notices_v1';
type State={items:ScreenNotice[];seen:Record<string,number>};
function read():State {
  try {
    const data=JSON.parse(localStorage.getItem(KEY)||'null');
    if(Array.isArray(data?.items)&&data.seen&&typeof data.seen==='object') {
      return {items:data.items.filter((a:ScreenNotice)=>a&&typeof a.id==='string'&&typeof a.title==='string'&&typeof a.message==='string'&&['news','calendar','research','confirmed'].includes(a.kind)&&Number.isFinite(Date.parse(a.createdAt))).slice(0,100),seen:data.seen};
    }
  } catch {}
  return {items:[],seen:{}};
}
export function useNotificationCenter() {
  const [state,setState]=useState<State>(read);
  const ref=useRef(state);
  const [toast,setToast]=useState<ScreenNotice[]>([]);
  const [open,setOpen]=useState(false);
  const timer=useRef<number|undefined>(undefined);
  const [status,setStatus]=useState<Record<MonitorChannel,MonitorStatus>>({
    market:{state:'loading'},news:{state:'loading'},calendar:{state:'loading'}
  });
  const commit=useCallback((next:State)=>{
    ref.current=next;
    setState(next);
    try{localStorage.setItem(KEY,JSON.stringify(next));}catch{}
  },[]);
  const show=useCallback((items:ScreenNotice[])=>{
    if(!items.length)return;
    setToast(previous=>items.some(a=>a.kind==='test')?items:[...items,...previous.filter(a=>a.kind!=='test'&&!items.some(n=>n.id===a.id))].slice(0,20));
    window.clearTimeout(timer.current);
    timer.current=window.setTimeout(()=>setToast([]),15000);
  },[]);
  useEffect(()=>()=>window.clearTimeout(timer.current),[]);
  const publish=useCallback((incoming:ScreenNotice[])=>{
    const next=mergeNotices(ref.current.items,incoming,Date.now(),ref.current.seen) as State & {added:ScreenNotice[]};
    if(!next.added.length)return 0;
    commit({items:next.items,seen:next.seen});
    // Test notices are not added to history; real notices always persist after toast dismissal.
    show(next.added);
    return next.added.length;
  },[commit,show]);
  const report=useCallback((channel:MonitorChannel,next:MonitorStatus)=>{
    setStatus(prev=>prev[channel].state===next.state&&prev[channel].at===next.at&&prev[channel].detail===next.detail?prev:{...prev,[channel]:next});
  },[]);
  const test=useCallback(()=>{
    const at=new Date().toISOString();
    setOpen(false);
    show([{id:'test:'+at,kind:'test',title:'Notification test successful',message:'On-screen notifications are working. This is a test, not a market or trade alert.',source:'Aurum',createdAt:at,eventAt:at,read:true}]);
  },[show]);
  const markRead=useCallback((id?:string)=>{
    const current=ref.current;
    commit({...current,items:current.items.map(a=>!id||a.id===id?{...a,read:true}:a)});
  },[commit]);
  const dismiss=useCallback(()=>{window.clearTimeout(timer.current);setToast([]);},[]);
  const openInbox=useCallback(()=>{dismiss();setOpen(true);},[dismiss]);
  return {items:state.items,unread:state.items.filter(a=>!a.read).length,toast,status,open,setOpen,openInbox,publish,report,test,markRead,dismiss};
}
export type NotificationCenterState=ReturnType<typeof useNotificationCenter>;
