import os
from pathlib import Path

DATA_DIR = Path(os.environ.get("DATA_DIR", "./data"))
STATIC_DIR = Path(os.environ.get("STATIC_DIR", Path(__file__).resolve().parent.parent / "static"))
BAMBU_API_URL = os.environ.get("BAMBU_API_URL", "https://api.bambulab.com").rstrip("/")
CLOUD_SYNC_INTERVAL = int(os.environ.get("CLOUD_SYNC_INTERVAL", "300"))
DISCOVERY_ENABLED = os.environ.get("DISCOVERY", "true").lower() not in ("0", "false", "no")
LOG_LEVEL = os.environ.get("LOG_LEVEL", "INFO").upper()
# Space for time-lapse videos; the oldest prints' videos make way for new ones. 0 turns time-lapses off.
TIMELAPSE_MAX_GB = float(os.environ.get("TIMELAPSE_MAX_GB") or "1")
ADMIN_PASSWORD = os.environ.get("ADMIN_PASSWORD", "")
# Bambu Studio's filament color table; set to "" to turn color names off.
COLOR_NAMES_URL = os.environ.get(
    "COLOR_NAMES_URL",
    "https://raw.githubusercontent.com/bambulab/BambuStudio/master/resources/profiles/BBL/filament/filaments_color_codes.json",
)
# Open Filament Database (Bambu Lab brand file), used to identify box barcodes; "" turns it off.
# {code} is replaced by the 13-digit barcode; empty turns online lookups off
BARCODE_LOOKUP_URL = os.environ.get("BARCODE_LOOKUP_URL", "https://api.upcitemdb.com/prod/trial/lookup?upc={code}")
BARCODE_DB_URL = os.environ.get("BARCODE_DB_URL", "https://api.openfilamentdatabase.org/json/brands/bambu_lab.json")
