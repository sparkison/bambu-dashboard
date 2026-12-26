"""Fetch print estimates (time, grams per filament, per plate) for a MakerWorld model."""
import re

from curl_cffi import requests as http

API = "https://makerworld.com/api/v1/design-service/design/{id}"


class MakerWorldError(Exception):
    pass


def model_url(design_id: int | str | None) -> str | None:
    """Page for the model a print came from; None for prints that aren't from MakerWorld (id 0 or missing)."""
    design_id = str(design_id or "")
    return f"https://makerworld.com/en/models/{design_id}" if design_id.isdigit() and int(design_id) else None


def parse_url(url: str) -> tuple[int, int | None]:
    """Returns (design id, profile id or None) from a MakerWorld model link."""
    m = re.search(r"makerworld\.com(?:\.cn)?/(?:[a-z]{2}(?:-[a-z]{2})?/)?models/(\d+)", url, re.I)
    if not m:
        if url.strip().isdigit():
            return int(url.strip()), None
        raise MakerWorldError("That doesn't look like a MakerWorld model link.")
    profile = re.search(r"profileId-(\d+)", url)
    return int(m.group(1)), int(profile.group(1)) if profile else None


def _filaments(items: list | None) -> list[dict]:
    out = []
    for f in items or []:
        try:
            grams = float(f.get("usedG") or 0)
        except (TypeError, ValueError):
            grams = 0.0
        out.append({"type": f.get("type") or None, "color": f.get("color") or None, "grams": grams})
    return out


def normalize(design: dict, profile_id: int | None) -> dict:
    profiles = []
    for inst in design.get("instances") or []:
        plates = (((inst.get("extention") or {}).get("modelInfo") or {}).get("plates")) or []
        profiles.append({
            "id": inst.get("id"),
            "title": inst.get("title"),
            "cover": inst.get("cover"),
            "seconds": inst.get("prediction") or 0,
            "grams": inst.get("weight") or 0,
            "needs_ams": bool(inst.get("needAms")),
            "filaments": _filaments(inst.get("instanceFilaments")),
            "plates": [{
                "index": p.get("index"),
                "name": p.get("name") or f"Plate {p.get('index')}",
                "thumbnail": (
                    p["thumbnail"].get("url") if isinstance(p.get("thumbnail"), dict) else p.get("thumbnail")
                ),
                "seconds": p.get("prediction") or 0,
                "grams": p.get("weight") or 0,
                "filaments": _filaments(p.get("filaments")),
            } for p in plates],
        })
    ids = {p["id"] for p in profiles}
    selected = profile_id if profile_id in ids else design.get("defaultInstanceId")
    if selected not in ids and profiles:
        selected = profiles[0]["id"]
    creator = design.get("designCreator") or {}
    return {
        "id": design.get("id"),
        "title": design.get("title"),
        "cover": design.get("coverUrl"),
        "url": model_url(design.get("id")),
        "creator": creator.get("name"),
        "profiles": profiles,
        "selected_profile_id": selected,
    }


def fetch(url: str) -> dict:
    design_id, profile_id = parse_url(url)
    with http.Session(impersonate="chrome") as s:
        r = s.get(API.format(id=design_id), timeout=20)
    if r.status_code == 404:
        raise MakerWorldError("MakerWorld couldn't find that model.")
    if r.status_code >= 400:
        raise MakerWorldError(f"MakerWorld returned HTTP {r.status_code}. Try again in a moment.")
    try:
        design = r.json()
    except ValueError:
        raise MakerWorldError("MakerWorld sent an unexpected response.") from None
    if not design.get("instances"):
        raise MakerWorldError("This model has no print profiles with estimates.")
    return normalize(design, profile_id)
