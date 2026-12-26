"""Identify a Bambu filament from what's printed on its box.

Accepted input, tried in order:
  1. Bambu's 5-digit filament code printed on the label ("10101")
  2. The SKU text ("A00-K00-1.75-1000-SPLFREE-US2")
  3. Barcodes this install has learned (an unknown code, then a color picked for it)
  4. The Open Filament Database (MIT licensed), which maps retail barcodes (UPC/EAN/GTIN) and Bambu's
     Code 128 spool labels to the same 5-digit code. Downloaded at runtime and cached like the colors.
"""

import re
from pathlib import Path

from .colors import ColorNames
from .remote import CachedJson

_SKU = re.compile(r"^([A-Z]\d{2})-([A-Z]\d{1,3})(?:-|$)")


def digits(code: str) -> str:
    return re.sub(r"\D", "", code)


def gtin14(code: str) -> str | None:
    d = digits(code)
    return d.zfill(14) if len(d) in (8, 12, 13, 14) else None


class BarcodeIndex:
    def __init__(self, url: str, cache: Path, colors: ColorNames):
        self.colors = colors
        self.by_gtin: dict[str, dict] = {}
        self.by_label: dict[str, dict] = {}  # Bambu's own Code 128 label numbers
        self.source = CachedJson("barcode database", url, cache, self.load)

    def refresh(self, force: bool = False) -> None:
        self.source.refresh(force)

    def load(self, data: dict) -> None:
        by_gtin: dict[str, dict] = {}
        by_label: dict[str, dict] = {}
        for s in data.get("sizes") or []:
            article = s.get("article_number")
            if not article:
                continue
            info = {
                "code": str(article),
                "refill": bool(s.get("spool_refill")),
                "weight": s.get("filament_weight"),
            }
            if s.get("gtin") and (g := gtin14(str(s["gtin"]))):
                by_gtin.setdefault(g, info)
            if s.get("barcode_identifier"):
                by_label.setdefault(digits(str(s["barcode_identifier"])), info)
        self.by_gtin, self.by_label = by_gtin, by_label

    def resolve(self, raw: str, learned: dict[str, str] | None = None) -> dict:
        """-> {"query", "source", "color" (entry or None), "refill", "weight"}"""
        code = raw.strip()
        out = {"query": code, "source": None, "color": None, "refill": None, "weight": None}
        entries = self.colors.entries

        if re.fullmatch(r"\d{5}", code) and code in entries:
            return out | {"source": "filament code", "color": entries[code]}

        if m := _SKU.match(code.upper()):
            entry = self.colors.entry_for(f"GF{m.group(1)}", m.group(2))
            if entry:
                return out | {"source": "SKU", "color": entry}

        d = digits(code)
        learned = learned or {}
        for key in (code, d, gtin14(code)):
            if key and key in learned and learned[key] in entries:
                return out | {"source": "remembered", "color": entries[learned[key]]}

        info = self.by_label.get(d) or (self.by_gtin.get(g) if (g := gtin14(code)) else None)
        if info and info["code"] in entries:
            return out | {"source": "barcode", "color": entries[info["code"]],
                          "refill": info["refill"], "weight": info["weight"]}
        return out

    @staticmethod
    def learn_key(code: str) -> str:
        """Key a learned code is stored under (numeric barcodes normalized so UPC/EAN forms match)."""
        return gtin14(code) or code.strip()
