import numpy as np
import pytest

from weathervisionaires.geo.geodesy import ecef_to_geodetic, geodetic_to_ecef
from weathervisionaires.grid import Grid
from weathervisionaires.process import parallax


def test_geodesy_round_trip_below_1mm():
    lat = np.array([0.0, 35.5, 51.0, 62.9, -40.0])
    lon = np.array([0.0, -20.0, 10.0, 28.0, 170.0])
    h = np.array([0.0, 100.0, 10000.0, 12000.0, -50.0])
    la, lo, hh = ecef_to_geodetic(geodetic_to_ecef(lat, lon, h))
    xyz2 = geodetic_to_ecef(la, lo, hh)
    assert np.max(np.linalg.norm(xyz2 - geodetic_to_ecef(lat, lon, h), axis=-1)) < 1e-3


@pytest.mark.parametrize("lat,lon,h,north,east,total", [
    (51, 10, 10000, -16.25, -3.67, 16.7),
    (51, -10, 10000, -16.25, 3.67, 16.7),
    (60, 0, 10000, -24.6, 0.0, 24.6),
    (35, 0, 10000, -8.6, 0.0, 8.6),
    (62.9, 28, 12000, None, None, 42.9),
])
def test_shift_matches_reference_values(lat, lon, h, north, east, total):
    n, e = parallax.shift_km(lat, lon, h)
    assert float(np.hypot(n, e)) == pytest.approx(total, abs=0.15)
    if north is not None:
        assert float(n) == pytest.approx(north, abs=0.1)
        assert float(e) == pytest.approx(east, abs=0.1)


def test_no_shift_at_zero_height_or_sub_satellite_point():
    assert np.allclose(parallax.shift_km(51, 10, 0), 0, atol=1e-6)
    assert np.allclose(parallax.shift_km(0, 0, 10000), 0, atol=1e-3)


def _grid(ny=80, nx=80):
    return Grid(west=8.0, south=49.0, east=8.0 + nx * 0.03, north=49.0 + ny * 0.03, nx=nx, ny=ny)


def test_block_moves_south_without_interior_holes():
    g = _grid()
    top = np.zeros((80, 80), np.float32)
    top[20:40, 20:40] = 10000
    cloudy = top > 0
    t2, c2, src, stats = parallax.apply(top, cloudy, g)
    rows = np.nonzero(c2.any(axis=1))[0]
    # ~16.5 km south = ~5 rows of 0.03 deg
    assert rows.min() == pytest.approx(25, abs=1)
    assert c2[rows.min():rows.max() + 1, 25:35].all()     # interior filled
    assert not c2[20:23, 25:35].any()                     # strip behind the cloud is clear
    assert stats["shift_km_max"] > 10


def test_higher_cloud_wins_where_two_overlap():
    g = _grid()
    top = np.zeros((80, 80), np.float32)
    top[40:44, 30:34] = 1000      # low cloud, barely moves
    top[35:39, 31:33] = 12000     # high cloud lands on top of the low one
    t2, c2, src, _ = parallax.apply(top, top > 0, g)
    assert t2.max() == 12000
    r, c = np.unravel_index(np.argmax(t2), t2.shape)
    assert t2[r, c] == 12000 and r > 39


def test_src_index_points_at_cloudy_sources():
    g = _grid()
    top = np.zeros((80, 80), np.float32)
    top[10:15, 10:15] = 8000
    _, c2, src, _ = parallax.apply(top, top > 0, g)
    assert (src[c2] >= 0).all()
    assert (top.ravel()[src[c2]] > 0).all()
