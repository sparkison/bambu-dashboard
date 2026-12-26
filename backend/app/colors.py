"""Bambu filament colors: names ("Jade White"), codes and hex values.

The printer and the cloud only give a color code (tray_id_name, e.g. "A00-W01") and a hex value. Bambu
Studio ships the table that maps those to names; we download it at runtime (rather than bundling it) and
cache it in the data directory, refreshing weekly so new colors show up.
"""

import re
from pathlib import Path

from .remote import CachedJson

_CODE = re.compile(r"^([A-Z]+)0*(\d+)$")


def norm_code(code: str) -> str:
    """'K00' -> 'K0', 'B03' -> 'B3'; Bambu isn't consistent about leading zeros."""
    m = _CODE.match(code.upper())
    return f"{m.group(1)}{m.group(2)}" if m else code.upper()


def norm_hex(c: str | None) -> str:
    c = (c or "").upper().lstrip("#")
    return c + "FF" if len(c) == 6 else c


class ColorNames:
    def __init__(self, url: str, cache: Path, lang: str = "en"):
        self.lang = lang
        self.by_code: dict[tuple[str, str], str] = {}
        self.by_hex: dict[tuple[str, tuple[str, ...]], str] = {}
        self.entries: dict[str, dict] = {}  # by Bambu's 5-digit filament code ("10101")
        self.source = CachedJson(
            "filament color names", url, cache, lambda d: self.load(d["data"] if isinstance(d, dict) else d)
        )

    def refresh(self, force: bool = False) -> None:
        self.source.refresh(force)

    # --- loading -------------------------------------------------------------------------
    def load(self, raw: list[dict]) -> None:
        by_code: dict[tuple[str, str], str] = {}
        by_hex: dict[tuple[str, tuple[str, ...]], str] = {}
        entries: dict[str, dict] = {}
        for e in raw:
            names = e.get("fila_color_name") or {}
            name = names.get(self.lang) or names.get("en")
            fila_id = e.get("fila_id")
            if not name or not fila_id:
                continue
            colors = [("#" + norm_hex(c)) for c in e.get("fila_color") or []]
            if e.get("color_code"):
                by_code.setdefault((fila_id, norm_code(e["color_code"])), name)
            if colors:
                by_hex.setdefault((fila_id, tuple(c[1:] for c in colors)), name)
            if e.get("fila_color_code"):
                entries.setdefault(str(e["fila_color_code"]), {
                    "code": str(e["fila_color_code"]),
                    "filament_id": fila_id,
                    "product": e.get("fila_type") or fila_id,
                    "color_code": e.get("color_code"),
                    "name": name,
                    "colors": colors,
                })
        self.by_code, self.by_hex, self.entries = by_code, by_hex, entries

    # --- lookup --------------------------------------------------------------------------
    def lookup(self, filament_id: str | None, code: str | None, colors: list[str] | None = None) -> str | None:
        """filament_id like 'GFA00', code like 'A00-W01' (product-color), colors as hex strings."""
        if code and "-" in code:
            product, color = code.split("-", 1)
            fila_id = filament_id or f"GF{product}"
            name = self.by_code.get((fila_id, norm_code(color)))
            if name:
                return name
            filament_id = fila_id
        if filament_id and colors:
            return self.by_hex.get((filament_id, tuple(norm_hex(c) for c in colors)))
        return None

    def entry_for(self, filament_id: str, color_code: str) -> dict | None:
        """Entry by product + color code, e.g. ('GFA00', 'K00')."""
        want = norm_code(color_code)
        for e in self.entries.values():
            if e["filament_id"] == filament_id and e["color_code"] and norm_code(e["color_code"]) == want:
                return e
        return None

    def catalog(self, types: dict[str, str] | None = None) -> list[dict]:
        """Colors grouped by product, for picking a color by name."""
        types = types or {}
        products: dict[str, dict] = {}
        for e in self.entries.values():
            p = products.setdefault(e["filament_id"], {
                "filament_id": e["filament_id"],
                "name": e["product"],
                "type": types.get(e["filament_id"]) or e["product"].split(" ")[0],
                "colors": [],
            })
            p["colors"].append(e)
        for p in products.values():
            p["colors"].sort(key=lambda c: c["name"])
        return sorted(products.values(), key=lambda p: (p["type"], p["name"]))


def tray_code(entry: dict) -> str | None:
    """The tray_id_name the printer would report for this color, e.g. 'A00-K0'."""
    if not entry.get("color_code") or not entry["filament_id"].startswith("GF"):
        return None
    return f"{entry['filament_id'][2:]}-{entry['color_code']}"
