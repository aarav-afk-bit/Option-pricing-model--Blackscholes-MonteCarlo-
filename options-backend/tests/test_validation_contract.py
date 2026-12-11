"""The selected contract under each calibrated model."""

import numpy as np
import pytest

from montecarlo.calibrate import fit_all, prepare
from montecarlo.heston import HestonParams, heston_prices
from pricing import black_scholes, greeks
from validation.contract import contract_view, price_band

S, T, R = 24512.35, 30 / 365, 0.065
STRIKES = np.arange(22500, 26600, 250, dtype=float)
CALLS = STRIKES >= S


def calibrated():
    true = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=-0.7)
    prices = heston_prices(S, STRIKES, T, R, 0.0, true, CALLS)
    quotes = [{"strike": float(k), "type": "call" if c else "put", "market": float(p)}
              for k, c, p in zip(STRIKES, CALLS, prices, strict=True) if p >= 0.5]
    m = prepare(quotes, S, T, R)
    return m, fit_all(m)


def test_black_scholes_view_matches_the_closed_form():
    m, xs = calibrated()
    view = contract_view(m, xs, 24500, True)
    bs = view["models"]["blackScholes"]
    vol = xs["blackScholes"][0]
    assert bs["price"] == pytest.approx(black_scholes(S, 24500, T, R, vol)["call"], abs=1e-3)
    g = greeks(S, 24500, T, R, vol)
    assert bs["delta"] == pytest.approx(g["callDelta"], abs=5e-4)
    assert bs["gamma"] == pytest.approx(g["gamma"], rel=0.01)
    assert bs["vegaPerPoint"] == pytest.approx(g["vega"] / 100, rel=0.02)
    assert bs["iv"] == pytest.approx(vol, abs=1e-4)


def test_skew_moves_delta_both_ways():
    m, xs = calibrated()
    view = contract_view(m, xs, 24500, True)
    h, sticky = view["models"]["heston"], view["marketVolBlackScholes"]
    assert sticky["iv"] == pytest.approx(m.ivs[np.isclose(m.K, 24500)][0])
    assert h["price"] == pytest.approx(sticky["price"], abs=0.05)        # same price: the model fits this strike
    # The smile travels with the price: a higher delta than Black-Scholes at this strike's vol...
    assert h["delta"] > sticky["delta"] + 0.03
    # ...but vol falls as the price rises (rho < 0), so the hedge ratio is lower.
    assert h["minVarianceDelta"] < sticky["delta"]
    put = contract_view(m, xs, 23500, False)["models"]["heston"]
    assert put["delta"] < 0 and put["iv"] > xs["blackScholes"][0]      # downside put: higher implied vol


def test_strike_off_the_chain_has_no_market_vol():
    m, xs = calibrated()
    assert contract_view(m, xs, 24600, True)["marketVolBlackScholes"] is None


def test_price_band_from_bootstrap_parameters():
    from validation.bootstrap import stability
    m, xs = calibrated()
    _, draws = stability(m, xs, samples=8)
    band = price_band(m, draws, 24500, False)          # 24,500 is quoted as an out-of-the-money put
    h = band["models"]["heston"]
    assert h["low"] <= h["median"] <= h["high"] and h["widthPct"] < 0.05
    assert band["market"] == pytest.approx(m.market[np.isclose(m.K, 24500)][0])
    assert price_band(m, draws, 24500, True)["market"] is None
