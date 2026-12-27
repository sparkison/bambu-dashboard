"""Time-lapses made from the camera recordings a printer keeps on its USB drive.

The printer records whole prints as a series of ordinary MP4 files (/ipcam). Over FTPS we can jump to
any position in them, so a time-lapse only needs a few hundred single frames, not the gigabytes around
them. Finished videos are stored in the data folder, one per print.
"""
import asyncio
import calendar
import contextlib
import ftplib
import io
import logging
import re
import ssl
import time
from collections.abc import Callable, Iterator
from contextlib import closing
from fractions import Fraction
from pathlib import Path

from .db import Database
from .printers import PrinterManager

log = logging.getLogger(__name__)

FOLDER = "/ipcam"
RECORDING = re.compile(r"ipcam-record\..+\.mp4")
TIMEOUT = 20
FPS = 30
MAX_FRAMES = 20 * FPS
MIN_STEP = 2.0  # seconds of printing between two frames, at least
MIN_COVERAGE = 0.5  # don't make a video when most of the print wasn't recorded
MAX_RECORDING = 2 * 3600  # seconds; the P2S starts a new file every 10-16 minutes
HEIGHT = 720
CHECK_INTERVAL = 300  # seconds
SETTLE = 120  # seconds after a print until its last recording is surely complete
MAX_ATTEMPTS = 3
FINISHED = (2, 3)  # cloud task status: success, failed

# Settings that keep removed videos from being made again while their recordings are on the USB drive
DELETED = "timelapses_deleted"  # ids of prints whose video was deleted by hand
CUTOFF = "timelapses_cutoff"  # start time of the newest print whose video had to make way


class PrinterFiles(ftplib.FTP_TLS):
    """The printer's USB drive: FTPS with TLS from the start, and one TLS session for all connections."""

    def __init__(self, host: str, access_code: str):
        # The printer uses a self-signed certificate.
        context = ssl.create_default_context()
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        self._sock = None
        super().__init__(context=context, timeout=TIMEOUT)
        try:
            self.connect(host, 990)
            self.login("bblp", access_code)
            self.prot_p()
        except BaseException:
            self.close()
            raise

    @property
    def sock(self):
        return self._sock

    @sock.setter
    def sock(self, value):
        if value is not None and not isinstance(value, ssl.SSLSocket):
            value = self.context.wrap_socket(value)
        self._sock = value

    def ntransfercmd(self, cmd, rest=None):
        conn, size = ftplib.FTP.ntransfercmd(self, cmd, rest)  # noqa: S321 (it is encrypted, below)
        return self.context.wrap_socket(conn, session=self.sock.session), size

    def recordings(self) -> list[tuple[str, float]]:
        """(path, time the recording ended), oldest first."""
        out = []
        for entry in self.nlst(FOLDER):
            name = entry.rsplit("/", 1)[-1]
            if RECORDING.fullmatch(name):
                path = f"{FOLDER}/{name}"
                stamp = self.voidcmd(f"MDTM {path}").split()[1][:14]
                out.append((path, float(calendar.timegm(time.strptime(stamp, "%Y%m%d%H%M%S")))))
        return sorted(out, key=lambda r: r[1])


class RemoteFile(io.RawIOBase):
    """A file on the printer that can be read from any position without fetching the rest."""

    def __init__(self, files: PrinterFiles, path: str):
        self._files = files
        self._path = path
        files.voidcmd("TYPE I")  # listing a folder switches to text mode, which can't start mid-file
        self._size = files.size(path) or 0
        self._pos = 0
        self._conn: ssl.SSLSocket | None = None
        self._conn_pos = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self._pos

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        self._pos = offset + {io.SEEK_SET: 0, io.SEEK_CUR: self._pos, io.SEEK_END: self._size}[whence]
        return self._pos

    def read(self, size: int = -1) -> bytes:
        if self._pos >= self._size:
            return b""
        if self._conn is None or self._conn_pos != self._pos:
            self._hang_up()
            self._conn = self._files.transfercmd(f"RETR {self._path}", rest=self._pos)
        data = self._conn.recv(min(size, 65536) if size > 0 else 65536)
        if not data:
            raise ConnectionError("the printer ended the transfer early")
        self._pos += len(data)
        self._conn_pos = self._pos
        return data

    def _hang_up(self) -> None:
        if self._conn is not None:
            self._conn.close()
            self._conn = None
            with contextlib.suppress(ftplib.Error):  # "transfer aborted", which is what we wanted
                self._files.voidresp()

    def close(self) -> None:
        if not self.closed:
            try:
                self._hang_up()
            finally:
                super().close()


