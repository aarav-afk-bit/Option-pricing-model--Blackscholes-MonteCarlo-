"""Risk-neutral density implied by the cross-validated smile."""

import numpy as np
import pytest

from montecarlo.calibrate import bs_prices, prepare
from montecarlo.heston import HestonParams, heston_prices
from validation.density import implied_density
from validation.smile import smile_degree_cv

S, T, R = 24512.35, 30 / 365, 0.065
STRIKES = np.arange(21500, 27600, 250, dtype=float)
CALLS = STRIKES >= S


def density_of(prices):
    quotes = [{"strike": float(k), "type": "call" if c else "put", "market": float(p)}
              for k, c, p in zip(STRIKES, CALLS, prices, strict=True) if p >= 0.5]
    m = prepare(quotes, S, T, R)
    return implied_density(m, smile_degree_cv(m)["chosenDegree"])


def test_a_flat_smile_gives_the_black_scholes_distribution():
    d = density_of(bs_prices(S, STRIKES, T, R, 0.0, 0.14, CALLS))
    assert d["degree"] == 0 and d["atmVol"] == pytest.approx(0.14, abs=1e-4)
    for tail in d["tails"]:
        assert tail["market"] == pytest.approx(tail["blackScholes"], rel=0.02)
    assert d["massInRange"] == pytest.approx(d["lognormalMassInRange"], abs=0.003)
    assert d["negativeDensityStrikes"] == []
    grid = d["grid"]
    assert max(g["density"] for g in grid) == pytest.approx(max(g["lognormal"] for g in grid), rel=0.01)


def test_a_negative_skew_fattens_the_downside_tail():
    true = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=-0.6)
    d = density_of(heston_prices(S, STRIKES, T, R, 0.0, true, CALLS))
    tails = {t["move"]: t for t in d["tails"]}
    assert tails[-0.10]["ratio"] > 2          # a 10% fall is priced several times likelier...
    assert tails[0.10]["ratio"] < 1           # ...and a 10% rally less likely than log-normal
    assert 0.95 < d["massInRange"] <= 1.001
