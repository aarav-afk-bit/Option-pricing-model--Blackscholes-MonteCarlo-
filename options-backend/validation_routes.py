"""
Model validation API: does the calibration describe the market, or memorise it?

  GET /api/validation/<symbol>?expiry=DD-Mon-YYYY&rate=&div=&folds=&nextExpiry=DD-Mon-YYYY&strike=&type=
  GET /api/validation/<symbol>/stability?expiry=DD-Mon-YYYY&rate=&div=&samples=&strike=&type=

Calibrates Black-Scholes, Heston and Merton to that expiry's live chain, then
reports for each model the in-sample error, the k-fold out-of-sample error,
information criteria (AIC/AICc/BIC) and a verdict, plus a headline saying
which model the evidence supports, and the smile polynomial degree chosen by
leave-one-out cross-validation, static no-arbitrage checks on the quotes, the
forward / dividend yield implied by put-call parity and the risk-neutral
distribution implied by the cross-validated smile, plus a runs test on each
model's misses (systematic misses = underfitting) and each model's error
against the bid-ask noise floor. With strike (and type=call|put) it also prices
that contract under every calibrated model, with smile-consistent Greeks.
`reliability` sums the checks up as a 0-100 score with the reasons. With
prevBlackScholes=vol, prevHeston=vol,xi,rho, prevJumps=vol,lam,mean,spread (and
prevAt) it replays an earlier calibration on today's quotes.
With nextExpiry, the parameters are also
tested on that (later) expiry's quotes. /stability recalibrates on bootstrap
resamples of the quotes and reports how far each parameter moves, and runs a
self-test: can each model recover its own parameters from prices it generated
plus realistic noise? With strike/type it turns the parameter uncertainty into
a price range for that contract. (Slower, so it is a separate call.) Rate and div are percentages.

Both endpoints share the Monte Carlo Lab's per-visitor rate limit (a default
report costs 3 units, a 20-sample stability check 6) and serve identical
requests from a 60-second cache, which costs nothing.
"""

import time

from flask import Blueprint, jsonify, request

from mc_routes import BadInput, _num
from montecarlo.calibrate import MODEL_NAMES, N_PARAMS, fit_all, params_dict, prepare, select_quotes
from ratelimit import rate_limited
from validation.arbitrage import static_arbitrage
from validation.bootstrap import DEFAULT_SAMPLES, stability
from validation.cache import cached
from validation.contract import contract_view, price_band
from validation.criteria import information_criteria
from validation.crossval import DEFAULT_FOLDS, cross_validate
from validation.density import implied_density
from validation.market import ChainUnavailable, days_to, load_market, load_rows, parse_expiry
from validation.noise import noise_floor
from validation.parity import implied_forward
from validation.recovery import parameter_recovery
from validation.replay import QUERY_KEYS, parse_vector, replay
from validation.report import headline
from validation.residuals import residual_diagnostics
from validation.score import reliability
from validation.smile import smile_degree_cv
from validation.term import cross_expiry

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


def next_expiry_check(meta, xs):
    """Cross-expiry test on the `nextExpiry` chain, or a note why it could not run."""
    expiry = request.args.get("nextExpiry", "")
    if not expiry:
        return None
    try:
        days = days_to(parse_expiry(expiry))
    except ValueError:
        raise ApiError(400, "nextExpiry must be DD-Mon-YYYY") from None
    if days <= meta["days"]:
        raise ApiError(400, "nextExpiry must be after expiry")
    try:
        _spot, rows = load_rows(meta["symbol"], expiry)
        # Same spot as the calibration so only the expiry differs.
        test = prepare(select_quotes(rows, meta["spot"]), meta["spot"], days / 365, meta["rate"], meta["div"])
    except (ChainUnavailable, ValueError) as exc:
        return {"expiry": expiry, "days": days, "error": str(exc)}
    return {"expiry": expiry, "days": days, **cross_expiry(xs, test)}


