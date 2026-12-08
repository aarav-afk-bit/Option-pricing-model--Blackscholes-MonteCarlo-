"""The validation endpoints are rate-limited and cache identical requests."""

import pytest
from flask import Flask

import config
import validation.market as market
from test_validation_api import EXPIRY, SPOT, chain_rows
from validation.cache import ResponseCache
from validation_routes import validation_api


@pytest.fixture
def counted(monkeypatch):
    calls = []
    rows = chain_rows()

    def fake(symbol, expiry=None):
        calls.append(expiry)
        return {"records": {"underlyingValue": SPOT, "data": rows}}
    monkeypatch.setattr(market.nse_client, "get_option_chain", fake)
    app = Flask(__name__)
    app.register_blueprint(validation_api)
    return app.test_client(), calls


def test_identical_requests_are_served_from_the_cache(counted):
    client, calls = counted
    first = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&folds=3")
    second = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&folds=3")
    assert first.headers["X-Cache"] == "MISS" and second.headers["X-Cache"] == "HIT"
    assert first.get_json() == second.get_json() and len(calls) == 1
    other = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&folds=5")      # different query: computed
    assert other.headers["X-Cache"] == "MISS" and len(calls) == 2


def test_errors_are_not_cached(counted):
    client, _ = counted
    for _ in range(2):
        res = client.get("/api/validation/NIFTY?expiry=bad")
        assert res.status_code == 400 and res.headers.get("X-Cache") != "HIT"


def test_out_of_range_input_costs_little_and_is_rejected(counted, monkeypatch):
    monkeypatch.setattr(config, "RATE_LIMIT_BURST", 4)
    monkeypatch.setattr(config, "RATE_LIMIT_PER_MINUTE", 1)
    client, _ = counted
    assert client.get(f"/api/validation/NIFTY/stability?expiry={EXPIRY}&samples=500").status_code == 400
    assert client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&folds=99").status_code == 400


def test_rate_limited_per_visitor(counted, monkeypatch):
    monkeypatch.setattr(config, "RATE_LIMIT_BURST", 4)
    monkeypatch.setattr(config, "RATE_LIMIT_PER_MINUTE", 1)
    client, _ = counted
    assert client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&folds=3").status_code == 200   # costs 2.2
    refused = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&folds=4")                    # needs 2.6 more
    assert refused.status_code == 429 and int(refused.headers["Retry-After"]) > 0
    # The answer already computed still comes from the cache, free.
    assert client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&folds=3").status_code == 200


def test_cache_expiry_and_size():
    now = [0.0]
    cache = ResponseCache(ttl=60, max_entries=2, clock=lambda: now[0])
    cache.put("a", b"1", "application/json")
    cache.put("b", b"2", "application/json")
    cache.put("c", b"3", "application/json")
    assert cache.get("a") is None and cache.get("c")[1] == b"3"     # oldest evicted
    now[0] = 61
    assert cache.get("c") is None                                   # expired
