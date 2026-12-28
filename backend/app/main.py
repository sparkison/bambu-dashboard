import asyncio
import logging
import math
import time
import uuid
from contextlib import aclosing, asynccontextmanager
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from . import config, costs, makerworld, summary
from .auth import COOKIE, MAX_AGE, Auth
from .barcodes import BarcodeIndex, OnlineLookupError, gtin14
from .camera import CameraError, Cameras
from .cloud import CloudError
from .colors import ColorNames, tray_code
from .db import Database
from .printers import PrinterManager
from .sync import CloudSync, model_name
from .timelapse import Timelapses

logging.basicConfig(level=config.LOG_LEVEL, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("bambu-dashboard")

db = Database(config.DATA_DIR / "bambu-dashboard.db")
printers = PrinterManager(db)
cameras = Cameras()
timelapses = Timelapses(db, printers, config.DATA_DIR / "timelapses", config.TIMELAPSE_MAX_GB * 1e9)
auth = Auth(db)
colors = ColorNames(config.COLOR_NAMES_URL, config.DATA_DIR / "filament_colors.json")
barcodes = BarcodeIndex(config.BARCODE_DB_URL, config.DATA_DIR / "barcodes.json", colors)
printers.color_name = colors.lookup
ADMIN = [Depends(auth.require)]
cloud: CloudSync


@asynccontextmanager
async def lifespan(app: FastAPI):
    global cloud
    await printers.start(discovery=config.DISCOVERY_ENABLED)
    cloud = CloudSync(db, printers, config.BAMBU_API_URL, config.CLOUD_SYNC_INTERVAL)
    cloud.start()
    timelapses.start()
    color_task = asyncio.create_task(_refresh_colors())
    yield
    color_task.cancel()
    cameras.stop()
    timelapses.stop()
    await cloud.stop()
    await printers.stop()


async def _refresh_colors():
    while True:
        # no-ops while the cached copies are fresh
        await asyncio.to_thread(colors.refresh)
        await asyncio.to_thread(barcodes.refresh)
        await asyncio.sleep(6 * 3600)


app = FastAPI(title="Bambu Dashboard", lifespan=lifespan)


# --- printers --------------------------------------------------------------------------
@app.get("/api/printers")
def list_printers():
    return printers.summaries()


@app.get("/api/printers/config")
def printer_config():
    """Printer records for the settings page (access codes masked)."""
    rows = []
    for p in db.printers():
        conn = printers.connections.get(p["serial"])
        rows.append({
            **p,
            "access_code": bool(p["access_code"]),
            "enabled": bool(p["enabled"]),
            "connected": bool(conn and conn.connected),
            "error_message": conn.last_error if conn else None,
        })
    known = {p["serial"] for p in rows}
    discovered = [d for s, d in printers.discovered.items() if s not in known]
    return {"printers": rows, "discovered": discovered}


class PrinterIn(BaseModel):
    serial: str = Field(min_length=5)
    host: str | None = None
    access_code: str | None = None
    name: str | None = None
    model: str | None = None
    enabled: bool | None = None


@app.post("/api/printers", dependencies=ADMIN)
def save_printer(body: PrinterIn):
    serial = body.serial.strip().upper()
    existing = db.printer(serial)
    fields = {k: v.strip() if isinstance(v, str) else v
              for k, v in body.model_dump(exclude={"serial"}).items() if v not in (None, "")}
    if "enabled" in fields:
        fields["enabled"] = int(fields["enabled"])
    found = printers.discovered.get(serial)
    if not existing:
        if found:
            fields.setdefault("host", found["host"])
            fields.setdefault("name", found["name"])
            fields.setdefault("model", model_name(found["model"]))
        fields.setdefault("source", "manual")
    db.upsert_printer(serial, **fields)
    printers.reload()
    return {"ok": True}


@app.delete("/api/printers/{serial}", dependencies=ADMIN)
def delete_printer(serial: str):
    p = db.printer(serial)
    if not p:
        raise HTTPException(404)
    if p["source"] == "cloud" and cloud.status()["connected"]:
        db.upsert_printer(serial, enabled=0)  # would be re-added by the next sync
    else:
        db.delete_printer(serial)
    printers.reload()
    return {"ok": True}


@app.websocket("/ws")
async def ws(websocket: WebSocket):
    await websocket.accept()

    async def send(msg):
        await websocket.send_json(msg)

    printers.subscribers.add(send)
    try:
        await send({"type": "printers", "printers": printers.summaries()})
        while True:
            await websocket.receive_text()  # keepalive pings from the client
    except WebSocketDisconnect:
        pass
    finally:
        printers.subscribers.discard(send)


def _same_origin(websocket: WebSocket) -> bool:
    """Browsers let any website open a WebSocket to a LAN address; only our own pages may see the camera."""
    origin = websocket.headers.get("origin")
    hosts = (websocket.headers.get("host"), websocket.headers.get("x-forwarded-host"))
    return origin is None or urlsplit(origin).netloc in hosts


@app.websocket("/ws/camera/{serial}")
async def camera_ws(websocket: WebSocket, serial: str):
    """JPEG frames as binary messages; {"error": ...} and a close when there's no (more) video."""
    if not _same_origin(websocket):
        await websocket.close(1008)
        return
    await websocket.accept()
    p = db.printer(serial)

    async def stream():
        try:
            if not auth.authenticated(websocket):
                await websocket.send_json({"error": "The camera is locked.", "locked": True})
                await websocket.close()
                return
            if not p or not p["host"] or not p["access_code"]:
                raise CameraError("This printer has no IP address or access code yet.")
            async with aclosing(cameras.watch(p["host"], p["access_code"])) as frames:
                async for jpeg in frames:
                    await websocket.send_bytes(jpeg)
        except CameraError as e:
            await websocket.send_json({"error": str(e)})
        await websocket.close()

    async def until_closed():
        while (await websocket.receive())["type"] != "websocket.disconnect":
            pass

    tasks = [asyncio.create_task(stream()), asyncio.create_task(until_closed())]
    try:
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
    finally:
        for t in tasks:
            t.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


# --- inventory -------------------------------------------------------------------------
def store_url(spool: dict) -> str | None:
    if spool["vendor"] not in (None, "", "Bambu Lab"):
        return None
    _, _, color = (spool["tray_id_name"] or "").partition("-")
    entry = colors.entry_for(spool["filament_id"], color) if color else None
    return barcodes.store.url(entry and entry["code"], spool["name"])


@app.get("/api/spools")
def list_spools():
    live = printers.live_trays()
    live_printers = {s for s, c in printers.connections.items() if c.connected and c.state.get("ams")}
    out = []
    for s in db.spools():
        tray = live.get(s["rfid"]) if s["rfid"] else None
        if tray:
            s.update(in_printer=1, printer_serial=tray["printer_serial"], ams_id=tray["ams_id"],
                     slot_id=tray["slot"])
            if tray.get("grams_left") is not None:
                s["net_weight"] = tray["grams_left"]
        elif s["printer_serial"] in live_printers:
            s["in_printer"] = 0  # the printer is online and says it's not loaded anymore
        s["in_printer"] = bool(s["in_printer"])
        s["depleted"] = bool(s["depleted"])
        s["sealed"] = bool(s["sealed"])
        s["color_name"] = colors.lookup(s["filament_id"], s["tray_id_name"], s["colors"])
        s["store_url"] = store_url(s)
        out.append(s)
    return out


class SpoolIn(BaseModel):
    name: str
    type: str
    color: str = "#FFFFFFFF"
    colors: list[str] | None = None  # multi-color filaments; color is the first
    barcode: str | None = None  # remembered for this color when it wasn't recognized
    color_code: str | None = None  # Bambu's 5-digit filament code, when picked from the color list
    vendor: str | None = "Bambu Lab"
    filament_id: str | None = None
    tray_id_name: str | None = None
    total_weight: float = 1000
    net_weight: float | None = None
    sealed: bool = True
    note: str | None = None
    quantity: int = Field(default=1, ge=1, le=50)


@app.post("/api/spools", dependencies=ADMIN)
def add_spools(body: SpoolIn):
    def norm(c: str) -> str:
        c = c.upper()
        return c if len(c) == 9 else c + "FF"

    colors_ = [norm(c) for c in body.colors or []] or [norm(body.color)]
    color = colors_[0]
    entry = colors.entries.get(body.color_code or "")
    if entry and not body.tray_id_name:
        body.tray_id_name = tray_code(entry)
    if body.barcode and entry and barcodes.resolve(body.barcode)["color"] is None:
        learned = db.get_setting("barcodes", {}) or {}
        learned[barcodes.learn_key(body.barcode)] = entry["code"]
        db.set_setting("barcodes", learned)
    rows = [{
        "key": f"manual:{uuid.uuid4().hex}", "source": "manual", "rfid": None,
        "filament_id": body.filament_id, "tray_id_name": body.tray_id_name, "vendor": body.vendor,
        "type": body.type, "name": body.name, "color": color, "colors": colors_,
        "net_weight": body.net_weight if body.net_weight is not None else body.total_weight,
        "total_weight": body.total_weight, "in_printer": 0, "printer_serial": None, "ams_id": None,
        "slot_id": None, "depleted": 0, "sealed": int(body.sealed), "note": body.note,
        "updated_at": int(time.time()),
    } for _ in range(body.quantity)]
    db.upsert_spools(rows)
    return {"ok": True, "added": len(rows)}


@app.delete("/api/spools/{key:path}", dependencies=ADMIN)
def delete_spool(key: str):
    if not key.startswith(("manual:", "local:")):
        raise HTTPException(400, "Spools from your Bambu account are managed in Bambu Studio / Handy.")
    db.execute("DELETE FROM spools WHERE key = ?", (key,))
    return {"ok": True}


@app.get("/api/catalog")
def catalog():
    return db.get_setting("filament_catalog", [])


@app.get("/api/filament-colors")
def filament_colors():
    """Bambu colors grouped by product, for picking a color by name."""
    types = {c["filamentId"]: c["filamentType"] for c in db.get_setting("filament_catalog", []) or []}
    return colors.catalog(types)


ONLINE_MISS_SECONDS = 7 * 86400


def _online_titles(gtin: str) -> list[str] | None:
    """Titles from the online UPC lookup, cached (misses for a week). None: lookup unavailable."""
    cache = db.get_setting("barcode_online", {}) or {}
    hit = cache.get(gtin)
    if hit and (hit["titles"] or time.time() - hit["at"] < ONLINE_MISS_SECONDS):
        return hit["titles"]
    try:
        titles = BarcodeIndex.fetch_titles(config.BARCODE_LOOKUP_URL, gtin)
    except OnlineLookupError as e:
        log.warning("Online barcode lookup failed for %s: %s", gtin, e)
        return None
    cache[gtin] = {"titles": titles, "at": time.time()}
    db.set_setting("barcode_online", cache)
    return titles


@app.get("/api/barcode")
def lookup_barcode(code: list[str] = Query(...)):
    """Identify a spool from what's on its box. Several codes may be given (every barcode found in a
    photo, plus an SKU read off the label); the first one recognized wins. `remember` names a barcode
    to save with the color picked when the spool is added (it was unknown, or only guessed online)."""
    codes = list(dict.fromkeys(c.strip() for c in code if c.strip()))
    if not codes:
        raise HTTPException(400, "Enter a barcode, filament code or SKU.")
    learned = db.get_setting("barcodes", {}) or {}
    results = [barcodes.resolve(c, learned) for c in codes]
    unknown_gtin = next((r["query"] for r in results if not r["color"] and gtin14(r["query"])), None)
    if hit := next((r for r in results if r["color"]), None):
        # e.g. the SKU text identified a spool whose barcode isn't known yet: learn the barcode
        remember = unknown_gtin if hit["source"] in ("SKU", "filament code") else None
        return hit | {"remember": remember, "title": None}

    # not known locally: ask the online database about the first retail barcode
    out = next((r for r in results if r["query"] == unknown_gtin), results[0])
    out = out | {"remember": out["query"], "title": None}
    if unknown_gtin and config.BARCODE_LOOKUP_URL:
        titles = _online_titles(gtin14(unknown_gtin)) or []
        for title in titles:
            if entry := barcodes.match_title(title):
                return out | {"source": "UPCitemdb", "color": entry, "title": title}
        out["title"] = titles[0] if titles else None
    return out


# --- print history & costs -------------------------------------------------------------
def _filament_names() -> dict[str, str]:
    names = {c["filamentId"]: c["filamentName"] for c in db.get_setting("filament_catalog", []) or []}
    for s in db.query("SELECT DISTINCT filament_id, name FROM spools WHERE filament_id IS NOT NULL"):
        names.setdefault(s["filament_id"], s["name"])
    return names


@app.get("/api/tasks")
def list_tasks(limit: int = 500, offset: int = 0):
    c = costs.merged(db.get_setting("costs"))
    names = _filament_names()
    now = time.time()
    tasks = db.tasks(limit, offset)
    ready = timelapses.ready()
    for t in tasks:
        t["timelapse"] = t["id"] in ready
        t["model_url"] = makerworld.model_url(t.pop("design_id"))
        t["cost"] = costs.task_cost(t, c, names, now)
        for f in t["filaments"]:
            f["name"] = names.get(f.get("filament_id") or "")
            f["color_name"] = colors.lookup(f.get("filament_id"), None, [f["color"]] if f.get("color") else None)
    return tasks


@app.get("/api/timelapses/{task_id}", dependencies=ADMIN)
def timelapse(task_id: str):
    """The video of a finished print. Locked like the live camera, since it shows the same room."""
    path = timelapses.path(task_id)
    if not path:
        raise HTTPException(404, "There's no time-lapse of this print.")
    return FileResponse(path, media_type="video/mp4", headers={"Cache-Control": "private, max-age=86400"})


@app.delete("/api/timelapses/{task_id}", dependencies=ADMIN)
def delete_timelapse(task_id: str):
    if not timelapses.delete(task_id):
        raise HTTPException(404, "There's no time-lapse of this print.")
    return {"ok": True}


@app.get("/api/summary")
def manager_summary():
    """A few lines for dash-manager's page. Only what anyone can already see here without the password."""
    return summary.build(printers.summaries(), list_spools(), db.tasks(200), cloud.status())


@app.get("/api/costs")
def get_costs():
    c = costs.merged(db.get_setting("costs"))
    return {"settings": c, "hourly": costs.hourly_rate(c), "defaults": costs.DEFAULT_COSTS}


@app.put("/api/costs", dependencies=ADMIN)
def put_costs(body: dict):
    allowed = {k: v for k, v in body.items() if k in costs.DEFAULT_COSTS}
    db.set_setting("costs", costs.merged(allowed))
    return get_costs()


@app.get("/api/makerworld")
async def makerworld_model(url: str):
    """Print time and filament estimates for a MakerWorld model link."""
    try:
        return await asyncio.to_thread(makerworld.fetch, url)
    except makerworld.MakerWorldError as e:
        raise HTTPException(400, str(e)) from e
    except Exception as e:  # network trouble
        log.warning("MakerWorld fetch failed: %s", e)
        raise HTTPException(502, "Couldn't reach MakerWorld. Try again in a moment.") from e


# --- Bambu cloud account ---------------------------------------------------------------
class LoginIn(BaseModel):
    email: str
    password: str


class CodeIn(BaseModel):
    code: str


@app.get("/api/cloud")
def cloud_status():
    return cloud.status()


@app.post("/api/cloud/login", dependencies=ADMIN)
async def cloud_login(body: LoginIn):
    try:
        return await cloud.login(body.email.strip(), body.password)
    except CloudError as e:
        raise HTTPException(400, str(e)) from e


@app.post("/api/cloud/verify", dependencies=ADMIN)
async def cloud_verify(body: CodeIn):
    try:
        return await cloud.verify(body.code.strip())
    except CloudError as e:
        raise HTTPException(400, str(e)) from e


@app.post("/api/cloud/logout", dependencies=ADMIN)
def cloud_logout():
    cloud.logout()
    return {"ok": True}


@app.post("/api/cloud/sync", dependencies=ADMIN)
async def cloud_sync():
    if not cloud.status()["connected"]:
        raise HTTPException(400, "Not connected to a Bambu account")
    await cloud.sync()
    return cloud.status()


REFRESH_COOLDOWN = 30  # seconds, shared by everyone viewing the dashboard
_last_refresh = -math.inf


@app.post("/api/refresh")
async def refresh():
    """Ask the printers and the Bambu account for fresh data now. It changes no settings, so it isn't behind
    the admin lock; the cooldown keeps impatient clicking away from both."""
    global _last_refresh
    wait = REFRESH_COOLDOWN - (time.monotonic() - _last_refresh)
    if wait > 0:
        return {"refreshed": False, "retry_in": math.ceil(wait), "error": None}
    _last_refresh = time.monotonic()
    for conn in printers.connections.values():
        conn.pushall()
    error = None
    if cloud.status()["connected"]:
        await cloud.sync()
        error = cloud.status()["last_error"]
    return {"refreshed": True, "retry_in": REFRESH_COOLDOWN, "error": error}


# --- admin lock ------------------------------------------------------------------------
class PasswordIn(BaseModel):
    password: str


@app.get("/api/auth")
def auth_status(request: Request):
    return {"required": auth.required, "authenticated": auth.authenticated(request)}


@app.post("/api/auth/login")
async def auth_login(body: PasswordIn, response: Response):
    if not auth.required:
        return {"required": False, "authenticated": True}
    if not auth.check_password(body.password):
        await asyncio.sleep(1)  # slow down guessing
        raise HTTPException(401, "Wrong password")
    response.set_cookie(COOKIE, auth.make_token(), max_age=MAX_AGE, httponly=True, samesite="strict")
    return {"required": True, "authenticated": True}


@app.post("/api/auth/logout")
def auth_logout(response: Response):
    response.delete_cookie(COOKIE)
    return {"required": auth.required, "authenticated": not auth.required}


@app.get("/api/health")
def health():
    return {"ok": True}


# --- frontend --------------------------------------------------------------------------
if config.STATIC_DIR.is_dir():
    app.mount("/assets", StaticFiles(directory=config.STATIC_DIR / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    async def spa(path: str):
        if path.startswith("api/"):
            raise HTTPException(404)
        root = config.STATIC_DIR.resolve()
        file = (root / path).resolve()
        if path and file.is_file() and root in file.parents:
            return FileResponse(file)
        return FileResponse(config.STATIC_DIR / "index.html")
else:
    log.info("No frontend build at %s; serving API only", config.STATIC_DIR)

