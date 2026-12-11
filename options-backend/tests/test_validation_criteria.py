"""Information criteria and the parsimony rule penalise extra parameters."""

import math

import numpy as np
import pytest

from montecarlo.calibrate import bs_prices, calibrate
from montecarlo.heston import HestonParams, heston_prices
from validation.criteria import information_criteria, parsimonious_choice, strength

K_PARAMS = {"blackScholes": 1, "heston": 3, "jumps": 4}


def test_equal_errors_favour_the_model_with_fewer_parameters():
    err = np.full(20, 0.004)
    ic = information_criteria({name: err for name in K_PARAMS}, K_PARAMS)
    assert ic["blackScholes"]["dBIC"] == 0 and ic["jumps"]["dBIC"] > ic["heston"]["dBIC"] > 0
    assert ic["heston"]["bic"] - ic["blackScholes"]["bic"] == pytest.approx(2 * math.log(20), abs=1e-3)
    assert sum(v["weight"] for v in ic.values()) == pytest.approx(1, abs=1e-3)
    assert ic["blackScholes"]["weight"] > ic["heston"]["weight"] > ic["jumps"]["weight"]


def test_a_much_better_fit_outweighs_the_penalty():
    ic = information_criteria({"blackScholes": np.full(20, 0.02), "heston": np.full(20, 0.001)},
                              {"blackScholes": 1, "heston": 3})
    assert ic["heston"]["dBIC"] == 0 and ic["blackScholes"]["evidence"] == "ruled out"
    assert ic["heston"]["weight"] > 0.999


def test_aicc_is_undefined_when_parameters_use_up_the_data():
    ic = information_criteria({"jumps": np.full(5, 0.01), "blackScholes": np.full(5, 0.02)},
                              {"jumps": 4, "blackScholes": 1})
    assert ic["jumps"]["aicc"] is None and ic["jumps"]["weight"] == 0


@pytest.mark.parametrize("delta, label", [(0.5, "about as good"), (3, "weaker"), (8, "much weaker"), (12, "ruled out")])
def test_strength_labels(delta, label):
    assert strength(delta) == label


def test_parsimony_rule_prefers_the_simpler_of_tied_models():
    cv = {"blackScholes": {"outOfSampleVolPts": 0.52}, "heston": {"outOfSampleVolPts": 0.50},
          "jumps": {"outOfSampleVolPts": 0.49}}
    assert parsimonious_choice(cv, K_PARAMS) == "blackScholes"
    cv["blackScholes"]["outOfSampleVolPts"] = 2.0
    assert parsimonious_choice(cv, K_PARAMS) == "heston"


S, T, R = 24512.35, 30 / 365, 0.065
STRIKES = np.arange(22500, 26600, 250, dtype=float)
CALLS = STRIKES >= S


def quotes(prices):
    return [{"strike": float(k), "type": "call" if c else "put", "market": float(p)}
            for k, c, p in zip(STRIKES, CALLS, prices, strict=True) if p >= 0.5]


def test_calibration_no_longer_rewards_fitting_noise():
    noisy = bs_prices(S, STRIKES, T, R, 0.0, 0.14, CALLS) * np.random.default_rng(1).uniform(0.95, 1.05, len(STRIKES))
    result = calibrate(quotes(noisy), S, T, R)
    assert result["bestInSample"] != "blackScholes"      # the extra knobs shave a little noise...
    assert result["best"] == "blackScholes"              # ...but not enough to pay for themselves
    assert all("bic" in fit for fit in result["fits"].values())


def test_calibration_still_picks_heston_on_a_heston_smile():
    true = HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.6, rho=-0.6)
    noise = np.random.default_rng(2).uniform(0.98, 1.02, len(STRIKES))
    noisy = heston_prices(S, STRIKES, T, R, 0.0, true, CALLS) * noise
    assert calibrate(quotes(noisy), S, T, R)["best"] == "heston"
