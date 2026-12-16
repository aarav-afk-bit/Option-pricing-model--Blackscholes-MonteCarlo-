"""/api/validation: cross-validated calibration of the live chain."""

from datetime import date, timedelta

import numpy as np
import pytest
from flask import Flask

import validation.market as market
from montecarlo.heston import HestonParams, heston_prices
from validation_routes import validation_api

EXPIRY = (date.today() + timedelta(days=30)).strftime("%d-%b-%Y")   # a month out, as traded
SPOT = 24512.35
STRIKES = np.arange(22500, 26600, 250, dtype=float)


@pytest.fixture
def client():
    app = Flask(__name__)
    app.register_blueprint(validation_api)
    return app.test_client()


def chain_rows(expiry=EXPIRY, p=None, noise=None):
    """A Heston-generated chain for `expiry`, quoted with a 1% bid-ask spread."""
    days = market.days_to(market.parse_expiry(expiry))
    p = p or HestonParams(v0=0.15 ** 2, theta=0.15 ** 2, kappa=2.0, xi=0.7, rho=-0.7)
    calls = heston_prices(SPOT, STRIKES, days / 365, 0.065, 0.0, p, np.ones_like(STRIKES, bool))
    puts = heston_prices(SPOT, STRIKES, days / 365, 0.065, 0.0, p, np.zeros_like(STRIKES, bool))
    if noise is not None:
        calls, puts = calls * noise, puts * noise[::-1]

    def leg(px):
        return {"lastPrice": round(px, 2), "bidprice": round(px * 0.995, 2), "askPrice": round(px * 1.005, 2)}
    return [{"expiryDate": expiry, "strikePrice": k, "CE": leg(c), "PE": leg(pu)}
            for k, c, pu in zip(STRIKES, calls, puts, strict=True)]


def serve(monkeypatch, chains):
    """Fake NSE: `chains` maps expiry -> rows."""
    def fake(symbol, expiry=None):
        return {"records": {"underlyingValue": SPOT, "data": chains.get(expiry, [])}}
    monkeypatch.setattr(market.nse_client, "get_option_chain", fake)


def test_report_cross_validates_every_model(client, monkeypatch):
    serve(monkeypatch, {EXPIRY: chain_rows()})
    body = client.get(f"/api/validation/nifty?expiry={EXPIRY}&rate=6.5").get_json()
    assert body["symbol"] == "NIFTY" and body["spot"] == SPOT
    cv = body["crossValidation"]
    assert set(cv["models"]) == {"blackScholes", "heston", "jumps"} and cv["folds"] == 5
    assert cv["preferred"] == "heston" and cv["models"]["heston"]["verdict"] == "generalises"
    assert body["criteria"]["heston"]["dBIC"] == 0
    assert body["params"]["heston"]["rho"] == pytest.approx(-0.7, abs=0.05)
    assert "Heston" in body["headline"] and body["elapsedMs"] > 0
    assert body["smileDegree"]["chosenDegree"] >= 2
    assert body["arbitrage"]["clean"]
    assert body["reliability"]["grade"] in "ABCD" and 0 <= body["reliability"]["score"] <= 100


def test_folds_setting(client, monkeypatch):
    serve(monkeypatch, {EXPIRY: chain_rows()})
    body = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&folds=3").get_json()
    assert body["crossValidation"]["folds"] == 3


@pytest.mark.parametrize("query, status", [
    ("", 400), ("expiry=2099-12-30", 400), (f"expiry={EXPIRY}&rate=abc", 400), (f"expiry={EXPIRY}&folds=1", 400),
])
def test_rejects_bad_input(client, monkeypatch, query, status):
    serve(monkeypatch, {EXPIRY: chain_rows()})
    assert client.get(f"/api/validation/NIFTY?{query}").status_code == status


def test_too_few_quotes(client, monkeypatch):
    serve(monkeypatch, {EXPIRY: chain_rows()[:3]})
    res = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}")
    assert res.status_code == 422 and "at least 5" in res.get_json()["error"]


