"""Cross-validation of the calibration: in-sample vs out-of-sample errors."""

import time

import numpy as np
import pytest

from montecarlo.calibrate import bs_prices, calibrate, fit_all, prepare
from montecarlo.heston import HestonParams, heston_prices
from validation.crossval import cross_validate, fold_ids, folds_for, verdict

S, T, R = 24512.35, 30 / 365, 0.065
STRIKES = np.arange(22500, 26600, 250, dtype=float)
CALLS = STRIKES >= S


def market_from(prices):
    quotes = [{"strike": float(k), "type": "call" if c else "put", "market": float(p)}
              for k, c, p in zip(STRIKES, CALLS, prices, strict=True) if p >= 0.5]
    return quotes, prepare(quotes, S, T, R)


def test_folds_are_dealt_across_the_smile():
    ids = fold_ids(12, 5)
    assert ids.tolist() == [0, 1, 2, 3, 4, 0, 1, 2, 3, 4, 0, 1]
    assert folds_for(17) == 5 and folds_for(4) == 4 and folds_for(3, k=10) == 3


@pytest.mark.parametrize("ins, oos, expected", [
    (1.0, 1.2, "generalises"), (0.05, 0.25, "generalises"),
    (1.0, 2.0, "mild overfit"), (0.1, 0.8, "mild overfit"),
    (1.0, 3.5, "overfits"), (0.1, 1.5, "overfits"),
])
def test_verdict_bands(ins, oos, expected):
    assert verdict(ins, oos) == expected


def test_refactored_calibration_matches_the_fitted_vectors():
    true = HestonParams(v0=0.16 ** 2, theta=0.16 ** 2, kappa=2.0, xi=0.8, rho=-0.75)
    quotes, m = market_from(heston_prices(S, STRIKES, T, R, 0.0, true, CALLS))
    xs = fit_all(m)
    fits = calibrate(quotes, S, T, R)["fits"]
    assert fits["heston"]["params"]["xi"] == pytest.approx(xs["heston"][1])
    assert fits["blackScholes"]["params"]["vol"] == pytest.approx(xs["blackScholes"][0])


def test_true_model_generalises_to_unseen_strikes():
    true = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=-0.6)
    _, m = market_from(heston_prices(S, STRIKES, T, R, 0.0, true, CALLS))
    cv = cross_validate(m)
    h = cv["models"]["heston"]
    assert cv["bestOutOfSample"] == "heston" and h["verdict"] == "generalises"
    assert h["outOfSampleVolPts"] < 0.05
    # A flat volatility cannot reproduce the smile, in or out of sample.
    assert cv["models"]["blackScholes"]["outOfSampleVolPts"] > 1.0
    assert len(h["heldOutErrorsVolPts"]) == cv["quotes"] == len(cv["strikes"])


def test_extra_parameters_fit_noise_in_sample_but_not_out_of_sample():
    # A flat-vol market with +-5% price noise: Heston and Merton bend to the noise and look
    # (slightly) better than Black-Scholes in sample, but none of that carries to unseen strikes.
    noisy = bs_prices(S, STRIKES, T, R, 0.0, 0.14, CALLS) * np.random.default_rng(1).uniform(0.95, 1.05, len(STRIKES))
    _, m = market_from(noisy)
    cv = cross_validate(m)
    models = cv["models"]
    assert models["heston"]["inSampleVolPts"] <= models["blackScholes"]["inSampleVolPts"]
    assert cv["bestOutOfSample"] == "blackScholes" and cv["preferred"] == "blackScholes"
    for name in ("heston", "jumps"):
        assert models[name]["outOfSampleVolPts"] > models[name]["inSampleVolPts"]


def test_cross_validation_is_quick():
    true = HestonParams(v0=0.02, theta=0.02, kappa=2.0, xi=0.6, rho=-0.6)
    _, m = market_from(heston_prices(S, STRIKES, T, R, 0.0, true, CALLS) * 1.01)
    started = time.perf_counter()
    cross_validate(m)
    assert time.perf_counter() - started < 10
