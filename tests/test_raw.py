"""Raw L1C pipeline: pure functions and the frame builder, without eumdac/satpy or network."""
from datetime import datetime, timezone

import numpy as np
import pytest

from weathervisionaires.config import Settings
from weathervisionaires.grid import Grid
from weathervisionaires.raw import cth_retrieval, l1c
from weathervisionaires.raw.jobs import RawPipeline
from weathervisionaires.sources import openmeteo
from weathervisionaires.store import Store


def test_chunk_selection_covers_europe_only():
    ch = l1c.europe_chunks(30, 72, -30, 45)
    assert ch[0] >= 28 and ch[-1] == 40
    assert l1c.chunk_of_lat(0) in (20, 21)
    assert l1c.chunk_of_lat(-80) == 1 and l1c.chunk_of_lat(85) == 40
    names = [f"W_XX...CHK-BODY---NC4E_C_EUMT_x_N__O_0074_{n:04d}.nc" for n in range(1, 41)] + \
            ["W_XX...CHK-TRAIL---NC4E_C_EUMT_x_N__O_0074_0041.nc", "manifest.xml"]
    sel = l1c.select_entries(names, ch)
    assert len(sel) == len(ch) + 1 and sel[-1].endswith("_0041.nc")


def _profile(ny=2, nx=2):
    # standard-atmosphere-like: 288 K at 0 m, -6.5 K/km to 11 km, isothermal above
    z = np.array([100, 750, 1450, 3000, 4200, 5600, 7200, 9200, 10400, 11800, 13600, 16200], np.float32)
    t = np.where(z < 11000, 288.0 - 6.5e-3 * z, 216.5).astype(np.float32)
    T = np.repeat(np.repeat(t[:, None, None], ny, 1), nx, 2)
    Z = np.repeat(np.repeat(z[:, None, None], ny, 1), nx, 2)
    return T, Z


def test_cth_from_bt_inverts_profile():
    T, Z = _profile()
    bt = np.array([[288.0 - 6.5e-3 * 5000, 300.0], [210.0, np.nan]], np.float32)
    h = cth_retrieval.cth_from_bt(bt, T, Z)
    assert h[0, 0] == pytest.approx(5000, abs=60)
    assert h[0, 1] == pytest.approx(100)              # warmer than everything: lowest level
    assert h[1, 0] >= 11000                           # colder than the tropopause: capped near it
    assert np.isnan(h[1, 1])


def test_cloud_mask_and_qc():
    bt = np.array([[280.0, 250.0]])
    ts = np.array([[285.0, 285.0]])
    m = cth_retrieval.cloud_mask(bt, ts)
    assert m.tolist() == [[False, True]]
    h = np.full((20, 20), 5000.0)
    ref = np.full((20, 20), 4800.0)
    q = cth_retrieval.qc_against_reference(h, np.ones((20, 20), bool), ref, np.ones((20, 20), bool))
    assert q["bias_m"] == 200 and q["rmse_m"] == 200


def test_build_frame_end_to_end(tmp_path, monkeypatch):
    grid = Grid(west=0.0, south=45.0, east=3.0, north=48.0, nx=100, ny=100)
    T, Z = _profile(3, 3)

    def fake_profiles(session, s, n, w, e, when, step=2.5, model=None):
        return {"times": ["2026-11-29T12:00"], "lats": np.array([48.0, 46.5, 45.0]), "lons": np.array([0.0, 1.5, 3.0]),
                "T": T[None], "Z": Z[None], "T2m": np.full((1, 3, 3), 285.0)}

    monkeypatch.setattr(openmeteo, "temperature_profiles", fake_profiles)
    store = Store(tmp_path)
    rp = RawPipeline(Settings(data_dir=tmp_path, eumetsat_key="k", eumetsat_secret="s"), store, session=None,
                     client_factory=lambda: None)
    bt = np.full((100, 100), 284.0, np.float32)      # clear sky
    bt[30:60, 30:60] = 288.0 - 6.5e-3 * 7000         # opaque cloud with a 7 km top
    slot = datetime(2026, 11, 29, 12, 0, tzinfo=timezone.utc)
    res = {"bt105": bt, "vis06": None, "images": {}}
    fid = rp.build_frame(grid, slot, res, lambda la, lo, t: np.zeros_like(la))
    meta = store.meta("l1c", fid)
    assert meta["grid"]["width"] == 100 and meta["merge"]["dwd"] is None
    arr = __import__("weathervisionaires.pipeline", fromlist=["load_arrays"]).load_arrays(store, "l1c", fid)
    assert arr["cloudy"][45, 45] and abs(int(arr["top"][45, 45]) - 7000) < 120
    assert not arr["cloudy"][5, 5]