def test_nse_failure(client, monkeypatch):
    def down(*a, **k):
        raise RuntimeError("NSE unreachable")
    monkeypatch.setattr(market.nse_client, "get_option_chain", down)
    res = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}")
    assert res.status_code == 502 and "NSE unreachable" in res.get_json()["error"]


def test_registered_on_the_main_app():
    from app import app
    assert any(rule.rule == "/api/validation/<symbol>" for rule in app.url_map.iter_rules())


def test_stability_report(client, monkeypatch):
    serve(monkeypatch, {EXPIRY: chain_rows()})
    body = client.get(f"/api/validation/NIFTY/stability?expiry={EXPIRY}&samples=8").get_json()
    assert body["samples"] == 8 and body["quotes"] > 5
    h = body["models"]["heston"]
    assert h["status"] == "stable" and set(h["params"]) == {"vol0", "xi", "rho"}
    assert set(body["recovery"]) == {"heston", "jumps"} and body["recovery"]["heston"]["recovered"]
    assert client.get(f"/api/validation/NIFTY/stability?expiry={EXPIRY}&samples=500").status_code == 400


def test_next_expiry_check(client, monkeypatch):
    later = (date.today() + timedelta(days=65)).strftime("%d-%b-%Y")
    serve(monkeypatch, {EXPIRY: chain_rows(), later: chain_rows(later)})
    body = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&nextExpiry={later}").get_json()
    cx = body["crossExpiry"]
    assert cx["expiry"] == later and cx["bestTransfer"] == "heston"
    assert cx["models"]["heston"]["transferVolPts"] < 0.2
    assert client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&nextExpiry={EXPIRY}").status_code == 400
    # An empty next expiry is reported, not fatal.
    empty = (date.today() + timedelta(days=95)).strftime("%d-%b-%Y")
    cx = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&nextExpiry={empty}").get_json()["crossExpiry"]
    assert "at least 5" in cx["error"]
    assert client.get(f"/api/validation/NIFTY?expiry={EXPIRY}").get_json()["crossExpiry"] is None


def test_contract_under_each_model(client, monkeypatch):
    serve(monkeypatch, {EXPIRY: chain_rows()})
    body = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&strike=24500&type=put").get_json()
    c = body["contract"]
    assert c["strike"] == 24500 and c["type"] == "put"
    assert set(c["models"]) == {"blackScholes", "heston", "jumps"} and c["models"]["heston"]["delta"] < 0
    assert client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&strike=24500&type=straddle").status_code == 400
    assert client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&strike=-5").status_code == 400


def test_stability_price_band(client, monkeypatch):
    serve(monkeypatch, {EXPIRY: chain_rows()})
    body = client.get(f"/api/validation/NIFTY/stability?expiry={EXPIRY}&samples=6&strike=24500&type=call").get_json()
    band = body["priceBand"]
    assert band["strike"] == 24500 and band["type"] == "call"
    assert band["models"]["heston"]["low"] <= band["models"]["heston"]["high"]
    assert client.get(f"/api/validation/NIFTY/stability?expiry={EXPIRY}&samples=6").get_json()["priceBand"] is None


def test_replay_of_previous_parameters(client, monkeypatch):
    serve(monkeypatch, {EXPIRY: chain_rows()})
    body = client.get(f"/api/validation/NIFTY?expiry={EXPIRY}&prevHeston=0.15,0.7,-0.7&prevBlackScholes=0.14"
                      "&prevJumps=bad&prevAt=2026-12-05T10:00:00Z").get_json()
    rp = body["replay"]
    assert set(rp["models"]) == {"heston", "blackScholes"} and rp["previousAt"].startswith("2026-12-05")
    assert rp["models"]["heston"]["replayVolPts"] < 0.1          # same market as the parameters
    assert client.get(f"/api/validation/NIFTY?expiry={EXPIRY}").get_json()["replay"] is None
