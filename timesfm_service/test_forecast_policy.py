import unittest
import numpy as np
from forecast_policy import quantiles,assess,INTERVAL_CONFIG
from run_forecast import build_forecast_entry
from run_backtest import backtest_interval
from tauric_history import parse_history
from compare_models import load_past_covariates
import tempfile
from pathlib import Path

class ModelFixture:
    def forecast(self,horizon,inputs):
        p=[];q=[]
        for item in inputs:
            median=float(item[-1])*1.01
            p.append(np.full(horizon,median));q.append(np.repeat([[median,median-4,median-3,median-2,median-1,median,median+1,median+2,median+3,median+4]],horizon,axis=0))
        return np.asarray(p),np.asarray(q)

class ForecastTests(unittest.TestCase):
    def test_exact_quantile_layouts(self):
        q=np.array([[100,96,97,98,99,100,101,102,103,104]])
        self.assertEqual(quantiles([100],q,1,'2.5')[2][0],100)
        q3=np.array([[96,97,98,99,100,101,102,103,104]])
        self.assertEqual(quantiles([100],q3,1,'3.0')[2][0],100)
        with self.assertRaises(ValueError):quantiles([100],q3,1,'2.5')
        with self.assertRaises(ValueError):quantiles([100],[[100,110,97,98,99,100,101,102,103,104]],1)
    def test_wide_uncertainty_neutral_and_metadata(self):
        xs=[4000.]*64
        self.assertEqual(assess(xs,3900,4006,4100,4)['bias'],'NEUTRAL')
        self.assertEqual(assess(xs,4005,4040,4050,4)['bias'],'BULLISH')
        p,q=ModelFixture().forecast(4,[xs]);f=build_forecast_entry('15m',xs,list(range(900000,65*900000,900000)),p[0],q[0]);self.assertEqual(f['horizonBars'],INTERVAL_CONFIG['15m']['horizon']);self.assertIsNone(f['targetTime']);self.assertEqual(f['contextBars'],64)
    def test_walk_forward_uses_prior_context_next_open_and_same_horizon(self):
        bars=[dict(start=i*900000,end=(i+1)*900000,open=4000+i+10,close=4000+i,contract=None) for i in range(84)]
        m=ModelFixture();original=m.forecast;seen=[]
        def checks(horizon,inputs):
            self.assertEqual(horizon,4)
            seen.extend([float(x[-1]) for x in inputs]);return original(horizon,inputs)
        m.forecast=checks
        r=backtest_interval('15m',m,bars=bars,context=64,windows=5)
        self.assertEqual(seen,[4063.,4067.,4071.,4075.,4079.]);self.assertEqual(r['windowsDetail'][0]['entryPrice'],4074);self.assertEqual(r['windowsDetail'][0]['actualExit'],4067);self.assertEqual(r['horizonBars'],4);self.assertEqual(r['windows'],5);self.assertGreater(r['maeUsd'],r['naiveMaeUsd']);self.assertEqual(r['validationStatus'],'RESEARCH_ONLY');self.assertEqual(sum(r['gateDiagnostics'].values()),r['windows']);self.assertEqual(r['gateDiagnostics']['qualified'],r['tradesTaken']);self.assertGreaterEqual(r['rangeBaseline']['meanIntervalScore'],0)
    def test_private_provider_rejects_wrong_symbol_or_unfinalized_bars(self):
        p={'instrument':{'key':'future:XCEC:GC/continuous','name':'Gold','currency':'USD','price_scale':1},'interval':'15m','price_basis':'unadjusted','data':[{'started_at':'2026-12-28T15:15:00Z','status':'settled','contract':'GCG7','open':4000,'high':4010,'low':3990,'close':4005},{'started_at':'2026-12-28T15:30:00Z','status':'unsettled','contract':'GCG7','open':4000,'high':4010,'low':3990,'close':4005}]}
        key,bars=parse_history(p,'15m',1798472400000);self.assertEqual(len(bars),1);self.assertEqual(key,'future:XCEC:GC/continuous');p['instrument']['key']='future:XCEC:SI/continuous'
        with self.assertRaises(ValueError):parse_history(p,'15m',1798472400000)
    def test_point_in_time_covariates(self):
        with tempfile.TemporaryDirectory() as d:
            p=Path(d)/'features.csv';p.write_text('end_ms,available_ms,dxy\n1000,999,100\n2000,1999,101\n');names,values=load_past_covariates(p,[{'end':1000},{'end':2000}]);self.assertEqual(names,['dxy']);self.assertEqual(values.shape,(1,2));p.write_text('end_ms,available_ms,dxy\n1000,1001,100\n');
            with self.assertRaises(ValueError):load_past_covariates(p,[{'end':1000}])

if __name__=='__main__':unittest.main()
