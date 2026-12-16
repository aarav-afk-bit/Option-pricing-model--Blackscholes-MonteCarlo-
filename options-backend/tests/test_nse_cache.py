"""NSEClient's response cache: freshness, expiry, the size bound and the stale fallback."""

import pytest

import nse_client


def make_client(monkeypatch, ttl=5, max_entries=3):
    clock = {"now": 1000.0}
    monkeypatch.setattr(nse_client.time, "time", lambda: clock["now"])
    monkeypatch.setattr(nse_client.NSEClient, "_refresh_session", lambda self: None)  # stay offline
    client = nse_client.NSEClient(cache_ttl_seconds=ttl, max_cache_entries=max_entries)
    return client, clock


def counting_fetch(calls, value):
    def fetch():
        calls.append(value)
        return value
    return fetch


def test_fresh_entries_are_served_from_cache(monkeypatch):
    client, clock = make_client(monkeypatch)
    calls = []
    assert client._cached("a", counting_fetch(calls, 1)) == 1
    clock["now"] += 4
    assert client._cached("a", counting_fetch(calls, 2)) == 1
    assert calls == [1]


def test_expired_entries_are_refetched(monkeypatch):
    client, clock = make_client(monkeypatch)
    calls = []
    client._cached("a", counting_fetch(calls, 1))
    clock["now"] += 5
    assert client._cached("a", counting_fetch(calls, 2)) == 2
    assert calls == [1, 2]


def test_expired_entries_are_pruned_on_write(monkeypatch):
    client, clock = make_client(monkeypatch)
    client._cached("old1", lambda: 1)
    client._cached("old2", lambda: 2)
    clock["now"] += 10
    client._cached("new", lambda: 3)
    assert list(client._cache) == ["new"]


def test_size_is_bounded_and_least_recently_used_goes_first(monkeypatch):
    client, clock = make_client(monkeypatch, ttl=60, max_entries=3)
    for key in ("a", "b", "c"):
        client._cached(key, lambda k=key: k)
    client._cached("a", lambda: "unused")  # touch "a" so "b" is now the oldest
    client._cached("d", lambda: "d")
    assert list(client._cache) == ["c", "a", "d"]
    assert len(client._cache) == 3


def failing_fetch():
    raise RuntimeError("NSE request failed (last status: 403)")


def test_last_good_answer_stands_in_when_nse_fails(monkeypatch):
    client, clock = make_client(monkeypatch)
    client.stale_ttl = 900
    client._cached("chain", counting_fetch([], {"spot": 1}))
    clock["now"] += 60                       # past the 5 s cache, NSE now failing
    client.begin_request()
    assert client._cached("chain", failing_fetch) == {"spot": 1}
    assert client.stale_age() == 60
    client.begin_request()                   # a new request starts clean
    assert client.stale_age() is None


def test_too_old_or_unknown_data_is_not_served(monkeypatch):
    client, clock = make_client(monkeypatch)
    client.stale_ttl = 900
    client._cached("chain", counting_fetch([], 1))
    clock["now"] += 901
    with pytest.raises(RuntimeError):
        client._cached("chain", failing_fetch)
    with pytest.raises(RuntimeError):
        client._cached("never-fetched", failing_fetch)


def test_stale_fallback_can_be_turned_off(monkeypatch):
    client, clock = make_client(monkeypatch)
    client.stale_ttl = 0
    client._cached("chain", counting_fetch([], 1))
    clock["now"] += 10
    with pytest.raises(RuntimeError):
        client._cached("chain", failing_fetch)
    assert client._last_good == {}


def test_a_fresh_success_replaces_the_fallback(monkeypatch):
    client, clock = make_client(monkeypatch)
    client.stale_ttl = 900
    client._cached("chain", counting_fetch([], "old"))
    clock["now"] += 10
    client._cached("chain", counting_fetch([], "new"))
    clock["now"] += 10
    client.begin_request()
    assert client._cached("chain", failing_fetch) == "new" and client.stale_age() == 10
