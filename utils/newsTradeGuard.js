// The general technical strategy must never dispatch near scheduled releases.
// The experimental news strategy is separately research-only and cannot bypass it.
export function assessCalendarRisk(calendar,now=Date.now()){
  const blocked=reason=>({allowed:false,reason});
  if(!Number.isFinite(now)||!calendar||!Array.isArray(calendar.sources)||!Array.isArray(calendar.events))return blocked('calendar-unavailable');
  const at=Date.parse(calendar.updatedAt);
  if(!Number.isFinite(at)||at>now||now-at>20*60000)return blocked('calendar-stale');
  if(!['BLS','BEA','Federal Reserve'].every(source=>calendar.sources.some(s=>s?.source===source&&s.ok===true)))return blocked('calendar-incomplete');
  for(const event of calendar.events){
    const t=Date.parse(event?.time);
    if(!Number.isFinite(t))return blocked('calendar-invalid-event');
    if(Math.abs(t-now)<=15*60000)return blocked('scheduled-news-window');
  }
  return {allowed:true,reason:null};
}
