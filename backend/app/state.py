"""Turn a printer's raw MQTT `print` state into a compact summary for the UI.

Pure functions only, so they're easy to test against captured reports.
"""
import time
from typing import Any

from .makerworld import model_url

EMPTY_UUID = "0" * 32
EMPTY_TAG = "0" * 16

# Bambu `stg_cur` stage codes (community-documented; informational only).
STAGES = {
    0: "Printing", 1: "Auto bed leveling", 2: "Heatbed preheating", 3: "Vibration compensation",
    4: "Changing filament", 5: "M400 pause", 6: "Paused: filament runout", 7: "Heating hotend",
    8: "Calibrating extrusion", 9: "Scanning bed surface", 10: "Inspecting first layer",
    11: "Identifying build plate", 12: "Calibrating micro lidar", 13: "Homing toolhead",
    14: "Cleaning nozzle tip", 15: "Checking extruder temperature", 16: "Paused by user",
    17: "Paused: front cover fell", 18: "Calibrating micro lidar", 19: "Calibrating extrusion flow",
    20: "Paused: nozzle temperature malfunction", 21: "Paused: heatbed temperature malfunction",
    22: "Unloading filament", 23: "Paused: skipped step", 24: "Loading filament",
    25: "Calibrating motor noise", 26: "Paused: AMS lost", 27: "Paused: heatbreak fan speed low",
    28: "Paused: chamber temperature control error", 29: "Cooling chamber",
    30: "Paused by G-code", 31: "Motor noise showoff", 32: "Paused: nozzle filament covered",
    33: "Paused: cutter error", 34: "Paused: first layer error", 35: "Paused: nozzle clog",
}
SPEEDS = {1: "Silent", 2: "Standard", 3: "Sport", 4: "Ludicrous"}
ACTIVE_STATES = {"RUNNING", "PAUSE", "PREPARE", "SLICING"}


def _num(v: Any) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def _int(v: Any) -> int | None:
    n = _num(v)
    return int(n) if n is not None else None


def _hex_color(v: Any) -> str | None:
    if not isinstance(v, str) or len(v) not in (6, 8):
        return None
    return "#" + v.upper()


def summarize_tray(t: dict, ams_id: int | None) -> dict:
    """One AMS slot or external spool."""
    slot = _int(t.get("id"))
    tray_type = t.get("tray_type") or ""
    if not tray_type:
        return {"slot": slot, "ams_id": ams_id, "empty": True}
    uuid = t.get("tray_uuid") or ""
    tag = t.get("tag_uid") or ""
    bambu = bool(tag) and tag != EMPTY_TAG
    # Only RFID-tagged spools report a meaningful remaining amount.
    remain = _int(t.get("remain")) if bambu else None
    weight = _num(t.get("tray_weight")) or 0
    cols = [c for c in (_hex_color(c) for c in t.get("cols") or []) if c]
    color = _hex_color(t.get("tray_color"))
    return {
        "slot": slot,
        "ams_id": ams_id,
        "empty": False,
        "type": tray_type,
        "name": t.get("tray_sub_brands") or tray_type,
        "code": t.get("tray_id_name") or None,
        "filament_id": t.get("tray_info_idx") or None,
        "color": color,
        "colors": cols or ([color] if color else []),
        "remain": remain if remain is not None and remain >= 0 else None,
        "total_grams": weight or None,
        "grams_left": round(weight * remain / 100) if weight and remain is not None and remain >= 0 else None,
        "uuid": uuid if uuid and uuid != EMPTY_UUID else None,
        "bambu": bambu,
        "nozzle_temp": [_int(t.get("nozzle_temp_min")), _int(t.get("nozzle_temp_max"))],
        "active": False,
    }


