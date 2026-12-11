"""Model errors against the bid-ask noise floor."""

import numpy as np
import pytest

from montecarlo.calibrate import bs_prices, fit_all, prepare, select_quotes
from montecarlo.heston import HestonParams, heston_prices
from validation.crossval import cross_validate
from validation.noise import noise_floor, reading

S, T, R = 24512.35, 30 / 365, 0.065
STRIKES = np.arange(22500, 26600, 250, dtype=float)


def chain(prices_call, prices_put, spread=0.02):
    leg = lambda px: {"bidprice": px * (1 - spread / 2), "askPrice": px * (1 + spread / 2)}  # noqa: E731
    return [{"strikePrice": k, "CE": leg(c), "PE": leg(p)}
            for k, c, p in zip(STRIKES, prices_call, prices_put, strict=True)]


def test_quotes_carry_their_half_spread():
    rows = chain(np.full(len(STRIKES), 100.0), np.full(len(STRIKES), 100.0))
    q = select_quotes(rows, S)[0]
    assert q["halfSpread"] == pytest.approx(1.0) and q["market"] == pytest.approx(100)
    assert select_quotes([{"strikePrice": 25000, "CE": {"lastPrice": 50}}], S)[0]["halfSpread"] == 0


@pytest.mark.parametrize("ratio, text", [
    (0.2, "inside the spread"), (1.0, "at the noise floor"), (3, "above the noise floor"),
])
def test_reading(ratio, text):
    assert reading(ratio) == text


def test_flat_vol_misses_a_smile_by_more_than_the_spread():
    p = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=-0.6)
    calls = heston_prices(S, STRIKES, T, R, 0.0, p, np.ones_like(STRIKES, bool))
    puts = heston_prices(S, STRIKES, T, R, 0.0, p, np.zeros_like(STRIKES, bool))
    m = prepare(select_quotes(chain(calls, puts), S), S, T, R)
    xs = fit_all(m)
    result = noise_floor(m, xs, cross_validate(m, full=xs))
    assert result["quotesWithSpread"] == len(m) and result["noiseFloorVolPts"] > 0
    assert result["models"]["blackScholes"]["reading"] == "above the noise floor"
    assert result["models"]["heston"]["reading"] == "inside the spread"     # exact data: nothing left but noise
    assert "outOfSampleRatio" in result["models"]["heston"]


def test_no_spreads_no_floor():
    calls = bs_prices(S, STRIKES, T, R, 0.0, 0.14, np.ones_like(STRIKES, bool))
    quotes = [{"strike": float(k), "type": "call", "market": float(c)} for k, c in zip(STRIKES, calls, strict=True)
              if k >= S and c >= 0.5]
    m = prepare(quotes, S, T, R)
    assert noise_floor(m, fit_all(m)) is None
