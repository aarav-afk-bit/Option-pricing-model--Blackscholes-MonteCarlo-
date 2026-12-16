"""
The noise floor: how precisely do the quotes themselves pin down a price?

A quote is a bid and an ask; the "market price" used for fitting is their
mid, but anything between them is an equally valid price. Half the spread,
converted to implied-volatility points (half-spread / vega), is therefore the
precision of the data. Comparing each model's error with it says what kind
of error it is:

* well inside the spread  - the model is matching mid-prices more finely than
                            they are known: it is fitting noise
* about the spread        - as good as the data allows
* well above the spread   - a real misfit the spread cannot explain

The unseen-strike (cross-validated) error is compared the same way: a model
whose out-of-sample error already sits at the noise floor cannot be improved
by adding parameters.
"""

import numpy as np

from montecarlo.calibrate import MODEL_NAMES


def reading(ratio):
    if ratio < 0.5:
        return "inside the spread"
    if ratio <= 1.5:
        return "at the noise floor"
    return "above the noise floor"


def noise_floor(m, xs, cv=None):
    known = m.half_spread > 0
    if known.sum() < 3:
        return None
    floor = m.half_spread[known] / m.vega[known] * 100            # vol points
    floor_rms = float(np.sqrt(np.mean(floor ** 2)))
    models = {}
    for name in MODEL_NAMES:
        err = (m.iv_error(m.prices(name, xs[name])) * 100)[known]
        rms = float(np.sqrt(np.mean(err ** 2)))
        entry = {
            "insideSpreadShare": round(float(np.mean(np.abs(err) <= floor)), 4),
            "ratio": round(rms / floor_rms, 3),
            "reading": reading(rms / floor_rms),
        }
        if cv is not None:
            held = np.asarray(cv["models"][name]["heldOutErrorsVolPts"], dtype=float)[known]
            oos = float(np.sqrt(np.mean(held ** 2)))
            entry["outOfSampleRatio"] = round(oos / floor_rms, 3)
            entry["outOfSampleReading"] = reading(oos / floor_rms)
        models[name] = entry
    return {"noiseFloorVolPts": round(floor_rms, 4), "quotesWithSpread": int(known.sum()), "models": models}