def pick_times(start: float, end: float) -> list[float]:
    """Evenly spaced moments of a print, one per frame of its time-lapse."""
    count = min(MAX_FRAMES, int((end - start) / MIN_STEP))
    return [start + (end - start) * (i + 0.5) / count for i in range(count)]


def read_frames(open_file: Callable[[str], io.RawIOBase], recordings: list[tuple[str, float]],
                times: list[float]) -> Iterator:
    """The recorded video frame nearest before each of the times; times without a recording are skipped."""
    import av  # large native library; load it only when needed

    todo = list(times)
    for path, ended in recordings:
        if not todo:
            return
        if ended < todo[0] or ended - MAX_RECORDING > todo[-1]:
            continue
        with closing(open_file(path)) as file:
            try:
                video = av.open(file)
            except av.FFmpegError:
                log.info("Skipping %s: not a complete recording", path)
                continue
            with video:
                stream = video.streams.video[0]
                stream.codec_context.skip_frame = "NONKEY"
                began = ended - float(video.duration / av.time_base)
                todo = [t for t in todo if t >= began]
                last = None
                while todo and todo[0] <= ended:
                    offset = int((todo.pop(0) - began) / stream.time_base) + (stream.start_time or 0)
                    video.seek(offset, stream=stream)
                    frame = next(video.decode(stream), None)
                    if frame is not None and frame.pts != last:
                        last = frame.pts
                        yield frame


def write_video(frames: Iterator, path: Path) -> int:
    """Encodes frames as an MP4 that every browser plays; returns how many there were."""
    import av

    count = 0
    with av.open(str(path), "w", format="mp4", options={"movflags": "+faststart"}) as out:
        stream = None
        for frame in frames:
            if stream is None:
                height = min(HEIGHT, frame.height)
                stream = out.add_stream("libx264", rate=FPS, options={"crf": "23", "preset": "medium"})
                size = round(frame.width * height / frame.height / 2) * 2, height
                encoder = stream.codec_context
                encoder.width, encoder.height = size
                encoder.pix_fmt = "yuv420p"
            picture = frame.reformat(*size, "yuv420p")
            picture.pts, picture.time_base = count, Fraction(1, FPS)
            picture.pict_type = 0  # let the encoder choose; every source frame is a key frame
            out.mux(stream.encode(picture))
            count += 1
        if stream is not None:
            out.mux(stream.encode())
    return count


