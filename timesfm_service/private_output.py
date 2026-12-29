"""Atomically write a private research result outside the source repository."""
import json
import os
import tempfile
from pathlib import Path

def atomic_private_json(filename,payload):
    p=Path(filename).expanduser().resolve()
    repo=Path(__file__).resolve().parents[1]
    if p==repo or repo in p.parents:raise ValueError('Private output must be outside the repository')
    p.parent.mkdir(parents=True,exist_ok=True,mode=0o700)
    fd,temp=tempfile.mkstemp(prefix='.aurum-research-',dir=p.parent)
    try:
        with os.fdopen(fd,'w',encoding='utf-8') as f:json.dump(payload,f,indent=2,allow_nan=False)
        os.chmod(temp,0o600);os.replace(temp,p)
    finally:
        if os.path.exists(temp):os.remove(temp)
