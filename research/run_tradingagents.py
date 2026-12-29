"""Explicit, private, metered upstream TradingAgents gold report runner.

Run manually with a configured authorized model and Tauric account. No execution,
no automatic scheduling, no account/prop credentials or third-party secrets in
the prompt. Upstream output remains unverified research text.
"""
from __future__ import annotations
import argparse
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from datetime import datetime, timezone

REPO=Path(__file__).resolve().parents[1]
QUESTION=("Research COMEX GC gold and the XAUUSD relationship, current US dollar, Treasury yields, "
          "major economic events and verified news, quantitative price/volatility context, and risk. "
          "Use the macro, quantitative and risk specialists where available. Cite source and observation "
          "times, distinguish stale or missing data, and do not infer a live price from delayed data. "
          "Provide a concise market research brief only, without entry/stop/target levels, orders, trading "
          "recommendations, or claims of validated profitability. Do not include internal tool traces.")

def private_path(p):
    p=Path(p).expanduser().resolve()
    if p==REPO or REPO in p.parents:raise ValueError('Private files must be outside the repository')
    return p

def atomic_write(p,data):
    p.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    fd,tmp=tempfile.mkstemp(prefix='.research-',dir=p.parent)
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as f:json.dump(data,f,ensure_ascii=False,allow_nan=False)
        os.replace(tmp,p)
    finally:
        if os.path.exists(tmp):os.unlink(tmp)

def command(binary,model):
    return [binary,'--model',model,'-p',QUESTION,'--limit','question.time=90s','--limit','question.tokens=16000','--limit','question.steps=12','--limit','output.finalTokens=1800']

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--ack-metered-research',action='store_true',help='Authorize one research question, subject to your provider limits')
    p.add_argument('--model',required=True,help='Your configured, authorized Tauric provider/model ID')
    p.add_argument('--home',required=True,help='Private TradingAgents configuration directory')
    p.add_argument('--output',required=True,help='Private JSON report path')
    args=p.parse_args()
    if not args.ack_metered_research:p.error('Explicitly acknowledge potential provider charges; no request made')
    if not re.fullmatch(r'tauric/[A-Za-z0-9._:/-]{1,120}',args.model):p.error('Choose an explicitly authorized Tauric model ID')
    key=os.environ.get('TAURIC_API_KEY')
    if not key:p.error('Configure the private Tauric API key first')
    binary=shutil.which('tradingagents')
    if not binary:p.error('Install official TradingAgents v1.0.4 first')
    try:home=private_path(args.home);output=private_path(args.output)
    except ValueError as exc:p.error(str(exc))
    if home==output or home in output.parents:p.error('Keep report separate from the CLI configuration directory')
    os.umask(0o077)
    home.mkdir(mode=0o700,parents=True,exist_ok=True)
    if home.stat().st_mode & 0o077:p.error('CLI directory must be private (mode 0700)')
    # Only give upstream the specific credential and essential process environment.
    env={k:os.environ[k] for k in ('PATH','HOME','USER','LANG','LC_ALL','TMPDIR','SYSTEMROOT') if k in os.environ}
    env.update(TAURIC_API_KEY=key,TRADINGAGENTS_HOME=str(home),TRADINGAGENTS_SYNC='off',TRADINGAGENTS_NO_UPDATE_CHECK='1',NO_COLOR='1')
    try:
        version=subprocess.run([binary,'--version'],env=env,stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=10,check=True)
        if not re.search(r'\b1\.0\.4\b',version.stdout):p.error('Use the reviewed TradingAgents v1.0.4 release')
        with tempfile.TemporaryFile(mode='w+b',dir=home) as log:
            completed=subprocess.run(command(binary,args.model),env=env,stdin=subprocess.DEVNULL,stdout=log,stderr=subprocess.DEVNULL,timeout=150)
            if completed.returncode!=0:raise RuntimeError('Research provider unavailable')
            log.seek(0)
            raw=log.read(12001)
        if len(raw)>12000:raise RuntimeError('Unexpected oversized report')
        report=raw.decode('utf-8').strip()
        report=re.sub(r'\x1b\[[0-?]*[ -/]*[@-~]','',report).replace(key,'[redacted]')
        if not report or any(ord(ch)<32 and ch not in '\n\r\t' for ch in report):raise RuntimeError('Invalid report')
        atomic_write(output,{'schemaVersion':'tradingagents-gold-v1','source':'TRADINGAGENTS','createdAt':datetime.now(timezone.utc).isoformat(),'executionEligible':False,'report':report})
    except (OSError,ValueError,RuntimeError,subprocess.SubprocessError):
        print('Upstream report unavailable; no new report published.')
        return 1
    print('Private TradingAgents research brief updated')
    return 0

if __name__=='__main__':raise SystemExit(main())
