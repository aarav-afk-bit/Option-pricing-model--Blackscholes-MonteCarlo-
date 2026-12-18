"""GET /api lists every endpoint with its description."""

import pytest

from api_index import DESCRIPTIONS
from app import app


@pytest.fixture
def client():
    return app.test_client()


@pytest.mark.parametrize("path", ["/", "/api", "/api/"])
def test_index_lists_the_endpoints(client, path):
    body = client.get(path).get_json()
    paths = {e["path"]: e for e in body["endpoints"]}
    for expected in ("/api/health", "/api/option-chain/<symbol>", "/api/analyze/<symbol>", "/api/montecarlo",
                     "/api/term-structure/<symbol>", "/api/validation/<symbol>"):
        assert expected in paths
    assert paths["/api/montecarlo"]["methods"] == ["GET"]
    assert "Live option chain" in paths["/api/option-chain/<symbol>"]["description"]
    assert all(e["path"].startswith("/api") for e in body["endpoints"])
    described = {e["path"]: e["description"] for e in body["endpoints"]}
    for path in DESCRIPTIONS:
        assert described.get(path), f"{path} has no description"


def test_index_is_sorted_and_describes_itself(client):
    endpoints = client.get("/api").get_json()["endpoints"]
    assert [e["path"] for e in endpoints] == sorted(e["path"] for e in endpoints)
    assert next(e for e in endpoints if e["path"] == "/api")["description"] == "This list of endpoints."
