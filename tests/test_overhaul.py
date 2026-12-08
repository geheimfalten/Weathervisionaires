"""Tests for the interface-overhaul round: city data, DEM, radar-on-grid, cloud base v2, fast npz."""
import importlib.util
import io
from pathlib import Path

import numpy as np
from PIL import Image

from weathervisionaires.grid import Grid
from weathervisionaires.pipeline import npz_fast
from weathervisionaires.process import cloudbase, dem, radar

ROOT = Path(__file__).resolve().parent.parent


def _load_build_cities():
    spec = importlib.util.spec_from_file_location("build_cities", ROOT / "tools" / "build_cities.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _feat(name, de, lon, lat, pop):
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat]},
            "properties": {"NAME": name, "NAME_EN": name, "NAME_DE": de, "POP_MAX": pop}}


def test_city_filter_population_box_and_duplicates():
    bc = _load_build_cities()
    feats = [_feat("Munich", "München", 11.57, 48.13, 1_275_000), _feat("Munich", "München", 11.571, 48.131, 1_200_000),
             _feat("Augsburg", "Augsburg", 10.9, 48.37, 300_000), _feat("Tokyo", "Tokio", 139.7, 35.7, 35_000_000),
             _feat("Paris", "Paris", 2.35, 48.86, 9_904_000)]
    rows = bc.select(feats, 500_000)
    assert [r[0] for r in rows] == ["Paris", "Munich"]          # sorted by population, Tokyo outside, Augsburg too small
    assert rows[1][1] == "München" and rows[1][4] == 1_275_000


def test_shipped_city_file_is_consistent():
    import json
    rows = json.loads((ROOT / "web" / "data" / "cities500k.json").read_text(encoding="utf-8"))
    assert len(rows) >= 180
    assert all(r[4] >= 500_000 and -30 <= r[3] <= 45 and 30 <= r[2] <= 72 for r in rows)
    assert rows == sorted(rows, key=lambda r: -r[4])
    names = {r[0] for r in rows}
    assert {"Berlin", "Munich", "Hamburg", "Cologne", "Paris", "London"} <= names


def test_terrarium_decode_and_tile_math():
    rgb = np.array([[[131, 232, 0], [0, 0, 0]]], np.uint8)        # 1000 m, and below sea level -> 0
    assert dem.decode_terrarium(rgb).tolist() == [[1000.0, 0.0]]
    x, y = dem.lonlat_to_tile(0.0, 0.0, 1)
    assert (x, y) == (1.0, 1.0)


def test_dem_build_samples_mosaic():
    grid = Grid(west=10.0, south=47.0, east=11.0, north=48.0, nx=20, ny=20)

    def fetch(url):
        img = np.zeros((256, 256, 3), np.uint8)
        img[..., 0], img[..., 1] = 128 + 7, 208     # (135*256 + 208) - 32768 = 2000 m everywhere
        buf = io.BytesIO()
        Image.fromarray(img).save(buf, format="PNG")
        return buf.getvalue()

    d = dem.build(grid, fetch, z=6)
    assert d.shape == (20, 20) and np.allclose(d, 2000.0)


def test_radar_on_grid_resamples_rates():
    src = Grid(west=0, south=40, east=10, north=50, nx=100, ny=100)
    v = np.zeros((100, 100), np.uint8)
    v[:50] = radar.encode_rate(np.array([4.0]))[0]                 # northern half raining 4 mm/h
    buf = io.BytesIO()
    Image.fromarray(v, "L").save(buf, format="PNG")
    tgt = Grid(west=2, south=42, east=8, north=48, nx=6, ny=6)
    r = radar.on_grid(buf.getvalue(), tgt, source=src)
    assert np.allclose(r[0], 4.0, rtol=0.05) and np.allclose(r[-1], 0.0)
    outside = radar.on_grid(buf.getvalue(), Grid(west=20, south=0, east=21, north=1, nx=2, ny=2), source=src)
    assert np.isnan(outside).all()


def test_cloud_base_respects_ground_and_rain():
    top = np.full((10, 10), 2500.0, np.float32)
    cloudy = np.ones((10, 10), bool)
    ground = np.zeros((10, 10), np.float32)
    ground[:, 5:] = 1800.0                                       # mountains under the right half
    base = cloudbase.estimate_base(top, cloudy, ground=ground)
    assert (base[:, 5:] >= 1900 - 1e-3).all() and (base[:, :4] < 1900).all()
    rain = np.zeros_like(top)
    tall = np.full((10, 10), 6000.0, np.float32)
    rain[0] = 3.0
    b2 = cloudbase.estimate_base(tall, cloudy, precip=rain)
    assert (b2[0] <= 800).all() and (b2[5] > 800).all()


def test_npz_fast_round_trip():
    a = np.arange(12, dtype=np.uint16).reshape(3, 4)
    with np.load(io.BytesIO(npz_fast(a=a, b=a.astype(np.int8)))) as z:
        assert (z["a"] == a).all() and z["b"].dtype == np.int8


def test_clouds_are_lifted_above_surrounding_peaks():
    top = np.full((10, 10), 1500.0, np.float32)
    cloudy = np.ones((10, 10), bool)
    cloudy[0] = False
    ground = np.zeros((10, 10), np.float32)
    ground[5, 5] = 2900.0
    t = cloudbase.lift_above_ground(top, cloudy, ground)
    assert (t[4:7, 4:7] >= 3400).all() and t[9, 9] == 1500 and (t[0] == 1500).all()
    base = cloudbase.estimate_base(t, cloudy, ground=ground)
    assert (base[4:7, 4:7] >= 3050 - 1e-3).all() and (base[cloudy] <= t[cloudy] - 150 + 1e-3).all()
    assert cloudbase.lift_above_ground(top, cloudy, None) is top


def test_pooled_max_keeps_peaks():
    d = np.zeros((10, 15), np.float32)
    d[7, 12] = 4000
    p = dem.pooled_max(d, 5)
    assert p.shape == (2, 3) and p[1, 2] == 4000 and p.sum() == 4000
