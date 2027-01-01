import {daytime} from './daytime.mjs';
import {start} from './controller.mjs';
import {join} from 'node:path';
import {spawn} from 'node:child_process';
import fs from 'node:fs/promises';
const dir=join(process.env.LOCALAPPDATA,'AurumGoldDesk','ninjatrader');
let busy=false,last=0;
async function predict(){
 if(busy||!daytime(Date.now()).inSession)return;
 const t=Math.floor(Date.now()/300000)*300000;
 if(t===last||Date.now()-t>180000)return;
 busy=true;
 const proc=spawn(join(process.env.USERPROFILE,'.venv','Scripts','python.exe'),['forecast.py'],{windowsHide:true,timeout:205000});
 let result='';
 proc.stdout.on('data',x=>result+=x);proc.stderr.resume();
 proc.on('error',()=>{busy=false});
 proc.on('close',code=>{
  busy=false;
  if(result.includes('mgc')&&result.includes('mnq'))last=t;
  fs.writeFile(join(dir,'dual-forecast.txt'),new Date().toISOString()+' '+(result.trim()||'Deferred '+code)).catch(()=>{});
 });
}
await start(dir,process.argv[2]==='--sim101');
setInterval(predict,45000);setTimeout(predict,5000);
