"""
Put-call parity: the forward and dividend yield the market itself implies.

For a European call and put on the same strike, C - P = e^-rT (F - K), so
every strike quoted on both sides gives an estimate of the forward price

    F_K = K + e^rT (C - P).

These should all agree. Their median is a model-free forward; it implies the
carry the market is pricing in, q = r - ln(F/S) / T (dividend yield, or any
gap between the rate you entered and the market's funding rate). Strikes
whose F_K sits far from the rest have a stale call or put - another data
check that needs no model. Every model in the app takes the dividend yield as
an input, so a wrong one shows up as a skew the models then try to "explain".
"""

import math

import numpy as np

from validation.arbitrage import leg_quote

NEAR_MONEY = 0.10   # use strikes within 10% of spot: deep legs are too illiquid to trust


def implied_forward(rows, S, T, r, q_input=0.0):
    growth = math.exp(r * T)
    pairs = []
    for row in rows:
        K = float(row["strikePrice"])
        call, put = leg_quote(row.get("CE")), leg_quote(row.get("PE"))
        if call and put and abs(K / S - 1) <= NEAR_MONEY:
            pairs.append((K, K + growth * (call[0] - put[0]), growth * (call[1] + put[1])))
    if len(pairs) < 3:
        return None
    K, F, tol = (np.array(c) for c in zip(*sorted(pairs), strict=True))
    forward = float(np.median(F))
    mad = float(np.median(np.abs(F - forward))) * 1.4826       # robust standard deviation
    outlier = np.abs(F - forward) > np.maximum(4 * mad, tol + 0.0005 * S)
    q_implied = r - math.log(forward / S) / T
    return {
        "forward": round(forward, 2),
        "modelForward": round(S * math.exp((r - q_input) * T), 2),
        "impliedDividendYield": round(q_implied, 5),
        "inputDividendYield": q_input,
        "pairs": len(K),
        "dispersionPts": round(mad, 2),
        "perStrike": [{"strike": float(k), "forward": round(float(f), 2), "tolerance": round(float(t), 2),
                       "outlier": bool(o)} for k, f, t, o in zip(K, F, tol, outlier, strict=True)],
        "outliers": [float(k) for k in K[outlier]],
        # 0.5% a year of carry moves a one-month forward by ~0.04%: below that the input is fine.
        "inputConsistent": abs(q_implied - q_input) < 0.005,
    }
