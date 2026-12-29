"""Offline, non-commercial evaluation of TimesFM 2.5 vs 3.0 on identical gold bars.

Never imported by the application server, scheduled workflows, or trading signals.
Optional CSV covariates must be recorded no later than their matching bar close.
"""
from __future__ import annotations
import argparse,csv,json,math,sys
from datetime import datetime,timezone
from pathlib import Path
import numpy as np
from run_forecast import load_timesfm_model,source_meta,fetch_bars
from run_backtest import backtest_interval,METHODOLOGY
from forecast_policy import INTERVAL_CONFIG,FEE_PCT


def load_past_covariates(path,bars):
    """CSV columns: end_ms, available_ms, and one or more numeric features.

    Exact historical matches only, no forward-fill, future values or implicit imputation.
    Caller must ensure genuine observation and availability records.
    """
    with open(path,newline='',encoding='utf-8') as file:
        reader=csv.DictReader(file);headers=reader.fieldnames or []
        names=[n for n in headers if n not in ('end_ms','available_ms')]
        if 'end_ms' not in headers or 'available_ms' not in headers or not names:raise ValueError('Missing point-in-time covariate columns')
        rows={}
        for row in reader:
            end=int(row['end_ms']);known=int(row['available_ms']);values=[float(row[n]) for n in names]
            if end<=0 or known<=0 or known>end or not all(math.isfinite(x) for x in values) or end in rows:raise ValueError('Late, nonfinite or duplicate covariate')
            rows[end]=values
    # No future column reaches the forecast; backtester slices before each cut.
    if any(b['end'] not in rows for b in bars):raise ValueError('Missing aligned point-in-time covariates')
    return names,np.asarray([rows[b['end']] for b in bars],dtype=np.float32).T


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--ack-non-commercial-research',action='store_true');p.add_argument('--source',choices=['public','tauric'],default='public');p.add_argument('--interval',choices=list(INTERVAL_CONFIG),default='15m');p.add_argument('--windows',type=int,default=60);p.add_argument('--context',type=int,choices=[256,512,1024,2048],default=512);p.add_argument('--device',choices=['cpu','cuda'],default='cpu');p.add_argument('--covariates',help='Optional timestamped private CSV');p.add_argument('--evidence-directory',help='Private directory of immutable Tauric captures');p.add_argument('--features',default='usd_index,us10y_yield,vix');p.add_argument('--output',required=True,help='Private results file; never publish or use for production');args=p.parse_args()
    if not args.ack_non_commercial_research:p.error('The downloaded 3.0 weights are licensed only for non-commercial, non-production research. Acknowledge this restriction first.')
    if not 5<=args.windows<=500:p.error('Windows must be in [5, 500]')
    output=Path(args.output).expanduser().resolve()
    repo=Path(__file__).resolve().parents[1]
    if output==repo or repo in output.parents:p.error('Use a private output file outside the repository')
    if args.evidence_directory and args.covariates:p.error('Choose the archive or CSV, not both')
    if args.evidence_directory and args.source!='tauric':p.error('Private capture alignment requires the same Tauric gold source')
    cfg=INTERVAL_CONFIG[args.interval];needed=args.context+args.windows*cfg['horizon']
    bars=fetch_bars(args.source,args.interval,needed);names=[];cov=None;alignment=None
    if args.evidence_directory:
        from point_in_time import load_evidence,complete_window
        bars,names,cov,alignment=complete_window(bars,load_evidence(args.evidence_directory),args.context,cfg['horizon'],args.windows,args.features.split(','))
    if args.covariates:names,cov=load_past_covariates(args.covariates,bars)
    from timesfm3 import TimesFM3Evaluator,ModelConfig
    options=dict(source=args.source,windows=args.windows,bars=bars,context=args.context)
    model25=load_timesfm_model(max_context=args.context);r25=backtest_interval(args.interval,model25,FEE_PCT,**options);del model25
    model30=TimesFM3Evaluator(ModelConfig(checkpoint_path='google/timesfm-3.0-pytorch',per_core_batch_size=1,device=args.device))
    r30=backtest_interval(args.interval,model30,FEE_PCT,batch_size=1,version='3.0',**options)
    results={'2.5-univariate':r25,'3.0-univariate':r30}
    if cov is not None:results['3.0-past-covariates']=backtest_interval(args.interval,model30,FEE_PCT,batch_size=1,version='3.0',covariates=cov,**options)
    payload={'createdAt':datetime.now(timezone.utc).isoformat(),**source_meta(args.source),'purpose':'NON_COMMERCIAL_OFFLINE_RESEARCH_ONLY','executionEligible':False,'methodology':METHODOLOGY,'covariateNames':names,'alignment':alignment,'models':results}
    from private_forecast_worker import atomic_private_json
    atomic_private_json(output,payload);print('Wrote private, non-commercial model comparison');return 0

if __name__=='__main__':sys.exit(main())
