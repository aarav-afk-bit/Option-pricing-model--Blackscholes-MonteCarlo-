"""Residual diagnostics: systematic misses reveal underfitting."""

import numpy as np
import pytest

from montecarlo.calibrate import fit_all, prepare
from montecarlo.heston import HestonParams, heston_prices
from validation.residuals import residual_diagnostics, runs_test

S, T, R = 24512.35, 30 / 365, 0.065
STRIKES = np.arange(22500, 26600, 250, dtype=float)
CALLS = STRIKES >= S


def test_runs_test_counts_sign_changes():
    runs, expected, z, p = runs_test(np.array([1, 1, 1, 1, 1, -1, -1, -1, -1, -1.0]))
    assert runs == 2 and expected == pytest.approx(6) and p < 0.01
    runs, _, _, p = runs_test(np.array([1, -1, 1, -1, 1, -1, 1, -1, 1, -1.0]))
    assert runs == 10 and p > 0.9
    assert runs_test(np.ones(8))[3] == 0.0          # all on one side


def test_black_scholes_misses_a_smile_systematically_heston_does_not():
    true = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=-0.6)
    noise = np.random.default_rng(3).uniform(0.97, 1.03, len(STRIKES))
    prices = heston_prices(S, STRIKES, T, R, 0.0, true, CALLS) * noise
    quotes = [{"strike": float(k), "type": "call" if c else "put", "market": float(p)}
              for k, c, p in zip(STRIKES, CALLS, prices, strict=True) if p >= 0.5]
    m = prepare(quotes, S, T, R)
    diag = residual_diagnostics(m, fit_all(m))
    bs = diag["blackScholes"]
    assert bs["pattern"] == "systematic" and bs["runs"] < bs["expectedRuns"]
    assert bs["downsideMeanVolPts"] < 0          # a flat vol is too low for the expensive downside puts
    assert diag["heston"]["pattern"] == "random"
    assert len(bs["worst"]) == 3
