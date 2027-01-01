// FundedNext Rapid Daily schedule. Use Chicago civil time, including US DST.
const clock=new Intl.DateTimeFormat('en-US',{timeZone:'America/Chicago',hourCycle:'h23',
  year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
export function session(t){
  const parts=Object.fromEntries(clock.formatToParts(t).map(p=>[p.type,+p.value]));
  const minute=parts.hour*60+parts.minute;
  const date=new Date(Date.UTC(parts.year,parts.month-1,parts.day));
  const weekday=date.getUTCDay();
  const closed=weekday===6 || (weekday===0&&minute<1020) || (weekday===5&&minute>=905);
  // Friday's counters stay in force until the next Sunday open.
  if(minute>=1020 && weekday<5)date.setUTCDate(date.getUTCDate()+1);
  if(weekday===6)date.setUTCDate(date.getUTCDate()-1);
  if(weekday===0&&minute<1020)date.setUTCDate(date.getUTCDate()-2);
  return {day:date.toISOString().slice(0,10),allowEntry:!closed&&(minute<900||minute>=1020),
    flatten:closed||(minute>=905&&minute<1020)};
}
