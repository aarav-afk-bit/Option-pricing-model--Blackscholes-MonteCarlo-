"""
Gzip for API responses.

The option chain and the Monte Carlo Lab's results (convergence series and
simulated price paths) are tens of kilobytes of JSON, which shrinks 2-5x
with gzip - noticeable on a phone connection, and free for the browser to
undo. Flask doesn't compress on its own, so an after_request hook does it
when the client accepts gzip and the body is worth compressing.
"""

import gzip

from flask import request

MIN_BYTES = 1024          # below this, the gzip header costs more than it saves
COMPRESS_LEVEL = 6        # zlib's default trade-off between size and CPU
TYPES = ("application/json", "text/")


def accepts_gzip(header):
    """True if an Accept-Encoding header allows gzip (honouring an explicit q=0)."""
    for part in (header or "").lower().split(","):
        name, _, params = part.strip().partition(";")
        if name.strip() in ("gzip", "*"):
            q = params.replace(" ", "")
            return not (q.startswith("q=0") and q.strip("q=0.") == "")
    return False


def init_compression(app):
    @app.after_request
    def gzip_response(response):
        response.vary.add("Accept-Encoding")     # caches must keep compressed and plain copies apart
        if (response.status_code < 200 or response.status_code >= 300 or response.direct_passthrough
                or "Content-Encoding" in response.headers or not response.mimetype.startswith(TYPES)
                or not accepts_gzip(request.headers.get("Accept-Encoding"))):
            return response
        body = response.get_data()
        if len(body) < MIN_BYTES:
            return response
        response.set_data(gzip.compress(body, compresslevel=COMPRESS_LEVEL))
        response.headers["Content-Encoding"] = "gzip"
        return response
    return app
