"""SQLite storage. One connection shared across threads, guarded by a lock."""
import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

SCHEMA = """
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS printers (
  serial      TEXT PRIMARY KEY,
  name        TEXT,
  host        TEXT,
  access_code TEXT,
  model       TEXT,
  source      TEXT NOT NULL DEFAULT 'manual',  -- 'manual' | 'cloud'
  enabled     INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER
);
CREATE TABLE IF NOT EXISTS spools (
  key            TEXT PRIMARY KEY,   -- cloud:<id> | local:<tray_uuid> | manual:<uuid>
  source         TEXT NOT NULL,      -- 'cloud' | 'local' | 'manual'
  rfid           TEXT,               -- tray_uuid; links cloud spools to live AMS trays
  filament_id    TEXT,
  tray_id_name   TEXT,
  vendor         TEXT,
  type           TEXT,
  name           TEXT,
  color          TEXT,
  colors         TEXT,               -- JSON list of #RRGGBBAA
  net_weight     REAL,
  total_weight   REAL,
  in_printer     INTEGER NOT NULL DEFAULT 0,
  printer_serial TEXT,
  ams_id         INTEGER,
  slot_id        INTEGER,
  depleted       INTEGER NOT NULL DEFAULT 0,
  sealed         INTEGER NOT NULL DEFAULT 0,
  note           TEXT,
  updated_at     INTEGER
);
CREATE INDEX IF NOT EXISTS spools_rfid ON spools (rfid);
CREATE TABLE IF NOT EXISTS tasks (
  id             TEXT PRIMARY KEY,
  printer_serial TEXT,
  title          TEXT,
  plate          TEXT,
  cover          TEXT,
  status         INTEGER,
  start_time     INTEGER,
  end_time       INTEGER,
  est_seconds    INTEGER,
  weight         REAL,
  filaments      TEXT,               -- JSON list of {filament_id, type, color, grams, ams_id, slot_id}
  raw            TEXT
);
CREATE INDEX IF NOT EXISTS tasks_start ON tasks (start_time);
"""

SPOOL_COLUMNS = [
    "key", "source", "rfid", "filament_id", "tray_id_name", "vendor", "type", "name", "color",
    "colors", "net_weight", "total_weight", "in_printer", "printer_serial", "ams_id", "slot_id",
    "depleted", "sealed", "note", "updated_at",
]
TASK_COLUMNS = [
    "id", "printer_serial", "title", "plate", "cover", "status", "start_time", "end_time",
    "est_seconds", "weight", "filaments", "raw",
]


class Database:
    def __init__(self, path: Path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(path, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._lock = threading.RLock()
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL")
            self._conn.executescript(SCHEMA)
            self._conn.commit()

    # --- low level -----------------------------------------------------------------
    def query(self, sql: str, params: tuple | list = ()) -> list[dict]:
        with self._lock:
            return [dict(r) for r in self._conn.execute(sql, params).fetchall()]

    def execute(self, sql: str, params: tuple | list = ()) -> None:
        with self._lock:
            self._conn.execute(sql, params)
            self._conn.commit()

    def executemany(self, sql: str, rows: list) -> None:
        with self._lock:
            self._conn.executemany(sql, rows)
            self._conn.commit()

    # --- settings ------------------------------------------------------------------
    def get_setting(self, key: str, default: Any = None) -> Any:
        rows = self.query("SELECT value FROM settings WHERE key = ?", (key,))
        return json.loads(rows[0]["value"]) if rows else default

    def set_setting(self, key: str, value: Any) -> None:
        self.execute(
            "INSERT INTO settings (key, value) VALUES (?, ?) "
            "ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (key, json.dumps(value)),
        )

    def delete_setting(self, key: str) -> None:
        self.execute("DELETE FROM settings WHERE key = ?", (key,))

    # --- printers ------------------------------------------------------------------
    def printers(self) -> list[dict]:
        return self.query("SELECT * FROM printers ORDER BY created_at, serial")

    def printer(self, serial: str) -> dict | None:
        rows = self.query("SELECT * FROM printers WHERE serial = ?", (serial,))
        return rows[0] if rows else None

    def upsert_printer(self, serial: str, **fields: Any) -> None:
        existing = self.printer(serial)
        if existing:
            if fields:
                cols = ", ".join(f"{k} = ?" for k in fields)
                self.execute(f"UPDATE printers SET {cols} WHERE serial = ?", [*fields.values(), serial])
        else:
            fields.setdefault("created_at", int(time.time()))
            cols = ["serial", *fields]
            self.execute(
                f"INSERT INTO printers ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                [serial, *fields.values()],
            )

    def delete_printer(self, serial: str) -> None:
        self.execute("DELETE FROM printers WHERE serial = ?", (serial,))

    # --- spools --------------------------------------------------------------------
    def spools(self) -> list[dict]:
        rows = self.query("SELECT * FROM spools")
        for r in rows:
            r["colors"] = json.loads(r["colors"]) if r["colors"] else []
        return rows

    def upsert_spools(self, spools: list[dict]) -> None:
        if not spools:
            return
        placeholders = ", ".join("?" * len(SPOOL_COLUMNS))
        updates = ", ".join(f"{c} = excluded.{c}" for c in SPOOL_COLUMNS if c != "key")
        rows = []
        for s in spools:
            s = {**s, "colors": json.dumps(s.get("colors") or [])}
            rows.append([s.get(c) for c in SPOOL_COLUMNS])
        self.executemany(
            f"INSERT INTO spools ({', '.join(SPOOL_COLUMNS)}) VALUES ({placeholders}) "
            f"ON CONFLICT(key) DO UPDATE SET {updates}",
            rows,
        )

    # --- tasks ---------------------------------------------------------------------
    def upsert_tasks(self, tasks: list[dict]) -> None:
        if not tasks:
            return
        placeholders = ", ".join("?" * len(TASK_COLUMNS))
        updates = ", ".join(f"{c} = excluded.{c}" for c in TASK_COLUMNS if c != "id")
        rows = [
            [json.dumps(t[c]) if c in ("filaments", "raw") else t.get(c) for c in TASK_COLUMNS]
            for t in tasks
        ]
        self.executemany(
            f"INSERT INTO tasks ({', '.join(TASK_COLUMNS)}) VALUES ({placeholders}) "
            f"ON CONFLICT(id) DO UPDATE SET {updates}",
            rows,
        )

    def tasks(self, limit: int = 500, offset: int = 0) -> list[dict]:
        rows = self.query(
            "SELECT id, printer_serial, title, plate, cover, status, start_time, end_time, "
            "est_seconds, weight, filaments, json_extract(raw, '$.designId') AS design_id, "
            "json_extract(raw, '$.designTitle') AS model_title FROM tasks ORDER BY start_time DESC LIMIT ? OFFSET ?",
            (limit, offset),
        )
        for r in rows:
            r["filaments"] = json.loads(r["filaments"]) if r["filaments"] else []
        return rows

    def task_ids(self) -> set[str]:
        return {r["id"] for r in self.query("SELECT id FROM tasks")}