def summarize_ams(p: dict) -> tuple[list[dict], list[dict]]:
    ams_root = p.get("ams") or {}
    tray_now = _int(ams_root.get("tray_now"))
    units = []
    for unit in ams_root.get("ams") or []:
        ams_id = _int(unit.get("id"))
        trays = [summarize_tray(t, ams_id) for t in unit.get("tray") or []]
        for tr in trays:
            # tray_now is a global slot index: ams_id * 4 + slot (255 = none, 254 = external).
            if tray_now is not None and tray_now < 254 and ams_id is not None and tr["slot"] is not None:
                tr["active"] = tray_now == ams_id * 4 + tr["slot"]
        units.append({
            "id": ams_id,
            "humidity": _int(unit.get("humidity_raw")),
            "humidity_level": _int(unit.get("humidity")),
            "temp": _num(unit.get("temp")),
            "drying": (_int(unit.get("dry_time")) or 0) > 0,
            "dry_minutes_left": _int(unit.get("dry_time")) or 0,
            "trays": trays,
        })

    external_raw = p.get("vir_slot")
    if external_raw is None and isinstance(p.get("vt_tray"), dict):
        external_raw = [p["vt_tray"]]
    external = []
    for t in external_raw or []:
        tr = summarize_tray(t, None)
        if not tr["empty"]:
            tr["active"] = tray_now == 254
            external.append(tr)
    return units, external


def camera_state(ipcam: dict) -> str | None:
    """"on" / "off" for printers that can share their camera on the LAN, None for models that can't."""
    url = ipcam.get("rtsp_url")
    if url is None:
        return None
    return "on" if url.startswith("rtsp") else "off"


def summarize(printer: dict, p: dict, connected: bool, last_update: float | None, now: float | None = None) -> dict:
    now = now or time.time()
    device = p.get("device") or {}
    gcode_state = (p.get("gcode_state") or "UNKNOWN").upper()
    remaining_min = _int(p.get("mc_remaining_time"))
    active = gcode_state in ACTIVE_STATES
    stage_code = _int(p.get("stg_cur"))

    nozzle = _num(p.get("nozzle_temper"))
    if nozzle is None:
        info = ((device.get("extruder") or {}).get("info") or [{}])[0]
        nozzle = _num(info.get("temp"))
    chamber = _num(((device.get("ctc") or {}).get("info") or {}).get("temp"))
    if chamber is None:
        chamber = _num(p.get("chamber_temper"))

    ams, external = summarize_ams(p)
    return {
        "serial": printer["serial"],
        "name": printer.get("name") or printer["serial"],
        "model": printer.get("model"),
        "host": printer.get("host"),
        "connected": connected,
        "last_update": last_update,
        "has_data": bool(p),
        "state": gcode_state,
        "busy": connected and active,
        "stage": STAGES.get(stage_code) if active and stage_code is not None else None,
        "job": {
            "name": p.get("subtask_name") or None,
            "task_id": str(p.get("task_id")) if p.get("task_id") not in (None, "", "0") else None,
            "model_url": model_url(p.get("design_id")),
            "percent": _int(p.get("mc_percent")),
            "remaining_min": remaining_min,
            "eta": now + remaining_min * 60 if active and remaining_min else None,
            "layer": _int(p.get("layer_num")),
            "total_layers": _int(p.get("total_layer_num")),
        },
        "temps": {
            "nozzle": nozzle,
            "nozzle_target": _num(p.get("nozzle_target_temper")),
            "bed": _num(p.get("bed_temper")),
            "bed_target": _num(p.get("bed_target_temper")),
            "chamber": chamber,
        },
        "speed": SPEEDS.get(_int(p.get("spd_lvl")) or 0),
        "camera": camera_state(p.get("ipcam") or {}),
        "wifi": p.get("wifi_signal"),
        "error": _int(p.get("print_error")) or None,
        "hms_count": len(p.get("hms") or []),
        "ams": ams,
        "external": external,
    }


def deep_merge(base: dict, delta: dict) -> dict:
    """Merge an incremental MQTT update into the cached state (dicts merge, everything else replaces)."""
    for k, v in delta.items():
        if isinstance(v, dict) and isinstance(base.get(k), dict):
            deep_merge(base[k], v)
        else:
            base[k] = v
    return base
