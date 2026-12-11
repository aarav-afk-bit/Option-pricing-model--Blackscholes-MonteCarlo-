"""
Parameter stability: bootstrap the calibration.

If a parameter is genuinely pinned down by the market, small changes to the
set of quotes barely move it. If it is not, the optimiser is free to trade it
off against the others and it jumps around - a classic sign of overfitting
(too many parameters for what one expiry's smile can tell apart).

Each bootstrap sample draws the quotes with replacement (some twice, some not
at all) and recalibrates. For every parameter we report the 90% range of the
refitted values as a share of its allowed range, and whether the fit sits on
one of its limits (the optimiser wanted to go further than allowed - the
value there is a boundary, not an estimate).
"""

import numpy as np

from montecarlo.calibrate import MODEL_NAMES, bounds_for, fit_all

DEFAULT_SAMPLES = 20

# (name in the parameter vector order, label) of the parameters each model actually fits.
PARAMETERS = {
    "blackScholes": [("vol", "Volatility")],
    "heston": [("vol0", "Volatility"), ("xi", "Vol of vol ξ"), ("rho", "Correlation ρ")],
    "jumps": [("vol", "Normal volatility"), ("lam", "Jumps per year"), ("jump_mean", "Average jump"),
              ("jump_vol", "Jump size spread")],
}

STABLE, LOOSE = 0.10, 0.35   # 90% range as a share of the allowed range
SEVERITY = ["stable", "loose", "at limit", "unidentified"]


def status(share, at_bound):
    if at_bound:
        return "at limit"
    if share <= STABLE:
        return "stable"
    if share <= LOOSE:
        return "loose"
    return "unidentified"


def resample_fits(m, full, samples=DEFAULT_SAMPLES, seed=0):
    """Parameter vectors refitted on `samples` bootstrap resamples of the quotes."""
    rng = np.random.default_rng(seed)
    n = len(m)
    out = {name: [] for name in MODEL_NAMES}
    for _ in range(samples):
        idx = np.sort(rng.integers(0, n, n))
        if len(np.unique(idx)) < 5:
            continue
        xs = fit_all(m.subset(idx), warm=full)
        for name in MODEL_NAMES:
            out[name].append(np.asarray(xs[name], dtype=float))
    return {name: np.array(v) for name, v in out.items()}


def summarise(full, draws, flat):
    """Per model and parameter: estimate, 90% bootstrap range, share of allowed range, status."""
    models = {}
    for name in MODEL_NAMES:
        lo, hi = (np.asarray(b, dtype=float) for b in bounds_for(name, flat))
        params = {}
        for i, (key, label) in enumerate(PARAMETERS[name]):
            est = float(full[name][i])
            values = draws[name][:, i] if len(draws[name]) else np.array([est])
            p05, p95 = (float(v) for v in np.percentile(values, [5, 95]))
            span = float(hi[i] - lo[i])
            share = (p95 - p05) / span
            at_bound = min(est - lo[i], hi[i] - est) < 0.01 * span
            params[key] = {
                "label": label, "estimate": est, "low": p05, "high": p95,
                "rangeShare": round(share, 4), "atBound": bool(at_bound), "status": status(share, at_bound),
            }
        worst = max((p["status"] for p in params.values()), key=SEVERITY.index)
        models[name] = {"params": params, "status": worst}
    return models


def stability(m, full, samples=DEFAULT_SAMPLES, seed=0):
    draws = resample_fits(m, full, samples, seed)
    flat = float(full["blackScholes"][0])
    return {"samples": int(len(draws["blackScholes"])), "models": summarise(full, draws, flat)}, draws