class Timelapses:
    """Makes the missing time-lapses in the background, while the printer is idle."""

    def __init__(self, db: Database, printers: PrinterManager, folder: Path, max_bytes: float):
        self._db = db
        self._max_bytes = max_bytes
        self._printers = printers
        self._folder = folder
        self._attempts: dict[str, int] = {}
        self._task: asyncio.Task | None = None

    def start(self) -> None:
        if self._max_bytes > 0:
            self._task = asyncio.create_task(self._run())

    def stop(self) -> None:
        if self._task:
            self._task.cancel()

    def path(self, task_id: str) -> Path | None:
        path = self._folder / f"{task_id}.mp4"
        return path if task_id.isalnum() and path.is_file() else None

    def ready(self) -> set[str]:
        return {p.stem for p in self._folder.glob("*.mp4")}

    def delete(self, task_id: str) -> bool:
        path = self.path(task_id)
        if not path:
            return False
        self._db.set_setting(DELETED, [*self._db.get_setting(DELETED, []), task_id])
        path.unlink(missing_ok=True)
        return True

    def prune(self) -> None:
        """Removes the videos of the oldest prints until the rest fit; the newest always stays."""
        started = {t["id"]: t["start_time"] or 0 for t in self._db.query("SELECT id, start_time FROM tasks")}
        videos = sorted(self._folder.glob("*.mp4"), key=lambda p: started.get(p.stem, 0))
        total = sum(p.stat().st_size for p in videos)
        for path in videos[:-1]:
            if total <= self._max_bytes:
                return
            total -= path.stat().st_size
            self._db.set_setting(CUTOFF, max(self._db.get_setting(CUTOFF, 0), started.get(path.stem, 0)))
            path.unlink()
            log.info("Removed the time-lapse of print %s to make room", path.stem)

    async def _run(self) -> None:
        await asyncio.to_thread(self.prune)  # the limit may have been lowered
        while True:
            await asyncio.sleep(CHECK_INTERVAL)
            for conn in list(self._printers.connections.values()):
                if conn.connected and not conn.summary()["busy"]:
                    try:
                        await asyncio.to_thread(self.make_missing, conn.printer)
                    except Exception:
                        log.exception("Making time-lapses failed")

    def _missing(self, serial: str) -> list[dict]:
        skip = self.ready() | set(self._db.get_setting(DELETED, []))
        cutoff = self._db.get_setting(CUTOFF, 0)
        return [
            t for t in self._db.tasks()
            if t["printer_serial"] == serial and t["status"] in FINISHED and t["id"] not in skip
            and (t["start_time"] or 0) > cutoff and t["end_time"] and t["end_time"] < time.time() - SETTLE
            and self._attempts.get(t["id"], 0) < MAX_ATTEMPTS
        ]

    def make_missing(self, printer: dict) -> None:
        """Blocking: one video for each finished print that is still on the printer's USB drive."""
        tasks = self._missing(printer["serial"])
        if not tasks:
            return
        try:
            with closing(PrinterFiles(printer["host"], printer["access_code"])) as files:
                recordings = files.recordings()
        except (OSError, EOFError, ftplib.Error) as e:
            log.info("No recordings from %s: %s", printer["serial"], e)  # no USB drive, or unreachable
            return
        for task in tasks:
            if any(ended > task["start_time"] and ended - MAX_RECORDING < task["end_time"] for _, ended in recordings):
                if task["start_time"] <= self._db.get_setting(CUTOFF, 0):
                    return  # full; tasks are newest first, so the rest is older still
                self._make(printer, task, recordings)
                self.prune()

    def _make(self, printer: dict, task: dict, recordings: list[tuple[str, float]]) -> None:
        times = pick_times(task["start_time"], task["end_time"])
        if not times:
            self._attempts[task["id"]] = MAX_ATTEMPTS
            return
        self._folder.mkdir(parents=True, exist_ok=True)
        part = self._folder / f"{task['id']}.part"
        try:
            with closing(PrinterFiles(printer["host"], printer["access_code"])) as files:
                count = write_video(read_frames(lambda p: RemoteFile(files, p), recordings, times), part)
            if count < len(times) * MIN_COVERAGE:
                self._attempts[task["id"]] = MAX_ATTEMPTS
                log.info("No time-lapse for print %s: most of it wasn't recorded", task["id"])
                return
            part.rename(self._folder / f"{task['id']}.mp4")
            log.info("Made a time-lapse of print %s (%d frames)", task["id"], count)
        except Exception as e:
            self._attempts[task["id"]] = self._attempts.get(task["id"], 0) + 1
            log.warning("Time-lapse of print %s failed: %s: %s", task["id"], type(e).__name__, e)
        finally:
            part.unlink(missing_ok=True)
