import unittest
from types import SimpleNamespace
import numpy as np
from point_in_time import align_evidence,complete_window
from run_backtest import backtest_interval

BASE=1760000000000
STEP=900000
def make_bars(n):return [dict(start=BASE+i*STEP,end=BASE+(i+1)*STEP,open=4000+i,close=4000+i,contract='GCG7') for i in range(n)]
def record(t,value=99,unit='series:dxy',observed=None):
    return {'capturedAt':t,'features':{'usd_index':{'value':value,'observedAt':t if observed is None else observed,'unit':unit}}}
class PointInTimeTests(unittest.TestCase):
    def test_asof_no_lookahead_and_age(self):
        bars=make_bars(3);end=bars[0]['end']
        names,rows,known=align_evidence(bars,[record(end-60000,99),record(end+1000,101)],['usd_index'])
        self.assertEqual(names,['usd_index','usd_index_age_min'])
        self.assertEqual(rows[0],[99,1]);self.assertEqual(rows[1][0],101);self.assertLessEqual(known[0],end)
        self.assertEqual(align_evidence(bars,[record(end+1000)],['usd_index'])[1][0],None)
    def test_missing_and_identity_change_rejected(self):
        bars=make_bars(2);end=bars[0]['end']
        self.assertIsNone(align_evidence(bars,[record(end-46*60000)],['usd_index'])[1][0])
        self.assertIsNone(align_evidence(bars,[record(end-60000,observed=end+100)],['usd_index'])[1][0])
        with self.assertRaises(ValueError):align_evidence(bars,[record(end,unit='a'),record(end+STEP,unit='b')],['usd_index'])
        with self.assertRaises(ValueError):complete_window(bars,[],64,4,5,['usd_index'])
    def test_identical_window_and_no_future_values_reach_3p0_model(self):
        bars=make_bars(84)
        records=[record(b['end']-1000,100+i) for i,b in enumerate(bars[:-4])]
        selected,names,cov,meta=complete_window(bars,records,64,4,5,['usd_index'])
        self.assertEqual(len(selected),84)
        self.assertTrue(np.isnan(cov[:,-4:]).all())
        class Model:
            def predict_batch(self,contexts,horizon,past_only_covariates,**kwargs):
                for x,c in zip(contexts,past_only_covariates):
                    assert c.shape==(2,64) and np.isfinite(c).all()
                    assert c[0,-1]==100+x[-1]-4000
                    median=float(x[-1])
                    yield SimpleNamespace(forecast=np.full(horizon,median),quantiles=np.tile(np.linspace(median-10,median+10,9),(horizon,1)))
        result=backtest_interval('15m',Model(),bars=selected,context=64,windows=5,version='3.0',covariates=cov)
        self.assertEqual(result['windows'],5);self.assertEqual(result['tradesTaken'],0)
        self.assertEqual(meta['eligibleInputBars'],80)
if __name__=='__main__':unittest.main()
