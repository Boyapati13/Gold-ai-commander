import copy
import unittest
from forecast_audit import update, summarize, MAX_RECORDS, SCHEMA
from forecast_policy import INTERVAL_CONFIG, POLICY_VERSION
from run_forecast import MODEL_ID, iso
from run_backtest import empirical_range

STEP = 900000
BASE = 1760000400000
COMMIT = 'a'*40
BARS = [dict(start=BASE+i*STEP,end=BASE+(i+1)*STEP,close=4000+i) for i in range(20)]

def forecast(index, median=4006):
    bar=BARS[index]
    return dict(asset='GC=F',marketSource='COMEX_PUBLIC',executionEligible=False,horizonMode='trading-bars',
                policyVersion=POLICY_VERSION,model=MODEL_ID,updatedAt=iso(bar['end']+1000),
                timeframes={'15m':dict(intervalKey='15m',lastCandleTime=iso(bar['end']),horizonBars=4,
                                        lastClose=bar['close'],targetPrice=median,targetQ10=3990,targetQ90=4020)})

def run(previous=None, index=2, bars=BARS, published=None, median=4006, no_forecast=False):
    return update(previous, None if no_forecast else forecast(index,median), COMMIT,
                  published or BARS[index]['end']+2000,
                  {'15m':bars,'1h':[],'4h':[]},BARS[-1]['end']+2000)

class AuditTests(unittest.TestCase):
    def test_pending_until_target_complete_and_immutable_first_prediction(self):
        first=run(bars=BARS[:4])
        self.assertEqual(first['timeframes']['15m']['pending'],1)
        self.assertEqual(first['timeframes']['15m']['maeUsd'],None)
        before=copy.deepcopy(first)
        result=run(first,median=4015)
        r=result['records']['15m'][0]
        self.assertEqual(first,before)
        self.assertEqual(r['q50'],4006)
        self.assertEqual(r['actual'],4006)
        self.assertEqual(r['targetTime'],iso(BARS[6]['end']))
        self.assertEqual(result['timeframes']['15m']['maeSkillVsLastClosePct'],100)
        self.assertEqual(result['timeframes']['15m']['coveragePct'],100)
        # Later revised market data never replace an already scored result.
        amended=copy.deepcopy(BARS);amended[6]['close']=4100
        self.assertEqual(run(result,bars=amended)['records']['15m'][0],r)
    def test_late_publication_and_missing_origin(self):
        result=run(published=BARS[3]['end'])
        self.assertEqual(result['records']['15m'][0]['reason'],'late-publication')
        self.assertEqual(result['timeframes']['15m']['scored'],0)
        self.assertEqual(run(bars=BARS[3:])['records']['15m'][0]['reason'],'origin-missing')
        revised=copy.deepcopy(BARS);revised[2]['close']+=1
        self.assertEqual(run(bars=revised)['records']['15m'][0]['reason'],'anchor-revised')
    def test_non_overlapping_selection(self):
        result=run()
        result=run(result,index=3)
        result=run(result,index=6)
        out=result['timeframes']['15m']
        self.assertEqual((out['resolved'],out['scored'],out['overlapping']),(3,2,1))
        self.assertFalse(result['executionEligible'])
    def test_reject_wrong_source_schema_and_future_publication(self):
        f=forecast(2);f['marketSource']='UNVERIFIED_PRIVATE'
        with self.assertRaises(ValueError):
            update(None,f,COMMIT,BARS[2]['end']+2000,{'15m':BARS},BARS[-1]['end'])
        malformed=run();malformed['schemaVersion']='other'
        with self.assertRaises(ValueError):run(malformed)
        with self.assertRaises(ValueError):run(published=BARS[2]['end'])
    def test_empirical_range_past_only(self):
        self.assertEqual(empirical_range([4000]*64,4),(4000,4000))
        lo,hi=empirical_range([4000+i for i in range(64)],4)
        self.assertGreater(lo,4063);self.assertGreaterEqual(hi,lo)

if __name__=='__main__':unittest.main()
