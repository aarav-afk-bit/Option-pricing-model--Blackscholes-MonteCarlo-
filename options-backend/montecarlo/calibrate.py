"""
Calibrate the lab's models to today's market prices for one expiry.

Black-Scholes has one volatility for every strike, so it cannot match the
"smile" in a real option chain: out-of-the-money puts and calls trade at
higher implied volatility than at-the-money ones. Here each model's
parameters are chosen to reproduce as many market prices as possible at
once, and the fit errors are compared:

* Black-Scholes - the single best volatility (a flat line through the smile)
* Heston        - volatility, vol-of-vol and correlation. One expiry cannot
                  tell today's variance from its long-run level (or pin down
                  the reversion speed), so v0 = theta and kappa is fixed.
* Merton jumps  - diffusion vol, jump frequency, average jump and jump spread

Errors are measured in implied-volatility points (price error / vega), the
usual way to compare fits across strikes of very different price. Last-traded
prices are noisy, so the fit uses a robust (soft-L1) loss that stops a few
stale quotes from dragging the parameters to extremes.
Fitting needs thousands of evaluations, so prices come from vectorised
closed forms (all strikes at once), not simulation; the calibrated
parameters are then used by the Monte Carlo models.

The "best" model is chosen by BIC, which charges for every parameter, not by
the raw fit error, which always favours the model with the most knobs.
"""

import math
from dataclasses import dataclass, replace

import numpy as np
from scipy.optimize import least_squares
from scipy.stats import norm

from montecarlo.heston import HestonParams, heston_prices
from montecarlo.jumps import JumpParams
from pricing import implied_volatility
from validation.criteria import best_by_bic, information_criteria

HESTON_KAPPA = 2.0


def bs_prices(S, K, T, r, q, sigma, is_call):
    """Black-Scholes for arrays of strikes / vols / call flags."""
    sq = sigma * np.sqrt(T)
    d1 = (np.log(S / K) + (r - q + 0.5 * sigma ** 2) * T) / sq
    d2 = d1 - sq
    call = S * np.exp(-q * T) * norm.cdf(d1) - K * np.exp(-r * T) * norm.cdf(d2)
    put = K * np.exp(-r * T) * norm.cdf(-d2) - S * np.exp(-q * T) * norm.cdf(-d1)
    return np.where(is_call, call, put)


def bs_vega(S, K, T, r, q, sigma):
    d1 = (np.log(S / K) + (r - q + 0.5 * sigma ** 2) * T) / (sigma * np.sqrt(T))
    return S * np.exp(-q * T) * norm.pdf(d1) * np.sqrt(T)


def merton_prices(S, K, T, r, q, sigma, p, is_call, terms=40):
    lam_prime = p.lam * (1 + p.k)
    total = np.zeros_like(K, dtype=float)
    weight = math.exp(-lam_prime * T)
    for n in range(terms):
        if n:
            weight *= lam_prime * T / n
        sigma_n = math.sqrt(sigma ** 2 + n * p.jump_vol ** 2 / T)
        r_n = r - p.lam * p.k + n * math.log(1 + p.k) / T
        total += weight * bs_prices(S, K, T, r_n, q, sigma_n, is_call)
        if n > lam_prime * T and weight < 1e-12:
            break
    return total


def select_quotes(rows, spot, option_side=None):
    """
    Liquid out-of-the-money quotes from a normalised chain: puts below spot,
    calls at or above it. Uses the bid/ask mid when both sides are quoted,
    otherwise the last price; drops prices under ₹0.5 and spreads over 40%.
    """
    quotes = []
    for row in rows:
        K = float(row["strikePrice"])
        is_call = K >= spot
        leg = row.get("CE" if is_call else "PE") or {}
        bid, ask, ltp = leg.get("bidprice") or 0, leg.get("askPrice") or 0, leg.get("lastPrice") or 0
        half_spread = 0.0
        if bid > 0 and ask >= bid:
            price = 0.5 * (bid + ask)
            if (ask - bid) / price > 0.4:
                continue
            half_spread = 0.5 * (ask - bid)
        else:
            price = ltp
        if price >= 0.5:
            quotes.append({"strike": K, "type": "call" if is_call else "put", "market": float(price),
                           "halfSpread": float(half_spread)})
    return sorted(quotes, key=lambda x: x["strike"])


