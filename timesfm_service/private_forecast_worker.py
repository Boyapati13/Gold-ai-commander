"""Optional private TimesFM 2.5 worker for a licensed Tauric account.

This never uses TimesFM 3.0 weights, publishes to GitHub, or drives trade alerts.
"""
import argparse,json,os,tempfile,time
from pathlib import Path
from run_forecast import generate_all_forecasts,load_timesfm_model


def atomic_private_json(filename,payload):
    p=Path(filename).expanduser().resolve();p.parent.mkdir(parents=True,exist_ok=True)
    fd,temp=tempfile.mkstemp(prefix='.aurum-forecast-',dir=p.parent)
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as f:json.dump(payload,f,indent=2,allow_nan=False)
        os.chmod(temp,0o600);os.replace(temp,p)
    finally:
        if os.path.exists(temp):os.remove(temp)


def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--output',required=True);p.add_argument('--minutes',type=int,default=15);p.add_argument('--once',action='store_true');args=p.parse_args()
    if not os.environ.get('TAURIC_API_KEY'):p.error('Configure the private provider credential first')
    if args.minutes<15:p.error('Poll at least 15 minutes apart')
    # Keep one model warm; partial provider failures are not silently replaced.
    model=load_timesfm_model()
    while True:
        try:atomic_private_json(args.output,generate_all_forecasts(['15m','1h'],model=model,source='tauric'));print('Private research forecast updated',flush=True)
        except Exception:
            print('Private forecast unavailable; the application will withhold stale output',flush=True)
            if args.once:return 1
        if args.once:return 0
        time.sleep(args.minutes*60)

if __name__=='__main__':raise SystemExit(main())
