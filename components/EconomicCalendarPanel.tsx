import React, { useEffect, useRef, useState } from 'react';
import { CalendarClock, RefreshCw } from 'lucide-react';
import type { EconomicCalendarResponse, MonitorStatus, ScreenNotice } from '../types';
import { collectCalendarNotices } from '../utils/screenNotifications.js';
import { playNewsChime } from '../utils/alertAudio';
import { fetchCalendar } from '../services/signalService';

const malta = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Malta', dateStyle: 'medium', timeStyle: 'short' });
function countdown(time: string, now: number) {
  const minutes = Math.ceil((Date.parse(time) - now) / 60_000);
  if (minutes <= 0) return 'Scheduled time reached';
  if (minutes < 60) return `In ${minutes}m`;
  if (minutes < 1440) return `In ${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `In ${Math.floor(minutes / 1440)}d ${Math.floor((minutes % 1440) / 60)}h`;
}

export default function EconomicCalendarPanel({ compact = false, soundEnabled = false, noticesEnabled = true, onNotices, onMonitorStatus }: { compact?: boolean; soundEnabled?: boolean; noticesEnabled?: boolean; onNotices?: (entries: ScreenNotice[])=>number; onMonitorStatus?: (status: MonitorStatus)=>void }) {
  const [data, setData] = useState<EconomicCalendarResponse | null>(null);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [expanded, setExpanded] = useState(!compact);
  const loading = useRef(false);
  const delivery=useRef({onNotices,onMonitorStatus});
  delivery.current={onNotices,onMonitorStatus};

  async function load(force = false) {
    if (loading.current) return;
    loading.current = true;
    setBusy(true);
    try {
      const result = await fetchCalendar(force);
      setData(result);
      setNow(Date.now());
      setError(!result.sources.some(s => s.ok));
    } catch { setError(true); }
    finally { loading.current = false; setBusy(false); }
  }
  useEffect(() => {
    void load();
    const poll = window.setInterval(() => void load(), 5 * 60_000);
    const tick = window.setInterval(() => setNow(Date.now()), 15_000);
    const resume=()=>{if(!document.hidden){setNow(Date.now());void load();}};
    document.addEventListener('visibilitychange',resume);
    return () => { window.clearInterval(poll); window.clearInterval(tick); document.removeEventListener('visibilitychange',resume); };
  }, []);
  const fresh = !!data && !error && Number.isFinite(Date.parse(data.updatedAt)) && Date.parse(data.updatedAt)<=now+5000 && now - Date.parse(data.updatedAt) < 30 * 60_000;
  const upcoming = fresh ? data.events.filter(e => Date.parse(e.time) >= now - 15 * 60_000) : [];
  const next = upcoming[0];
  const partial = !!data && data.sources.some(s => !s.ok);
  const imminent = next && Math.abs(Date.parse(next.time) - now) <= 15 * 60_000;
  useEffect(() => {
    delivery.current.onMonitorStatus?.({state:fresh?(noticesEnabled?'available':'paused'):error||data?'unavailable':'loading',at:fresh?data?.updatedAt:undefined,detail:partial?'Partial coverage':undefined});
    if(!noticesEnabled||!fresh)return;
    const added=delivery.current.onNotices?.(collectCalendarNotices(data,now))||0;
    if(added&&soundEnabled)void playNewsChime();
  }, [data, now, soundEnabled, fresh, noticesEnabled, error, partial]);

  return <section className={`rounded-xl border p-4 ${imminent ? 'border-amber-500/40 bg-amber-500/10' : 'border-white/[0.08] bg-[#11161d]'}`}>
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-2 text-sm font-semibold text-slate-100"><CalendarClock className="h-4 w-4 text-gold-400" />USD news calendar · Malta time</div>
      <div className="flex gap-3">
        <button className="text-xs text-slate-300 disabled:opacity-50" onClick={() => void load(true)} disabled={busy}><RefreshCw className={`mr-1 inline h-3 w-3 ${busy ? 'animate-spin' : ''}`} />Refresh</button>
        <button className="text-xs text-gold-300" onClick={() => setExpanded(!expanded)}>{expanded ? 'Hide schedule' : 'View schedule'}</button>
      </div>
    </div>
    <div className="mt-3 space-y-1">
      {next ? <><div className="text-sm font-bold text-gold-300">{next.category} · {countdown(next.time, now)}</div><p className="text-sm text-slate-200">{next.title} · {malta.format(new Date(next.time))}</p></> :
        <p className="text-sm text-slate-300">{!data && busy ? 'Loading official release schedules…' : !fresh ? 'Calendar unavailable or expired. Verify upcoming news directly.' : partial ? 'No selected releases returned by available sources; coverage is incomplete.' : 'No selected releases in the next 30 days.'}</p>}
      {partial && <p className="text-xs text-amber-300">Partial calendar — one or more official sources could not be loaded.</p>}
      {imminent && <p className="text-xs text-amber-200">Release window: fast moves, wider spreads and slippage are possible. Check the actual release and broker quote.</p>}
    </div>
    {expanded && <div className="mt-4 space-y-3">
      <div className="divide-y divide-white/[0.06]">
        {upcoming.slice(0, 16).map(event => <div key={event.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
          <div className="min-w-0"><div className="text-xs font-medium text-slate-100">{event.category} · {event.title}</div><a href={event.url} target="_blank" rel="noopener noreferrer" className="text-[11px] text-slate-400 underline">{event.source}</a></div>
          <div className="font-mono text-xs text-gold-300">{malta.format(new Date(event.time))}</div>
        </div>)}
      </div>
      <div className="flex flex-wrap gap-2 text-[11px]">
        {data?.sources.map(s => <a key={s.source} href={s.url} target="_blank" rel="noopener noreferrer" className={s.ok ? 'text-emerald-300 underline' : 'text-amber-300 underline'}>{s.source}: {s.ok ? 'available' : 'unavailable'}</a>)}
      </div>
      <p className="text-[11px] text-slate-400">Selected scheduled US releases only (BLS, BEA, Fed). No forecast, previous or actual figures; no prediction of market direction. Confirm official times before trading.</p>
    </div>}
  </section>;
}

