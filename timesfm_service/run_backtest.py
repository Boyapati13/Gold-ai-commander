"""Chronological non-overlapping research test: next-open entry, close exit, explicit costs and baselines."""
from __future__ import annotations
import argparse,json,math,sys
from datetime import datetime,timezone
from pathlib import Path
import numpy as np
from run_forecast import load_timesfm_model, fetch_bars, source_meta, MODEL_ID, SOURCE_REPO, iso
from forecast_policy import INTERVAL_CONFIG, FEE_PCT, POLICY_VERSION, assess, quantiles, interval_score

DEFAULT_WINDOWS=60

def load_windows(interval,source='public',windows=DEFAULT_WINDOWS,context=None):
    cfg=INTERVAL_CONFIG[interval];context=context or cfg['context_bars'];horizon=cfg['horizon']
    bars=fetch_bars(source,interval,context+windows*horizon)
    return bars,context,horizon

def windows_for(bars,context,horizon,windows):
    if len(bars)<context+windows*horizon or any(a['end']>b['start'] for a,b in zip(bars,bars[1:])):raise ValueError('Insufficient or unordered test history')
    start=len(bars)-windows*horizon
    return list(range(start,len(bars),horizon))

def empirical_range(closes, horizon):
    """Past-only distribution of non-overlapping horizon returns, anchored at the last close."""
    series = np.asarray(closes, dtype=float)
    if horizon < 1 or len(series) < 10*horizon+1 or not np.all(np.isfinite(series)) or np.any(series <= 0):
        raise ValueError('Insufficient valid past returns for range baseline')
    endpoints = series[::-horizon][::-1]
    returns = np.diff(np.log(endpoints))
    lo, hi = np.quantile(returns, [.1, .9])
    return float(series[-1]*np.exp(lo)), float(series[-1]*np.exp(hi))

def backtest_interval(interval_key,model,fee_pct_round_trip=FEE_PCT,batch_size=4,*,source='public',windows=DEFAULT_WINDOWS,bars=None,context=None,version='2.5',covariates=None):
    cfg=INTERVAL_CONFIG[interval_key];context=context or cfg['context_bars'];horizon=cfg['horizon']
    if not isinstance(windows,int) or windows<5 or windows>500 or not math.isfinite(fee_pct_round_trip) or fee_pct_round_trip<0 or fee_pct_round_trip>=100:raise ValueError('Invalid test configuration')
    if bars is None:bars,_,_=load_windows(interval_key,source,windows,context)
    cuts=windows_for(bars,context,horizon,windows);closes=np.asarray([b['close'] for b in bars],dtype=np.float64)
    inputs=[closes[cut-context:cut].astype(np.float32) for cut in cuts]
    predictions=[]
    for b in range(0,len(inputs),batch_size):
        batch=inputs[b:b+batch_size]
        if version=='3.0':
            args={'contexts':batch,'horizon':horizon,'return_quantiles':True,'use_symmetric_averaging':False}
            if covariates is not None:args['past_only_covariates']=[covariates[:,cut-context:cut] for cut in cuts[b:b+batch_size]]
            results=list(model.predict_batch(**args));p=[o.forecast for o in results];q=[o.quantiles for o in results]
        else:p,q=model.forecast(horizon=horizon,inputs=batch)
        if len(p)!=len(batch) or len(q)!=len(batch):raise ValueError('Missing model output')
        predictions.extend(quantiles(a,b,horizon,version) for a,b in zip(p,q))
    equity=peak=10000.;max_dd=gross_profit=gross_loss=0.;wins=losses=trades=correct=dir_total=band_hits=0
    errors=[];baseline_errors=[];pct_errors=[];scores=[];empirical_scores=[];widths=[];empirical_widths=[];empirical_hits=0;blocked_move=blocked_width=blocked_both=0;momentum_hits=momentum_total=0;samples=[];thresholds=[]
    curve=[{'time':iso(bars[cuts[0]-1]['end']),'equity':equity}]
    for cut,(_,lo,med,hi) in zip(cuts,predictions):
        anchor=float(closes[cut-1]);actual=float(closes[cut+horizon-1]);entry=float(bars[cut]['open'])
        if not math.isfinite(entry) or entry<=0:raise ValueError('Invalid next opening price')
        low,median,high=float(lo[-1]),float(med[-1]),float(hi[-1]);policy=assess(closes[cut-context:cut],low,median,high,horizon,fee_pct_round_trip);thresholds.append(policy['thresholdPct'])
        predicted=100*(median/anchor-1);realized=100*(actual/anchor-1);execution_return=100*(actual/entry-1)
        error=abs(median-actual);errors.append(error);baseline_errors.append(abs(anchor-actual));pct_errors.append(100*error/actual);scores.append(interval_score(actual,low,high));in_band=low<=actual<=high;band_hits+=in_band
        emp_lo,emp_hi=empirical_range(closes[cut-context:cut],horizon)
        empirical_scores.append(interval_score(actual,emp_lo,emp_hi));empirical_hits+=emp_lo<=actual<=emp_hi
        widths.append(high-low);empirical_widths.append(emp_hi-emp_lo)
        move_blocked=abs(policy['expectedMovePct'])<policy['thresholdPct']
        width_blocked=abs(policy['expectedMovePct'])<0.25*policy['bandWidthPct']
        blocked_both+=int(move_blocked and width_blocked)
        blocked_move+=int(move_blocked and not width_blocked)
        blocked_width+=int(width_blocked and not move_blocked)
        if realized!=0 and predicted!=0:dir_total+=1;correct+=int(np.sign(predicted)==np.sign(realized))
        prior=anchor-float(closes[cut-1-horizon]);
        if realized!=0 and prior!=0:momentum_total+=1;momentum_hits+=int(np.sign(prior)==np.sign(realized))
        signal={'BULLISH':'LONG','BEARISH':'SHORT','NEUTRAL':'SKIP'}[policy['bias']];ret=0.
        if signal!='SKIP':
            ret=(execution_return if signal=='LONG' else -execution_return)-fee_pct_round_trip;trades+=1;pnl=equity*ret/100;equity+=pnl
            if pnl>0:wins+=1;gross_profit+=pnl
            else:losses+=1;gross_loss+=abs(pnl)
        peak=max(peak,equity);max_dd=max(max_dd,100*(peak-equity)/peak);exit_time=iso(bars[cut+horizon-1]['end']);curve.append({'time':exit_time,'equity':round(equity,2)})
        samples.append({'forecastOrigin':iso(bars[cut-1]['end']),'entryTime':iso(bars[cut]['start']),'exitTime':exit_time,'entryPrice':round(entry,2),'forecastAnchor':round(anchor,2),'predQ50':round(median,2),'predQ10':round(low,2),'predQ90':round(high,2),'actualExit':round(actual,2),'predMovePct':round(predicted,3),'actualMovePct':round(realized,3),'signal':signal,'tradeRetPct':round(ret,3),'inBand':in_band})
    mae=float(np.mean(errors));naive=float(np.mean(baseline_errors));hold=100*(float(closes[cuts[-1]+horizon-1])/float(bars[cuts[0]]['open'])-1)-fee_pct_round_trip
    return {'intervalKey':interval_key,'interval':cfg['label'],'contextBars':context,'horizonBars':horizon,'windows':windows,'thresholdPct':round(float(np.mean(thresholds)),3),'feePctRoundTrip':fee_pct_round_trip,'directionalHitRatePct':round(100*correct/dir_total,1) if dir_total else 0,'directionalSampleCount':dir_total,'momentumDirectionalHitRatePct':round(100*momentum_hits/momentum_total,1) if momentum_total else None,'bandCoveragePct':round(100*band_hits/windows,1),'meanIntervalScore':round(float(np.mean(scores)),3),'rangeBaseline':{'coveragePct':round(100*empirical_hits/windows,1),'meanIntervalScore':round(float(np.mean(empirical_scores)),3),'meanBandWidthUsd':round(float(np.mean(empirical_widths)),3),'modelMeanBandWidthUsd':round(float(np.mean(widths)),3),'scoreSkillPct':round(100*(1-float(np.mean(scores))/float(np.mean(empirical_scores))),2) if np.mean(empirical_scores)>0 else None},'gateDiagnostics':{'moveOnly':blocked_move,'uncertaintyOnly':blocked_width,'both':blocked_both,'qualified':trades},'maeUsd':round(mae,3),'naiveMaeUsd':round(naive,3),'maeSkillVsLastClosePct':round(100*(1-mae/naive),2) if naive else None,'mapePct':round(float(np.mean(pct_errors)),3),'tradesTaken':trades,'wins':wins,'losses':losses,'winRatePct':round(100*wins/trades,1) if trades else 0,'profitFactor':round(gross_profit/gross_loss,2) if gross_loss>0 else None,'netReturnPct':round(100*(equity/10000-1),2),'buyHoldReturnPct':round(hold,2),'maxDrawdownPct':round(max_dd,2),'startTime':samples[0]['entryTime'],'endTime':samples[-1]['exitTime'],'equityCurve':curve,'windowsDetail':samples,'validationStatus':'RESEARCH_ONLY'}

