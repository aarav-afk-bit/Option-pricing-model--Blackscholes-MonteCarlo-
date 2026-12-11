"""
The selected contract under each calibrated model: price, implied vol, Greeks.

Black-Scholes at the contract's own implied vol treats the smile as fixed to
strikes ("sticky strike"). The calibrated models carry the smile with the
price ("sticky moneyness"): with the usual downward skew, a rise in price
leaves a fixed strike relatively lower, where the skew puts more volatility,
so the option gains more than Black-Scholes says - a higher delta. Heston
also says how volatility itself moves with the price: with correlation
rho < 0 it falls as the price rises, which works the other way. The delta
that hedges best on average (minimum variance) combines both,

    delta_mv = dC/dS + (rho * xi / S) * dC/dv,

and is the one to hedge with. Greeks are bump-and-reprice with calibrated
parameters held fixed; "vega" bumps each model's volatility level by one point.
"""

import numpy as np

from dataclasses import replace

from montecarlo.calibrate import MODEL_NAMES, heston_from, model_prices
from montecarlo.heston import heston_prices
from pricing import black_scholes, implied_volatility

SPOT_BUMP = 0.005   # 0.5% of spot for delta and gamma


def contract_view(m, xs, strike, is_call):
    K = np.array([float(strike)])
    flags = np.array([bool(is_call)])
    h = SPOT_BUMP * m.S
    kind = "call" if is_call else "put"
    models = {}
    for name in MODEL_NAMES:
        x = np.asarray(xs[name], dtype=float)

        def price(S=m.S, params=x, name=name):
            return float(model_prices(name, params, S, K, m.T, m.r, m.q, flags)[0])
        mid, up, down = price(), price(m.S + h), price(m.S - h)
        vol_up = x.copy()
        vol_up[0] += 0.01                       # first parameter is each model's volatility level
        iv = implied_volatility(mid, m.S, float(strike), m.T, m.r, m.q, kind) if mid > 1e-6 else None
        models[name] = {
            "price": round(mid, 4),
            "iv": round(iv, 6) if iv else None,
            "delta": round((up - down) / (2 * h), 5),
            "gamma": float((up - 2 * mid + down) / h ** 2),
            "vegaPerPoint": round(price(params=vol_up) - mid, 4),
        }
    p = heston_from(xs["heston"])
    dv = 0.01 * p.v0
    dc_dv = (heston_prices(m.S, K, m.T, m.r, m.q, replace(p, v0=p.v0 + dv), flags)[0]
             - heston_prices(m.S, K, m.T, m.r, m.q, replace(p, v0=p.v0 - dv), flags)[0]) / (2 * dv)
    models["heston"]["minVarianceDelta"] = round(models["heston"]["delta"] + p.rho * p.xi / m.S * float(dc_dv), 5)

    # Black-Scholes with the vol the market quotes for this strike, if the chain has it.
    sticky = None
    same = np.isclose(m.K, float(strike))
    if same.any():
        vol = float(m.ivs[np.argmax(same)])
        sticky = {"iv": vol, **_bs_delta(m, float(strike), vol, is_call)}
    return {"strike": float(strike), "type": kind, "models": models, "marketVolBlackScholes": sticky}


def _bs_delta(m, K, vol, is_call):
    h = SPOT_BUMP * m.S
    key = "call" if is_call else "put"
    up = black_scholes(m.S + h, K, m.T, m.r, vol, m.q)[key]
    down = black_scholes(m.S - h, K, m.T, m.r, vol, m.q)[key]
    mid = black_scholes(m.S, K, m.T, m.r, vol, m.q)[key]
    return {"price": round(mid, 4), "delta": round((up - down) / (2 * h), 5)}


def price_band(m, draws, strike, is_call):
    """Price of the contract under every bootstrap parameter set: how much the price itself is
    uncertain because the parameters are. A narrow band means the fit's uncertainty does not
    matter for this contract even if some parameters wander; a wide one means it does."""
    K = np.array([float(strike)])
    flags = np.array([bool(is_call)])
    out = {}
    for name in MODEL_NAMES:
        if not len(draws[name]):
            continue
        prices = np.array([model_prices(name, x, m.S, K, m.T, m.r, m.q, flags)[0] for x in draws[name]])
        low, mid, high = (float(v) for v in np.percentile(prices, [5, 50, 95]))
        out[name] = {"low": round(low, 2), "median": round(mid, 2), "high": round(high, 2),
                     "widthPct": round((high - low) / mid, 4) if mid > 0.01 else None}
    same = np.isclose(m.K, float(strike)) & (m.is_call == bool(is_call))
    market = float(m.market[np.argmax(same)]) if same.any() else None
    return {"strike": float(strike), "type": "call" if is_call else "put", "market": market, "models": out}
