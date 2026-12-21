"""
How wiggly may the smile be? Polynomial degree chosen by cross-validation.

A smile curve through the market's implied vols is the model-free way to
interpolate between strikes. A higher-degree polynomial always passes closer
to the quotes - degree n-1 goes through every one - but between and beyond
them it starts to swing: the textbook picture of overfitting. Leave-one-out
cross-validation measures this directly: training error keeps falling with
degree, error on the left-out quote falls and then rises again.

For least squares the leave-one-out residual has a closed form,
e_i / (1 - h_ii) with h the hat-matrix diagonal, so every degree costs a
single fit. The chosen degree uses the one-standard-error rule: the lowest
degree whose LOO error is within one standard error of the minimum.

Moneyness is x = ln(K/F) / (sigma_atm sqrt T), i.e. in standard deviations,
which keeps the polynomial well conditioned for any expiry.
"""

import math

import numpy as np

MAX_DEGREE = 6


def standard_moneyness(m, K=None):
    """ln(K/F) in units of at-the-money standard deviation (sigma sqrt T)."""
    F = m.S * math.exp((m.r - m.q) * m.T)
    atm = float(m.ivs[np.argmin(np.abs(np.log(m.K / F)))])
    K = m.K if K is None else np.asarray(K, dtype=float)
    return np.log(K / F) / (atm * math.sqrt(m.T))


def loo_fit(x, y, degree):
    """(coefficients, training residuals, leave-one-out residuals) or None if degenerate."""
    X = np.vander(x, degree + 1, increasing=True)
    coef, *_ = np.linalg.lstsq(X, y, rcond=None)
    resid = y - X @ coef
    h = np.einsum("ij,ji->i", X, np.linalg.pinv(X))   # diagonal of X (X'X)^-1 X'
    if np.max(h) > 0.999:
        return None
    return coef, resid, resid / (1 - h)


def smile_degree_cv(m, max_degree=MAX_DEGREE):
    x, y = standard_moneyness(m), m.ivs * 100   # vol points
    n = len(x)
    rows, loo_sq = [], {}
    for d in range(0, min(max_degree, n - 2) + 1):
        fit = loo_fit(x, y, d)
        if fit is None:
            break
        coef, resid, loo = fit
        loo_sq[d] = loo ** 2
        rows.append({"degree": d, "trainVolPts": round(float(np.sqrt(np.mean(resid ** 2))), 4),
                     "looVolPts": round(float(np.sqrt(np.mean(loo ** 2))), 4), "coef": coef})
    best = min(rows, key=lambda r: r["looVolPts"])
    se = float(np.std(loo_sq[best["degree"]], ddof=1) / math.sqrt(n))
    limit = best["looVolPts"] ** 2 + se
    chosen = next(r for r in rows if r["looVolPts"] ** 2 <= limit)

    # The chosen smile on a fine strike grid across the quoted range, and the most
    # flexible one tried, to show what overfitting looks like.
    grid = np.linspace(m.K.min(), m.K.max(), 60)
    xg = standard_moneyness(m, grid)

    def on_grid(row):
        return [{"strike": round(float(k), 2), "iv": round(float(v) / 100, 6)}
                for k, v in zip(grid, np.polyval(row["coef"][::-1], xg), strict=True)]
    return {
        "degrees": [{k: v for k, v in r.items() if k != "coef"} for r in rows],
        "bestDegree": best["degree"],
        "chosenDegree": chosen["degree"],
        "curve": on_grid(chosen),
        "flexibleDegree": rows[-1]["degree"],
        "flexibleCurve": on_grid(rows[-1]),
    }



def smile_function(m, degree):
    """Implied vol (decimal) as a function of strike: a polynomial of `degree` fitted to Market `m`."""
    coef = np.polyfit(standard_moneyness(m), m.ivs * 100, degree)

    def iv(K):
        return np.polyval(coef, standard_moneyness(m, K)) / 100
    return iv
