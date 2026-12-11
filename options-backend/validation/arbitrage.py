"""
Static no-arbitrage checks on one expiry of the chain.

Before trusting a fit, check the quotes themselves. Whatever the model,
option prices across strikes must obey a few rules; a quote that breaks one
is stale, mistyped or untradeable, and a flexible model would happily bend
itself to fit it. For calls C(K) and puts P(K) of one expiry:

* bounds       intrinsic value <= price <= its maximum (S e^-qT for a call,
               K e^-rT for a put)
* monotonic    calls get cheaper as the strike rises, puts dearer
* slope        a call spread can't cost more than the discounted strike gap
* butterfly    prices are convex in strike (a butterfly can't cost < 0)

Each check allows the quotes' bid-ask spread (or a small margin for
last-traded prices), so only violations you could actually trade on count.
"""

import math

import numpy as np

MIN_PRICE = 0.05


def leg_quote(leg):
    """(price, tolerance) of one chain leg: the mid and half its spread, else the last price."""
    leg = leg or {}
    bid, ask, ltp = leg.get("bidprice") or 0, leg.get("askPrice") or 0, leg.get("lastPrice") or 0
    if bid > 0 and ask >= bid:
        return 0.5 * (bid + ask), 0.5 * (ask - bid)
    if ltp > 0:
        return float(ltp), 0.005 * ltp + 0.05
    return None


def side_quotes(rows, side):
    """Sorted strikes, prices and tolerances of one side ('CE' or 'PE')."""
    data = sorted((float(row["strikePrice"]), *q) for row in rows
                  if (q := leg_quote(row.get(side))) and q[0] >= MIN_PRICE)
    if not data:
        return np.array([]), np.array([]), np.array([])
    return tuple(np.array(col, dtype=float) for col in zip(*data, strict=True))


def _violation(kind, side, strikes, size, message):
    return {"type": kind, "side": "call" if side == "CE" else "put", "strikes": [float(k) for k in strikes],
            "sizeRupees": round(float(size), 2), "message": message}


def check_side(rows, side, S, T, r, q):
    K, p, tol = side_quotes(rows, side)
    is_call = side == "CE"
    disc, fwd_disc = math.exp(-r * T), S * math.exp(-q * T)
    out, checks = [], 0

    for k, price, t in zip(K, p, tol, strict=True):
        intrinsic = max(fwd_disc - k * disc, 0) if is_call else max(k * disc - fwd_disc, 0)
        cap = fwd_disc if is_call else k * disc
        checks += 1
        if price + t < intrinsic:
            out.append(_violation("bound", side, [k], intrinsic - price - t,
                                  f"{k:,.0f} {'call' if is_call else 'put'} trades below its intrinsic value"))
        elif price - t > cap:
            out.append(_violation("bound", side, [k], price - t - cap, f"{k:,.0f} priced above its maximum value"))

    for i in range(len(K) - 1):
        dK, gap = K[i + 1] - K[i], p[i + 1] - p[i]
        t = tol[i] + tol[i + 1]
        checks += 2
        wrong_way = gap - t if is_call else -gap - t        # > 0: price moves the wrong way
        if wrong_way > 0:
            relation = "call costs more than the" if is_call else "put costs less than the"
            out.append(_violation("monotonic", side, K[i:i + 2], wrong_way,
                                  f"{K[i + 1]:,.0f} {relation} {K[i]:,.0f} one"))
        too_steep = abs(gap) - t - disc * dK
        if too_steep > 0:
            out.append(_violation("slope", side, K[i:i + 2], too_steep,
                                  f"{K[i]:,.0f}-{K[i + 1]:,.0f} spread costs more than the strike gap"))

    for i in range(1, len(K) - 1):
        w = (K[i + 1] - K[i]) / (K[i + 1] - K[i - 1])
        excess = p[i] - (w * p[i - 1] + (1 - w) * p[i + 1]) - (tol[i - 1] + tol[i] + tol[i + 1])
        checks += 1
        if excess > 0:
            out.append(_violation("butterfly", side, K[i - 1:i + 2], excess,
                                  f"{K[i]:,.0f} {'call' if is_call else 'put'} is too expensive next to its neighbours "
                                  f"(negative butterfly)"))
    return out, checks, len(K)


def static_arbitrage(rows, S, T, r, q=0.0):
    violations, checks, legs = [], 0, 0
    for side in ("CE", "PE"):
        v, c, n = check_side(rows, side, S, T, r, q)
        violations += v
        checks += c
        legs += n
    violations.sort(key=lambda v: -v["sizeRupees"])
    flagged = sorted({k for v in violations for k in v["strikes"]})
    return {"legs": legs, "checks": checks, "violations": violations, "flaggedStrikes": flagged,
            "clean": not violations}
