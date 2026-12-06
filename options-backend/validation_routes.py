"""
Model validation API: does the calibration describe the market, or memorise it?

  GET /api/validation/<symbol>?expiry=DD-Mon-YYYY&rate=&div=&folds=
  GET /api/validation/<symbol>/stability?expiry=DD-Mon-YYYY&rate=&div=&samples=

Calibrates Black-Scholes, Heston and Merton to that expiry's live chain, then
reports for each model the in-sample error, the k-fold out-of-sample error,
information criteria (AIC/AICc/BIC) and a verdict, plus a headline saying
which model the evidence supports. /stability recalibrates on bootstrap
resamples of the quotes and reports how far each parameter moves (slower, so
it is a separate call). Rate and div are percentages.
"""

import time

from flask import Blueprint, jsonify, request

from mc_routes import BadInput, _num
from montecarlo.calibrate import MODEL_NAMES, N_PARAMS, fit_all, params_dict
from validation.bootstrap import DEFAULT_SAMPLES, stability
from validation.criteria import information_criteria
from validation.crossval import DEFAULT_FOLDS, cross_validate
from validation.market import ChainUnavailable, load_market, parse_expiry
from validation.report import headline

validation_api = Blueprint("validation", __name__)


class ApiError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


@validation_api.errorhandler(ApiError)
def api_error(exc):
    return jsonify({"error": str(exc)}), exc.status


def request_market(symbol):
    """Market for the expiry/rate/div in the query string, or ApiError (400 / 422 / 502)."""
    try:
        expiry = request.args.get("expiry", "")
        parse_expiry(expiry)
        rate = _num("rate", 6.5, low=-5, high=50) / 100
        div = _num("div", 0.0, low=0, high=50) / 100
    except BadInput as exc:
        raise ApiError(400, str(exc)) from None
    except ValueError:
        raise ApiError(400, "expiry (DD-Mon-YYYY) is required") from None
    try:
        m, spot, rows, days = load_market(symbol, expiry, rate, div)
    except ChainUnavailable as exc:
        raise ApiError(502, str(exc)) from None
    except ValueError as exc:
        raise ApiError(422, str(exc)) from None
    return {"symbol": symbol, "expiry": expiry, "spot": spot, "days": days, "rate": rate, "div": div}, m, rows


def int_arg(name, default, low, high):
    try:
        return int(_num(name, default, low=low, high=high))
    except BadInput as exc:
        raise ApiError(400, str(exc)) from None


@validation_api.get("/api/validation/<symbol>")
def validation_report(symbol):
    started = time.perf_counter()
    folds = int_arg("folds", DEFAULT_FOLDS, 2, 20)
    meta, m, _rows = request_market(symbol.upper())
    xs = fit_all(m)
    cv = cross_validate(m, folds, full=xs)
    criteria = information_criteria({name: m.iv_error(m.prices(name, xs[name])) for name in MODEL_NAMES}, N_PARAMS)
    return jsonify({
        **meta,
        "quotes": m.quotes(),
        "params": {name: params_dict(name, xs[name]) for name in MODEL_NAMES},
        "crossValidation": cv,
        "criteria": criteria,
        "headline": headline(cv, criteria),
        "elapsedMs": round((time.perf_counter() - started) * 1000, 1),
    })


@validation_api.get("/api/validation/<symbol>/stability")
def stability_report(symbol):
    started = time.perf_counter()
    samples = int_arg("samples", DEFAULT_SAMPLES, 5, 60)
    meta, m, _rows = request_market(symbol.upper())
    xs = fit_all(m)
    result, _draws = stability(m, xs, samples)
    return jsonify({
        **meta,
        "quotes": len(m),
        **result,
        "elapsedMs": round((time.perf_counter() - started) * 1000, 1),
    })
