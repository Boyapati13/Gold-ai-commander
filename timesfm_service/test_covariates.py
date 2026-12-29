import unittest
from types import SimpleNamespace
import numpy as np
from run_backtest import backtest_interval

class CovariateTests(unittest.TestCase):
    def test_only_past_covariate_rows_reach_model(self):
        step=900000
        bars=[dict(start=i*step,end=(i+1)*step,open=4000+i,close=4000+i,contract=None) for i in range(84)]
        cov=np.asarray([np.arange(100,184),np.arange(84)],dtype=np.float32)
        cov[:,-4:]=np.nan
        class Model:
            def predict_batch(self,contexts,horizon,past_only_covariates,**kwargs):
                for x,c in zip(contexts,past_only_covariates):
                    assert c.shape==(2,64) and np.isfinite(c).all()
                    assert c[0,-1]==100+x[-1]-4000
                    median=float(x[-1])
                    yield SimpleNamespace(forecast=np.full(horizon,median),quantiles=np.tile(np.linspace(median-10,median+10,9),(horizon,1)))
        result=backtest_interval('15m',Model(),bars=bars,context=64,windows=5,version='3.0',covariates=cov)
        self.assertEqual(result['windows'],5)
        self.assertEqual(result['tradesTaken'],0)
if __name__=='__main__':unittest.main()
