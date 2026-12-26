import json
from pathlib import Path

from app import costs
from app.printers import parse_ssdp
from app.state import deep_merge, summarize
from app.sync import cloud_spool_row, cloud_task_row, model_name

FIX = Path(__file__).parent / "fixtures"
PRINTER = {"serial": "01P00A000000001", "name": "Test Printer", "model": "P2S", "host": "10.0.0.5"}


def load(name):
    return json.loads((FIX / name).read_text())


def test_summarize_real_p2s_report():
    s = summarize(PRINTER, load("report_p2s.json")["print"], True, 1.0, now=1000.0)
    assert s["state"] == "FINISH"
    assert s["busy"] is False
    assert s["job"]["percent"] == 100
    assert s["temps"]["chamber"] == 19
    assert len(s["ams"]) == 1
    unit = s["ams"][0]
    assert unit["humidity"] == 29
    trays = unit["trays"]
    assert [t["name"] for t in trays] == ["PLA Basic", "PLA Silk", "PLA Silk+", "PETG Basic"]
    assert trays[0]["grams_left"] == 120 and trays[0]["code"] == "A00-W01"
    assert trays[1]["colors"] == ["#7F3696FF", "#006EC9FF"]
    assert trays[0]["uuid"] == "C8F9CEEFCEAB4384AD8226A372DC718E"
    assert s["external"][0]["type"] == "TPU" and s["external"][0]["uuid"] is None


def test_summarize_running_and_active_tray():
    p = load("report_p2s.json")["print"]
    deep_merge(p, {"gcode_state": "RUNNING", "mc_remaining_time": 30, "stg_cur": 0, "ams": {"tray_now": "2"}})
    s = summarize(PRINTER, p, True, 1.0, now=1000.0)
    assert s["busy"] and s["stage"] == "Printing"
    assert s["job"]["eta"] == 1000.0 + 30 * 60
    assert [t["active"] for t in s["ams"][0]["trays"]] == [False, False, True, False]
    # deep_merge must keep the AMS unit list while updating tray_now
    assert len(s["ams"][0]["trays"]) == 4


def test_summarize_empty_state():
    s = summarize(PRINTER, {}, False, None)
    assert s["state"] == "UNKNOWN" and s["ams"] == [] and not s["has_data"]


def test_hourly_rate_matches_spreadsheet():
    rate = costs.hourly_rate(costs.merged({}))
    assert round(rate["electricity"], 3) == 0.021
    assert round(rate["depreciation"], 3) == 0.190
    assert round(rate["maintenance"], 3) == 0.092
    assert round(rate["total"], 3) == 0.303


def test_task_costs():
    c = costs.merged({"filament_prices": {"PLA Silk+": 20}})
    finished = {"status": 2, "start_time": 0, "end_time": 3600, "est_seconds": 3600,
                "filaments": [{"filament_id": "GFA00", "grams": 100}]}
    r = costs.task_cost(finished, c, {}, now=10_000)
    assert r["filament"] == round(100 * 0.015 * 1.08, 2) and r["machine"] == 0.3
    silk = {**finished, "filaments": [{"filament_id": "GFA06", "grams": 100}]}
    assert costs.task_cost(silk, c, {"GFA06": "PLA Silk+"}, now=10_000)["filament"] == round(100 * 0.02 * 1.08, 2)
    failed = {**finished, "status": 3, "end_time": 900}  # stopped a quarter of the way in
    r = costs.task_cost(failed, c, {}, now=10_000)
    assert r["grams"] == 25 and r["hours"] == 0.25


def test_cloud_rows_from_real_responses():
    spools = [cloud_spool_row(h) for h in load("filaments.json")]
    assert spools[0]["key"].startswith("cloud:") and spools[0]["rfid"]
    assert spools[0]["net_weight"] == 120 and spools[0]["in_printer"] == 1
    tasks = [cloud_task_row(h) for h in load("tasks.json")]
    t = tasks[0]
    assert t["start_time"] < t["end_time"]
    assert t["filaments"][0]["grams"] == t["weight"]
    assert t["filaments"][0]["color"].startswith("#")
    swapped = {"id": 1, "amsDetailMapping": [{"sourceColor": "00B1B7FF", "targetColor": "7F3696FF"}]}
    assert cloud_task_row(swapped)["filaments"][0]["color"] == "#7F3696FF"  # the spool used, not the design's color


def _sync(tmp_path):
    from types import SimpleNamespace

    from app.db import Database
    from app.sync import CloudSync

    db = Database(tmp_path / "t.db")
    return db, CloudSync(db, SimpleNamespace(tray_observers=[], job_observers=[]), "", 300)


