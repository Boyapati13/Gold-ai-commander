import unittest
from comex_history import parse_comex_history

class ComexHistoryTests(unittest.TestCase):
    def make(self, times, market_time, symbol="GC=F"):
        return {"chart":{"result":[{"meta":{"symbol":symbol,"regularMarketTime":market_time},"timestamp":times,"indicators":{"quote":[{"open":[100]*len(times),"high":[102]*len(times),"low":[98]*len(times),"close":[101]*len(times)}]}}]}}
    def test_completed_and_no_snapshot(self):
        p=self.make([0,900,1800,2700,2800],2800)
        self.assertEqual(parse_comex_history(p,"15m",4000),([101,101],[1800000,2700000]))
    def test_short_session_bucket(self):
        p=self.make([3600,7200,10800,14400],15500)
        self.assertEqual(parse_comex_history(p,"4h",18000),([101],[14400000]))
    def test_reject_proxy_or_missing_timestamp(self):
        with self.assertRaises(ValueError):
            parse_comex_history(self.make([900],1800,"PAXGUSDT"),"15m",2000)
        with self.assertRaises(ValueError):
            parse_comex_history(self.make([900],None),"15m",2000)
    def test_invalid_prices_excluded(self):
        p=self.make([900,1800,2700],3600)
        p["chart"]["result"][0]["indicators"]["quote"][0]["close"][1]=None
        self.assertEqual(parse_comex_history(p,"15m",4000),([101,101],[1800000,3600000]))

if __name__=="__main__":
    unittest.main()
