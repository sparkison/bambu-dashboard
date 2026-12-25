"""Per-print cost model: filament + (electricity + depreciation + wear) per print hour."""
from typing import Any

DEFAULT_COSTS: dict[str, Any] = {
    "currency": "$",
    "electricity_rate": 0.1858,      # $/kWh (marginal rate)
    "printer_watts": 115,            # average draw while printing
    "drying_watts": 66,              # AMS drying draw
    "drying_while_printing": False,
    "printer_price": 950,
    "printer_life_hours": 5000,
    "spool_price": 15,               # default price per spool
    "spool_weight": 1000,            # grams per spool
    "waste_pct": 8,                  # failed prints & purge not in the slicer total
    "maintenance": [
        {"name": "Nozzle / hotend", "cost": 25, "hours": 1500},
        {"name": "Build plate", "cost": 35, "hours": 1000},
        {"name": "PTFE tubes, wiper, cutter, lube", "cost": 15, "hours": 500},
        {"name": "Belts, bearings, misc", "cost": 20, "hours": 2000},
    ],
    # Spool price overrides, keyed by filament name ("PLA Silk+") or type ("PETG").
    "filament_prices": {},
}

TASK_FINISHED, TASK_FAILED = 2, 3


def merged(settings: dict | None) -> dict:
    return {**DEFAULT_COSTS, **(settings or {})}


def hourly_rate(c: dict) -> dict:
    watts = c["printer_watts"] + (c["drying_watts"] if c["drying_while_printing"] else 0)
    electricity = watts / 1000 * c["electricity_rate"]
    depreciation = c["printer_price"] / c["printer_life_hours"] if c["printer_life_hours"] else 0
    maintenance = sum(m["cost"] / m["hours"] for m in c["maintenance"] if m.get("hours"))
    return {
        "electricity": electricity,
        "depreciation": depreciation,
        "maintenance": maintenance,
        "total": electricity + depreciation + maintenance,
    }


def price_per_gram(c: dict, name: str | None = None, ftype: str | None = None) -> float:
    prices = c.get("filament_prices") or {}
    spool_price = prices.get(name or "") or prices.get(ftype or "") or c["spool_price"]
    return spool_price / c["spool_weight"] if c["spool_weight"] else 0


def task_cost(task: dict, c: dict, names: dict[str, str], now: float) -> dict:
    """`names` maps filament ids (GFA06) to product names (PLA Silk+)."""
    start, end, est = task.get("start_time"), task.get("end_time"), task.get("est_seconds") or 0
    have_times = start is not None and end is not None
    running = have_times and end - start < 90 and now - start < est + 3600
    if running or not have_times:
        seconds = est
    else:
        seconds = end - start

    # Bambu records the full sliced weight even for failed prints: scale by how far it got.
    fraction = 1.0
    if task.get("status") == TASK_FAILED and est:
        fraction = min(1.0, max(0.0, seconds / est))

    waste = 1 + c["waste_pct"] / 100
    filament_cost = 0.0
    grams_total = 0.0
    lines = task.get("filaments") or []
    if not lines and task.get("weight"):
        lines = [{"grams": task["weight"]}]
    for f in lines:
        grams = (f.get("grams") or 0) * fraction
        grams_total += grams
        filament_cost += grams * price_per_gram(c, names.get(f.get("filament_id") or ""), f.get("type")) * waste

    hours = seconds / 3600
    machine_cost = hours * hourly_rate(c)["total"]
    return {
        "running": running,
        "hours": round(hours, 3),
        "grams": round(grams_total, 2),
        "filament": round(filament_cost, 2),
        "machine": round(machine_cost, 2),
        "total": round(filament_cost + machine_cost, 2),
    }