MODEL_NAMES = ("blackScholes", "heston", "jumps")
N_PARAMS = {"blackScholes": 1, "heston": 3, "jumps": 4}

# Robust loss scale: residuals beyond ~0.5 vol points count linearly, not quadratically.
ROBUST = {"loss": "soft_l1", "f_scale": 0.005}


@dataclass(frozen=True)
class Market:
    """The quotes of one expiry that have an implied volatility, as arrays sorted by strike."""
    S: float
    T: float
    r: float
    q: float
    K: np.ndarray
    is_call: np.ndarray
    market: np.ndarray
    ivs: np.ndarray
    vega: np.ndarray
    half_spread: np.ndarray = None   # half the bid-ask spread in rupees (0 = not quoted)

    def __post_init__(self):
        if self.half_spread is None:
            object.__setattr__(self, "half_spread", np.zeros_like(self.K))

    def __len__(self):
        return len(self.K)

    def subset(self, idx):
        """The same market restricted to some quotes (boolean mask or index array)."""
        return replace(self, K=self.K[idx], is_call=self.is_call[idx], market=self.market[idx],
                       ivs=self.ivs[idx], vega=self.vega[idx], half_spread=self.half_spread[idx])

    def iv_error(self, model_prices):
        """Pricing error of each quote in implied-volatility units (price error / vega)."""
        return (model_prices - self.market) / self.vega

    def prices(self, name, x):
        return model_prices(name, x, self.S, self.K, self.T, self.r, self.q, self.is_call)

    def quotes(self):
        return [{"strike": float(k), "type": "call" if c else "put", "market": float(m), "iv": float(v)}
                for k, c, m, v in zip(self.K, self.is_call, self.market, self.ivs, strict=True)]


def prepare(quotes, S, T, r, q=0.0, min_quotes=5):
    """Quotes -> Market, dropping any whose implied volatility cannot be solved."""
    quotes = sorted(quotes, key=lambda x: x["strike"])
    K = np.array([x["strike"] for x in quotes], dtype=float)
    is_call = np.array([x["type"] == "call" for x in quotes], dtype=bool)
    market = np.array([x["market"] for x in quotes], dtype=float)
    half_spread = np.array([x.get("halfSpread") or 0.0 for x in quotes], dtype=float)
    ivs = np.array([implied_volatility(m, S, k, T, r, q, "call" if c else "put") or np.nan
                    for m, k, c in zip(market, K, is_call, strict=True)])
    keep = np.isfinite(ivs)
    K, is_call, market, ivs, half_spread = K[keep], is_call[keep], market[keep], ivs[keep], half_spread[keep]
    if len(K) < min_quotes:
        raise ValueError(f"need at least {min_quotes} liquid out-of-the-money quotes to calibrate")
    vega = np.maximum(bs_vega(S, K, T, r, q, ivs), 1e-8)
    return Market(float(S), float(T), float(r), float(q), K, is_call, market, ivs, vega, half_spread)


# Heston: x = [vol, vol of vol, rho], with v0 = theta.
def heston_from(x):
    v = float(x[0]) ** 2
    return HestonParams(v0=v, theta=v, kappa=HESTON_KAPPA, xi=float(x[1]), rho=float(x[2]))


# Merton: x = [diffusion vol, jumps per year, mean log jump, jump spread].
def merton_from(x):
    return float(x[0]), JumpParams(lam=float(x[1]), jump_mean=float(x[2]), jump_vol=float(x[3]))


