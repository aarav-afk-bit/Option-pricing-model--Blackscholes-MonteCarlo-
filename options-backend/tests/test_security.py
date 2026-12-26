"""Symbol validation and response headers on every route."""

import pytest

import mc_routes
import nse_client
from app import app


@pytest.fixture
def client():
    return app.test_client()


@pytest.mark.parametrize("path", [
    "/api/option-chain/{s}", "/api/analyze/{s}?strike=100&expiry=30-Dec-2099",
    "/api/term-structure/{s}", "/api/montecarlo/calibrate/{s}?expiry=30-Dec-2099",
])
@pytest.mark.parametrize("bad", ["NIFTY<script>", "A" * 21, "NI FTY", "NIFTY%3B", "%E2%82%B9"])
def test_malformed_symbols_are_refused_before_nse(client, monkeypatch, path, bad):
    def never(*a, **k):
        raise AssertionError("NSE must not be called for a malformed symbol")
    monkeypatch.setattr(nse_client.nse_client, "get_option_chain", never)
    monkeypatch.setattr(nse_client.nse_client, "get_expiries", never)
    monkeypatch.setattr(mc_routes.nse_client, "get_option_chain", never)
    res = client.get(path.format(s=bad))
    assert res.status_code in (400, 404)       # 404: the URL itself doesn't match a route (e.g. a ";")
    if res.status_code == 400:
        assert "symbol must be" in res.get_json()["error"]


@pytest.mark.parametrize("good", ["NIFTY", "m&m", "BAJAJ-AUTO", "M%26M", "NIFTY_NEXT50"])
def test_real_symbol_shapes_pass(client, monkeypatch, good):
    monkeypatch.setattr(nse_client.nse_client, "get_option_chain",
                        lambda symbol, expiry=None: (_ for _ in ()).throw(RuntimeError("offline")))
    assert client.get(f"/api/option-chain/{good}").status_code == 502     # reached the NSE call


def test_live_data_is_never_cached_but_the_symbol_list_may_be(client):
    health = client.get("/api/health")
    assert health.headers["Cache-Control"] == "no-store"
    assert health.headers["X-Content-Type-Options"] == "nosniff"
    assert health.headers["Referrer-Policy"] == "no-referrer"
    assert health.headers["X-Frame-Options"] == "DENY"
    assert client.get("/api/symbols").headers["Cache-Control"] == "public, max-age=3600"
    assert client.get("/api/option-chain/BAD<>").headers["Cache-Control"] == "no-store"
