"""
A short-lived response cache for the validation endpoints.

A validation report refits every model several times (about a second; the
stability check several seconds). Pressing the button twice, or two people
looking at the same symbol, should not redo that work: identical requests
within CACHE_SECONDS get the stored response, marked with X-Cache: HIT.
The NSE chain itself is only refreshed every few seconds anyway.

Kept in memory per Flask app (one gunicorn worker), at most MAX_ENTRIES
responses, oldest evicted first. Only successful responses are stored.
"""

import threading
import time
from functools import wraps

from flask import Response, current_app, request

CACHE_SECONDS = 60
MAX_ENTRIES = 64


class ResponseCache:
    def __init__(self, ttl=CACHE_SECONDS, max_entries=MAX_ENTRIES, clock=time.monotonic):
        self.ttl, self.max_entries, self.clock = ttl, max_entries, clock
        self._items = {}            # key -> (expires_at, body, mimetype)
        self._lock = threading.Lock()

    def get(self, key):
        with self._lock:
            item = self._items.get(key)
            if item and item[0] > self.clock():
                return item
            self._items.pop(key, None)
            return None

    def put(self, key, body, mimetype):
        with self._lock:
            self._items.pop(key, None)
            self._items[key] = (self.clock() + self.ttl, body, mimetype)
            while len(self._items) > self.max_entries:
                del self._items[next(iter(self._items))]


def _cache():
    ext = current_app.extensions
    if "validation_cache" not in ext:
        ext["validation_cache"] = ResponseCache()
    return ext["validation_cache"]


def cached(view):
    """Serve identical requests (same path and query) from the cache for CACHE_SECONDS.
    Apply outside the rate limiter, so a cached answer costs the visitor nothing."""
    @wraps(view)
    def wrapper(*args, **kwargs):
        key = request.full_path
        hit = _cache().get(key)
        if hit:
            return Response(hit[1], mimetype=hit[2], headers={"X-Cache": "HIT"})
        response = current_app.make_response(view(*args, **kwargs))
        if response.status_code == 200:
            _cache().put(key, response.get_data(), response.mimetype)
        response.headers["X-Cache"] = "MISS"
        return response
    return wrapper
