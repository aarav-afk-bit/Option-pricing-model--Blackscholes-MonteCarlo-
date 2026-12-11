"""Replaying an earlier calibration on today's quotes."""

import numpy as np
import pytest

from montecarlo.calibrate import fit_all, prepare
from montecarlo.heston import HestonParams, heston_prices
from validation.replay import parse_vector, replay

S, T, R = 24512.35, 30 / 365, 0.065
STRIKES = np.arange(22500, 26600, 250, dtype=float)
CALLS = STRIKES >= S


def market(rho):
    true = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=rho)
    prices = heston_prices(S, STRIKES, T, R, 0.0, true, CALLS)
    quotes = [{"strike": float(k), "type": "call" if c else "put", "market": float(p)}
              for k, c, p in zip(STRIKES, CALLS, prices, strict=True) if p >= 0.5]
    return prepare(quotes, S, T, R)


@pytest.mark.parametrize("text, name, ok", [
    ("0.15,0.6,-0.6", "heston", True), ("0.15", "blackScholes", True), ("0.1,3,-0.05,0.08", "jumps", True),
    ("0.15,0.6", "heston", False), ("a,b,c", "heston", False), ("", "heston", False), ("-0.1", "blackScholes", False),
    ("nan,0.6,-0.6", "heston", False),
])
def test_parse_vector(text, name, ok):
    assert (parse_vector(text, name) is not None) == ok


def test_unchanged_market_replays_perfectly_and_a_shifted_one_does_not():
    yesterday = market(-0.6)
    xs_old = fit_all(yesterday)
    same = replay(yesterday, xs_old, {"heston": xs_old["heston"]})
    assert same["models"]["heston"]["penaltyVolPts"] == pytest.approx(0, abs=1e-6)

    today = market(-0.3)                       # the skew flattened overnight
    result = replay(today, fit_all(today), {"heston": xs_old["heston"], "blackScholes": xs_old["blackScholes"]})
    h = result["models"]["heston"]
    assert h["penaltyVolPts"] > 0.1 and h["drift"]["rho"] == pytest.approx(0.3, abs=0.05)
    assert h["previous"]["rho"] == pytest.approx(-0.6, abs=0.02)
    assert set(result["models"]) == {"heston", "blackScholes"}


def test_nothing_to_replay():
    m = market(-0.6)
    assert replay(m, fit_all(m), {}) is None
