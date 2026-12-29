"""One explicitly authorized BigQuery TimesFM 3.0 multivariate research forecast.

Uses the official managed service, never self-hosted 3.0 weights. No default
cloud request, schedule, order or alerts. Sending licensed data to Google and
potential token/compute charges both require explicit acknowledgement.
"""
from __future__ import annotations
import argparse
import json
import math
from pathlib import Path
import numpy as np
from point_in_time import DEFAULT_FEATURES, MAX_AGE_MINUTES, align_evidence, load_evidence, select_features
from forecast_policy import INTERVAL_CONFIG
from run_forecast import fetch_bars, iso
from private_forecast_worker import atomic_private_json

ALLOWED_COLUMNS={v for key in MAX_AGE_MINUTES for v in (key,key+'_age_min')}

def build_sql(names):
    if not names or len(set(names))!=len(names) or any(n not in ALLOWED_COLUMNS for n in names):raise ValueError('Invalid feature columns')
    fields=['CAST(JSON_VALUE(observation, \'$[0]\') AS FLOAT64) AS gold']
    fields.extend(f"CAST(JSON_VALUE(observation, '$[{i+1}]') AS FLOAT64) AS {name}" for i,name in enumerate(names))
    column_list=', '.join("'"+n+"'" for n in names)
    # Use an indexed trading-bar clock, not real timestamps across market closures.
    # Only past context is provided, no future covariates or fabricated bars.
    return f"""WITH input AS (
      SELECT TIMESTAMP_ADD(TIMESTAMP '2000-01-01 00:00:00+00', INTERVAL idx MINUTE) AS bar_clock,
        {', '.join(fields)}
      FROM UNNEST(JSON_QUERY_ARRAY(@observations)) AS observation WITH OFFSET AS idx
    )
    SELECT TIMESTAMP_DIFF(bar_clock, TIMESTAMP '2000-01-01 00:00:00+00', MINUTE) - @context + 1 AS step,
           gold.value AS point_estimate, gold.prediction_interval_lower_bound AS lower,
           gold.prediction_interval_upper_bound AS upper, ai_forecast_status
    FROM AI.FORECAST(TABLE input, target_cols => ['gold'], timestamp_col => 'bar_clock',
          model => 'TimesFM 3.0', past_covariate_cols => [{column_list}],
          horizon => @horizon, context_window => @context, confidence_level => 0.8)
    ORDER BY step"""

def validate_result(rows,horizon):
    result=[]
    for row in rows:
        if row['ai_forecast_status'] not in (None,''):raise ValueError('Managed model did not return a valid result')
        step=row['step'];lo,p,hi=(row[k] for k in ('lower','point_estimate','upper'))
        if type(step) is not int or step!=len(result)+1 or not all(type(v) in (int,float) and math.isfinite(v) and v>0 for v in (lo,p,hi)) or not lo<=p<=hi:
            raise ValueError('Invalid forecast bounds or trading-bar steps')
        result.append({'step':step,'pointEstimate':p,'lower80':lo,'upper80':hi})
    if len(result)!=horizon:raise ValueError('Incomplete managed forecast')
    return result

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project',required=True)
    parser.add_argument('--location',default='EU')
    parser.add_argument('--interval',choices=['15m','1h'],default='15m')
    parser.add_argument('--context',type=int,choices=[256,512],default=512)
    parser.add_argument('--evidence-directory',required=True)
    parser.add_argument('--features',default=','.join(DEFAULT_FEATURES))
    parser.add_argument('--output',required=True)
    parser.add_argument('--max-bytes-billed',type=int,default=10_000_000)
    parser.add_argument('--ack-billing',action='store_true')
    parser.add_argument('--ack-authorized-data-transfer',action='store_true')
    args=parser.parse_args()
    if not args.ack_billing or not args.ack_authorized_data_transfer:
        parser.error('No request sent. Explicitly acknowledge Google charges and authorization to transfer Tauric data.')
    if not 1<=args.max_bytes_billed<=100_000_000:parser.error('Invalid compute-byte limit; token billing is separately charged')
    output=Path(args.output).expanduser().resolve();repo=Path(__file__).resolve().parents[1]
    if output==repo or repo in output.parents:parser.error('Private output must be outside the repository')
    from google.cloud import bigquery
    features=select_features(args.features.split(','))
    bars=fetch_bars('tauric',args.interval,args.context)
    names,values,known=align_evidence(bars,load_evidence(args.evidence_directory),features)
    if any(v is None for v in values):parser.error('Insufficient point-in-time observations; capture more data first')
    # One bounded request only. Maximum bytes billed caps compute, not model-token fees.
    horizon=INTERVAL_CONFIG[args.interval]['horizon']
    records=[[float(b['close']),*v] for b,v in zip(bars,values)]
    if not np.all(np.isfinite(records)):parser.error('Invalid observations')
    config=bigquery.QueryJobConfig(maximum_bytes_billed=args.max_bytes_billed,use_query_cache=False,query_parameters=[
        bigquery.ScalarQueryParameter('observations','STRING',json.dumps(records,allow_nan=False)),
        bigquery.ScalarQueryParameter('context','INT64',args.context),
        bigquery.ScalarQueryParameter('horizon','INT64',horizon)])
    client=bigquery.Client(project=args.project,location=args.location)
    job=client.query(build_sql(names),job_config=config,location=args.location)
    try:forecast=validate_result(job.result(timeout=90),horizon)
    except Exception:
        try:job.cancel()
        except Exception:pass
        raise RuntimeError('Managed research request did not complete successfully') from None
    import time
    atomic_private_json(output,{'schemaVersion':'managed-timesfm3-v1','marketSource':'TAURIC_RESEARCH','model':'TimesFM 3.0 (BigQuery)','executionEligible':False,'generatedAt':iso(time.time()*1000),'origin':iso(bars[-1]['end']),'contract':bars[-1]['contract'],'horizonMode':'trading-bars','interval':args.interval,'features':names,'forecast':forecast})
    print('Private managed model research forecast saved; no trades authorized')

if __name__=='__main__':main()
