import test from 'node:test';
import assert from 'node:assert/strict';
import { collectNewsNotices, collectCalendarNotices, collectResearchWatch, mergeNotices } from '../utils/screenNotifications.js';
const now=Date.parse('2026-12-28T15:40:00Z'), t=m=>new Date(now+m*60000).toISOString();
const headline=(id,minutes,impact='HIGH',extra={})=>({id,title:'Headline '+id,source:'Verified fixture publisher',url:'https://example.com/'+id,publishedAt:t(minutes),impact,...extra});
const news=alerts=>({updatedAt:t(-1),sourcesUsed:['Fixture'],alerts});
const cal=events=>({updatedAt:t(-2),sources:[{source:'BLS',ok:true},{source:'Fed',ok:false}],events});
const event=(id,mins,source='BLS')=>({id,title:'Scheduled '+id,category:'CPI',time:t(mins),source,url:'https://www.bls.gov/'});
test('news notifications include fresh high impact on first load, exclude stale, future, malformed or unsafe headlines',()=>{
 const rows=collectNewsNotices(news([headline('a',-3),headline('b',-16),headline('c',1),headline('d',-1,'LOW'),headline('e',-1,'HIGH',{url:'javascript:alert(1)'}),headline('f',0)]),now);
 assert.equal(rows.length,2);assert.equal(rows[0].kind,'news');assert.equal(rows[0].read,false);assert.match(rows[0].message,/not a trade signal/);
 assert.equal(collectNewsNotices({...news([headline('a',-2)]),updatedAt:t(-6)},now).length,0);
 assert.equal(collectNewsNotices({...news([headline('a',-2)]),sourcesUsed:[]},now).length,0);
});
test('calendar notifies at 15m and scheduled time only for successful sources; never claims actual release',()=>{
 const soon=collectCalendarNotices(cal([event('cpi',15),event('far',16),event('bad',1,'Fed'),event('old',-6)]),now);
 assert.equal(soon.length,1);assert.match(soon[0].message,/Malta/);assert.match(soon[0].message,/within 15 minutes/);
 const due=collectCalendarNotices(cal([event('cpi',0)]),now);
 assert.equal(due.length,1);assert.match(due[0].message,/actual figures are not verified/);assert.notEqual(soon[0].id,due[0].id);
 assert.equal(collectCalendarNotices({...cal([event('cpi',1)]),updatedAt:t(-31)},now).length,0);
});
test('watch only from recent, strong delayed research changes; no confirmed trade or price target',()=>{
 const sig={asset:'GC=F',sourceType:'COMEX_PUBLIC',marketStatus:{executionEligible:false,isSpotOpen:true,isMacroStale:false},updatedAt:t(0),quoteObservedAt:t(-10),candleCloseAt:t(-20),verdict:'STRONG BUY',score:60};
 const scan={updatedAt:t(0),assets:[{asset:'GC=F',timeframes:[{intervalKey:'15m',signal:sig}]}]};
 const first=collectResearchWatch(scan,'NONE',now);
 assert.equal(first.notices[0].kind,'research');assert.match(first.notices[0].message,/no confirmed entry/);
 assert.equal(collectResearchWatch(scan,first.state,now).notices.length,0);
 sig.quoteObservedAt=t(-31);assert.equal(collectResearchWatch(scan,'NONE',now).notices.length,0);
 sig.quoteObservedAt=t(-10);sig.marketStatus.isSpotOpen=false;assert.equal(collectResearchWatch(scan,'NONE',now).notices.length,0);
});
test('inbox deduplicates same batch, reload and repeat, preserves read state',()=>{
 const entry=collectNewsNotices(news([headline('a',-2)]),now)[0];
 const first=mergeNotices([], [entry,entry],now);
 assert.equal(first.added.length,1);
 first.items[0].read=true;
 const second=mergeNotices(first.items,[entry],now+1000,first.seen);
 assert.equal(second.added.length,0);assert.equal(second.items[0].read,true);
 assert.equal(mergeNotices([], [entry],now+2000,first.seen).added.length,0);
});
