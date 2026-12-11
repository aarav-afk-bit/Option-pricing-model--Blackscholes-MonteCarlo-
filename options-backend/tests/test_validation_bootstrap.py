"""Bootstrap parameter stability: identified parameters stay put, unidentified ones wander."""

import numpy as np

from montecarlo.calibrate import bs_prices, fit_all, prepare
from montecarlo.heston import HestonParams, heston_prices
from validation.bootstrap import stability, status

S, T, R = 24512.35, 30 / 365, 0.065
STRIKES = np.arange(22500, 26600, 250, dtype=float)
CALLS = STRIKES >= S


def market(prices):
    quotes = [{"strike": float(k), "type": "call" if c else "put", "market": float(p)}
              for k, c, p in zip(STRIKES, CALLS, prices, strict=True) if p >= 0.5]
    return prepare(quotes, S, T, R)


def test_status_bands():
    assert status(0.05, False) == "stable"
    assert status(0.2, False) == "loose"
    assert status(0.6, False) == "unidentified"
    assert status(0.01, True) == "at limit"


def test_a_heston_smile_pins_down_heston():
    true = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=-0.6)
    noise = np.random.default_rng(2).uniform(0.98, 1.02, len(STRIKES))
    m = market(heston_prices(S, STRIKES, T, R, 0.0, true, CALLS) * noise)
    result, draws = stability(m, fit_all(m), samples=12)
    h = result["models"]["heston"]
    assert result["samples"] == 12 and draws["heston"].shape == (12, 3)
    assert h["status"] == "stable"
    assert h["params"]["rho"]["low"] < -0.55 < h["params"]["rho"]["high"] + 0.05


def test_jump_parameters_are_not_identified_by_a_flat_market():
    noise = np.random.default_rng(1).uniform(0.95, 1.05, len(STRIKES))
    m = market(bs_prices(S, STRIKES, T, R, 0.0, 0.14, CALLS) * noise)
    result, _ = stability(m, fit_all(m), samples=12)
    models = result["models"]
    assert models["blackScholes"]["status"] == "stable"
    assert models["jumps"]["status"] in ("unidentified", "at limit")
    # No smile to fit: Heston's vol of vol collapses onto its lower limit.
    assert models["heston"]["params"]["xi"]["atBound"]
