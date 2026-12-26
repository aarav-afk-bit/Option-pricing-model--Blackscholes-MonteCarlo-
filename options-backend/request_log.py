"""
One log line per API request, with its time.

gunicorn (as run on Render) keeps no access log, so the logs showed nothing
about traffic: not which requests came in, not which were slow. NSE is the
usual reason a request is slow, and "the app is slow" reports are hard to
pin down without timings. Each request now logs

    GET /api/analyze/NIFTY?strike=24500&... 200 412 ms

at INFO (WARNING once it takes REQUEST_LOG_SLOW_MS, default 3000), and
answers with a Server-Timing header (app;dur=<ms>), which browser developer
tools and monitoring can read to separate server time from network time. Health checks are not logged unless they fail:
the frontend's wake-up loop calls them often.
"""

import logging
import os
import time

from flask import g, request

log = logging.getLogger("options_terminal.requests")
QUIET_PATHS = {"/api/health"}


def _slow_ms():
    try:
        return max(float(os.environ.get("REQUEST_LOG_SLOW_MS", 3000)), 0.0)
    except ValueError:
        return 3000.0


def init_request_log(app):
    slow = _slow_ms()

    @app.before_request
    def start_timer():
        g.request_started = time.perf_counter()

    @app.after_request
    def log_request(response):
        started = g.pop("request_started", None)
        if started is None:
            return response
        ms = (time.perf_counter() - started) * 1000
        response.headers["Server-Timing"] = f"app;dur={ms:.1f}"
        if request.path in QUIET_PATHS and response.status_code < 400:
            return response
        level = logging.WARNING if ms >= slow else logging.INFO
        log.log(level, "%s %s %s %.0f ms", request.method, request.full_path.rstrip("?"), response.status_code, ms)
        return response
    return app
