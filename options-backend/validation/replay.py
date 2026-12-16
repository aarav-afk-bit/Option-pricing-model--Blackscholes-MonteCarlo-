"""
Out-of-time replay: how well does an earlier calibration price today's chain?

The real test of a model is the future. The dashboard keeps the parameters
from the last check of each symbol and expiry on the user's device and sends
them back with the next one; here they price the current quotes unchanged
and are compared with a fresh fit. Parameters that described something real
keep working as the price and time move on; parameters that were fitted to
the noise of one moment lose their edge first - a model that won the
in-sample contest by overfitting usually loses this one.
"""

import math

import numpy as np

from montecarlo.calibrate import MODEL_NAMES, N_PARAMS, params_dict, rms_vol_pts

QUERY_KEYS = {"blackScholes": "prevBlackScholes", "heston": "prevHeston", "jumps": "prevJumps"}


def parse_vector(text, name):
    """'0.15,0.6,-0.6' -> parameter vector for `name`, or None if absent/invalid."""
    try:
        values = [float(v) for v in (text or "").split(",")]
    except ValueError:
        return None
    if len(values) != N_PARAMS[name] or not all(math.isfinite(v) for v in values) or values[0] <= 0:
        return None
    return np.array(values)


def replay(m, xs, previous):
    """`previous` = {name: old parameter vector}; models without one are skipped."""
    models = {}
    for name in MODEL_NAMES:
        old = previous.get(name)
        if old is None:
            continue
        with np.errstate(all="ignore"):
            replayed = rms_vol_pts(m.iv_error(m.prices(name, old)))
        refit = rms_vol_pts(m.iv_error(m.prices(name, xs[name])))
        if not math.isfinite(replayed):
            continue
        old_p, new_p = params_dict(name, old), params_dict(name, xs[name])
        models[name] = {
            "replayVolPts": round(replayed, 4),
            "refitVolPts": round(refit, 4),
            "penaltyVolPts": round(replayed - refit, 4),
            "previous": old_p,
            "drift": {k: round(new_p[k] - old_p[k], 5) for k in old_p
                      if isinstance(old_p[k], float) and k not in ("v0", "theta", "kappa")},
        }
    if not models:
        return None
    return {"models": models, "bestReplay": min(models, key=lambda n: models[n]["replayVolPts"])}
