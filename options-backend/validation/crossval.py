"""
Out-of-sample check of the calibration: k-fold cross-validation across strikes.

A model with more parameters always fits the quotes it was calibrated on at
least as well as a simpler one - that is not evidence it is better. The honest
test is to hide some quotes, calibrate on the rest and price the hidden ones.
Quotes are sorted by strike and dealt into folds like cards (0, 1, ..., k-1,
0, 1, ...), so every fold samples the whole smile and each held-out quote has
fitted neighbours on both sides.

* in-sample error      - the usual calibration error (all quotes used to fit)
* out-of-sample error  - error on quotes the fit never saw
* gap / ratio          - how much worse unseen quotes are; a large gap means
                         the parameters bend to individual quotes (overfitting)

Errors are root-mean-square implied-volatility points, as in the calibration.
"""

import numpy as np

from montecarlo.calibrate import MODEL_NAMES, N_PARAMS, fit_all, rms_vol_pts
from validation.criteria import parsimonious_choice

DEFAULT_FOLDS = 5


def fold_ids(n, k):
    """Fold number of each of `n` strike-sorted quotes: dealt round-robin."""
    return np.arange(n) % k


def folds_for(n, k=DEFAULT_FOLDS):
    """Fold count actually used: at most one fold per quote (leave-one-out)."""
    return int(max(2, min(k, n)))


def verdict(in_sample, out_of_sample):
    """Plain-language reading of the in-sample vs out-of-sample errors (vol points).

    Some gap is normal - an unseen quote can't be fitted exactly - so the bands
    allow for a ratio of about 1.5 (or 0.25 vol points) before calling it overfitting.
    """
    if out_of_sample <= max(1.5 * in_sample, in_sample + 0.25):
        return "generalises"
    if out_of_sample <= max(2.5 * in_sample, in_sample + 0.75):
        return "mild overfit"
    return "overfits"


def cross_validate(m, k=DEFAULT_FOLDS, full=None):
    """In-sample and out-of-sample errors of every model on Market `m`.

    `full` = parameter vectors already fitted to all quotes (fitted here if absent);
    they also warm-start each fold's refit, which keeps this quick.
    """
    n = len(m)
    full = full or fit_all(m)
    k = folds_for(n, k)
    ids = fold_ids(n, k)
    held = {name: np.full(n, np.nan) for name in MODEL_NAMES}
    for f in range(k):
        test = ids == f
        xs = fit_all(m.subset(~test), warm=full)
        tm = m.subset(test)
        for name in MODEL_NAMES:
            held[name][test] = tm.iv_error(tm.prices(name, xs[name]))

    models = {}
    for name in MODEL_NAMES:
        ins = rms_vol_pts(m.iv_error(m.prices(name, full[name])))
        oos = rms_vol_pts(held[name])
        models[name] = {
            "params": N_PARAMS[name],
            "inSampleVolPts": round(ins, 4),
            "outOfSampleVolPts": round(oos, 4),
            "gapVolPts": round(oos - ins, 4),
            "ratio": round(oos / max(ins, 0.01), 3),
            "heldOutErrorsVolPts": (held[name] * 100).round(3).tolist(),
            "verdict": verdict(ins, oos),
        }
    return {
        "folds": k,
        "quotes": n,
        "strikes": m.K.tolist(),
        "models": models,
        "bestInSample": min(models, key=lambda x: models[x]["inSampleVolPts"]),
        "bestOutOfSample": min(models, key=lambda x: models[x]["outOfSampleVolPts"]),
        # Fewest parameters among models that tie on unseen quotes.
        "preferred": parsimonious_choice(models, N_PARAMS),
    }
