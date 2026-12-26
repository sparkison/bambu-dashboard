"""Bambu cloud account: login state, periodic sync of printers, spools and print history."""
import asyncio
import contextlib
import logging
import time
from datetime import datetime

from .cloud import AuthExpired, BambuCloud, CloudError
from .colors import norm_code, norm_hex
from .db import Database
from .printers import PrinterManager

log = logging.getLogger(__name__)

CATALOG_INTERVAL = 86400  # seconds; Bambu's product list rarely changes

# Bambu's internal model codes -> marketing names (cloud also reports the name directly).
MODEL_NAMES = {
    "BL-P001": "X1 Carbon", "BL-P002": "X1", "C11": "P1P", "C12": "P1S", "C13": "X1E",
    "N1": "A1 mini", "N2S": "A1", "O1D": "H2D", "N7": "P2S",
}


def model_name(code: str | None) -> str | None:
    if not code:
        return None
    return MODEL_NAMES.get(code) or MODEL_NAMES.get(code.split("-V")[0]) or code


def _epoch(v) -> int | None:
    if v in (None, ""):
        return None
    if isinstance(v, (int, float)):
        return int(v)
    try:
        return int(datetime.fromisoformat(str(v).replace("Z", "+00:00")).timestamp())
    except ValueError:
        return None


def cloud_spool_row(h: dict) -> dict:
    return {
        "key": f"cloud:{h['id']}",
        "source": "cloud",
        "rfid": h.get("RFID") or None,
        "filament_id": h.get("filamentId") or None,
        "tray_id_name": h.get("trayIdName") or None,
        "vendor": h.get("filamentVendor"),
        "type": h.get("filamentType"),
        "name": h.get("filamentName") or h.get("displayName"),
        "color": h.get("color"),
        "colors": h.get("colors") or ([h["color"]] if h.get("color") else []),
        "net_weight": h.get("netWeight"),
        "total_weight": h.get("totalNetWeight"),
        "in_printer": 1 if h.get("inPrinter") else 0,
        "printer_serial": h.get("devId") or None,
        "ams_id": h.get("amsId"),
        "slot_id": int(h["slotId"]) if str(h.get("slotId") or "").isdigit() else None,
        "depleted": 1 if h.get("depleted") else 0,
        "sealed": 0,
        "note": h.get("note") or None,
        "updated_at": h.get("updatedAt"),
    }


def cloud_task_row(h: dict) -> dict:
    filaments = []
    for m in h.get("amsDetailMapping") or []:
        # target: the spool that was used; source: the color in the design, which it may have replaced
        color = m.get("targetColor") or m.get("sourceColor")
        filaments.append({
            "filament_id": m.get("filamentId") or None,
            "type": m.get("filamentType") or m.get("targetFilamentType") or None,
            "color": f"#{color}" if color and not color.startswith("#") else color,
            "grams": m.get("weight") or 0,
            "ams_id": m.get("amsId"),
            "slot_id": m.get("slotId"),
        })
    return {
        "id": str(h["id"]),
        "printer_serial": h.get("deviceId"),
        "title": h.get("title") or h.get("designTitle"),
        "plate": h.get("plateName") or None,
        "cover": h.get("cover"),
        "status": h.get("status"),
        "start_time": _epoch(h.get("startTime")),
        "end_time": _epoch(h.get("endTime")),
        "est_seconds": h.get("costTime"),
        "weight": h.get("weight"),
        "filaments": filaments,
        "raw": h,
    }


def local_spool_row(serial: str, tray: dict) -> dict:
    return {
        "key": f"local:{tray['uuid']}",
        "source": "local",
        "rfid": tray["uuid"],
        "filament_id": tray.get("filament_id"),
        "tray_id_name": tray.get("code"),
        "vendor": "Bambu Lab" if tray.get("bambu") else None,
        "type": tray.get("type"),
        "name": tray.get("name"),
        "color": tray.get("color"),
        "colors": tray.get("colors"),
        "net_weight": tray.get("grams_left"),
        "total_weight": tray.get("total_grams"),
        "in_printer": 1,
        "printer_serial": serial,
        "ams_id": tray.get("ams_id"),
        "slot_id": tray.get("slot"),
        "depleted": 0,
        "sealed": 0,
        "note": None,
        "updated_at": int(time.time()),
    }


