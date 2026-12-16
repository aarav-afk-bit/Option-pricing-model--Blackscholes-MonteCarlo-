"""Plain-language summary of the validation results."""

NAMES = {"blackScholes": "Black-Scholes", "heston": "Heston", "jumps": "Merton jumps"}


def headline(cv, criteria):
    """One or two sentences: which model to trust and whether any is overfitting."""
    models = cv["models"]
    ins, oos, pref = cv["bestInSample"], cv["bestOutOfSample"], cv["preferred"]
    p = models[pref]
    parts = []
    if ins != oos:
        parts.append(
            f"{NAMES[ins]} fits today's quotes most closely ({models[ins]['inSampleVolPts']:.2f} vol pts) "
            f"but {NAMES[oos]} is better on strikes it never saw "
            f"({models[oos]['outOfSampleVolPts']:.2f} vs {models[ins]['outOfSampleVolPts']:.2f}) - "
            f"{NAMES[ins]}'s extra flexibility is fitting noise."
        )
    if pref == "blackScholes":
        parts.append(
            f"No model beats a single volatility on unseen strikes by a meaningful margin, "
            f"so Black-Scholes ({p['outOfSampleVolPts']:.2f} vol pts out of sample) is the honest choice."
        )
    else:
        bs = models["blackScholes"]["outOfSampleVolPts"]
        parts.append(
            f"{NAMES[pref]}'s {p['params']} parameters earn their keep: {p['outOfSampleVolPts']:.2f} vol pts "
            f"on unseen strikes against {bs:.2f} for Black-Scholes."
        )
    overfit = [NAMES[n] for n, v in models.items() if v["verdict"] == "overfits"]
    if overfit:
        parts.append(f"Overfitting warning: {', '.join(overfit)} - error on hidden strikes is far above the fit error.")
    if criteria[pref]["dBIC"] and criteria[pref]["dBIC"] >= 6:
        parts.append(f"(BIC disagrees and prefers {NAMES[min(criteria, key=lambda n: criteria[n]['bic'])]}.)")
    return " ".join(parts)
