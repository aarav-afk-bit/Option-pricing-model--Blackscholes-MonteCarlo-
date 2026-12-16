"""Static no-arbitrage checks on the quotes."""

import numpy as np

from montecarlo.calibrate import bs_prices
from validation.arbitrage import leg_quote, static_arbitrage

S, T, R = 24500.0, 30 / 365, 0.065
STRIKES = np.arange(23000, 26100, 250, dtype=float)


def rows(calls=None, puts=None):
    calls = bs_prices(S, STRIKES, T, R, 0.0, 0.15, np.ones_like(STRIKES, bool)) if calls is None else calls
    puts = bs_prices(S, STRIKES, T, R, 0.0, 0.15, np.zeros_like(STRIKES, bool)) if puts is None else puts

    def leg(px):
        return {"bidprice": round(px * 0.995, 2), "askPrice": round(px * 1.005, 2), "lastPrice": round(px, 2)}
    return [{"strikePrice": k, "CE": leg(c), "PE": leg(p)} for k, c, p in zip(STRIKES, calls, puts, strict=True)]


def test_leg_quote_prefers_the_mid():
    assert leg_quote({"bidprice": 10, "askPrice": 12, "lastPrice": 50}) == (11, 1)
    price, tol = leg_quote({"lastPrice": 100})
    assert price == 100 and tol > 0
    assert leg_quote({}) is None and leg_quote(None) is None


def test_a_black_scholes_chain_is_arbitrage_free():
    result = static_arbitrage(rows(), S, T, R)
    assert result["clean"] and result["legs"] == 2 * len(STRIKES) and result["checks"] > 50


def test_a_stale_expensive_quote_breaks_convexity_and_monotonicity():
    calls = bs_prices(S, STRIKES, T, R, 0.0, 0.15, np.ones_like(STRIKES, bool))
    i = list(STRIKES).index(25000)
    calls[i] = calls[i - 1] + 20         # the 25,000 call quoted above the 24,750 call
    result = static_arbitrage(rows(calls=calls), S, T, R)
    kinds = {v["type"] for v in result["violations"]}
    assert {"monotonic", "butterfly"} <= kinds
    assert 25000 in result["flaggedStrikes"]
    assert all(v["side"] == "call" for v in result["violations"])
    worst = result["violations"][0]
    assert worst["sizeRupees"] > 0 and "25,000" in worst["message"]


def test_a_put_below_intrinsic_value_is_flagged():
    puts = bs_prices(S, STRIKES, T, R, 0.0, 0.15, np.zeros_like(STRIKES, bool))
    puts[-1] = 100.0                     # deep in-the-money 26,000 put worth ~1,370
    result = static_arbitrage(rows(puts=puts), S, T, R)
    assert any(v["type"] == "bound" and v["strikes"] == [26000.0] for v in result["violations"])
