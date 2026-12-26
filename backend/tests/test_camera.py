import asyncio
import threading
from contextlib import aclosing

import pytest
from app import camera
from app.auth import COOKIE
from app.camera import CameraError, Cameras
from app.main import app, auth, db
from app.state import summarize
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect


class FakeReader:
    def __init__(self, fail_after=None):
        self.opened = 0
        self.closed = threading.Event()
        self.fail_after = fail_after

    def __call__(self, host, code):
        self.opened += 1
        try:
            n = 0
            while n != self.fail_after:
                n += 1
                yield b"jpeg%d" % n
                threading.Event().wait(0.005)
            raise CameraError("gone")
        finally:
            self.closed.set()


def test_viewers_share_a_connection_that_closes_when_they_leave(monkeypatch):
    monkeypatch.setattr(camera, "LINGER", 0.02)
    reader = FakeReader()

    async def run():
        cams = Cameras(reader)
        async with aclosing(cams.watch("h", "c")) as a, aclosing(cams.watch("h", "c")) as b:
            assert (await anext(a)).startswith(b"jpeg")
            assert (await anext(b)).startswith(b"jpeg")
        assert reader.opened == 1
        assert await asyncio.to_thread(reader.closed.wait, 2)
        assert not cams._sessions

    asyncio.run(run())


def test_failure_reaches_the_viewer_and_a_retry_reconnects():
    reader = FakeReader(fail_after=2)

    async def run():
        cams = Cameras(reader)
        for _ in range(2):
            with pytest.raises(CameraError, match="gone"):
                async for _jpeg in cams.watch("h", "c"):
                    pass
        assert reader.opened == 2

    asyncio.run(run())


def test_camera_state():
    def state(ipcam):
        return summarize({"serial": "S"}, {"ipcam": ipcam} if ipcam else {}, True, None)["camera"]

    assert state(None) is None
    assert state({"timelapse": "disable"}) is None  # models without RTSP
    assert state({"rtsp_url": "disable"}) == "off"
    assert state({"rtsp_url": "rtsps://1.2.3.4:322/streaming/live/1"}) == "on"


def test_websocket_checks_lock_and_origin(monkeypatch):
    db.upsert_printer("CAMTEST", name="Cam", host="10.0.0.9", access_code="x", enabled=0)
    monkeypatch.setattr("app.main.cameras", Cameras(FakeReader(fail_after=1)))
    client = TestClient(app)  # no lifespan: nothing connects to a printer
    try:
        monkeypatch.setattr(auth, "password", "")
        with client.websocket_connect("/ws/camera/CAMTEST") as ws:
            assert ws.receive_bytes() == b"jpeg1"
            assert ws.receive_json() == {"error": "gone"}
        with (
            pytest.raises(WebSocketDisconnect),
            client.websocket_connect("/ws/camera/CAMTEST", headers={"origin": "http://evil.example"}),
        ):
            pass
        monkeypatch.setattr(auth, "password", "secret")
        with client.websocket_connect("/ws/camera/CAMTEST") as ws:
            assert ws.receive_json()["locked"] is True
        cookie = {"cookie": f"{COOKIE}={auth.make_token()}"}
        with client.websocket_connect("/ws/camera/CAMTEST", headers=cookie) as ws:
            assert ws.receive_bytes() == b"jpeg1"
            assert ws.receive_json() == {"error": "gone"}
    finally:
        db.delete_printer("CAMTEST")
