"""Gzip compression of API responses."""

import gzip
import json

import pytest
from flask import Flask, jsonify

from compression import accepts_gzip, init_compression


@pytest.fixture
def client():
    app = Flask(__name__)
    init_compression(app)

    @app.get("/big")
    def big():
        return jsonify({"values": [{"strike": k, "lastPrice": 10.5, "openInterest": 1200} for k in range(300)]})

    @app.get("/small")
    def small():
        return jsonify({"ok": True})

    @app.get("/error")
    def error():
        return jsonify({"error": "x" * 5000}), 400

    return app.test_client()


def test_large_json_is_gzipped_when_accepted(client):
    res = client.get("/big", headers={"Accept-Encoding": "gzip, deflate, br"})
    assert res.headers["Content-Encoding"] == "gzip"
    assert "Accept-Encoding" in res.headers["Vary"]
    assert json.loads(gzip.decompress(res.data))["values"][-1]["strike"] == 299
    assert int(res.headers["Content-Length"]) == len(res.data)
    plain = client.get("/big")
    assert "Content-Encoding" not in plain.headers and len(res.data) < len(plain.data) / 3


def test_small_bodies_and_errors_are_left_alone(client):
    for path in ("/small", "/error"):
        res = client.get(path, headers={"Accept-Encoding": "gzip"})
        assert "Content-Encoding" not in res.headers
        assert res.get_json()


@pytest.mark.parametrize("header, ok", [
    ("gzip", True), ("deflate, gzip;q=0.8", True), ("*", True), ("br", False), ("", False),
    (None, False), ("gzip;q=0", False), ("gzip; q=0.0", False), ("identity", False),
])
def test_accept_encoding_parsing(header, ok):
    assert accepts_gzip(header) is ok


def test_main_app_compresses_the_chain(monkeypatch):
    from app import app
    import nse_client
    rows = [{"expiryDate": "30-Dec-2099", "strikePrice": k, "CE": {"lastPrice": 10.0}, "PE": {"lastPrice": 10.0}}
            for k in range(20000, 30000, 50)]
    chain = {"records": {"underlyingValue": 24500, "expiryDates": ["30-Dec-2099"], "data": rows}}
    monkeypatch.setattr(nse_client.nse_client, "get_option_chain", lambda symbol, expiry=None: chain)
    res = app.test_client().get("/api/option-chain/NIFTY", headers={"Accept-Encoding": "gzip"})
    assert res.status_code == 200 and res.headers["Content-Encoding"] == "gzip"
    assert len(json.loads(gzip.decompress(res.data))["strikes"]) == 200
