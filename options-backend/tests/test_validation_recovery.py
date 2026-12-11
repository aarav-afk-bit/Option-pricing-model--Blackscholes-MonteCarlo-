"""Parameter-recovery self-test."""

import numpy as np

from montecarlo.calibrate import bs_prices, fit_all, prepare
from montecarlo.heston import HestonParams, heston_prices
from validation.recovery import parameter_recovery

S, T, R = 24512.35, 30 / 365, 0.065
STRIKES = np.arange(22500, 26600, 250, dtype=float)
CALLS = STRIKES >= S


def market(prices):
    quotes = [{"strike": float(k), "type": "call" if c else "put", "market": float(p)}
              for k, c, p in zip(STRIKES, CALLS, prices, strict=True) if p >= 0.5]
    return prepare(quotes, S, T, R)


def test_heston_parameters_come_back_from_a_skewed_chain():
    true = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=-0.6)
    m = market(heston_prices(S, STRIKES, T, R, 0.0, true, CALLS))
    result = parameter_recovery(m, fit_all(m), trials=4)
    h = result["heston"]
    assert h["recovered"] and h["trials"] == 4 and h["noiseVolPts"] == 0.1
    assert h["params"]["rho"]["low"] <= h["params"]["rho"]["truth"] <= h["params"]["rho"]["high"]


def test_jump_parameters_do_not_come_back_from_a_flat_chain():
    noise = np.random.default_rng(1).uniform(0.97, 1.03, len(STRIKES))
    m = market(bs_prices(S, STRIKES, T, R, 0.0, 0.14, CALLS) * noise)
    result = parameter_recovery(m, fit_all(m), trials=4)
    assert not result["jumps"]["recovered"]
    assert any(p["worstMissShare"] > 0.1 for p in result["jumps"]["params"].values())
