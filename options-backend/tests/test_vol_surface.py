"""/api/vol-surface: implied volatility by moneyness and expiry."""

import pytest
from flask import Flask

import analytics_routes
from analytics_routes import analytics_api, iv_at, smile_points

SPOT = 24500.0
EXPIRIES = ["30-Dec-2099", "27-Jan-2100", "24-Feb-2100"]


def row(expiry, strike, ce, pe):
    return {"expiryDate": expiry, "strikePrice": strike,
            "CE": {"impliedVolatility": ce} if ce is not None else None,
            "PE": {"impliedVolatility": pe} if pe is not None else None}


def test_smile_uses_the_out_of_the_money_leg():
    rows = [row("x", 24000, 30.0, 18.0), row("x", 25000, 14.0, 40.0), row("x", 24800, 0, 16.0)]
    assert smile_points(rows, SPOT) == [(24000.0, 18.0), (24800.0, 16.0), (25000.0, 14.0)]   # 24800: call has no IV


def test_interpolates_but_never_extrapolates():
    pts = [(24000.0, 18.0), (25000.0, 14.0)]
    assert iv_at(pts, 24500) == pytest.approx(16.0)
    assert iv_at(pts, 23000) is None and iv_at(pts, 26000) is None


@pytest.fixture
def client(monkeypatch):
    def chain(symbol, expiry=None):
        base = {EXPIRIES[0]: 16.0, EXPIRIES[1]: 15.0, EXPIRIES[2]: 14.5}[expiry]
        rows = [row(expiry, k, base + (SPOT - k) / 500, base + (SPOT - k) / 500) for k in range(22000, 27001, 250)]
        return {"records": {"underlyingValue": SPOT, "data": rows}}
    monkeypatch.setattr(analytics_routes.nse_client, "get_expiries", lambda symbol: EXPIRIES)
    monkeypatch.setattr(analytics_routes.nse_client, "get_option_chain", chain)
    app = Flask(__name__)
    app.register_blueprint(analytics_api)
    return app.test_client()


def test_surface_rows_by_expiry_and_moneyness(client):
    body = client.get("/api/vol-surface/nifty?max=2").get_json()
    assert body["symbol"] == "NIFTY" and len(body["rows"]) == 2
    first = body["rows"][0]
    assert len(first["ivs"]) == len(body["moneyness"])
    atm = body["moneyness"].index(1.0)
    assert first["ivs"][atm] == pytest.approx(16.0)
    assert first["ivs"][0] > first["ivs"][atm] > first["ivs"][-1]       # downside skew
    assert body["rows"][1]["ivs"][atm] == pytest.approx(15.0)


def test_bad_max_and_nse_failure(client, monkeypatch):
    assert client.get("/api/vol-surface/NIFTY?max=x").status_code == 400

    def down(symbol):
        raise RuntimeError("blocked")
    monkeypatch.setattr(analytics_routes.nse_client, "get_expiries", down)
    assert client.get("/api/vol-surface/NIFTY").status_code == 502


def test_registered_on_the_main_app():
    from app import app
    assert any(r.rule == "/api/vol-surface/<symbol>" for r in app.url_map.iter_rules())