def _sealed(key, **kw):
    return {"key": f"manual:{key}", "source": "manual", "filament_id": "GFA00", "tray_id_name": "A00-K0",
            "name": "PLA Basic", "colors": ["#000000FF"], "net_weight": 1000, "in_printer": 0, "depleted": 0,
            "sealed": 1, "updated_at": 1} | kw


def _ams(uuid, code="A00-K00", color="#000000FF"):
    return {"ams": [{"trays": [{"empty": False, "uuid": uuid, "filament_id": "GFA00", "code": code,
                                "name": "PLA Basic", "type": "PLA", "color": color, "colors": [color]}]}]}


def _hit(id_, rfid, **kw):
    return {"id": id_, "RFID": rfid, "filamentId": "GFA00", "trayIdName": "A00-K00", "filamentName": "PLA Basic",
            "colors": ["#000000FF"], "color": "#000000FF"} | kw


def _cloud(sync, *hits):
    import asyncio
    from types import SimpleNamespace

    asyncio.run(sync._sync_spools(SimpleNamespace(filaments=lambda: list(hits), filament_config=dict)))


def test_loading_a_sealed_spool_replaces_it(tmp_path):
    db, sync = _sync(tmp_path)
    keys = lambda: sorted(s["key"] for s in db.spools())  # noqa: E731
    _cloud(sync, _hit(1, "OLD"))
    db.upsert_spools([_sealed("a"), _sealed("b", updated_at=2), _sealed("opened", sealed=0),
                      _sealed("white", tray_id_name="A00-W1", colors=["#FFFFFFFF"])])
    # loaded into the AMS: takes over the oldest sealed one, once, however often the printer reports it
    sync.observe_trays("S", _ams("NEW"))
    sync.observe_trays("S", _ams("NEW"))
    assert keys() == ["cloud:1", "local:NEW", "manual:b", "manual:opened", "manual:white"]
    # the same spool then arrives from the cloud: still only one was opened
    _cloud(sync, _hit(1, "OLD"), _hit(2, "NEW"))
    assert keys() == ["cloud:1", "cloud:2", "manual:b", "manual:opened", "manual:white"]
    # another one, first seen through the cloud
    _cloud(sync, _hit(1, "OLD"), _hit(2, "NEW"), _hit(3, "NEW2"))
    assert keys() == ["cloud:1", "cloud:2", "cloud:3", "manual:opened", "manual:white"]
    # a color without a sealed spool leaves the others alone
    sync.observe_trays("S", _ams("RED", code="A00-R0", color="#C12E1FFF"))
    assert {"manual:opened", "manual:white"} <= set(keys())


def test_first_cloud_sync_keeps_sealed_spools(tmp_path):
    db, sync = _sync(tmp_path)
    db.upsert_spools([_sealed("a")])
    _cloud(sync, _hit(1, "OLD"), _hit(2, "OLD2"))
    assert "manual:a" in {s["key"] for s in db.spools()}


def test_parse_ssdp():
    msg = ("NOTIFY * HTTP/1.1\r\nHost: 239.255.255.250:1990\r\nLocation: 10.0.0.5\r\n"
           "NT: urn:bambulab-com:device:3dprinter:1\r\nUSN: 01P00A000000001\r\n"
           "DevModel.bambu.com: N7\r\nDevName.bambu.com: Test Printer\r\n\r\n")
    info = parse_ssdp(msg)
    assert info["serial"] == "01P00A000000001" and info["host"] == "10.0.0.5"
    assert model_name(info["model"]) == "P2S" and model_name("N7-V2") == "P2S"
    assert parse_ssdp("NOTIFY * HTTP/1.1\r\nNT: upnp:rootdevice\r\n") is None


def test_makerworld_parse_and_normalize():
    from app.makerworld import MakerWorldError, normalize, parse_url

    url = "https://makerworld.com/en/models/1659983-the-great-wave-bookmark-3-options?from=recommend#profileId-1755904"
    assert parse_url(url) == (1659983, 1755904)
    assert parse_url("https://makerworld.com/models/42") == (42, None)
    try:
        parse_url("https://example.com/foo")
        raise AssertionError("expected MakerWorldError")
    except MakerWorldError:
        pass

    m = normalize(load("makerworld_design.json"), 1755904)
    assert m["selected_profile_id"] == 1755904
    prof = next(p for p in m["profiles"] if p["id"] == 1755904)
    assert prof["seconds"] == 15224 and prof["grams"] == 48
    assert [p["name"] for p in prof["plates"]] == ["Sunlight", "Moonlight", "No Light"]
    assert sum(f["grams"] for f in prof["plates"][0]["filaments"]) == 20
    assert prof["plates"][0]["thumbnail"].endswith("plate_1.png")
    # unknown profile id falls back to the model's default profile
    assert normalize(load("makerworld_design.json"), 999)["selected_profile_id"] == 1755878


