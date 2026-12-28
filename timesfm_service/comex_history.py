"""Public rolling GC=F research candles; no crypto or broker fallback."""
import json
import math
import time
import urllib.request

SPECS = {'15m': ('15m', '60d', 900), '1h': ('1h', '2y', 3600), '4h': ('1h', '2y', 3600)}
BASES = ('https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com')

def positive(value):
    return type(value) in (int,float) and math.isfinite(value) and value>0

def aggregate_four_hours(rows):
    groups={}
    for row in rows:
        groups.setdefault(row['start']//14400000*14400000,[]).append(row)
    result=[]
    for start,items in sorted(groups.items()):
        items=sorted(items,key=lambda b:b['start'])
        # Full UTC-aligned buckets only; no fabricated holiday/session fragments or roll joins.
        if [b['start'] for b in items] != [start+i*3600000 for i in range(4)] or len({b.get('contract') for b in items})!=1:
            continue
        result.append({'start':start,'end':start+14400000,'open':items[0]['open'],'high':max(b['high'] for b in items),'low':min(b['low'] for b in items),'close':items[-1]['close'],'contract':items[0].get('contract')})
    return result

def parse_comex_bars(payload, interval, now):
    _,_,step=SPECS[interval];result=payload['chart']['result'][0];meta=result['meta']
    if meta.get('symbol')!='GC=F':raise ValueError('Unexpected market; GC=F required')
    times=result['timestamp'];quote=result['indicators']['quote'][0]
    if not positive(meta.get('regularMarketTime')):raise ValueError('No genuine provider quote timestamp')
    cutoff=min(now,meta['regularMarketTime']);bars={}
    for i,t in enumerate(times):
        if type(t) is not int or t<=0 or t%step or t+step>cutoff:continue
        prices=[quote.get(k,[])[i] if i<len(quote.get(k,[])) else None for k in ('open','high','low','close')]
        if not all(positive(v) for v in prices):continue
        o,h,l,c=prices
        if not l<=min(o,c)<=max(o,c)<=h:continue
        row={'start':t*1000,'end':(t+step)*1000,'open':o,'high':h,'low':l,'close':c,'contract':None}
        if t in bars and bars[t]!=row:raise ValueError('Conflicting public gold bars')
        bars[t]=row
    ordered=[bars[t] for t in sorted(bars)]
    return aggregate_four_hours(ordered) if interval=='4h' else ordered

def parse_comex_history(payload, interval, now):
    rows=parse_comex_bars(payload,interval,now)
    return [b['close'] for b in rows],[b['end'] for b in rows]

def fetch_comex_bars(interval, limit):
    upstream,range_,_=SPECS[interval];error=None
    for base in BASES:
        try:
            url=f'{base}/v8/finance/chart/GC%3DF?interval={upstream}&range={range_}'
            request=urllib.request.Request(url,headers={'User-Agent':'Mozilla/5.0'})
            with urllib.request.urlopen(request,timeout=25) as response:payload=json.load(response)
            rows=parse_comex_bars(payload,interval,time.time())
            if len(rows)<limit:raise ValueError(f'Only {len(rows)} completed bars; need {limit}')
            return rows[-limit:]
        except Exception as exc:error=exc
    raise RuntimeError(f'COMEX GC=F unavailable ({error}); no proxy substituted')

def fetch_comex_closes(interval,limit):
    rows=fetch_comex_bars(interval,limit);return [b['close'] for b in rows],[b['end'] for b in rows]
