"""Smile polynomial degree by leave-one-out cross-validation."""

import numpy as np
import pytest

from montecarlo.calibrate import bs_prices, prepare
from montecarlo.heston import HestonParams, heston_prices
from validation.smile import loo_fit, smile_degree_cv

S, T, R = 24512.35, 30 / 365, 0.065
STRIKES = np.arange(22500, 26600, 250, dtype=float)
CALLS = STRIKES >= S


def market(prices):
    quotes = [{"strike": float(k), "type": "call" if c else "put", "market": float(p)}
              for k, c, p in zip(STRIKES, CALLS, prices, strict=True) if p >= 0.5]
    return prepare(quotes, S, T, R)


def test_closed_form_leave_one_out_matches_brute_force():
    rng = np.random.default_rng(0)
    x = np.linspace(-2, 2, 12)
    y = 1 + 0.5 * x + 0.3 * x ** 2 + rng.normal(0, 0.1, 12)
    _, _, loo = loo_fit(x, y, 2)
    brute = []
    for i in range(12):
        keep = np.arange(12) != i
        coef = np.polyfit(x[keep], y[keep], 2)
        brute.append(y[i] - np.polyval(coef, x[i]))
    assert loo == pytest.approx(np.array(brute), abs=1e-9)


def test_training_error_falls_but_unseen_error_rises_on_noise():
    noise = np.random.default_rng(1).uniform(0.95, 1.05, len(STRIKES))
    result = smile_degree_cv(market(bs_prices(S, STRIKES, T, R, 0.0, 0.14, CALLS) * noise))
    rows = result["degrees"]
    train = [r["trainVolPts"] for r in rows]
    loo = [r["looVolPts"] for r in rows]
    assert train == sorted(train, reverse=True)          # more wiggle always fits closer...
    assert loo[-1] > loo[0]                              # ...but predicts left-out quotes worse
    assert result["chosenDegree"] == 0                   # a flat smile, correctly
    assert result["flexibleDegree"] == rows[-1]["degree"] and len(result["flexibleCurve"]) == 60


def test_a_real_skew_needs_a_curved_smile():
    true = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=-0.6)
    noise = np.random.default_rng(2).uniform(0.98, 1.02, len(STRIKES))
    result = smile_degree_cv(market(heston_prices(S, STRIKES, T, R, 0.0, true, CALLS) * noise))
    assert 2 <= result["chosenDegree"] <= result["bestDegree"]
    curve = result["curve"]
    assert len(curve) == 60 and curve[0]["strike"] == STRIKES.min()
    assert curve[0]["iv"] > curve[len(curve) // 2]["iv"]   # downside skew: puts carry more vol
