"""
Residual diagnostics: underfitting is the other half of the story.

Overfitting shows up out of sample; underfitting shows up in the pattern of
a model's misses. If the model captures the smile's shape, its errors across
strikes look like noise - signs mixed at random. If it misses the shape
(Black-Scholes' flat line through a smile: too low in the wings, too high in
the middle), the errors come in long runs of the same sign.

The Wald-Wolfowitz runs test counts those runs. With n+ positive and n-
negative errors, the number of runs R has mean 1 + 2 n+ n- / n and a known
variance; far fewer runs than that (a low one-sided p-value) means the
misses are systematic. Mean errors on the downside (puts) and upside
(calls) show where the model is biased.
"""

import math

import numpy as np
from scipy.stats import norm

from montecarlo.calibrate import MODEL_NAMES

SYSTEMATIC_P = 0.05


def runs_test(errors):
    """(runs, expected runs, z, one-sided p-value of so few runs) for the signs of `errors`."""
    signs = np.sign(errors)
    signs = signs[signs != 0]
    n_pos, n_neg = int(np.sum(signs > 0)), int(np.sum(signs < 0))
    n = n_pos + n_neg
    runs = int(1 + np.sum(signs[1:] != signs[:-1])) if n else 0
    if n_pos == 0 or n_neg == 0:
        # Every miss on the same side: as systematic as it gets (unless there are hardly any).
        return runs, 1.0, -math.inf, 0.0 if n >= 5 else 1.0
    expected = 1 + 2 * n_pos * n_neg / n
    var = 2 * n_pos * n_neg * (2 * n_pos * n_neg - n) / (n ** 2 * (n - 1))
    z = (runs - expected) / math.sqrt(var) if var > 0 else 0.0
    return runs, expected, z, float(norm.cdf(z))


def residual_diagnostics(m, xs):
    F = m.S * math.exp((m.r - m.q) * m.T)
    down, up = m.K < F, m.K >= F
    out = {}
    for name in MODEL_NAMES:
        err = m.iv_error(m.prices(name, xs[name])) * 100     # vol points, model - market
        runs, expected, z, p = runs_test(err)
        worst = np.argsort(-np.abs(err))[:3]
        out[name] = {
            "runs": runs,
            "expectedRuns": round(expected, 2),
            "z": round(z, 3) if math.isfinite(z) else None,
            "pValue": round(p, 4),
            "pattern": "systematic" if p < SYSTEMATIC_P else "random",
            "downsideMeanVolPts": round(float(err[down].mean()), 3) if down.any() else None,
            "upsideMeanVolPts": round(float(err[up].mean()), 3) if up.any() else None,
            "worst": [{"strike": float(m.K[i]), "errorVolPts": round(float(err[i]), 3)} for i in worst],
        }
    return out
