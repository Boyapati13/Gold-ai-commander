"""Private licensed research input. The public GitHub feed never uses this provider."""
from __future__ import annotations
import json, os, re, time, urllib.parse, urllib.request
from datetime import datetime
from comex_history import aggregate_four_hours, positive

ROOT=re.compile(r'^(?:XCEC:)?GC$')
KEY=re.compile(r'^future:XCEC:GC/continuous$')
CONTRACT=re.compile(r'^GC[FGHJKMNQUVXZ]\d{1,4}$')

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self,*args,**kwargs):return None

def timestamp(value):
    if not isinstance(value,str):return None
    try:
        stamp=datetime.fromisoformat(value.replace('Z','+00:00'))
        return int(stamp.timestamp()*1000) if stamp.tzinfo else None
    except (ValueError,OverflowError):return None

def parse_history(payload,interval,now_ms,expected_key=None):
    instrument=payload.get('instrument',{});key=instrument.get('key','');duration={'15m':900000,'1h':3600000}[interval]
    if not KEY.fullmatch(key) or not re.search(r'\bgold\b',instrument.get('name',''),re.I) or instrument.get('currency')!='USD' or instrument.get('price_scale')!=1 or (expected_key and key!=expected_key) or payload.get('price_basis')!='unadjusted' or payload.get('interval')!=interval or not isinstance(payload.get('data'),list):
        raise ValueError('Wrong Tauric gold instrument or interval')
    rows=[]
    for r in payload['data']:
        if not isinstance(r,dict):continue
        start=timestamp(r.get('started_at') or r.get('start'));contract=r.get('contract')
        if start is None or start%duration or start+duration>now_ms or r.get('status')!='settled' or not isinstance(contract,str) or not CONTRACT.fullmatch(contract) or any(k in r.get('field_states',{}) for k in ('open','high','low','close','contract')):continue
        explicit_end=r.get('ended_at') or r.get('end')
        if explicit_end is not None and timestamp(explicit_end)!=start+duration:continue
        o,h,l,c=[r.get(k) for k in ('open','high','low','close')]
        if not all(positive(n) for n in (o,h,l,c)) or not l<=min(o,c)<=max(o,c)<=h:continue
        rows.append(dict(start=start,end=start+duration,open=o,high=h,low=l,close=c,contract=contract))
    return key,rows

def fetch_tauric_bars(interval,limit):
    api_key=os.environ.get('TAURIC_API_KEY');root=os.environ.get('TAURIC_GOLD_ROOT','XCEC:GC')
    if not api_key or not ROOT.fullmatch(root):raise RuntimeError('Private Tauric research is not configured')
    native='1h' if interval=='4h' else interval
    if native not in ('15m','1h'):raise ValueError('Unsupported timeframe')
    opener=urllib.request.build_opener(NoRedirect());pages={};cursor=None;seen=set();key=None;now_ms=int(time.time()*1000)
    for _ in range(12):
        query={'interval':native,'limit':1000}
        if cursor:query['cursor']=cursor
        url='https://api.tauric.ai/v1/futures/'+urllib.parse.quote(root,safe='')+'/continuous/history?'+urllib.parse.urlencode(query)
        req=urllib.request.Request(url,headers={'Authorization':'Bearer '+api_key,'Accept':'application/json'})
        try:
            with opener.open(req,timeout=20) as res:payload=json.load(res)
        except Exception:raise RuntimeError('Private Tauric history unavailable') from None
        key,rows=parse_history(payload,native,now_ms,key)
        for row in rows:
            t=row['start']
            if t in pages and row!=pages[t]:raise ValueError('Conflicting Tauric history')
            pages[t]=row
        ordered=[pages[t] for t in sorted(pages)]
        if ordered:
            # Keep only latest exact-contract segment. Roll discontinuities are not returns.
            contract=ordered[-1]['contract'];last_roll=max((i for i,b in enumerate(ordered) if b['contract']!=contract),default=-1)
            selected=ordered[last_roll+1:]
            if interval=='4h':selected=aggregate_four_hours(selected)
            if len(selected)>=limit:return selected[-limit:]
            if last_roll>=0:break
        cursor=payload.get('next_cursor')
        if not isinstance(cursor,str) or not cursor or cursor in seen:break
        seen.add(cursor)
    raise RuntimeError('Insufficient finalized same-contract Tauric history; no substitute used')
