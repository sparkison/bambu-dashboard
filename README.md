<h1><img src="frontend/public/favicon.svg" alt="" width="40" align="top"> Bambu Dashboard</h1>

A self-hosted dashboard for Bambu Lab 3D printers. Runs as a single Docker container on your LAN.

- **Live printer status:** printing / free, progress, time left, finish time, layers, temperatures. Status comes straight from each printer over your local network, and you can add as many printers as you have.
- **Live camera view:** watch the print from the printer's own camera. Turn on **LAN Only Liveview** in the camera settings on the printer's screen; the printer stays connected to Bambu's cloud (this is not *LAN Only Mode*). Tested on a P2S. P1 and A1 printers use a different camera system and aren't supported yet.
- **Time-lapses:** a short video of each finished print, with a play button on its picture. They're made from the printer's own camera recordings, so the printer needs a USB drive and video recording turned on in its camera settings. The videos are kept in `/data/timelapses`, so they stay when the recordings are gone. They take up to 1 GB by default (`TIMELAPSE_MAX_GB`), after which the oldest are removed; you can also delete them one by one. Tested on a P2S.
- **AMS at a glance:** what's loaded in every slot, with color, material, grams left, and AMS humidity and temperature.
- **Filament inventory:** every spool you've ever loaded, synced from your Bambu account, grouped by product and color, with a "running low" list that skips filaments you have another spool of. Click a filament for its details: every spool, recent prints that used it, and a link to Bambu's online store.
- **Adding sealed spools:** scan the box label with your phone camera (or type the 5-digit filament code or the SKU, e.g. `A06-P00`) and the product and color are filled in. If the barcode isn't known yet, the app reads the SKU printed on the label instead (text recognition runs in your browser) and remembers the barcode for next time. Or pick the product and a named color from Bambu's color list. Each inventory card also has a one-tap "add a sealed spool" button for restocking a color you already have. (Browsers only allow a live camera view over HTTPS; on plain `http://` the Scan button takes a photo instead, which works just as well.)
- **Print history & costs:** every print with a link to its MakerWorld page, filament used, run time, and a cost estimate based on your electricity rate, machine depreciation, wear parts and filament prices. Failed prints are charged for the part that actually printed.
- **Cost calculator:** paste a MakerWorld model link to pull in each plate's print time and filament use, or enter times and grams by hand, and get a cost as you type.

## Screenshots

![Dashboard: printer status, AMS slots, stats and charts](docs/screenshots/dashboard-v4.webp)

| Inventory | Print history |
| --- | --- |
| ![Filament inventory grouped by product and color](docs/screenshots/inventory-v4.webp) | ![Print history with filament used and cost per print](docs/screenshots/prints-v2.webp) |

| Cost calculator | Settings |
| --- | --- |
| ![Cost calculator with plates imported from MakerWorld](docs/screenshots/calculator-v2.webp) | ![Settings: Bambu account, printers and cost inputs](docs/screenshots/settings-v2.webp) |

On a phone, the tabs move to a bottom bar:

<p>
  <img src="docs/screenshots/mobile-dashboard-v4.webp" alt="Dashboard on a phone" width="260">
  &nbsp;
  <img src="docs/screenshots/mobile-inventory-v4.webp" alt="Inventory on a phone" width="260">
</p>

## Quick start (Docker Compose)

```yaml
services:
  bambu-dashboard:
    image: ghcr.io/sparkison/bambu-dashboard:latest
    network_mode: host          # enables automatic printer discovery
    environment:
      PORT: "7200"
    volumes:
      - ./data:/data
    restart: unless-stopped
```

Open `http://<your-server>:7200`, go to **Settings**, then either:

1. **Connect your Bambu account** (recommended). Your printers are added automatically, including their access codes, and your spool inventory and print history are synced. Bambu emails you a verification code at login. Your password is not stored, only the login token Bambu issues. The token lasts about three months, after which the dashboard asks you to log in again.
2. **Add a printer by hand.** You need its serial number and the **access code** shown on the printer's screen under *Settings → Network / LAN Only*. **LAN Only mode doesn't need to be turned on**, so Bambu Handy and cloud printing keep working.

### TrueNAS SCALE

*Apps → Discover Apps → Custom App* (or *Install via YAML*) and paste the compose file above. Point the `/data` volume at a dataset, for example `/mnt/tank/apps/bambu-dashboard`. If port 7200 is already taken on the host, change `PORT`.

### In dash-manager

