"""
Out-of-time check: do parameters fitted to one expiry price the next one?

Cross-validation hides strikes of the same expiry. A harder test hides a whole
expiry: calibrate on the selected expiry, then price the following expiry's
quotes with the same parameters. A model that captures how the market really
behaves (volatility level, skew from the vol-price correlation, jump risk)
should carry over reasonably; one whose parameters were bent to fit a single
smile will not. The error is compared with a fresh fit to the next expiry, so
the "transfer penalty" is what was lost by not refitting.
"""

from montecarlo.calibrate import MODEL_NAMES, fit_all, rms_vol_pts


def cross_expiry(xs, test, test_fit=None):
    """Errors on Market `test` of parameter vectors `xs` fitted to another expiry."""
    test_fit = test_fit or fit_all(test)
    models = {}
    for name in MODEL_NAMES:
        transfer = rms_vol_pts(test.iv_error(test.prices(name, xs[name])))
        refit = rms_vol_pts(test.iv_error(test.prices(name, test_fit[name])))
        models[name] = {
            "transferVolPts": round(transfer, 4),
            "refitVolPts": round(refit, 4),
            "penaltyVolPts": round(transfer - refit, 4),
        }
    return {
        "quotes": len(test),
        "models": models,
        "bestTransfer": min(models, key=lambda n: models[n]["transferVolPts"]),
    }
