// Local research bridge. Never returns executable orders.
import http from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { computeTechnicalConfluence } from '../signalEngine.js';
const token = process.env.GOLD_DESKTOP_TOKEN || '';
if (token.length < 32) throw new Error('Set GOLD_DESKTOP_TOKEN (32+ characters)');
const expected = Buffer.from('Bearer ' + token);
http.createServer(async (req,res) => {
  const reply = (status, data) => { res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'}); res.end(JSON.stringify(data)); };
  const actual = Buffer.from(req.headers.authorization || '');
  if(actual.length !== expected.length || !timingSafeEqual(actual,expected)) return reply(401,{error:'Unauthorized'});
  if(req.method !== 'POST' || req.url !== '/research') return reply(404,{error:'Not found'});
  try {
    let body = '';
    for await(const chunk of req) { body += chunk; if(body.length > 200000) { req.destroy(); return; } }
    const {instrument, minutes, candles} = JSON.parse(body);
    if(!/^(GC|MGC) \d{2}-\d{2}$/.test(instrument) || ![5,15,60].includes(minutes) || !Array.isArray(candles) || candles.length !== 200) return reply(400,{error:'Invalid contract or history'});
    if(!candles.every(c=>[c.open,c.high,c.low,c.close,c.volume].every(Number.isFinite) && c.low>0 && c.high>=Math.max(c.open,c.close,c.low) && c.low<=Math.min(c.open,c.close) && c.volume>=0)) return reply(400,{error:'Invalid OHLCV'});
    const result = computeTechnicalConfluence(candles, {5:'5M',15:'15M',60:'1H'}[minutes]);
    return reply(200,{mode:'research-only',executionAllowed:false,instrument,minutes,verdict:result.verdict,score:result.score,regime:result.regime,levels:result.levels});
  } catch { return reply(400,{error:'Invalid research request'}); }
}).listen(3011,'127.0.0.1',()=>console.log('Gold desktop research bridge listening on loopback:3011'));