def test_color_names(tmp_path):
    from app.colors import ColorNames

    names = ColorNames("", tmp_path / "colors.json")
    names.load([
        {"fila_id": "GFA00", "color_code": "W1", "fila_color": ["#FFFFFFFF"], "fila_color_name": {"en": "Jade White"}},
        {"fila_id": "GFA00", "color_code": "A1", "fila_color": ["#FF9016FF"],
         "fila_color_name": {"en": "Pumpkin Orange"}},
        {"fila_id": "GFA05", "color_code": "M4", "fila_color": ["#7F3696FF", "#006EC9FF"],
         "fila_color_name": {"en": "Aurora Purple"}},
        {"fila_id": "GFG00", "color_code": "R00", "fila_color": ["#D6001CFF"], "fila_color_name": {"de": "Rot"}},
    ])
    assert names.lookup("GFA00", "A00-W01", ["#FFFFFFFF"]) == "Jade White"  # leading zero normalized
    assert names.lookup(None, "A00-A1", None) == "Pumpkin Orange"  # filament id derived from the code
    assert names.lookup("GFA05", None, ["#7f3696ff", "#006EC9"]) == "Aurora Purple"  # hex fallback
    assert names.lookup("GFA00", "A00-Z9", ["#FF9016FF"]) == "Pumpkin Orange"  # unknown code, hex match
    assert names.lookup("GFG00", "G00-R00", None) is None  # no English name
    assert names.lookup(None, None, ["#FFFFFFFF"]) is None


def test_barcode_resolve(tmp_path):
    from app.barcodes import BarcodeIndex
    from app.colors import ColorNames, tray_code

    colors = ColorNames("", tmp_path / "colors.json")
    colors.load([
        {"fila_color_code": "10101", "fila_id": "GFA00", "fila_type": "PLA Basic", "color_code": "K0",
         "fila_color": ["#000000FF"], "fila_color_name": {"en": "Black"}},
        {"fila_color_code": "33102", "fila_id": "GFG00", "fila_type": "PETG Basic", "color_code": "B00",
         "fila_color": ["#0047BBFF"], "fila_color_name": {"en": "Blue"}},
    ])
    index = BarcodeIndex("", tmp_path / "barcodes.json", colors)
    index.load({"sizes": [
        {"article_number": "10101", "gtin": "6975337031178", "spool_refill": True, "filament_weight": 1000},
        {"article_number": "10101", "barcode_identifier": "921059215768", "filament_weight": 1000},
        {"article_number": "99999", "gtin": "0850076167417"},  # not a known Bambu color
    ]})

    assert index.resolve("10101")["source"] == "filament code"
    sku = index.resolve("A00-K00-1.75-1000-SPLFREE-US2")
    assert sku["source"] == "SKU" and sku["color"]["name"] == "Black"
    ean = index.resolve("6975337031178")
    assert ean["source"] == "barcode" and ean["refill"] is True and ean["color"]["code"] == "10101"
    assert index.resolve("00006975337031178")["color"] is None  # 17 digits is not a GTIN
    assert index.resolve("921059215768")["color"]["code"] == "10101"  # Bambu Code 128 label
    assert index.resolve("850076167417")["color"] is None  # known barcode, unknown color
    learned = {index.learn_key("850076167417"): "33102"}
    assert index.resolve("0850076167417", learned)["source"] == "remembered"  # UPC-A and EAN-13 forms match
    assert index.resolve("hello")["color"] is None
    for typed in ("a00k00", "A00 K00", "A00-K0", "A00-K000"):
        assert index.resolve(typed)["source"] == "SKU"
    assert tray_code(colors.entries["33102"]) == "G00-B00"
    cat = colors.catalog({"GFA00": "PLA"})
    assert [p["type"] for p in cat] == ["PETG", "PLA"]


def test_barcode_online_lookup(tmp_path, monkeypatch):
    from app.barcodes import BarcodeIndex
    from app.colors import ColorNames

    colors = ColorNames("", tmp_path / "colors.json")
    colors.load([
        {"fila_color_code": "10101", "fila_id": "GFA00", "fila_type": "PLA Basic", "color_code": "K0",
         "fila_color": ["#000000FF"], "fila_color_name": {"en": "Black"}},
        {"fila_color_code": "13702", "fila_id": "GFA06", "fila_type": "PLA Silk+", "color_code": "P00",
         "fila_color": ["#8671CBFF"], "fila_color_name": {"en": "Purple"}},
        {"fila_color_code": "40101", "fila_id": "GFB00", "fila_type": "ABS", "color_code": "K0",
         "fila_color": ["#000000FF"], "fila_color_name": {"en": "Black"}},
    ])
    index = BarcodeIndex("", tmp_path / "barcodes.json", colors)
    assert index.match_title("Bambu Lab PLA Silk+ Filament 1.75mm 1kg - Purple (13702) - Spool")["code"] == "13702"
    assert index.match_title("Bambu Lab - 1.75mm ABS Filament - Black")["code"] == "40101"
    assert index.match_title("Bambu Lab PLA Basic, Black")["code"] == "10101"
    assert index.match_title("Bambu Lab PLA Filament - Black") is None  # which PLA? don't guess
    assert index.match_title("Some printer nozzle") is None


