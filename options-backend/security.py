"""
Request checks and response headers shared by every API route.

* Symbols: every route with a <symbol> takes it from the URL and sends it on
  to NSE. Anything that can't be an NSE symbol (letters, digits, & _ - and at
  most 20 characters, e.g. M&M, BAJAJ-AUTO) is refused with a clear 400 here,
  instead of being forwarded and coming back as a confusing NSE error.
* Caching: prices are live, so API responses are marked no-store - a browser
  or proxy must never show yesterday's chain from its cache. The static symbol
  list is the exception and may be cached for an hour.
* Hardening: nosniff (JSON is never treated as HTML or script), no referrer
  leaks, and no framing.
"""

import re

from flask import jsonify, request

SYMBOL = re.compile(r"^[A-Z0-9&_-]{1,20}$")
CACHEABLE = {"/api/symbols": "public, max-age=3600"}


def init_security(app):
    @app.before_request
    def check_symbol():
        symbol = (request.view_args or {}).get("symbol")
        if symbol is not None and not SYMBOL.match(symbol.upper()):
            return jsonify({"error": "symbol must be 1-20 letters, digits or & _ - (e.g. NIFTY, M&M, BAJAJ-AUTO)",
                            "status": 400}), 400
        return None

    @app.after_request
    def headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("Referrer-Policy", "no-referrer")
        response.headers.setdefault("X-Frame-Options", "DENY")
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = CACHEABLE.get(request.path, "no-store")
        return response
    return app
