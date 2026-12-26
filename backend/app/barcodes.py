"""Identify a Bambu filament from what's printed on its box.

Accepted input, tried in order:
  1. Bambu's 5-digit filament code printed on the label ("10101")
  2. The SKU text ("A00-K00-1.75-1000-SPLFREE-US2")
  3. Barcodes this install has learned (an unknown code, then a color picked for it)
  4. The Open Filament Database (MIT licensed), which maps retail barcodes (UPC/EAN/GTIN) and Bambu's
     Code 128 spool labels to the same 5-digit code. Downloaded at runtime and cached like the colors.
  5. Optionally, an online UPC lookup (UPCitemdb's free tier by default), whose product title is matched
     against Bambu's color list. Bambu doesn't publish its barcodes, so this fills gaps in step 4.
"""

import logging
import re
from pathlib import Path

from curl_cffi import requests

from .colors import ColorNames
from .remote import CachedJson
from .store import StoreLinks

log = logging.getLogger(__name__)

# "A06-P00-1.75-1000-SPL-US", also typed loosely: "a06p00", "A06 P00"
_SKU = re.compile(r"^([A-Z]\d{2})[-\s]?([A-Z]\d{1,3})(?=[-\s.]|$)")


def digits(code: str) -> str:
    return re.sub(r"\D", "", code)


def gtin14(code: str) -> str | None:
    d = digits(code)
    return d.zfill(14) if len(d) in (8, 12, 13, 14) and re.fullmatch(r"[\d\s-]+", code.strip()) else None


def _words(text: str) -> str:
    return " " + re.sub(r"[^a-z0-9+]+", " ", text.lower()).strip() + " "


class OnlineLookupError(Exception):
    """The online lookup couldn't answer right now (offline, rate limited); try again later."""


class BarcodeIndex:
    def __init__(self, url: str, cache: Path, colors: ColorNames):
        self.colors = colors
        self.by_gtin: dict[str, dict] = {}
        self.by_label: dict[str, dict] = {}  # Bambu's own Code 128 label numbers
        self.store = StoreLinks()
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
        self.store = StoreLinks(data)

    def resolve(self, raw: str, learned: dict[str, str] | None = None) -> dict:
        """-> {"query", "source", "color" (entry or None), "refill", "weight"}"""
        code = raw.strip()
        out = {"query": code, "source": None, "color": None, "refill": None, "weight": None}
        entries = self.colors.entries

        if re.fullmatch(r"\d{5}", code) and code in entries:
            return out | {"source": "filament code", "color": entries[code]}

        if m := _SKU.match(code.upper()):  # filament id + color code
            # OCR can double a digit ("P000" for "P00"): try the shorter color code too
            entry = self.colors.entry_for(f"GF{m.group(1)}", m.group(2)) or (
                len(m.group(2)) == 4 and self.colors.entry_for(f"GF{m.group(1)}", m.group(2)[:3]))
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

    def match_title(self, title: str) -> dict | None:
        """The color entry a product title names, e.g. "Bambu Lab PLA Basic Filament - Jade White"."""
        # retail titles often carry Bambu's 5-digit code, e.g. "PLA Silk+ ... - Purple (13702)"
        for code in re.findall(r"(?<!\d)(\d{5})(?!\d)", title):
            if code in self.colors.entries:
                return self.colors.entries[code]
        t = _words(title)
        entries = list(self.colors.entries.values())
        products = sorted({e["product"] for e in entries if e.get("product")}, key=len, reverse=True)
        product = next((p for p in products if _words(p) in t), None)
        if not product:
            return None
        named = [e for e in entries if e["product"] == product and e.get("name") and _words(e["name"]) in t]
        return max(named, key=lambda e: len(e["name"]), default=None)

    @staticmethod
    def fetch_titles(url: str, gtin: str) -> list[str]:
        """Bambu product titles an online UPC database lists for this barcode (empty: not listed)."""
        try:
            r = requests.get(url.format(code=gtin.lstrip("0").zfill(13)), timeout=8)
        except Exception as e:
            raise OnlineLookupError(str(e)) from e
        if r.status_code == 404:
            return []
        if r.status_code != 200:
            raise OnlineLookupError(f"HTTP {r.status_code}")
        items = (r.json() or {}).get("items") or []
        return [i["title"] for i in items
                if i.get("title") and "bambu" in f"{i.get('brand', '')} {i['title']}".lower()]

    @staticmethod
    def learn_key(code: str) -> str:
        """Key a learned code is stored under (numeric barcodes normalized so UPC/EAN forms match)."""
        return gtin14(code) or code.strip()
