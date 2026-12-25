"""Live printer connections over the printer's local MQTT broker, plus LAN discovery."""
import asyncio
import json
import logging
import secrets
import socket
import ssl
import struct
import threading
import time
from collections.abc import Awaitable, Callable

import paho.mqtt.client as mqtt

from .db import Database
from .state import deep_merge, summarize

log = logging.getLogger(__name__)

PUSHALL_INTERVAL = 600  # seconds; Bambu discourages frequent full-state requests
BROADCAST_INTERVAL = 1.0


class PrinterConnection:
    def __init__(self, printer: dict, on_change: Callable[[str, dict], None]):
        self.printer = dict(printer)
        self.serial = printer["serial"]
        self.state: dict = {}
        self.connected = False
        self.last_update: float | None = None
        self.last_error: str | None = None
        self._on_change = on_change
        self._lock = threading.Lock()

        self.client = mqtt.Client(
            mqtt.CallbackAPIVersion.VERSION2,
            client_id=f"bambu-dashboard-{secrets.token_hex(4)}",
            protocol=mqtt.MQTTv311,
        )
        self.client.username_pw_set("bblp", printer["access_code"])
        # The printer uses a self-signed certificate.
        self.client.tls_set(cert_reqs=ssl.CERT_NONE)
        self.client.tls_insecure_set(True)
        self.client.reconnect_delay_set(min_delay=2, max_delay=60)
        self.client.on_connect = self._on_connect
        self.client.on_disconnect = self._on_disconnect
        self.client.on_message = self._on_message

    # --- lifecycle -------------------------------------------------------------------
    def start(self) -> None:
        log.info("Connecting to %s (%s)", self.printer.get("name"), self.printer["host"])
        self.client.connect_async(self.printer["host"], 8883, keepalive=60)
        self.client.loop_start()

    def stop(self) -> None:
        self.client.disconnect()
        self.client.loop_stop()

    def pushall(self) -> None:
        if self.connected:
            self.client.publish(
                f"device/{self.serial}/request",
                json.dumps({"pushing": {"sequence_id": "0", "command": "pushall"}}),
            )

    def summary(self) -> dict:
        with self._lock:
            s = summarize(self.printer, self.state, self.connected, self.last_update)
        s["error_message"] = self.last_error if not self.connected else None
        return s

    # --- paho callbacks (run on paho's network thread) --------------------------------
    def _on_connect(self, client, userdata, flags, reason_code, properties=None):
        if reason_code.is_failure:
            self.last_error = f"Connection refused: {reason_code}. Check the access code."
            log.warning("%s: %s", self.serial, self.last_error)
            return
        log.info("Connected to %s", self.serial)
        self.connected = True
        self.last_error = None
        client.subscribe(f"device/{self.serial}/report")
        self.pushall()
        self._on_change(self.serial, {})

    def _on_disconnect(self, client, userdata, flags, reason_code, properties=None):
        self.connected = False
        if reason_code.is_failure:
            self.last_error = f"Disconnected: {reason_code}"
        log.info("Disconnected from %s (%s)", self.serial, reason_code)
        self._on_change(self.serial, {})

    def _on_message(self, client, userdata, msg):
        try:
            data = json.loads(msg.payload)
        except ValueError:
            return
        delta = data.get("print")
        if not isinstance(delta, dict):
            return
        with self._lock:
            deep_merge(self.state, delta)
            self.last_update = time.time()
        self._on_change(self.serial, delta)


