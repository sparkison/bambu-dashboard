def test_tokens(tmp_path, monkeypatch):
    from app import config
    from app.auth import Auth
    from app.db import Database

    db = Database(tmp_path / "t.db")
    monkeypatch.setattr(config, "ADMIN_PASSWORD", "hunter2")
    a = Auth(db)
    assert a.required
    assert a.check_password("hunter2") and not a.check_password("hunter3")
    token = a.make_token()
    assert a.valid(token)
    assert not a.valid(token[:-1] + ("0" if token[-1] != "0" else "1"))
    assert not a.valid("12.abc") and not a.valid(None)
    # changing the password invalidates existing sessions
    monkeypatch.setattr(config, "ADMIN_PASSWORD", "new-password")
    assert not Auth(db).valid(token)
    # no password: nothing required
    monkeypatch.setattr(config, "ADMIN_PASSWORD", "")
    assert not Auth(db).required


def test_admin_guard(tmp_path, monkeypatch):
    from app import config

    monkeypatch.setattr(config, "DATA_DIR", tmp_path)
    from fastapi.testclient import TestClient

    from app import main

    monkeypatch.setattr(main.auth, "password", "hunter2")
    c = TestClient(main.app)  # no lifespan: no printer connections or cloud sync

    assert c.get("/api/auth").json() == {"required": True, "authenticated": False}
    assert c.get("/api/costs").status_code == 200  # reading stays open
    assert c.put("/api/costs", json={"waste_pct": 5}).status_code == 401
    assert c.post("/api/spools", json={"name": "PLA", "type": "PLA"}).status_code == 401

    assert c.post("/api/auth/login", json={"password": "nope"}).status_code == 401
    assert c.post("/api/auth/login", json={"password": "hunter2"}).status_code == 200
    assert c.get("/api/auth").json()["authenticated"] is True
    assert c.put("/api/costs", json={"waste_pct": 5}).json()["settings"]["waste_pct"] == 5

    c.post("/api/auth/logout")
    assert c.put("/api/costs", json={"waste_pct": 6}).status_code == 401
