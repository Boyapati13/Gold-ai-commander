"""Shared, experimental forecast policy. No trade approval or execution."""
from __future__ import annotations
import math
import numpy as np

INTERVAL_CONFIG = {
    '15m': {'label': '15m', 'context_bars': 512, 'horizon': 4, 'step_seconds': 900},
    '1h': {'label': '1H', 'context_bars': 512, 'horizon': 6, 'step_seconds': 3600},
    '4h': {'label': '4H', 'context_bars': 512, 'horizon': 6, 'step_seconds': 14400},
}
FEE_PCT = 0.08
POLICY_VERSION = 'volatility-band-v1'

def quantiles(point, quantile, horizon, version='2.5'):
    """Normalize the two distinct Google checkpoint output schemas explicitly."""
    p = np.asarray(point, dtype=float)
    q = np.asarray(quantile, dtype=float)
    expected = 10 if version == '2.5' else 9 if version == '3.0' else -1
    if p.shape != (horizon,) or q.shape != (horizon, expected):
        raise ValueError('Unexpected forecast shape')
    low, med, high = (q[:,1],q[:,5],q[:,9]) if version == '2.5' else (q[:,0],q[:,4],q[:,8])
    if not np.all(np.isfinite(p)) or not np.all(np.isfinite(q)) or np.any(p<=0) or np.any(q<=0) or np.any(low>med) or np.any(med>high):
        raise ValueError('Invalid prediction values or crossed quantiles')
    return p,low,med,high

def assess(closes, low, median, high, horizon, fee_pct=FEE_PCT):
    """Volatility-scaled *candidate* bias with a conservative uncertainty veto.

    Parameters are a fixed, unvalidated research hypothesis, not optimized on test data.
    """
    series=np.asarray(closes,dtype=float)
    if len(series)<32 or not np.all(np.isfinite(series)) or np.any(series<=0) or not all(math.isfinite(x) and x>0 for x in (low,median,high)) or not low<=median<=high or horizon<1 or not math.isfinite(fee_pct) or fee_pct<0:
        raise ValueError('Invalid context or forecast')
    anchor=float(series[-1]);returns=np.diff(np.log(series[-97:]));vol=float(np.std(returns,ddof=1))*100*math.sqrt(horizon)
    move=100*(median/anchor-1);width=100*(high-low)/anchor
    threshold=max(fee_pct,0.35*vol,0.10)
    # Width is not a calibrated probability. Require the projected move to be meaningful relative to dispersion.
    bias='NEUTRAL' if abs(move)<threshold or abs(move)<0.25*width else ('BULLISH' if move>0 else 'BEARISH')
    return {'bias':bias,'thresholdPct':threshold,'expectedMovePct':move,'bandWidthPct':width,'volatilityPct':vol}

def interval_score(actual, low, high, alpha=.2):
    return high-low + (2/alpha)*(max(low-actual,0)+max(actual-high,0))
