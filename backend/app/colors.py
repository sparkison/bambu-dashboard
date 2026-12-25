"""Bambu filament color names ("Jade White", "Pumpkin Orange", ...).

The printer and the cloud only give a color code (tray_id_name, e.g. "A00-W01") and a hex value. Bambu
Studio ships the table that maps those to names; we download it at runtime (rather than bundling it) and
cache it in the data directory, refreshing weekly so new colors show up.
"""

import json
import logging
import re
import threading
import time
from pathlib import Path

from curl_cffi import requests

log = logging.getLogger(__name__)

REFRESH_SECONDS = 7 * 86400
RETRY_SECONDS = 3600
_CODE = re.compile(r"^([A-Z]+)0*(\d+)$")


def _norm_code(code: str) -> str:
    """'K00' -> 'K0', 'B03' -> 'B3'; Bambu isn't consistent about leading zeros."""
    m = _CODE.match(code.upper())
    return f"{m.group(1)}{m.group(2)}" if m else code.upper()


def _norm_hex(c: str | None) -> str:
    c = (c or "").upper().lstrip("#")
    return c + "FF" if len(c) == 6 else c


class ColorNames:
    def __init__(self, url: str, cache: Path, lang: str = "en"):
        self.url = url
        self.cache = cache
        self.lang = lang
        self.by_code: dict[tuple[str, str], str] = {}
        self.by_hex: dict[tuple[str, tuple[str, ...]], str] = {}
        self._lock = threading.Lock()
        self._next_attempt = 0.0

    # --- loading -------------------------------------------------------------------------
    def load(self, entries: list[dict]) -> None:
        by_code: dict[tuple[str, str], str] = {}
        by_hex: dict[tuple[str, tuple[str, ...]], str] = {}
        for e in entries:
            names = e.get("fila_color_name") or {}
            name = names.get(self.lang) or names.get("en")
            fila_id = e.get("fila_id")
            if not name or not fila_id:
                continue
            if e.get("color_code"):
                by_code.setdefault((fila_id, _norm_code(e["color_code"])), name)
            colors = tuple(_norm_hex(c) for c in e.get("fila_color") or [])
            if colors:
                by_hex.setdefault((fila_id, colors), name)
        self.by_code, self.by_hex = by_code, by_hex

    def refresh(self, force: bool = False) -> None:
        """Load from cache, downloading a fresh copy when it's missing or stale. Never raises."""
        if not self.url:
            return
        with self._lock:
            now = time.time()
            fresh = self.cache.exists() and now - self.cache.stat().st_mtime < REFRESH_SECONDS
            if not self.by_code and self.cache.exists():
                self._load_file()
            if (fresh and not force) or now < self._next_attempt:
                return
            try:
                r = requests.get(self.url, timeout=20)
                r.raise_for_status()
                entries = r.json()["data"]
                self.load(entries)
                self.cache.parent.mkdir(parents=True, exist_ok=True)
                self.cache.write_text(json.dumps(entries))
                log.info("Loaded %d filament color names", len(entries))
            except Exception as e:  # keep using the cached copy, try again later
                self._next_attempt = now + RETRY_SECONDS
                log.warning("Couldn't download filament color names: %s", e)

    def _load_file(self) -> None:
        try:
            self.load(json.loads(self.cache.read_text()))
        except Exception as e:
            log.warning("Ignoring unreadable color name cache: %s", e)

    # --- lookup --------------------------------------------------------------------------
    def lookup(self, filament_id: str | None, code: str | None, colors: list[str] | None = None) -> str | None:
        """filament_id like 'GFA00', code like 'A00-W01' (product-color), colors as hex strings."""
        if code and "-" in code:
            product, color = code.split("-", 1)
            fila_id = filament_id or f"GF{product}"
            name = self.by_code.get((fila_id, _norm_code(color)))
            if name:
                return name
            filament_id = fila_id
        if filament_id and colors:
            return self.by_hex.get((filament_id, tuple(_norm_hex(c) for c in colors)))
        return None
