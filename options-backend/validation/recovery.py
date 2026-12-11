"""
Self-test: can the calibration recover parameters it already knows?

Take each model as fitted, generate prices from it at today's strikes, add
noise the size of that model's real misses, and calibrate again. If the
parameters come back, the chain carries enough information to determine
them. If they don't - even though the data came from that very model - the
fitted values are an artefact of the optimiser and the noise, and reading
meaning into them (say, "the market expects 3 jumps a year") is
overfitting.
"""

from dataclasses import replace

import numpy as np

from montecarlo.calibrate import bounds_for, fit_model, rms_vol_pts
from validation.bootstrap import PARAMETERS

DEFAULT_TRIALS = 6
TOLERANCE = 0.10       # recovered within 10% of the parameter's allowed range
MIN_NOISE = 0.001      # 0.1 vol points: even a perfect fit faces quote rounding


def parameter_recovery(m, full, trials=DEFAULT_TRIALS, seed=1, models=("heston", "jumps")):
    rng = np.random.default_rng(seed)
    flat = float(full["blackScholes"][0])
    out = {}
    for name in models:
        truth = np.asarray(full[name], dtype=float)
        clean = m.prices(name, truth)
        noise = max(rms_vol_pts(m.iv_error(clean)) / 100, MIN_NOISE)
        lo, hi = (np.asarray(b, dtype=float) for b in bounds_for(name, flat))
        found = []
        for _ in range(trials):
            synthetic = replace(m, market=np.maximum(clean + m.vega * rng.normal(0, noise, len(m)), 0.01))
            found.append(fit_model(name, synthetic, flat=flat, x0=truth))
        found = np.array(found)
        params = {}
        for i, (key, label) in enumerate(PARAMETERS[name]):
            span = hi[i] - lo[i]
            miss = np.abs(found[:, i] - truth[i]) / span
            params[key] = {
                "label": label, "truth": float(truth[i]),
                "low": float(found[:, i].min()), "high": float(found[:, i].max()),
                "worstMissShare": round(float(miss.max()), 4),
                "recovered": bool(np.all(miss <= TOLERANCE)),
            }
        out[name] = {"noiseVolPts": round(noise * 100, 3), "trials": trials, "params": params,
                     "recovered": all(p["recovered"] for p in params.values())}
    return out
