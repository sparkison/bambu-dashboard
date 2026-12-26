"""Live view from the printer's camera (RTSPS on the LAN, "LAN Only Liveview" on the printer).

Browsers can't play RTSP, so a reader thread decodes the video and re-encodes it as JPEG frames. All
viewers of a printer share one connection, which exists only while someone is watching.
"""
import asyncio
import logging
import threading
import time
from collections.abc import AsyncIterator, Callable, Iterator
from fractions import Fraction
from urllib.parse import quote

log = logging.getLogger(__name__)

FPS = 10
WIDTH = 1280
TIMEOUT = 10  # seconds without any data before giving up
LINGER = 3  # seconds to keep the connection after the last viewer leaves (page reloads)

NOT_OFFERED = (
    "The printer isn't sharing its camera. On its screen, open the camera settings and turn on "
    "“LAN Only Liveview” (not LAN Only Mode)."
)


class CameraError(Exception):
    pass


def read_jpegs(host: str, access_code: str) -> Iterator[bytes]:
    """Blocking: yields up to FPS JPEG frames a second until the stream fails."""
    import av  # large native library; load it only when a camera is opened

    url = f"rtsps://bblp:{quote(access_code, safe='')}@{host}:322/streaming/live/1"
    # The printer uses a self-signed certificate.
    options = {"rtsp_transport": "tcp", "tls_verify": "0", "analyzeduration": "500000"}
    try:
        with av.open(url, options=options, timeout=TIMEOUT) as video:
            encoder = None
            due = 0.0
            count = 0
            for frame in video.decode(video=0):
                now = time.monotonic()
                if now < due:
                    continue
                due = max(due + 1 / FPS, now - 1 / FPS)
                if encoder is None:
                    width = min(WIDTH, frame.width)
                    encoder = av.CodecContext.create("mjpeg", "w")
                    encoder.width = width
                    encoder.height = round(frame.height * width / frame.width / 2) * 2
                    encoder.pix_fmt = "yuvj420p"
                    encoder.time_base = Fraction(1, FPS)
                    encoder.options = {"qmin": "5", "qmax": "5"}
                picture = frame.reformat(encoder.width, encoder.height, "yuvj420p")
                picture.pts, picture.time_base = count, encoder.time_base
                count += 1
                for packet in encoder.encode(picture):
                    yield bytes(packet)
    except ConnectionRefusedError:
        raise CameraError(NOT_OFFERED) from None
    except (av.FFmpegError, OSError) as e:
        # e's text contains the URL, and with it the access code: don't log or chain it
        log.warning("Camera at %s failed: %s", host, type(e).__name__)
        raise CameraError("Couldn't get video from the printer. Try again in a moment.") from None
    raise CameraError("The printer ended the video.")


class CameraSession:
    """One connection to a printer's camera. Create it and use it on the event loop."""

    def __init__(self, frames: Iterator[bytes], on_end: Callable[["CameraSession"], None]):
        self._loop = asyncio.get_running_loop()
        self._frames = frames
        self._on_end = on_end
        self._stop = threading.Event()
        self._wakeups: set[asyncio.Event] = set()
        self._latest: bytes | None = None
        self._count = 0
        self._error: str | None = None
        self._ended = False
        threading.Thread(target=self._read, daemon=True, name="camera").start()

    def _read(self) -> None:
        error = None
        try:
            for jpeg in self._frames:
                if self._stop.is_set():
                    break
                self._post(self._publish, jpeg)
        except CameraError as e:
            error = str(e)
        except Exception as e:
            log.error("Camera reader failed: %s", type(e).__name__)
            error = "Couldn't show the camera."
        finally:
            self._frames.close()
            self._post(self._finish, error)

    def _post(self, fn: Callable, arg) -> None:
        try:
            self._loop.call_soon_threadsafe(fn, arg)
        except RuntimeError:  # the app is shutting down
            self._stop.set()

    def _publish(self, jpeg: bytes) -> None:
        self._latest = jpeg
        self._count += 1
        for w in self._wakeups:
            w.set()

    def _finish(self, error: str | None) -> None:
        self._error = error
        self._ended = True
        self._on_end(self)
        for w in self._wakeups:
            w.set()

    def stop(self) -> None:
        self._stop.set()
        self._on_end(self)

    def _stop_if_idle(self) -> None:
        if not self._wakeups:
            self.stop()

    async def watch(self) -> AsyncIterator[bytes]:
        """The newest frame whenever there is one; slow viewers skip frames instead of falling behind."""
        wakeup = asyncio.Event()
        self._wakeups.add(wakeup)
        seen = 0
        try:
            while True:
                if self._latest is not None and self._count != seen:
                    seen = self._count
                    yield self._latest
                elif self._ended:
                    if self._error:
                        raise CameraError(self._error)
                    return
                else:
                    wakeup.clear()
                    await wakeup.wait()
        finally:
            self._wakeups.discard(wakeup)
            if not self._wakeups:
                self._loop.call_later(LINGER, self._stop_if_idle)


class Cameras:
    def __init__(self, reader: Callable[[str, str], Iterator[bytes]] = read_jpegs):
        self._reader = reader
        self._sessions: dict[tuple[str, str], CameraSession] = {}

    def watch(self, host: str, access_code: str) -> AsyncIterator[bytes]:
        key = (host, access_code)
        if key not in self._sessions:
            def ended(session: CameraSession) -> None:
                if self._sessions.get(key) is session:
                    del self._sessions[key]

            self._sessions[key] = CameraSession(self._reader(host, access_code), ended)
        return self._sessions[key].watch()

    def stop(self) -> None:
        for session in list(self._sessions.values()):
            session.stop()
