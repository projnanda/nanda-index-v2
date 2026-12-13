"""Every urllib call names this demo: Cloudflare 403s the default ``Python-urllib/*`` (#136)."""

from __future__ import annotations

import urllib.request

import pytest

from concierge import discovery, identity, references, venue
from concierge.discovery import USER_AGENT


class _Resp:
    status = 200

    def read(self, _n=None):
        return b'{"record": null, "receipts": []}'

    def __enter__(self):
        return self

    def __exit__(self, *_):
        return False


@pytest.fixture
def sent(monkeypatch):
    """The requests each call hands to the network, which is stubbed."""
    seen: list[object] = []

    def fake(request, timeout=None, **_):
        seen.append(request)
        return _Resp()

    monkeypatch.setattr(urllib.request, "urlopen", fake)
    monkeypatch.setattr(discovery, "_resolve", lambda _host: ["93.184.216.34"])
    monkeypatch.setattr(discovery, "_open", fake)
    return seen


@pytest.mark.parametrize(
    "call",
    [
        lambda: discovery.fetch_json("https://index.test/api/v1/search?q=x", timeout=1),
        lambda: identity.resolve("https://index.test", "urn:ai:key:uX/agent"),
        lambda: identity._post("https://index.test/v1/register", {}, timeout=1),
        lambda: references.probe_all([references.Reference("x", "Test", "https://x.test", "/health")]),
        lambda: venue.fetch_receipt("https://v.test", "r-1"),
    ],
    ids=["fetch_json", "resolve", "register", "probe", "fetch_receipt"],
)
def test_every_outbound_request_names_the_demo(sent, call):
    call()
    [request] = sent
    assert isinstance(request, urllib.request.Request)
    assert request.get_header("User-agent") == USER_AGENT
