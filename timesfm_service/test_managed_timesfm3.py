import unittest
from managed_timesfm3 import build_sql,validate_result
class ManagedTests(unittest.TestCase):
    def test_past_only_parameterized_sql(self):
        q=build_sql(['usd_index','usd_index_age_min','us10y_yield'])
        self.assertIn("model => 'TimesFM 3.0'",q)
        self.assertIn('past_covariate_cols',q);self.assertNotIn('future_covariate_cols',q)
        self.assertIn('@observations',q)
        with self.assertRaises(ValueError):build_sql(['gold); SELECT secret'])
    def test_distinct_managed_interval_output(self):
        rows=[dict(step=1,lower=3990.,point_estimate=4000.,upper=4010.,ai_forecast_status='')]
        self.assertEqual(validate_result(rows,1)[0]['pointEstimate'],4000)
        with self.assertRaises(ValueError):validate_result(rows,2)
        with self.assertRaises(ValueError):validate_result([{**rows[0],'lower':4100}],1)
if __name__=='__main__':unittest.main()