def requested_contract():
    """(strike, is_call) from `strike`/`type`, or None when no strike is given."""
    if not (request.args.get("strike") or "").strip():
        return None
    kind = request.args.get("type", "call").lower()
    if kind not in ("call", "put"):
        raise ApiError(400, "type must be 'call' or 'put'")
    try:
        return _num("strike", low=0.01, high=1e7), kind == "call"
    except BadInput as exc:
        raise ApiError(400, str(exc)) from None


def contract_check(m, xs):
    """The requested contract under each calibrated model, or None."""
    contract = requested_contract()
    return contract_view(m, xs, *contract) if contract else None


def replay_check(m, xs):
    """Earlier parameters sent back by the dashboard (prevHeston=vol,xi,rho ...), replayed on today's quotes."""
    previous = {name: parse_vector(request.args.get(key), name) for name, key in QUERY_KEYS.items()}
    result = replay(m, xs, {name: v for name, v in previous.items() if v is not None})
    if result:
        result["previousAt"] = request.args.get("prevAt", "")[:40]
    return result


def int_arg(name, default, low, high):
    try:
        return int(_num(name, default, low=low, high=high))
    except BadInput as exc:
        raise ApiError(400, str(exc)) from None


def _report_cost():
    """Rate-limit units (a 50,000-path lab run = 1): every model is refitted once per fold."""
    try:
        folds = float(request.args.get("folds") or DEFAULT_FOLDS)
    except ValueError:
        return 1.0                       # malformed: the view rejects it with 400
    return 1 + 0.4 * folds if 2 <= folds <= 20 else 1.0


def _stability_cost():
    """About one unit per five bootstrap refits, plus the recovery self-test."""
    try:
        samples = float(request.args.get("samples") or DEFAULT_SAMPLES)
    except ValueError:
        return 1.0                       # malformed: the view rejects it with 400
    return 2 + samples / 5 if 5 <= samples <= 60 else 1.0


@validation_api.get("/api/validation/<symbol>")
@cached
@rate_limited(_report_cost)
def validation_report(symbol):
    started = time.perf_counter()
    folds = int_arg("folds", DEFAULT_FOLDS, 2, 20)
    meta, m, rows = request_market(symbol.upper())
    xs = fit_all(m)
    cv = cross_validate(m, folds, full=xs)
    criteria = information_criteria({name: m.iv_error(m.prices(name, xs[name])) for name in MODEL_NAMES}, N_PARAMS)
    smile = smile_degree_cv(m)
    report = {
        **meta,
        "quotes": m.quotes(),
        "params": {name: params_dict(name, xs[name]) for name in MODEL_NAMES},
        "crossValidation": cv,
        "criteria": criteria,
        "headline": headline(cv, criteria),
        "crossExpiry": next_expiry_check(meta, xs),
        "smileDegree": smile,
        "density": implied_density(m, smile["chosenDegree"]),
        "residuals": residual_diagnostics(m, xs),
        "noise": noise_floor(m, xs, cv),
        "contract": contract_check(m, xs),
        "replay": replay_check(m, xs),
        "arbitrage": static_arbitrage(rows, m.S, m.T, m.r, m.q),
        "parity": implied_forward(rows, m.S, m.T, m.r, m.q),
        "elapsedMs": round((time.perf_counter() - started) * 1000, 1),
    }
    report["reliability"] = reliability(report)
    return jsonify(report)


@validation_api.get("/api/validation/<symbol>/stability")
@cached
@rate_limited(_stability_cost)
def stability_report(symbol):
    started = time.perf_counter()
    samples = int_arg("samples", DEFAULT_SAMPLES, 5, 60)
    meta, m, _rows = request_market(symbol.upper())
    xs = fit_all(m)
    contract = requested_contract()
    result, draws = stability(m, xs, samples)
    return jsonify({
        **meta,
        "quotes": len(m),
        **result,
        "recovery": parameter_recovery(m, xs),
        "priceBand": price_band(m, draws, *contract) if contract else None,
        "elapsedMs": round((time.perf_counter() - started) * 1000, 1),
    })
