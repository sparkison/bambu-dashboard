import time
from types import SimpleNamespace

import av
import pytest
from app import timelapse
from app.db import Database
from app.timelapse import Timelapses, pick_times, read_frames, write_video

END = 1_800_000_000


def make_recording(path, seconds=60, shade=128):
    """One frame a second, every one a key frame."""
    with av.open(str(path), "w", format="mp4") as out:
        stream = out.add_stream("libx264", rate=1, options={"g": "1"})
        encoder = stream.codec_context
        encoder.width, encoder.height, encoder.pix_fmt = 320, 180, "yuv420p"
        for i in range(seconds):
            frame = av.VideoFrame(320, 180, "yuv420p")
            for plane in frame.planes:
                plane.update(bytes([shade]) * plane.buffer_size)
            frame.pts = i
            out.mux(stream.encode(frame))
        out.mux(stream.encode())


@pytest.fixture
def drive(tmp_path, monkeypatch):
    """Two back-to-back one-minute recordings, then one that was cut off."""
    make_recording(tmp_path / "a.mp4", shade=60)
    make_recording(tmp_path / "b.mp4", shade=200)
    (tmp_path / "c.mp4").write_bytes((tmp_path / "a.mp4").read_bytes()[:500])
    recordings = [("a.mp4", END - 60.0), ("b.mp4", float(END)), ("c.mp4", END + 60.0)]
    monkeypatch.setattr(timelapse, "PrinterFiles",
                        lambda host, code: SimpleNamespace(recordings=lambda: recordings, close=lambda: None))
    monkeypatch.setattr(timelapse, "RemoteFile", lambda files, path: (tmp_path / path).open("rb"))
    return tmp_path


def test_pick_times_limits_the_length():
    assert len(pick_times(0, 60)) == 30
    assert len(pick_times(0, 100_000)) == timelapse.MAX_FRAMES
    assert pick_times(5, 5) == []


def test_frames_come_from_the_recording_that_covers_the_moment(drive):
    recordings = timelapse.PrinterFiles("", "").recordings()
    times = [END - 500, END - 90, END - 30, END + 30]  # before, first, second, cut off
    frames = list(read_frames(lambda p: (drive / p).open("rb"), recordings, times))
    assert [round(bytes(f.planes[0])[0], -1) for f in frames] == [60, 200]
    assert [round(f.time) for f in frames] == [30, 30]


def test_video_is_h264(drive):
    frames = read_frames(lambda p: (drive / p).open("rb"), [("a.mp4", END)], [END - 40, END - 20])
    assert write_video(frames, drive / "out.mp4") == 2
    with av.open(str(drive / "out.mp4")) as video:
        assert video.streams.video[0].codec_context.name == "h264"


def test_makes_videos_only_for_recorded_finished_prints(drive, tmp_path):
    db = Database(tmp_path / "t.db")

    def task(id_, start, end, status=2, serial="S"):
        return {"id": id_, "printer_serial": serial, "status": status, "start_time": start, "end_time": end,
                "filaments": [], "raw": {}}

    now = int(time.time())
    db.upsert_tasks([
        task("1", END - 110, END - 5),
        task("2", END - 1000, END - 100),  # mostly not recorded
        task("3", END - 110, END - 5, status=1),
        task("4", END - 110, END - 5, serial="other"),
        task("5", END - 110, now + 10_000_000_000),
    ])
    t = Timelapses(db, None, tmp_path / "out", 1e9)
    original = timelapse.time
    timelapse.time = SimpleNamespace(time=lambda: END + 1000)
    try:
        t.make_missing({"serial": "S", "host": "h", "access_code": "c"})
    finally:
        timelapse.time = original
    assert t.ready() == {"1"}
    assert t.path("1") and not t.path("2") and not t.path("../t")
    assert t._attempts == {"2": timelapse.MAX_ATTEMPTS}
    assert [p.name for p in (tmp_path / "out").iterdir()] == ["1.mp4"]


def test_no_usb_drive_is_not_a_failed_attempt(tmp_path, monkeypatch):
    db = Database(tmp_path / "t.db")
    db.upsert_tasks([{"id": "1", "printer_serial": "S", "status": 2, "start_time": 1000, "end_time": 2000,
                      "filaments": [], "raw": {}}])

    def unreachable(host, code):
        raise OSError("no route")

    monkeypatch.setattr(timelapse, "PrinterFiles", unreachable)
    t = Timelapses(db, None, tmp_path / "out", 1e9)
    t.make_missing({"serial": "S", "host": "h", "access_code": "c"})
    assert not t._attempts and not t.ready()


def test_video_is_locked_and_supports_seeking(tmp_path, monkeypatch):
    from app import main
    from app.auth import COOKIE
    from fastapi.testclient import TestClient

    (tmp_path / "7.mp4").write_bytes(b"0123456789")
    monkeypatch.setattr(main, "timelapses", Timelapses(main.db, None, tmp_path, 1e9))
    monkeypatch.setattr(main.auth, "password", "secret")
    client = TestClient(main.app)
    assert client.get("/api/timelapses/7").status_code == 401
    assert client.delete("/api/timelapses/7").status_code == 401
    client.cookies.set(COOKIE, main.auth.make_token())
    part = client.get("/api/timelapses/7", headers={"Range": "bytes=2-4"})
    assert part.status_code == 206 and part.content == b"234"
    assert client.get("/api/timelapses/8").status_code == 404
    assert client.delete("/api/timelapses/7").status_code == 200
    assert client.delete("/api/timelapses/7").status_code == 404
    assert not list(tmp_path.glob("*.mp4"))


def test_removed_videos_make_room_and_are_not_made_again(tmp_path):
    db = Database(tmp_path / "t.db")
    db.upsert_tasks([{"id": str(i), "printer_serial": "S", "status": 2, "start_time": i * 1000,
                      "end_time": i * 1000 + 500, "filaments": [], "raw": {}} for i in range(1, 7)])
    out = tmp_path / "out"
    out.mkdir()
    for i in (5, 2, 4, 3):  # not the order they were printed in
        (out / f"{i}.mp4").write_bytes(b"x" * 100)
    t = Timelapses(db, None, out, 250)
    t.prune()
    assert t.ready() == {"4", "5"}
    assert t.delete("5") and not t.delete("5")
    # 1-3 are too old, 5 was deleted by hand; only the new print is left to make
    assert [x["id"] for x in t._missing("S")] == ["6"]

    (out / "6.mp4").write_bytes(b"x" * 1000)  # over the limit all by itself
    t.prune()
    assert t.ready() == {"6"}
