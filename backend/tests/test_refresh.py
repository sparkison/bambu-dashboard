import importlib
import math
from types import SimpleNamespace

from fastapi.testclient import TestClient


def test_refresh_has_a_cooldown_and_works_while_locked(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("ADMIN_PASSWORD", "secret")
    import app.config
    import app.main

    importlib.reload(app.config)
    main = importlib.reload(app.main)
    calls = []

    async def sync():
        calls.append("cloud")

    main.cloud = SimpleNamespace(status=lambda: {"connected": True, "last_error": None}, sync=sync)
    main.printers.connections = {"S": SimpleNamespace(pushall=lambda: calls.append("printer"))}
    client = TestClient(main.app)  # no "with": the real connections aren't started

    assert client.post("/api/refresh").json()["refreshed"] is True
    second = client.post("/api/refresh").json()
    assert second["refreshed"] is False and 0 < second["retry_in"] <= main.REFRESH_COOLDOWN
    assert calls == ["printer", "cloud"]

    main._last_refresh = -math.inf
    assert client.post("/api/refresh").json()["refreshed"] is True
    assert calls == ["printer", "cloud"] * 2
