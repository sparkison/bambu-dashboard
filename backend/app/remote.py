"""Reference data downloaded at runtime and cached in the data directory."""

import json
import logging
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

from curl_cffi import requests

log = logging.getLogger(__name__)

REFRESH_SECONDS = 7 * 86400
RETRY_SECONDS = 3600


class CachedJson:
    """Downloads `url` into `cache` (weekly), handing the parsed JSON to `on_load`. Never raises."""

    def __init__(self, name: str, url: str, cache: Path, on_load: Callable[[Any], None]):
        self.name = name
        self.url = url
        self.cache = cache
        self.on_load = on_load
        self.loaded = False
        self._lock = threading.Lock()
        self._next_attempt = 0.0

    def refresh(self, force: bool = False) -> None:
        if not self.url:
            return
        with self._lock:
            now = time.time()
            if not self.loaded and self.cache.exists():
                self._load(self.cache.read_text(), "cache")
            fresh = self.cache.exists() and now - self.cache.stat().st_mtime < REFRESH_SECONDS
            if (fresh and self.loaded and not force) or now < self._next_attempt:
                return
            try:
                r = requests.get(self.url, timeout=30)
                r.raise_for_status()
                text = r.text
                json.loads(text)  # validate before replacing the cache
                self.cache.parent.mkdir(parents=True, exist_ok=True)
                self.cache.write_text(text)
                self._load(text, "download")
            except Exception as e:  # keep whatever we had, try again later
                self._next_attempt = now + RETRY_SECONDS
                log.warning("Couldn't download %s: %s", self.name, e)

    def _load(self, text: str, source: str) -> None:
        try:
            self.on_load(json.loads(text))
            self.loaded = True
            log.info("Loaded %s from %s", self.name, source)
        except Exception as e:
            log.warning("Ignoring unreadable %s (%s): %s", self.name, source, e)
