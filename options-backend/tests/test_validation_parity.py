"""Put-call parity: implied forward and dividend yield."""

import math

import numpy as np
import pytest

from montecarlo.calibrate import bs_prices
from validation.parity import implied_forward

S, T, R = 24500.0, 30 / 365, 0.065
STRIKES = np.arange(22500, 26600, 100, dtype=float)


def rows(q=0.0, bump=None):
    calls = bs_prices(S, STRIKES, T, R, q, 0.15, np.ones_like(STRIKES, bool))
    puts = bs_prices(S, STRIKES, T, R, q, 0.15, np.zeros_like(STRIKES, bool))
    if bump:
        calls[list(STRIKES).index(bump)] += 60       # one stale call
    leg = lambda px: {"bidprice": round(px - 0.25, 2), "askPrice": round(px + 0.25, 2)}  # noqa: E731
    return [{"strikePrice": k, "CE": leg(c), "PE": leg(p)} for k, c, p in zip(STRIKES, calls, puts, strict=True)]


def test_recovers_the_dividend_yield_from_prices():
    result = implied_forward(rows(q=0.012), S, T, R, q_input=0.0)
    assert result["forward"] == pytest.approx(S * math.exp((R - 0.012) * T), abs=0.5)
    assert result["impliedDividendYield"] == pytest.approx(0.012, abs=0.0005)
    assert not result["inputConsistent"]                 # the 0% entered is wrong
    assert result["outliers"] == []


def test_consistent_input_and_a_stale_quote():
    result = implied_forward(rows(bump=24000), S, T, R, q_input=0.0)
    assert result["inputConsistent"] and abs(result["impliedDividendYield"]) < 0.001
    assert result["outliers"] == [24000.0]
    assert result["pairs"] == sum(abs(STRIKES / S - 1) <= 0.10)


def test_too_few_pairs():
    assert implied_forward(rows()[:2], S, T, R) is None