class PrinterManager:
    """Owns all printer connections and pushes throttled updates to subscribers."""

    def __init__(self, db: Database):
        self.db = db
        self.connections: dict[str, PrinterConnection] = {}
        self.discovered: dict[str, dict] = {}
        self.subscribers: set[Callable[[dict], Awaitable[None]]] = set()
        self.tray_observers: list[Callable[[str, dict], None]] = []
        self.job_observers: list[Callable[[str, str, str], None]] = []
        self._dirty: set[str] = set()
        self._ams_dirty: set[str] = set()
        self._last_state: dict[str, str] = {}
        self._loop: asyncio.AbstractEventLoop | None = None
        self._tasks: list[asyncio.Task] = []
        # Optional (filament_id, code, colors) -> color name lookup, see colors.ColorNames.lookup
        self.color_name: Callable[[str | None, str | None, list[str] | None], str | None] | None = None

    async def start(self, discovery: bool) -> None:
        self._loop = asyncio.get_running_loop()
        self.reload()
        self._tasks.append(asyncio.create_task(self._broadcast_loop()))
        self._tasks.append(asyncio.create_task(self._pushall_loop()))
        if discovery:
            threading.Thread(target=self._discovery_thread, daemon=True, name="ssdp").start()

    async def stop(self) -> None:
        for t in self._tasks:
            t.cancel()
        for c in self.connections.values():
            c.stop()

    # --- connections ---------------------------------------------------------------
    def reload(self) -> None:
        """(Re)connect printers so connections match the database."""
        wanted = {
            p["serial"]: p for p in self.db.printers()
            if p["enabled"] and p["host"] and p["access_code"]
        }
        for serial in list(self.connections):
            conn = self.connections[serial]
            p = wanted.get(serial)
            if not p or p["host"] != conn.printer["host"] or p["access_code"] != conn.printer["access_code"]:
                conn.stop()
                del self.connections[serial]
            elif p:
                conn.printer.update(name=p["name"], model=p["model"])
        for serial, p in wanted.items():
            if serial not in self.connections:
                conn = PrinterConnection(p, self._on_change)
                self.connections[serial] = conn
                conn.start()
        self._mark_all_dirty()

    def summaries(self) -> list[dict]:
        out = []
        for p in self.db.printers():
            conn = self.connections.get(p["serial"])
            if conn:
                out.append(conn.summary())
            else:
                reason = "Disabled" if not p["enabled"] else (
                    "Waiting for IP address (not discovered yet)" if not p["host"] else
                    "Missing access code" if not p["access_code"] else None)
                out.append(summarize(p, {}, False, None) | {"error_message": reason})
        if self.color_name:
            for summary in out:
                trays = [t for unit in summary.get("ams") or [] for t in unit.get("trays") or []]
                for t in trays + list(summary.get("external") or []):
                    if not t.get("empty"):
                        t["color_name"] = self.color_name(t.get("filament_id"), t.get("code"), t.get("colors"))
        return out

    def live_trays(self) -> dict[str, dict]:
        """Currently loaded trays keyed by spool uuid."""
        out = {}
        for serial, conn in self.connections.items():
            s = conn.summary()
            for unit in s["ams"]:
                for t in unit["trays"]:
                    if not t["empty"] and t.get("uuid"):
                        out[t["uuid"]] = t | {"printer_serial": serial}
        return out

    # --- change propagation --------------------------------------------------------
    def _on_change(self, serial: str, delta: dict) -> None:
        if self._loop:
            self._loop.call_soon_threadsafe(self._mark_dirty, serial, delta)

    def _mark_dirty(self, serial: str, delta: dict) -> None:
        self._dirty.add(serial)
        if "ams" in delta or "vir_slot" in delta:
            self._ams_dirty.add(serial)
        state = delta.get("gcode_state")
        if state:
            prev = self._last_state.get(serial)
            self._last_state[serial] = state
            if prev and prev != state:
                for obs in self.job_observers:
                    obs(serial, prev, state)

    def _mark_all_dirty(self) -> None:
        self._dirty.update(p["serial"] for p in self.db.printers())
        self._dirty.add("__list__")

    async def _broadcast_loop(self) -> None:
        while True:
            await asyncio.sleep(BROADCAST_INTERVAL)
            if self._ams_dirty:
                ams_dirty, self._ams_dirty = self._ams_dirty, set()
                for serial in ams_dirty:
                    conn = self.connections.get(serial)
                    if conn:
                        summary = conn.summary()
                        for obs in self.tray_observers:
                            try:
                                obs(serial, summary)
                            except Exception:
                                log.exception("tray observer failed")
            if not self._dirty or not self.subscribers:
                self._dirty.clear()
                continue
            self._dirty.clear()
            message = {"type": "printers", "printers": self.summaries()}
            for send in list(self.subscribers):
                try:
                    await send(message)
                except Exception:
                    self.subscribers.discard(send)

    async def _pushall_loop(self) -> None:
        while True:
            await asyncio.sleep(PUSHALL_INTERVAL)
            for conn in self.connections.values():
                conn.pushall()

    # --- LAN discovery (SSDP NOTIFY on UDP 2021) -----------------------------------
    def _discovery_thread(self) -> None:
        try:
            sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM, socket.IPPROTO_UDP)
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            if hasattr(socket, "SO_REUSEPORT"):
                sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEPORT, 1)
            sock.bind(("", 2021))
            try:
                mreq = struct.pack("4sl", socket.inet_aton("239.255.255.250"), socket.INADDR_ANY)
                sock.setsockopt(socket.IPPROTO_IP, socket.IP_ADD_MEMBERSHIP, mreq)
            except OSError:
                pass
        except OSError as e:
            log.warning("LAN discovery unavailable: %s", e)
            return
        log.info("Listening for printers on UDP 2021")
        while True:
            try:
                data, _ = sock.recvfrom(4096)
            except OSError:
                time.sleep(5)
                continue
            info = parse_ssdp(data.decode(errors="replace"))
            if info and self._loop:
                self._loop.call_soon_threadsafe(self._on_discovered, info)

    def _on_discovered(self, info: dict) -> None:
        serial = info["serial"]
        is_new = serial not in self.discovered
        self.discovered[serial] = info | {"seen": time.time()}
        p = self.db.printer(serial)
        if p and p["host"] != info["host"]:
            log.info("Printer %s is at %s", serial, info["host"])
            self.db.upsert_printer(serial, host=info["host"])
            self.reload()
        elif is_new:
            self._dirty.add("__list__")


def parse_ssdp(text: str) -> dict | None:
    headers = {}
    for line in text.split("\r\n")[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    if "bambulab" not in headers.get("nt", "") or not headers.get("usn") or not headers.get("location"):
        return None
    return {
        "serial": headers["usn"],
        "host": headers["location"],
        "name": headers.get("devname.bambu.com"),
        "model": headers.get("devmodel.bambu.com"),
        "firmware": headers.get("devversion.bambu.com"),
        "connection": headers.get("devconnect.bambu.com"),
    }
