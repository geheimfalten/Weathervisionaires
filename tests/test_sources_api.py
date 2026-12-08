import json
from datetime import datetime, timedelta, timezone

import numpy as np
import pytest
from fastapi.testclient import TestClient

from weathervisionaires.app import create_app
from weathervisionaires.config import Settings
from weathervisionaires.poller import Poller
from weathervisionaires.sources import dwd, eumetview, openmeteo
from weathervisionaires.store import Store, fid_of

from .conftest import make_cth_file

LISTING = """<html><body><pre><a href="../">../</a>
<a href="CTHin202611291300nEU.nc.bz2">CTHin202611291300nEU.nc.bz2</a>                        29-Nov-2026 13:22:19              975671
<a href="CTHin202611291315.nc.bz2">CTHin202611291315.nc.bz2</a>                           29-Nov-2026 13:33:02              684501
<a href="CTHin202611291310nEU.nc.bz2">CTHin202611291310nEU.nc.bz2</a>                        29-Nov-2026 13:33:02              975043
</pre></body></html>"""


def test_dwd_listing_parse():
    mtg = dwd.cth_files(LISTING, "mtg")
    assert [r.name for r in mtg] == ["CTHin202611291300nEU.nc.bz2", "CTHin202611291310nEU.nc.bz2"]
    assert mtg[0].size == 975671 and mtg[0].time.minute == 0
    assert [r.name for r in dwd.cth_files(LISTING, "msg")] == ["CTHin202611291315.nc.bz2"]


def test_eumetview_time_extent():
    xml = '<Dimension name="time" default="x" units="ISO8601" nearestValue="1">2024-09-23T00:00:00.000Z/2026-11-29T11:10:00.000Z/PT10M</Dimension>'
    start, end, period = eumetview.parse_time_extent(xml)
    assert end == datetime(2026, 11, 29, 11, 10, tzinfo=timezone.utc) and period == timedelta(minutes=10)


class FakeResponse:
    def __init__(self, content=b"", text=None, js=None, ctype="text/html"):
        self.content = content
        self.text = text if text is not None else content.decode("latin1")
        self._js = js
        self.headers = {"content-type": ctype}
        self.status_code = 200

    def raise_for_status(self):
        pass

    def json(self):
        return self._js


class FakeSession:
    def __init__(self, routes):
        self.routes = routes
        self.calls = []

    def get(self, url, params=None, timeout=None, **kw):
        self.calls.append((url, params))
        for key, fn in self.routes.items():
            if key in url:
                return fn(url, params)
        raise AssertionError(f"unexpected URL {url}")


def test_openmeteo_batches_and_uv(monkeypatch):
    def handler(url, params):
        n = len(params["latitude"].split(","))
        hourly = {"time": ["2026-11-29T12:00", "2026-11-29T13:00"]}
        for lev in openmeteo.WIND_LEVELS:
            hourly[f"wind_speed_{lev}"] = [10.0, 10.0]
            hourly[f"wind_direction_{lev}"] = [270.0, 270.0]  # from the west
        return FakeResponse(js=[{"hourly": hourly} for _ in range(n)])
    s = FakeSession({"open-meteo": handler})
    w = openmeteo.wind_grid(s, south=40, north=50, west=0, east=20, step=2.0)
    assert len(s.calls) == 1 + (66 - 1) // 100  # 6 x 11 points, batches of 100
    assert w["u"].shape == (6, 2, 6, 11)
    assert np.allclose(w["u"], 10.0) and np.allclose(w["v"], 0.0, atol=1e-6)


@pytest.fixture
def app_with_data(tmp_path):
    settings = Settings(data_dir=tmp_path / "data", radar_enabled=False, lightning_enabled=False,
                        cells_enabled=False, wind_enabled=False, zones_enabled=False, imagery_layers=[], backfill_hours=10_000,
                        retention_hours=10_000)
    files = {m: make_cth_file(tmp_path, ny=40, nx=60, nominal=f"2026-11-29 13:{m}:00",
                              units=f"seconds since 2026-11-29 13:{m}:00 ") for m in ("00", "10")}
    sess = FakeSession({"satellite/clouds/CTH/CTHin": lambda u, p: FakeResponse(content=files[u.split("CTHin")[1][10:12]]),
                        "satellite/clouds/CTH/": lambda u, p: FakeResponse(text=LISTING)})
    app = create_app(settings, session=sess, start_poller=False)
    return app, settings


def test_poller_and_api_end_to_end(app_with_data):
    app, settings = app_with_data
    state = app.state.wv
    state.poller.run_task("clouds", state.poller.task_clouds)
    assert state.poller.status["clouds"]["ok"], state.poller.status["clouds"]
    assert state.store.frames("mtg") == ["20261129T1300Z", "20261129T1310Z"]
    with TestClient(app) as c:
        cat = c.get("/api/catalog").json()
        assert [f["fid"] for f in cat["products"]["mtg"]] == ["20261129T1300Z", "20261129T1310Z"]
        meta = c.get("/api/frames/mtg/20261129T1300Z").json()
        assert meta["grid"]["width"] == 60 and meta["observation_time"] == "2026-11-29T13:08:00Z"
        r = c.get("/api/frames/mtg/20261129T1300Z/field_plx.png")
        assert r.status_code == 200 and r.headers["content-type"] == "image/png"
        assert c.get("/api/frames/mtg/20261129T1300Z/..%2Fmeta.json").status_code in (400, 404)
        assert c.get("/api/frames/mtg/nope/field.png").status_code == 404
        # cloud block was written at file rows 10..19 (south-up) => lat ~35.32..35.59, lon -19.4..-18.83
        p = c.get("/api/probe", params={"lat": 35.45, "lon": -19.1, "time": "2026-11-29T13:00:00Z", "plx": False}).json()
        assert p["clouds"]["cloudy"] and abs(p["clouds"]["top_m"] - 8000) < 1
        assert c.get("/").status_code == 200
        assert c.get("/api/health").json()["ok"]


def test_store_prune_and_write_once(tmp_path):
    s = Store(tmp_path)
    old = datetime(2026, 11, 1, tzinfo=timezone.utc)
    new = datetime(2026, 11, 29, tzinfo=timezone.utc)
    for t in (old, new):
        s.put_asset("mtg", fid_of(t), "a.png", b"x")
        s.put_meta("mtg", fid_of(t), {"time": t.isoformat()})
    s.put_asset("mtg", fid_of(new), "a.png", b"y")      # replace in place
    assert (tmp_path / "frames/mtg" / fid_of(new) / "a.png").read_bytes() == b"y"
    assert s.prune(24, now=new + timedelta(hours=1)) == 1
    assert s.frames("mtg") == [fid_of(new)]
    s2 = Store(tmp_path)                                  # catalog rebuilt from disk
    assert s2.frames("mtg") == [fid_of(new)]
    assert not list(tmp_path.rglob("*.tmp"))
    assert json.loads((tmp_path / "frames/mtg" / fid_of(new) / "meta.json").read_text())["time"]