def model_prices(name, x, S, K, T, r, q, is_call):
    """Prices of `name` with parameter vector `x` at any strikes (and expiry)."""
    if name == "blackScholes":
        return bs_prices(S, K, T, r, q, float(x[0]), is_call)
    if name == "heston":
        return heston_prices(S, K, T, r, q, heston_from(x), is_call)
    if name == "jumps":
        return merton_prices(S, K, T, r, q, *merton_from(x), is_call)
    raise ValueError(f"unknown model {name!r}")


def params_dict(name, x):
    if name == "blackScholes":
        return {"vol": float(x[0])}
    if name == "heston":
        return heston_from(x).as_dict()
    sigma, jumps = merton_from(x)
    return {"vol": sigma, **jumps.as_dict()}


def bounds_for(name, flat):
    """Parameter limits. Merton's diffusion vol is kept to a realistic share of the market
    level (`flat`, the Black-Scholes fit) so jumps can't replace it entirely."""
    if name == "blackScholes":
        return [0.01], [3.0]
    if name == "heston":
        return [0.02, 0.05, -0.99], [2.0, 4.0, 0.99]
    return [0.4 * flat, 0.0, -0.4, 0.01], [1.5 * flat, 12.0, 0.2, 0.4]


def fit_model(name, m, flat=None, x0=None):
    """Least-squares parameter vector of one model for Market `m`.

    `flat` is the Black-Scholes vol of the same quotes (fitted if not given); `x0` is an
    optional warm start, e.g. the fit to the full chain when refitting a subset.
    """
    if name == "blackScholes":
        start, extra = [float(np.median(m.ivs))], {}
    else:
        if flat is None:
            flat = float(fit_model("blackScholes", m)[0])
        start = [flat, 0.5, -0.5] if name == "heston" else [0.8 * flat, 1.0, -0.05, 0.08]
        extra = ROBUST
    lo, hi = bounds_for(name, flat)
    if x0 is not None:
        start = x0
    start = np.clip(np.asarray(start, dtype=float), np.add(lo, 1e-6), np.subtract(hi, 1e-6))
    fit = least_squares(lambda x: m.iv_error(m.prices(name, x)), start, bounds=(lo, hi), **extra)
    return fit.x


def fit_all(m, warm=None):
    """Parameter vectors of every model, keyed by name. `warm` = earlier vectors to start from."""
    warm = warm or {}
    xs = {"blackScholes": fit_model("blackScholes", m, x0=warm.get("blackScholes"))}
    flat = float(xs["blackScholes"][0])
    for name in ("heston", "jumps"):
        xs[name] = fit_model(name, m, flat=flat, x0=warm.get(name))
    return xs


def rms_vol_pts(errors):
    """Root-mean-square of IV errors, in volatility points."""
    return float(np.sqrt(np.mean(np.square(errors))) * 100)


def calibrate(quotes, S, T, r, q=0.0):
    """Fit all three models to `quotes` and return their parameters, prices and errors."""
    m = prepare(quotes, S, T, r, q)
    xs = fit_all(m)
    fits, errors = {}, {}
    for name in MODEL_NAMES:
        prices = m.prices(name, xs[name])
        errors[name] = m.iv_error(prices)
        fits[name] = {
            "params": params_dict(name, xs[name]),
            "prices": prices.round(4).tolist(),
            "rmseVolPts": rms_vol_pts(errors[name]),
            "rmseRupees": float(np.sqrt(np.mean((prices - m.market) ** 2))),
        }
    criteria = information_criteria(errors, N_PARAMS)
    for name in MODEL_NAMES:
        fits[name]["bic"] = criteria[name]["bic"]
    return {
        "quotes": m.quotes(),
        "fits": fits,
        # The closest fit always favours more parameters; BIC charges for each one, so a
        # model only wins if it fits enough better to justify its extra knobs.
        "best": best_by_bic(criteria),
        "bestInSample": min(fits, key=lambda name: fits[name]["rmseVolPts"]),
    }
