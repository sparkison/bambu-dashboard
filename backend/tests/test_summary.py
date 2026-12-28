"""The spool cases are the ones in frontend/src/lib/low-stock.test.ts, because both sides have these rules."""
from app import summary

NOW = 1_000_000_000
CLOUD = {"expired": False, "expires_at": None}


def spool(key, color, net, **more):
    return {"key": key, "name": "PLA Basic", "color_name": color, "colors": [], "net_weight": net, "total_weight": 1000,
            "sealed": False, "depleted": False, **more}


def low(*spools):
    return [s["key"] for s in summary.low_spools(list(spools))]


def test_low_spools():
    assert low(spool("a", "Black", 200), spool("b", "Red", 90), spool("c", "Blue", 210)) == ["b", "a"]
    assert low(spool("a", "Black", 200), spool("b", "Black", 130)) == ["b", "a"]
    assert low(spool("a", "Black", 130), spool("b", "Black", 1000, sealed=True)) == []
    assert low(spool("a", "Black", 130), spool("b", "Black", 600)) == []
    assert low(spool("a", "Black", 130), spool("b", "White", 1000)) == ["a"]
    assert low(spool("a", "Black", 130), spool("b", "Black", 1000, name="PLA Matte")) == ["a"]
    assert low(spool("a", "Black", 130), spool("b", "Black", 1000, depleted=True)) == ["a"]


def printer(**more):
    return {"serial": "S", "name": "P2S", "connected": True, "busy": True, "state": "RUNNING", "stage": None,
            "error_message": None,
            "job": {"percent": 42, "remaining_min": 65, "task_id": "7"}, **more}


def test_what_a_printer_is_doing():
    assert summary.doing(printer()) == "42%, 1 h 5 min left"
    assert summary.doing(printer(busy=False, state="FINISH")) == "Free"
    assert summary.doing(printer(connected=False)) == "Offline"


def test_build():
    tasks = [
        {"status": 2, "end_time": NOW - 60, "model_title": "Vase", "title": "vase.3mf"},
        {"status": 3, "end_time": NOW - 30, "model_title": None, "title": "Clip"},
        {"status": 1, "end_time": NOW + 600, "model_title": "Now", "title": None},
        {"status": 2, "end_time": NOW - 90 * 86400, "model_title": "Old", "title": None},
    ]
    paused = printer(state="PAUSE", stage="Paused: filament runout")
    result = summary.build([paused], [spool("a", "Black", 90)], tasks, {"expired": True, "expires_at": 5}, NOW)
    assert result["stats"] == [{"label": "P2S", "value": "Paused"}, {"label": "Spools", "value": "1"},
                               {"label": "Prints in 30 days", "value": "1"}]
    assert [n["text"] for n in result["notices"]] == [
        "P2S is paused: filament runout", "The Bambu login has expired. Log in again in Settings.",
        "Running low: PLA Basic Black"]
    assert [r["text"] for r in result["recent"]] == ["Failed: Clip", "Finished: Vase"]
    assert summary.build([], [], [], CLOUD, NOW)["notices"] == []
    off = printer(connected=False, error_message="Disabled")
    assert [s["label"] for s in summary.build([off], [], [], CLOUD, NOW)["stats"]] == ["Spools", "Prints in 30 days"]
