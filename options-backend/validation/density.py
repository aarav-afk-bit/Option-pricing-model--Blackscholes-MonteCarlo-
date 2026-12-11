"""
The probability distribution the market is pricing (Breeden-Litzenberger).

Call prices across strikes encode the market's risk-neutral distribution of
the price at expiry: its density is e^rT d2C/dK2, and the chance of finishing
below a level L is 1 + e^rT dC/dK at K = L. Differentiating raw quotes twice
would amplify their noise, so the calls are rebuilt from the smile curve
whose flexibility was chosen by cross-validation - the step that keeps this
from being a picture of noise. The result is set against the log-normal
distribution Black-Scholes assumes at the at-the-money volatility; the
differences (fatter downside tail, skew) are what the smile is about.

Only the quoted strike range is used: extrapolating a polynomial smile beyond
the last quote is exactly where it misbehaves.
"""

import math

import numpy as np
from scipy.stats import norm

from montecarlo.calibrate import bs_prices
from validation.smile import smile_function

MOVES = (-0.10, -0.05, -0.03, 0.03, 0.05, 0.10)


def implied_density(m, degree, points=161):
    iv = smile_function(m, degree)
    lo, hi = float(m.K.min()), float(m.K.max())
    K = np.linspace(lo, hi, points)
    h = K[1] - K[0]
    growth = math.exp(m.r * m.T)
    F = m.S * math.exp((m.r - m.q) * m.T)
    atm = float(iv(np.array([F]))[0])
    sd = atm * math.sqrt(m.T)

    def calls(k):
        return bs_prices(m.S, k, m.T, m.r, m.q, iv(k), np.ones_like(k, dtype=bool))

    C = calls(K)
    density = growth * np.gradient(np.gradient(C, h), h)
    # np.gradient is one-sided at the ends; drop those points.
    K, density = K[2:-2], density[2:-2]
    lognormal = norm.pdf((np.log(K / F) + 0.5 * sd ** 2) / sd) / (K * sd)
    mass = float(np.trapezoid(density, K))

    def prob_below(level):
        dc = (calls(np.array([level + h]))[0] - calls(np.array([level - h]))[0]) / (2 * h)
        return float(np.clip(1 + growth * dc, 0, 1))

    tails = []
    for move in MOVES:
        level = m.S * (1 + move)
        if not lo + h <= level <= hi - h:
            continue
        below_market, below_bs = prob_below(level), float(norm.cdf((math.log(level / F) + 0.5 * sd ** 2) / sd))
        market = below_market if move < 0 else 1 - below_market
        bs = below_bs if move < 0 else 1 - below_bs
        tails.append({"move": move, "level": round(level, 2), "market": round(market, 4), "blackScholes": round(bs, 4),
                      "ratio": round(market / bs, 3) if bs > 1e-6 else None})

    negative = K[density < -1e-9 * max(density.max(), 1e-12)]
    return {
        "degree": degree,
        "atmVol": round(atm, 5),
        "grid": [{"strike": round(float(k), 2), "density": float(d), "lognormal": float(ln)}
                 for k, d, ln in zip(K[::2], density[::2], lognormal[::2], strict=True)],
        "massInRange": round(mass, 4),
        "lognormalMassInRange": round(float(np.trapezoid(lognormal, K)), 4),
        "tails": tails,
        "negativeDensityStrikes": [round(float(k), 2) for k in negative[:: max(1, len(negative) // 10)]],
    }
