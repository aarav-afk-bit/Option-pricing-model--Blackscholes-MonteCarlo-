"""
Penalised model selection: information criteria and the parsimony rule.

Raw fit error rewards extra parameters. Information criteria charge for them:
with n quotes, k parameters and RSS the sum of squared IV errors,

    AIC  = n ln(RSS/n) + 2k
    AICc = AIC + 2k(k+1)/(n-k-1)      small-sample correction (an option chain
                                      is a small sample: 10-40 quotes)
    BIC  = n ln(RSS/n) + k ln n       harsher on parameters as n grows

Lower is better; only differences between models matter. A difference
under 2 is "no real evidence", over 6 is strong, over 10 is decisive.
Akaike weights turn AICc differences into the relative likelihood that each
model is the best of the set.
"""

import math

import numpy as np

# Floor on the RMS error (0.0001 vol points) so an exact fit gives a finite criterion.
_RMS_FLOOR = 1e-6


def _criteria(errors, k):
    n = len(errors)
    rss = max(float(np.sum(np.square(errors))), n * _RMS_FLOOR ** 2)
    fit = n * math.log(rss / n)
    aic = fit + 2 * k
    aicc = aic + 2 * k * (k + 1) / (n - k - 1) if n - k - 1 > 0 else math.inf
    return {"params": k, "aic": aic, "aicc": aicc, "bic": fit + k * math.log(n)}


def strength(delta):
    """Burnham & Anderson's reading of a criterion difference from the best model."""
    if delta < 2:
        return "about as good"
    if delta < 6:
        return "weaker"
    if delta < 10:
        return "much weaker"
    return "ruled out"


def information_criteria(errors_by_model, n_params):
    """AIC, AICc, BIC, differences and Akaike weights per model.

    `errors_by_model` = {name: IV errors of each quote}; `n_params` = {name: k}.
    """
    out = {name: _criteria(np.asarray(err, dtype=float), n_params[name]) for name, err in errors_by_model.items()}
    for key in ("aic", "aicc", "bic"):
        best = min(v[key] for v in out.values())
        for v in out.values():
            v[f"d{key.upper()}"] = v[key] - best if math.isfinite(v[key]) else math.inf
    likelihood = {name: math.exp(-0.5 * v["dAICC"]) if math.isfinite(v["dAICC"]) else 0.0 for name, v in out.items()}
    total = sum(likelihood.values()) or 1.0
    for name, v in out.items():
        v["weight"] = likelihood[name] / total
        v["evidence"] = strength(v["dBIC"])
        for key in ("aic", "aicc", "bic", "dAIC", "dAICC", "dBIC"):
            v[key] = round(v[key], 3) if math.isfinite(v[key]) else None
        v["weight"] = round(v["weight"], 4)
    return out


def best_by_bic(criteria):
    return min(criteria, key=lambda name: criteria[name]["bic"])


def parsimonious_choice(cv_models, n_params, tolerance=0.10, floor=0.1):
    """The simplest model whose out-of-sample error is within `tolerance` (10%) or `floor`
    vol points of the best one - a one-standard-error style rule: when models tie on
    unseen quotes, prefer the one with fewer parameters to tune.
    """
    best = min(v["outOfSampleVolPts"] for v in cv_models.values())
    limit = best + max(floor, tolerance * best)
    eligible = [name for name, v in cv_models.items() if v["outOfSampleVolPts"] <= limit]
    return min(eligible, key=lambda name: (n_params[name], cv_models[name]["outOfSampleVolPts"]))
