"""Reliability score: deductions add up to the number."""

from validation.score import reliability


def report(**overrides):
    base = {
        "crossValidation": {"quotes": 20, "preferred": "heston",
                            "models": {"heston": {"verdict": "generalises"}}},
        "arbitrage": {"violations": [], "checks": 80},
        "parity": {"outliers": [], "inputConsistent": True, "impliedDividendYield": 0.0, "inputDividendYield": 0.0},
        "residuals": {"heston": {"pattern": "random"}},
        "noise": {"models": {"heston": {"outOfSampleRatio": 1.1}}},
        "density": {"negativeDensityStrikes": []},
    }
    base.update(overrides)
    return base


def test_a_clean_report_scores_full_marks():
    r = reliability(report())
    assert r["score"] == 100 and r["grade"] == "A" and r["factors"] == []


def test_every_problem_costs_points_and_says_why():
    r = reliability(report(
        crossValidation={"quotes": 10, "preferred": "heston", "models": {"heston": {"verdict": "overfits"}}},
        arbitrage={"violations": [{}] * 8, "checks": 80},
        parity={"outliers": [24000.0], "inputConsistent": False,
                "impliedDividendYield": 0.012, "inputDividendYield": 0.0},
        residuals={"heston": {"pattern": "systematic"}},
        noise={"models": {"heston": {"outOfSampleRatio": 4.0}}},
        density={"negativeDensityStrikes": [23000.0]},
    ))
    names = [f["name"] for f in r["factors"]]
    assert names == ["Few quotes", "Inconsistent quotes", "Parity outliers", "Dividend input", "Overfitting",
                     "Underfitting", "Misfit vs spread", "Smile shape"]
    assert r["score"] == max(0, 100 + sum(f["points"] for f in r["factors"]))
    assert r["grade"] == "D" and r["label"] == "low"
    assert "1.20%" in r["factors"][3]["detail"]


def test_missing_sections_are_skipped():
    r = reliability(report(arbitrage=None, parity=None, residuals=None, noise=None, density=None))
    assert r["score"] == 100
