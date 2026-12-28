"""TimesFM 2.5 research forecasts. Public GC=F or explicitly selected private Tauric."""
from __future__ import annotations
import argparse,json,sys
from datetime import datetime,timezone
from pathlib import Path
from typing import Any
import numpy as np
from comex_history import fetch_comex_bars
from forecast_policy import INTERVAL_CONFIG, FEE_PCT, POLICY_VERSION, assess, quantiles

MODEL_ID='google/timesfm-2.5-200m-pytorch'
SOURCE_REPO='https://github.com/google-research/timesfm'

def fetch_bars(source,interval,limit):
    if source=='public':return fetch_comex_bars(interval,limit)
    if source=='tauric':
        from tauric_history import fetch_tauric_bars
        return fetch_tauric_bars(interval,limit)
    raise ValueError('Unknown research source')

def source_meta(source):
    if source=='public':return {'asset':'GC=F','marketSource':'COMEX_PUBLIC','symbolLabel':'COMEX GC=F (delayed rolling futures research)'}
    if source=='tauric':return {'asset':'GC=F','marketSource':'TAURIC_RESEARCH','symbolLabel':'COMEX gold (private, finalized research bars)'}
    raise ValueError('Unknown research source')

def load_timesfm_model(max_context=512,max_horizon=64):
    # Lazy import lets policy/data tests run without a checkpoint or GPU.
    import torch,timesfm
    torch.set_float32_matmul_precision('high')
    model=timesfm.TimesFM_2p5_200M_torch.from_pretrained(MODEL_ID,torch_compile=False)
    model.compile(timesfm.ForecastConfig(max_context=max_context,max_horizon=max_horizon,per_core_batch_size=1,normalize_inputs=True,use_continuous_quantile_head=True,force_flip_invariance=True,infer_is_positive=True,fix_quantile_crossing=True))
    return model

def iso(ms):return datetime.fromtimestamp(ms/1000,tz=timezone.utc).isoformat()

def build_forecast_entry(interval_key,closes,timestamps_ms,point_fc,quantile_fc):
    cfg=INTERVAL_CONFIG[interval_key];horizon=len(point_fc)
    if len(closes)!=len(timestamps_ms) or len(closes)<32 or any(a>=b for a,b in zip(timestamps_ms,timestamps_ms[1:])):raise ValueError('Invalid completed context')
    p,low,med,high=quantiles(point_fc,quantile_fc,horizon,'2.5')
    policy=assess(closes,float(low[-1]),float(med[-1]),float(high[-1]),horizon,FEE_PCT)
    last=float(closes[-1]);forecast=[{'step':i+1,'time':None,'mean':round(float(p[i]),2),'q10':round(float(low[i]),2),'q50':round(float(med[i]),2),'q90':round(float(high[i]),2)} for i in range(horizon)]
    target=forecast[-1]
    return {'intervalKey':interval_key,'interval':cfg['label'],'contextBars':len(closes),'horizonBars':horizon,'lastClose':round(last,2),'lastCandleTime':iso(timestamps_ms[-1]),'targetTime':None,'targetPrice':target['q50'],'targetQ10':target['q10'],'targetQ90':target['q90'],'expectedMoveUsd':round(float(med[-1])-last,2),'expectedMovePct':round(policy['expectedMovePct'],3),'bandWidthPct':round(policy['bandWidthPct'],3),'bias':policy['bias'],'thresholdPct':round(policy['thresholdPct'],3),'volatilityPct':round(policy['volatilityPct'],3),'history':[{'time':iso(t),'close':round(float(c),2)} for t,c in zip(timestamps_ms[-48:],closes[-48:])],'forecast':forecast}

def generate_all_forecasts(intervals=None,model=None,source='public'):
    selected=list(INTERVAL_CONFIG) if intervals is None else list(dict.fromkeys(intervals))
    if not selected or any(k not in INTERVAL_CONFIG for k in selected):raise ValueError('Invalid interval selection')
    fetched={k:fetch_bars(source,k,INTERVAL_CONFIG[k]['context_bars']) for k in selected}
    if model is None:model=load_timesfm_model()
    result={}
    for key in selected:
        cfg=INTERVAL_CONFIG[key];bars=fetched[key];closes=[b['close'] for b in bars]
        point,q=model.forecast(horizon=cfg['horizon'],inputs=[np.asarray(closes,dtype=np.float32)])
        entry=build_forecast_entry(key,closes,[b['end'] for b in bars],point[0],q[0]);entry['contract']=bars[-1].get('contract');result[key]=entry
    return {'updatedAt':datetime.now(timezone.utc).isoformat(),**source_meta(source),'horizonMode':'trading-bars','model':MODEL_ID,'sourceRepo':SOURCE_REPO,'policyVersion':POLICY_VERSION,'executionEligible':False,'timeframes':result}

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--output',default='forecast.json');parser.add_argument('--intervals',default='15m,1h,4h');parser.add_argument('--source',choices=['public','tauric'],default='public');args=parser.parse_args()
    if args.source=='tauric' and args.output=='forecast.json':parser.error('Use an explicit private output path for Tauric data (never publish the file)')
    payload=generate_all_forecasts([s.strip() for s in args.intervals.split(',') if s.strip()],source=args.source)
    out=Path(args.output);out.parent.mkdir(parents=True,exist_ok=True);out.write_text(json.dumps(payload,indent=2,allow_nan=False),encoding='utf-8');print(f'Wrote TimesFM research forecast ({args.source})');return 0

if __name__=='__main__':sys.exit(main())