METHODOLOGY='Non-overlapping chronological windows; same horizon as forecast; next-bar open to horizon close, percentage round-trip costs. Last-close and momentum baselines; past-only empirical q10–q90 range benchmark, lower interval score is better. Rolling public data may span contract rolls; no order-book spread, latency, prop rule simulation or intrabar drawdown. Not an executable strategy.'

def main():
    parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--output',default='backtest.json');parser.add_argument('--intervals',default='15m,1h,4h');parser.add_argument('--source',choices=['public','tauric'],default='public');parser.add_argument('--fee',type=float,default=FEE_PCT);parser.add_argument('--windows',type=int,default=DEFAULT_WINDOWS);args=parser.parse_args()
    keys=list(dict.fromkeys(s.strip() for s in args.intervals.split(',') if s.strip()));
    if not keys or any(k not in INTERVAL_CONFIG for k in keys):parser.error('Unsupported interval')
    if not 5<=args.windows<=500:parser.error('Windows must be in [5, 500]')
    if args.source=='tauric' and args.output=='backtest.json':parser.error('Choose an explicit private output path; do not publish licensed data')
    model=load_timesfm_model();results={k:backtest_interval(k,model,args.fee,source=args.source,windows=args.windows) for k in keys}
    payload={'updatedAt':datetime.now(timezone.utc).isoformat(),**source_meta(args.source),'model':MODEL_ID,'sourceRepo':SOURCE_REPO,'policyVersion':POLICY_VERSION,'executionEligible':False,'methodology':METHODOLOGY,'timeframes':results}
    output=Path(args.output);output.parent.mkdir(parents=True,exist_ok=True);output.write_text(json.dumps(payload,allow_nan=False,indent=2),encoding='utf-8');print(f'Wrote research backtest ({args.source})');return 0

if __name__=='__main__':sys.exit(main())
