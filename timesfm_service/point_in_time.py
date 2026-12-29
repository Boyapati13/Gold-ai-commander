"""Align genuine private captured features to completed historical gold bars.

Known time is the local UTC capture time, not the source timestamp. No data are
backfilled from later captures; carried reference values include explicit age.
This does not prove that the historical gold bar was finalized at its close.
"""
from __future__ import annotations
import bisect
import json
import math
from pathlib import Path
import numpy as np

MINUTE=60000
SCHEMA='tauric-evidence-v1'
DEFAULT_FEATURES=('usd_index','us10y_yield','vix')
MAX_AGE_MINUTES={'usd_index':72*60,'us10y_yield':72*60,'us5y_yield':72*60,'vix':72*60,'silver':72*60,'oil':72*60,'cot_net':14*24*60,'news_matches':45}
MAX_CAPTURE_AGE=45*MINUTE

def load_evidence(directory):
    root=Path(directory).expanduser().resolve()
    repo=Path(__file__).resolve().parents[1]
    if root==repo or repo in root.parents:raise ValueError('Private evidence must be outside the repository')
    if not root.is_dir():raise ValueError('Private evidence directory does not exist')
    if root.stat().st_mode & 0o077:raise ValueError('Evidence directory must have private permissions')
    rows=[]
    for p in sorted(root.glob('snapshot-????-??-??.jsonl')):
        if p.is_symlink() or not p.is_file() or p.stat().st_mode & 0o077 or p.stat().st_size>4*1024*1024:raise ValueError('Invalid private capture file')
        with p.open(encoding='utf-8') as f:
            for line in f:
                r=json.loads(line)
                if r.get('schemaVersion')!=SCHEMA or r.get('source')!='TAURIC_RESEARCH' or r.get('executionEligible') is not False:raise ValueError('Unexpected capture source')
                rows.append(r)
    if not rows:raise ValueError('No captured observations; start the private collector first')
    return rows

def select_features(values):
    keys=tuple(dict.fromkeys(values))
    if not keys or any(k not in MAX_AGE_MINUTES for k in keys):raise ValueError('Unknown or empty feature list')
    return keys

def align_evidence(bars,records,features=DEFAULT_FEATURES):
    """Use only the latest archive snapshot at or before each bar close; missing stays missing."""
    keys=select_features(features)
    rows=sorted(records,key=lambda r:r['capturedAt'])
    stamps=[r['capturedAt'] for r in rows]
    if any(type(t) is not int or t<=0 for t in stamps):raise ValueError('Invalid capture time')
    # A changed series identity is not interchangeable continuation of a model feature.
    # Require consistent identity per feature over the whole selected archive.
    units={k:set() for k in keys}
    for r in rows:
        for k in keys:
            f=r.get('features',{}).get(k)
            if isinstance(f,dict) and isinstance(f.get('unit'),str):units[k].add(f['unit'])
    if any(len(x)>1 for x in units.values()):raise ValueError('Feature changed canonical identity')
    values=[];availability=[]
    names=[name for k in keys for name in (k,k+'_age_min')]
    for bar in bars:
        end=bar['end'];i=bisect.bisect_right(stamps,end)-1
        if i<0 or end-stamps[i]>MAX_CAPTURE_AGE:
            values.append(None);availability.append(None);continue
        row=rows[i];captured=stamps[i];vector=[]
        for k in keys:
            f=row.get('features',{}).get(k)
            if not isinstance(f,dict):break
            v,t=f.get('value'),f.get('observedAt')
            if type(v) not in (int,float) or not math.isfinite(v) or type(t) is not int or not 0<t<=captured or end-t>MAX_AGE_MINUTES[k]*MINUTE:break
            if (k not in ('cot_net','news_matches') and v<=0) or (k=='news_matches' and (v<0 or v>25 or int(v)!=v)):break
            if not isinstance(f.get('unit'),str) or not f['unit']:break
            vector.extend([v,(end-t)/MINUTE])
        if len(vector)!=len(names):values.append(None);availability.append(None)
        else:values.append(vector);availability.append(captured)
    return names,values,availability

def complete_window(bars,records,context,horizon,windows,features=DEFAULT_FEATURES):
    """Select most recent contiguous *trading bar* segment with full covariates.
    All models use this exact segment. No outcome-based selection.
    Values are needed only through the last forecast origin, not after it.
    """
    names,values,availability=align_evidence(bars,records,features)
    required=context+(windows-1)*horizon
    run=0;selected=None
    for i,v in enumerate(values):
        run=run+1 if v is not None else 0
        if run>=required and i+horizon<len(bars):
            selected=(i-required+1,i+1+horizon)
    if selected is None:raise ValueError(f'Need {required} consecutive aligned input bars and {horizon} later outcome bars; collect more real observations')
    start,end=selected
    # The trailing outcome bars may have missing features, and no model will receive them.
    vector=values[start:end-horizon]
    cov=np.asarray(vector,dtype=np.float32).T
    if not np.all(np.isfinite(cov)):raise ValueError('Nonfinite numerical covariates')
    # Placeholder NaNs deliberately outside all model contexts, to catch accidental lookahead.
    cov=np.pad(cov,((0,0),(0,horizon)),constant_values=np.nan)
    return bars[start:end], names, cov, {'firstOrigin':bars[start+context-1]['end'],'lastOrigin':bars[end-horizon-1]['end'],'capturedThrough':availability[end-horizon-1],'contextBars':context,'windows':windows,'eligibleInputBars':required,'totalExaminedBars':len(bars)}