[dash-manager](https://github.com/sparkison/dash-manager) can run Bambu Dashboard next to other dashboards in one container. It installs the bundle on the latest release, which GitHub Actions adds when a version tag such as `v1.0.0` is pushed. To try a version before releasing it, build the frontend, run `scripts/bundle.sh`, and choose the file it makes under **Install from a file**.

To move an existing Bambu Dashboard there, stop it and copy its `data` folder to dash-manager's `data/apps/bambu-dashboard` before installing.

### Without host networking

Printers announce themselves with UDP broadcasts, which a normal (bridged) Docker network doesn't pass through. If you can't use `network_mode: host`, map the port instead (`ports: ["7200:7200"]`) and enter each printer's IP address in Settings. It's best to give printers a fixed IP (a DHCP reservation) in that case.

## Configuration

| Variable | Default | |
|---|---|---|
| `PORT` | `7200` | Web UI port |
| `TIMELAPSE_MAX_GB` | `1` | Space for time-lapse videos (roughly 10 MB each). When it's full, the videos of the oldest prints are removed to make room for new ones. `0` turns time-lapses off. |
| `ADMIN_PASSWORD` | *(none)* | Locks everything that changes data (printer setup, costs, Bambu account, adding/removing spools) and the camera and time-lapses behind a password. Other viewing stays open. Unlocking lasts 30 days per browser. |
| `DATA_DIR` | `/data` | Where the SQLite database lives |
| `CLOUD_SYNC_INTERVAL` | `300` | Seconds between Bambu account syncs (prints also trigger a sync when they start and finish) |
| `DISCOVERY` | `true` | Listen for printer broadcasts on UDP 2021 |
| `BAMBU_API_URL` | `https://api.bambulab.com` | Bambu cloud API (China region accounts: `https://api.bambulab.cn`) |
| `COLOR_NAMES_URL` | Bambu Studio's `filaments_color_codes.json` on GitHub | Source of filament color names ("Jade White"). Downloaded at startup, cached in `/data`, refreshed weekly. Set to empty to turn off. |
| `BARCODE_DB_URL` | Open Filament Database's Bambu Lab file | Used to identify box barcodes. Downloaded at startup, cached in `/data`, refreshed weekly. Set to empty to turn off; typed filament codes, SKUs and remembered barcodes still work. |
| `BARCODE_LOOKUP_URL` | UPCitemdb's free lookup | Asked about a barcode the database doesn't know; its product title is matched to a Bambu color, which you confirm. Only the barcode number is sent, results are cached, and the free tier allows about 100 lookups a day. Must return UPCitemdb-style JSON, with `{code}` standing for the barcode. Set to empty to turn off. |
| `LOG_LEVEL` | `INFO` | |

## How it works

| Data | Source |
|---|---|
| Live status, AMS slots | Each printer's local MQTT broker (`mqtts://<printer>:8883`, user `bblp`, password = access code). Read-only. |
| Printer IP addresses | LAN discovery broadcasts (UDP 2021) |
| Spool inventory, print history, printer list | Bambu cloud API (`api.bambulab.com`) |
| Color names | Bambu Studio's color table (GitHub), matched by color code or hex value |
| Box barcodes | [Open Filament Database](https://openfilamentdatabase.org/) (MIT), which maps retail barcodes to Bambu's 5-digit filament codes. Barcodes it doesn't know are looked up on [UPCitemdb](https://www.upcitemdb.com/), and otherwise remembered once you pick the color. Bambu doesn't publish its barcodes, so neither source is complete. |

### How often it checks

- **Printers:** nothing is polled. The dashboard keeps one connection open to each printer, which sends changes as they happen. It asks for a full status when it connects and every 10 minutes after that.
- **Bambu account:** every 5 minutes (`CLOUD_SYNC_INTERVAL`), and shortly after a print starts or ends. A sync is three small requests, plus Bambu's product list once a day.
- **Refresh button:** does both right away, at most once every 30 seconds however many people click it.

Open browser tabs only talk to the dashboard, so more viewers don't mean more requests to Bambu or the printer.

The Bambu cloud API is **unofficial**. It's the API Bambu Studio and Handy use, documented by the community ([OpenBambuAPI](https://github.com/Doridian/OpenBambuAPI)). Bambu can change it without notice. If it breaks, live status keeps working, because that comes straight from the printer. Without an account, loaded RFID spools are still tracked locally from the AMS.

**Security:** set `ADMIN_PASSWORD` so others on your network can view but not change settings or watch the camera. The dashboard is still meant for your home network only. Don't expose it to the internet without putting authentication in front of it (e.g. a reverse proxy with auth, Tailscale, or Cloudflare Access). Printer access codes and the Bambu token are stored in the SQLite database under `/data`.

## Development

```bash
# backend (Python 3.12+)
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements-dev.txt
DATA_DIR=../data .venv/bin/uvicorn app.main:app --reload --port 7200
.venv/bin/pytest
.venv/bin/ruff check ..

# frontend (Node 24) — proxies /api and /ws to :7200
cd frontend
npm install
npm run dev
npm test
npm run lint
```

The UI is React + Vite + Tailwind with [shadcn/ui](https://ui.shadcn.com) (Radix primitives) and [lucide](https://lucide.dev) icons.

`tools/` has two standalone probe scripts for exploring the printer's MQTT data and the cloud API.

### Releases

GitHub Actions lints and tests the backend and frontend, checks dependencies for known vulnerabilities (`npm audit`, `pip-audit`; also every Monday), and then builds a multi-arch image (amd64 + arm64) on every push to `main`, publishing it to GitHub Container Registry as `ghcr.io/<owner>/bambu-dashboard:latest`. Tag `vX.Y.Z` to publish a versioned image and a release with the bundle for dash-manager. After the first publish, make the package public under the repo's *Packages* settings if you want others to be able to pull it without logging in.

## License

[MIT](LICENSE) © 2026 [sparkison](https://github.com/sparkison)
