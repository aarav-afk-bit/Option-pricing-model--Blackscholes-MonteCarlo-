"""
GET /api - a list of every endpoint the backend serves.

Opening the backend's URL in a browser used to give a 404, which looks like
a broken deploy. /api (and /) now answer with each endpoint's method, path
and the first line of its description, read from the code itself so the
list can't go out of date - handy for checking a deploy, and for anyone
calling the API from their own scripts.
"""

import inspect

from flask import Blueprint, current_app, jsonify

api_index = Blueprint("api_index", __name__)

# For views without a docstring of their own.
DESCRIPTIONS = {
    "/api/health": "Liveness check (the frontend calls it to wake a sleeping server).",
    "/api/montecarlo": "Price one contract with Black-Scholes and every Monte Carlo model side by side "
                       "(spot, strike, days, rate, div, vol, type, paths, seed, model settings).",
    "/api/montecarlo/calibrate/<symbol>": "Fit Black-Scholes, Heston and Merton to one expiry's live chain "
                                          "(expiry, rate, div).",
    "/api/term-structure/<symbol>": "At-the-money implied volatility and expected move for the next expiries (max).",
    "/api/validation/<symbol>": "Overfitting report for the calibrated models on one expiry's live chain "
                                "(expiry, rate, div, folds).",
}


def summary(view):
    """First paragraph of a view's docstring, on one line."""
    doc = inspect.getdoc(view) or ""
    return " ".join(doc.split("\n\n")[0].split())


def endpoints(app):
    out = []
    for rule in app.url_map.iter_rules():
        if rule.endpoint == "static" or not rule.rule.startswith("/api") or rule.rule == "/api/":
            continue
        view = app.view_functions.get(rule.endpoint)
        methods = sorted(m for m in rule.methods if m not in ("HEAD", "OPTIONS"))
        text = (summary(view) if view else "") or DESCRIPTIONS.get(rule.rule, "")
        out.append({"path": rule.rule, "methods": methods, "description": text})
    return sorted(out, key=lambda e: e["path"])


@api_index.get("/")
@api_index.get("/api")
@api_index.get("/api/")
def index():
    """This list of endpoints."""
    return jsonify({
        "name": "Options Terminal backend",
        "docs": "https://github.com/aarav-afk-bit/Option-pricing-model--Blackscholes-MonteCarlo-/tree/main/options-backend",
        "endpoints": endpoints(current_app),
    })
