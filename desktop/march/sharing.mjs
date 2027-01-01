import {setTimeout as pause} from 'node:timers/promises';
export async function retrySharing(fn){
 for(let attempt=0;;attempt++){
  try{return await fn()}
  catch(e){
   if(attempt>=3||!['EPERM','EBUSY','EACCES','ENOENT'].includes(e.code))throw e;
   await pause(5*(attempt+1));
  }
 }
}
