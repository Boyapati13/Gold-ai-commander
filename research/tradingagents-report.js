import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const repo=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
export function validateTradingAgentsReport(r,now=Date.now()){
  const timestamp=typeof r?.createdAt==='string'?Date.parse(r.createdAt):NaN;
  if(r?.schemaVersion!=='tradingagents-gold-v1'||r.source!=='TRADINGAGENTS'||r.executionEligible!==false||!Number.isFinite(timestamp)||timestamp>now||now-timestamp>2*3600000||typeof r.report!=='string'||!r.report.trim()||r.report.length>12000)return null;
  return {source:'TRADINGAGENTS',createdAt:r.createdAt,executionEligible:false,report:r.report};
}
export async function readTradingAgentsReport(filename,now=Date.now()){
  if(!filename||!path.isAbsolute(filename))return null;
  try{
    const real=await fs.realpath(filename);
    if(real===repo||real.startsWith(repo+path.sep))return null;
    const fd=await fs.open(real,constants.O_RDONLY|constants.O_NOFOLLOW);
    try{
      const meta=await fd.stat();
      if(!meta.isFile()||(meta.mode&0o077)!==0||meta.size>50000)return null;
      return validateTradingAgentsReport(JSON.parse(await fd.readFile('utf8')),now);
    }finally{await fd.close();}
  }catch{return null;}
}
