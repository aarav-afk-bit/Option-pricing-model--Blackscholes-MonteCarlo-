"""
One reliability score for today's analysis, with the reasons.

Every check in the report says something about how far the model results
for this expiry can be trusted. The score starts at 100 and loses points
for each problem found, so the reasons add up to the number:

* too few liquid quotes to calibrate on
* quotes that break static no-arbitrage rules (stale or bad data)
* put-call parity outliers, or a dividend input the market disagrees with
* the preferred model overfitting (cross-validation) or missing the smile's
  shape (systematic residuals)
* unseen-strike error far above the bid-ask noise floor
* a smile curve that implies negative probabilities

It grades the inputs and fit, not the trade: a high score means the models
describe today's prices well, not that any price is going to move.
"""


def _factor(points, name, detail):
    return {"points": int(points), "name": name, "detail": detail}


def reliability(report):
    cv = report["crossValidation"]
    pref = cv["preferred"]
    factors = []

    n = cv["quotes"]
    if n < 8:
        factors.append(_factor(-25, "Few quotes", f"only {n} liquid out-of-the-money quotes to fit"))
    elif n < 12:
        factors.append(_factor(-12, "Few quotes", f"{n} liquid quotes: parameters are loosely pinned"))
    elif n < 16:
        factors.append(_factor(-5, "Quote count", f"{n} liquid quotes"))

    arb = report.get("arbitrage")
    if arb and arb["violations"]:
        share = len(arb["violations"]) / max(arb["checks"], 1)
        factors.append(_factor(-min(25, max(3, round(200 * share))), "Inconsistent quotes",
                               f"{len(arb['violations'])} of {arb['checks']} no-arbitrage checks fail"))

    parity = report.get("parity")
    if parity:
        if parity["outliers"]:
            factors.append(_factor(-min(9, 3 * len(parity["outliers"])), "Parity outliers",
                                   f"{len(parity['outliers'])} strike(s) with a stale call or put"))
        if not parity["inputConsistent"]:
            factors.append(_factor(-5, "Dividend input",
                                   f"the market implies {parity['impliedDividendYield'] * 100:.2f}% carry, "
                                   f"not the {parity['inputDividendYield'] * 100:.2f}% entered"))

    verdict = cv["models"][pref]["verdict"]
    if verdict != "generalises":
        factors.append(_factor(-10 if verdict == "mild overfit" else -20, "Overfitting",
                               "the preferred model's error on unseen strikes is well above its fit error "
                               f"({verdict})"))

    residuals = report.get("residuals")
    if residuals and residuals[pref]["pattern"] == "systematic":
        factors.append(_factor(-10, "Underfitting",
                               "even the preferred model misses the smile in a systematic pattern"))

    noise = report.get("noise")
    if noise and "outOfSampleRatio" in noise["models"][pref]:
        ratio = noise["models"][pref]["outOfSampleRatio"]
        if ratio > 1.5:
            factors.append(_factor(-10 if ratio > 3 else -5, "Misfit vs spread",
                                   f"unseen-strike error is {ratio:.1f}x the bid-ask noise floor"))

    density = report.get("density")
    if density and density["negativeDensityStrikes"]:
        factors.append(_factor(-5, "Smile shape", "the smile curve implies negative probabilities somewhere"))

    score = max(0, 100 + sum(f["points"] for f in factors))
    grade = "A" if score >= 85 else "B" if score >= 70 else "C" if score >= 50 else "D"
    label = {"A": "high", "B": "good", "C": "use with care", "D": "low"}[grade]
    return {"score": score, "grade": grade, "label": label, "factors": factors}
