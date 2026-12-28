"""What dash-manager shows: what the printers are doing, things worth a look, and the latest prints."""
import hashlib
import time

LOW_PCT = 20
RECENT_DAYS = 30


def low_spools(spools: list[dict]) -> list[dict]:
    """Spools running low with no fuller or sealed spool of the same filament, emptiest first. The same rules as
    frontend/src/lib/low-stock.ts, and tested with the same cases."""
    def pct(s: dict) -> int | None:
        return round((s["net_weight"] or 0) / s["total_weight"] * 100) if s["total_weight"] else None

    def filament(s: dict) -> tuple:
        return s["name"], s["color_name"] or s.get("tray_id_name") or ",".join(s["colors"])

    active = [s for s in spools if not s["depleted"]]
    full = 100
    stocked = {filament(s) for s in active if s["sealed"] or (pct(s) or 0) > LOW_PCT}
    low = [s for s in active if not s["sealed"] and (full if pct(s) is None else pct(s)) <= LOW_PCT]
    return sorted((s for s in low if filament(s) not in stocked), key=lambda s: pct(s) or 0)


def doing(printer: dict) -> str:
    if not printer["connected"]:
        return "Offline"
    if not printer["busy"]:
        return "Free"
    if printer["state"] == "PAUSE":
        return "Paused"
    job = printer["job"]
    parts = [f"{job['percent']}%"] if job["percent"] is not None else ["Printing"]
    if left := job["remaining_min"]:
        parts.append(f"{left // 60} h {left % 60} min left" if left >= 60 else f"{left} min left")
    return ", ".join(parts)


def build(printers: list[dict], spools: list[dict], tasks: list[dict], cloud: dict, now: float | None = None) -> dict:
    now = now or time.time()
    printers = [p for p in printers if p["error_message"] != "Disabled"]
    stats = [{"label": p["name"][:60], "value": doing(p)} for p in printers[:4]]
    stats.append({"label": "Spools", "value": str(sum(not s["depleted"] for s in spools))})
    month = [t for t in tasks if t["status"] == 2 and (t["end_time"] or 0) > now - 30 * 86400]
    stats.append({"label": "Prints in 30 days", "value": str(len(month))})

    notices = []
    for p in printers:
        if p["connected"] and p["state"] == "PAUSE":
            why = (p["stage"] or "").removeprefix("Paused").lstrip(": ")
            notices.append({"id": f"paused-{p['serial']}-{p['job']['task_id']}", "level": "warning",
                            "text": f"{p['name']} is paused" + (f": {why}" if why else "")})
    if cloud["expired"]:
        notices.append({"id": f"login-{cloud['expires_at']}", "level": "warning",
                        "text": "The Bambu login has expired. Log in again in Settings."})
    if low := low_spools(spools):
        names = list(dict.fromkeys(f"{s['name']} {s['color_name'] or ''}".strip() for s in low))
        more = f" and {len(names) - 3} more" if len(names) > 3 else ""
        # a new id when the list changes, so dismissing it doesn't hide the next one
        key = hashlib.sha256("|".join(sorted(names)).encode()).hexdigest()[:12]
        notices.append({"id": f"low-{key}", "level": "info",
                        "text": f"Running low: {', '.join(names[:3])}{more}"[:200]})

    recent = [
        {"at": t["end_time"],
         "text": f"{'Finished' if t['status'] == 2 else 'Failed'}: {t['model_title'] or t['title'] or 'a print'}"[:200]}
        for t in tasks if t["status"] in (2, 3) and t["end_time"] and now - RECENT_DAYS * 86400 < t["end_time"] <= now
    ]
    return {"stats": stats, "notices": notices[:20], "recent": sorted(recent, key=lambda r: -r["at"])[:5]}
