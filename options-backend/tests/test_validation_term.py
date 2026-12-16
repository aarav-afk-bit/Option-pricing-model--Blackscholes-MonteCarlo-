"""Cross-expiry check: parameters fitted to one expiry, tested on the next."""

import numpy as np

from montecarlo.calibrate import fit_all, prepare
from montecarlo.heston import HestonParams, heston_prices
from validation.term import cross_expiry

S, R = 24512.35, 0.065
STRIKES = np.arange(22000, 27100, 250, dtype=float)
CALLS = STRIKES >= S
TRUE = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=-0.6)


def market(T):
    prices = heston_prices(S, STRIKES, T, R, 0.0, TRUE, CALLS)
    quotes = [{"strike": float(k), "type": "call" if c else "put", "market": float(p)}
              for k, c, p in zip(STRIKES, CALLS, prices, strict=True) if p >= 0.5]
    return prepare(quotes, S, T, R)


def test_a_heston_market_carries_over_to_the_next_expiry():
    near, far = market(25 / 365), market(60 / 365)
    result = cross_expiry(fit_all(near), far)
    h, bs = result["models"]["heston"], result["models"]["blackScholes"]
    assert result["bestTransfer"] == "heston" and result["quotes"] == len(far)
    assert h["transferVolPts"] < 0.1 and h["penaltyVolPts"] < 0.1
    # A flat vol fitted to the near smile is wrong for the far one in level and shape.
    assert bs["transferVolPts"] > bs["refitVolPts"] > 0.5
