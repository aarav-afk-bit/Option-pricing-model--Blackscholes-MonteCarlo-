"""Per-request log lines and the Server-Timing header."""

import logging
import time

import pytest
from flask import Flask

from request_log import init_request_log


@pytest.fixture
def client(monkeypatch):
    monkeypatch.setenv("REQUEST_LOG_SLOW_MS", "50")
    app = Flask(__name__)
    init_request_log(app)

    @app.get("/api/fast")
    def fast():
        return {"ok": True}

    @app.get("/api/slow")
    def slow():
        time.sleep(0.08)
        return {"ok": True}

    @app.get("/api/health")
    def health():
        return {"status": "ok"}

    @app.get("/api/broken")
    def broken():
        return {"error": "x"}, 502

    return app.test_client()


def test_each_request_is_logged_with_its_time(client, caplog):
    caplog.set_level(logging.INFO, logger="options_terminal.requests")
    res = client.get("/api/fast?strike=24500&expiry=30-Dec-2099")
    assert res.headers["Server-Timing"].startswith("app;dur=")
    (record,) = caplog.records
    assert record.levelno == logging.INFO
    assert record.getMessage().startswith("GET /api/fast?strike=24500&expiry=30-Dec-2099 200 ")
    assert record.getMessage().endswith(" ms")


def test_slow_requests_are_warnings(client, caplog):
    caplog.set_level(logging.INFO, logger="options_terminal.requests")
    client.get("/api/slow")
    assert caplog.records[-1].levelno == logging.WARNING


def test_health_checks_are_quiet_unless_they_fail(client, caplog):
    caplog.set_level(logging.INFO, logger="options_terminal.requests")
    client.get("/api/health")
    assert caplog.records == []
    client.get("/api/broken")
    assert "502" in caplog.records[-1].getMessage()


def test_main_app_sends_server_timing():
    from app import app
    assert "Server-Timing" in app.test_client().get("/api/health").headers
