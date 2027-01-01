import sys,json,time,math,threading,os
from pathlib import Path
lab=Path.home()/'Gold-AI-Commander/Lab'
sys.path.insert(0,str(lab))
import portfolio_ai as p
import session_loader as mapped,ctypes,subprocess
contracts={'mgc':'MGC 02-27','mnq':'MNQ 03-27'}
def get(k):
 base='sim101.'+k+'.'
 sid,stamp,pos=p.shared(base+'pulse').strip().split('|')
 h=json.loads(p.shared(base+'context'))
 now=time.time()*1000
 if not (0<=now-int(stamp)<5500 and pos=='Flat' and sid==h['id'] and h['contract']==contracts[k] and p.shared(base+'quote').split('|')[:2]==[sid,contracts[k]]):raise ValueError()
 a=h['rows'][-120:]
 if len(a)!=120 or not 0<=now-a[-1][0]<300000 or any(r[0]%300000 or not math.isfinite(r[4]) or r[4]<=0 for r in a) or any(b[0]<=r[0] for r,b in zip(a,a[1:])) or h.get('continuous') is not True:raise ValueError()
 return sid,a[-1][0],[r[4] for r in a]
def guard():
 last_trim=0
 while True:
  free,commit=p.memory()
  if free<445 or commit<1150:
   print('Deferred at memory guard',free,commit,flush=True)
   os._exit(22)
  if free<760 and time.monotonic()-last_trim>4:
   last_trim=time.monotonic()
   ctypes.windll.psapi.EmptyWorkingSet(ctypes.c_void_p(-1))
  for k in contracts:
   try:
    _,ts,pos=p.shared('sim101.'+k+'.pulse').strip().split('|')
    if time.time()*1000-int(ts)<6000 and pos!='Flat':os._exit(22)
   except (ValueError,OSError):pass
  time.sleep(.2)
def once():
 work={}
 for k in contracts:
  try:
   sid,t,x=get(k)
   try:
    cached=json.loads(p.shared('sim101.'+k+'.ai'))
    if cached.get('source')=='TimesFM 3.0 + live TradingAgents ChatGPT' and cached['id']==sid and cached['bar']==t and cached['contract']==contracts[k] and cached['context']==x:continue
   except (ValueError,OSError,KeyError):pass
   work[k]=(sid,t,x)
  except (ValueError,OSError,KeyError,IndexError):continue
 if not work:return 'No new usable context'
 free,commit=p.memory()
 if free<800 or commit<2100:return 'Memory deferred'
 # Only derived changes leave this machine. Never send order or account information.
 changes={contracts[k]:{str(i*5)+'m':round(100*(x[-1]/x[-1-i]-1),4) for i in [1,4,20]} for k,(_,_,x) in work.items()}
 model=Path.home()/'TauricAI/.venv/Scripts/python.exe'
 try:
  result=subprocess.run([str(model),str(Path(__file__).with_name('live_review.py'))],input=json.dumps(changes,allow_nan=False),text=True,capture_output=True,timeout=65,creationflags=subprocess.CREATE_NO_WINDOW)
  if result.returncode:return 'Live TradingAgents unavailable'
  votes=json.loads(result.stdout.strip().splitlines()[-1])
  if votes.keys()!=changes.keys() or not set(votes.values())<={'UP','DOWN','MIXED'}:return 'Invalid review'
 except (ValueError,OSError,IndexError,subprocess.TimeoutExpired):return 'Live review deferred'
 reviewed=int(time.time()*1000)
 if any(reviewed-t>=260000 for _,t,_ in work.values()):return 'Expired review'
 if p.memory()[0]<800 or p.memory()[1]<1800:return 'Memory deferred after review'
 mapped.guard=guard
 predict=mapped.load()
 done=[]
 results=list(predict.batch([x for _,_,x in work.values()]))
 for (k,(sid,t,x)),forecast in zip(work.items(),results,strict=True):
  try:
   if get(k)!=(sid,t,x):continue
   y=forecast[-1]
   time.sleep(max(0,min(31,t/1000+31-time.time())))
   if get(k)!=(sid,t,x):continue
  except (ValueError,OSError,KeyError,IndexError):continue
  out=dict(contract=contracts[k],id=sid,bar=t,context=x,forecast=y,vote=votes[contracts[k]],reviewed=reviewed,generated=int(time.time()*1000),source='TimesFM 3.0 + live TradingAgents ChatGPT')
  p.write(str(p.feed/('sim101.'+k+'.ai')),json.dumps(out,allow_nan=False))
  done.append(k)
 return done
if __name__=='__main__':print(once())