def same_filament(a: dict, b: dict) -> bool:
    """Whether two spools are the same product and color."""
    if a.get("filament_id") and b.get("filament_id"):
        if a["filament_id"] != b["filament_id"]:
            return False
    elif not a.get("name") or (a["name"].lower() != (b.get("name") or "").lower()):
        return False

    def code(s: dict) -> str:
        return norm_code((s.get("tray_id_name") or "").partition("-")[2])

    if code(a) and code(a) == code(b):
        return True
    hexes = [norm_hex(c) for c in a.get("colors") or []]
    return bool(hexes) and hexes == [norm_hex(c) for c in b.get("colors") or []]


class CloudSync:
    def __init__(self, db: Database, printers: PrinterManager, api_url: str, interval: int):
        self.db = db
        self.printers = printers
        self.api_url = api_url
        self.interval = interval
        self.pending: dict | None = None   # in-progress login (email / tfa key)
        self.syncing = False
        self._task: asyncio.Task | None = None
        self._wake = asyncio.Event()
        printers.tray_observers.append(self.observe_trays)
        printers.job_observers.append(self.on_job_state)

    # --- account state -------------------------------------------------------------
    @property
    def account(self) -> dict:
        return self.db.get_setting("cloud", {}) or {}

    def status(self) -> dict:
        a = self.account
        expired = bool(a.get("token")) and (a.get("expired") or (a.get("expires_at") or 0) < time.time())
        return {
            "connected": bool(a.get("token")) and not expired,
            "expired": expired,
            "email": a.get("email"),
            "expires_at": a.get("expires_at"),
            "last_sync": a.get("last_sync"),
            "last_error": a.get("last_error"),
            "syncing": self.syncing,
            "pending": self.pending["step"] if self.pending else None,
        }

    def _client(self) -> BambuCloud:
        return BambuCloud(self.api_url, self.account.get("token"))

    async def login(self, email: str, password: str) -> dict:
        result = await asyncio.to_thread(BambuCloud(self.api_url).login, email, password)
        return self._handle_login(email, result)

    async def verify(self, code: str) -> dict:
        if not self.pending:
            raise CloudError("No login in progress; start again.")
        client = BambuCloud(self.api_url)
        if self.pending["step"] == "tfa":
            result = await asyncio.to_thread(client.login_with_tfa, self.pending["tfa_key"], code)
        else:
            result = await asyncio.to_thread(client.login_with_code, self.pending["email"], code)
        return self._handle_login(self.pending["email"], result)

    def _handle_login(self, email: str, result: dict) -> dict:
        if result["status"] == "ok":
            self.pending = None
            self.db.set_setting("cloud", {
                "email": email, "token": result["token"], "expires_at": result["expires_at"],
            })
            self.trigger()
            return {"status": "ok"}
        self.pending = {"step": result["status"], "email": email, "tfa_key": result.get("tfa_key")}
        return {"status": result["status"]}

    def logout(self) -> None:
        self.pending = None
        self.db.delete_setting("cloud")

    # --- sync loop -----------------------------------------------------------------
    def start(self) -> None:
        self._task = asyncio.create_task(self._loop())

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()

    def trigger(self) -> None:
        self._wake.set()

    async def _loop(self) -> None:
        while True:
            if self.status()["connected"]:
                await self.sync()
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(self._wake.wait(), timeout=self.interval)
            self._wake.clear()

    async def sync(self) -> None:
        if self.syncing:
            return
        self.syncing = True
        account = self.account
        try:
            client = self._client()
            await self._sync_devices(client)
            await self._sync_spools(client)
            await self._sync_tasks(client)
            account.update(last_sync=int(time.time()), last_error=None)
        except AuthExpired as e:
            log.warning("Bambu login expired: %s", e)
            account.update(expired=True, last_error="Your Bambu login has expired. Please log in again.")
        except Exception as e:  # network errors, API changes
            log.exception("Cloud sync failed")
            account.update(last_error=str(e)[:300])
        finally:
            if self.db.get_setting("cloud"):  # don't resurrect after logout
                self.db.set_setting("cloud", account)
            self.syncing = False

    async def _sync_devices(self, client: BambuCloud) -> None:
        devices = await asyncio.to_thread(client.devices)
        changed = False
        for d in devices:
            serial = d.get("dev_id")
            if not serial:
                continue
            existing = self.db.printer(serial)
            fields = {
                "name": d.get("name"),
                "access_code": (d.get("dev_access_code") or "").strip() or None,
                "model": d.get("dev_product_name") or model_name(d.get("dev_model_name")),
            }
            if not existing:
                found = self.printers.discovered.get(serial)
                fields |= {"source": "cloud", "host": found["host"] if found else None}
            elif existing.get("access_code") and not fields["access_code"]:
                fields.pop("access_code")
            if not existing or any(existing.get(k) != v for k, v in fields.items()):
                self.db.upsert_printer(serial, **fields)
                changed = True
        if changed:
            self.printers.reload()

    def _open_sealed(self, rows: list[dict]) -> None:
        """Call before saving `rows`. Each spool whose RFID tag we haven't seen before was just opened, so it
        replaces one sealed spool of the same filament that was added by hand, instead of counting twice."""
        spools = self.db.spools()
        known = {s["rfid"] for s in spools if s["rfid"]}
        sealed = sorted(
            (s for s in spools if s["source"] == "manual" and s["sealed"]), key=lambda s: s["updated_at"] or 0
        )
        for row in rows:
            if not row["rfid"] or row["rfid"] in known or row["depleted"]:
                continue
            known.add(row["rfid"])
            match = next((s for s in sealed if same_filament(s, row)), None)
            if match:
                sealed.remove(match)
                self.db.execute("DELETE FROM spools WHERE key = ?", (match["key"],))
                log.info("Sealed spool of %s (%s) was opened", row["name"], row["tray_id_name"])

    async def _sync_spools(self, client: BambuCloud) -> None:
        hits = await asyncio.to_thread(client.filaments)
        rows = [cloud_spool_row(h) for h in hits if h.get("id") is not None]
        # On an account's first sync every spool is new to us, but that doesn't mean they were just opened
        if self.db.query("SELECT 1 FROM spools WHERE source = 'cloud' LIMIT 1"):
            self._open_sealed(rows)
        self.db.upsert_spools(rows)
        keys = [r["key"] for r in rows]
        rfids = [r["rfid"] for r in rows if r["rfid"]]
        if keys:
            self.db.execute(
                f"DELETE FROM spools WHERE source = 'cloud' AND key NOT IN ({','.join('?' * len(keys))})", keys
            )
        if rfids:  # a spool we tracked locally is now in the cloud inventory
            self.db.execute(
                f"DELETE FROM spools WHERE source = 'local' AND rfid IN ({','.join('?' * len(rfids))})", rfids
            )
        if time.time() - self.db.get_setting("filament_catalog_at", 0) > CATALOG_INTERVAL:
            with contextlib.suppress(CloudError):
                config = await asyncio.to_thread(client.filament_config)
                self.db.set_setting("filament_catalog", config.get("filamentSettings") or [])
                self.db.set_setting("filament_catalog_at", int(time.time()))

    async def _sync_tasks(self, client: BambuCloud) -> None:
        known = self.db.task_ids()
        backfilled = self.db.get_setting("tasks_backfilled", False)
        limit = 100
        after = None
        pages = 0
        while True:
            total, hits = await asyncio.to_thread(client.tasks, limit, after)
            pages += 1
            self.db.upsert_tasks([cloud_task_row(h) for h in hits if h.get("id") is not None])
            new_ids = {str(h["id"]) for h in hits} - known
            known |= new_ids
            log.info("Synced %d tasks (page %d, %d new, %d total on account)", len(hits), pages, len(new_ids), total)
            # Keep paging only while backfilling and each page brings tasks we haven't seen.
            if backfilled or not hits or not new_ids or len(known) >= total or pages >= 50:
                break
            after = str(hits[-1]["id"])
        if not backfilled:
            self.db.set_setting("tasks_backfilled", True)

    # --- live hooks ----------------------------------------------------------------
    def on_job_state(self, serial: str, prev: str, state: str) -> None:
        """A print started or ended: refresh history (cost/weights) and spools shortly after."""
        if self.status()["connected"] and state in ("RUNNING", "FINISH", "FAILED"):
            asyncio.get_running_loop().call_later(30, self.trigger)

    def observe_trays(self, serial: str, summary: dict) -> None:
        """Track loaded spools locally (covers LAN-only users and spools not yet in the cloud)."""
        rows = []
        for unit in summary["ams"]:
            for tray in unit["trays"]:
                if tray["empty"] or not tray.get("uuid"):
                    continue
                if self.db.query("SELECT 1 FROM spools WHERE rfid = ? AND source != 'local'", (tray["uuid"],)):
                    continue
                rows.append(local_spool_row(serial, tray))
        self._open_sealed(rows)
        self.db.upsert_spools(rows)