def test_barcode_endpoint_multi_and_online(tmp_path, monkeypatch):
    import importlib

    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("COLOR_NAMES_URL", "")
    monkeypatch.setenv("BARCODE_DB_URL", "")
    import app.config
    import app.main
    importlib.reload(app.config)
    main = importlib.reload(app.main)
    from fastapi.testclient import TestClient

    main.colors.load([
        {"fila_color_code": "13702", "fila_id": "GFA06", "fila_type": "PLA Silk+", "color_code": "P00",
         "fila_color": ["#8671CBFF"], "fila_color_name": {"en": "Purple"}},
    ])
    calls = []

    def fake_fetch(url, gtin):
        calls.append(gtin)
        return ["Bambu Lab PLA Silk+ Filament - Purple (13702)"] if gtin.endswith("850076167165") else []

    monkeypatch.setattr(main.BarcodeIndex, "fetch_titles", staticmethod(fake_fetch))
    c = TestClient(main.app)

    # a lot number and the retail barcode from one photo: the retail barcode is looked up online
    r = c.get("/api/barcode", params=[("code", "LOT-2025-11"), ("code", "0850076167165")]).json()
    assert r["source"] == "UPCitemdb" and r["color"]["code"] == "13702" and r["remember"] == "0850076167165"
    c.get("/api/barcode", params={"code": "0850076167165"})
    assert len(calls) == 1  # cached

    # an SKU read off the label wins without going online, and the unknown barcode is offered to learn
    r = c.get("/api/barcode", params=[("code", "0850076160000"), ("code", "a06p00")]).json()
    assert r["source"] == "SKU" and r["remember"] == "0850076160000" and len(calls) == 1
    assert c.get("/api/barcode", params={"code": "A06P00"}).json()["remember"] is None

    r = c.get("/api/barcode", params={"code": "0850076160000"}).json()
    assert r["color"] is None and r["remember"] == "0850076160000"


def test_makerworld_links(tmp_path):
    from app.db import Database
    from app.makerworld import model_url

    assert model_url("2866881") == model_url(2866881) == "https://makerworld.com/en/models/2866881"
    assert [model_url(v) for v in (None, "", 0, "0", "x")] == [None] * 5
    db = Database(tmp_path / "t.db")
    hit = {**load("tasks.json")[0], "designId": 42, "designTitle": "A model"}
    db.upsert_tasks([cloud_task_row(hit)])
    assert (db.tasks()[0]["design_id"], db.tasks()[0]["model_title"]) == (42, "A model")


def test_store_links():
    from app.store import StoreLinks

    us = "https://us.store.bambulab.com"
    links = StoreLinks({
        "filaments": [{"id": "f", "name": "PLA Basic"}],
        "variants": [{"id": "v", "filament_id": "f"}],
        "sizes": [{"id": "1", "variant_id": "v", "article_number": "10101"},
                  {"id": "2", "variant_id": "v", "article_number": "10100"},
                  {"id": "3", "variant_id": "v", "article_number": "10102"}],
        "purchase_links": [
            {"size_id": "1", "url": f"{us}/products/pla-basic-filament"},
            {"size_id": "1", "url": f"{us}/collections/pla/products/pla-basic-filament?variant=42"},
            {"size_id": "2", "url": f"{us}/products/pla-basic-filament?id=7"},
            {"size_id": "3", "url": "https://www.3djake.com/bambu-lab/pla?sai=1"},
            {"size_id": "3", "url": "https://evil.example/store.bambulab.com/products/x"},
            {"size_id": "gone", "url": f"{us}/products/x"},
        ],
    })
    page = "https://store.bambulab.com/products/pla-basic-filament"
    assert links.url("10101", "PLA Basic") == page + "?id=42"
    assert links.url("10100", None) == page + "?id=7"
    assert links.url("10102", "PLA Basic") == links.url(None, "PLA Basic") == page
    assert links.url("99999", "Generic PLA") is None and StoreLinks().url(None, None) is None
