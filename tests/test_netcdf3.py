from datetime import datetime, timezone

import numpy as np
import pytest

from weathervisionaires.decode.netcdf3 import DecodeError, read_cth
from weathervisionaires.grid import Grid

from .conftest import make_cth_file


def test_reads_grid_masks_and_flips_to_north_up(tmp_path):
    cth = np.zeros((40, 60), np.int16)
    cth[0, 0] = 5000          # southernmost row in the file
    cth[5, 5] = -1            # fill value
    obs = read_cth(make_cth_file(tmp_path, cth=cth))
    assert obs.top.shape == (40, 60)
    assert obs.top[-1, 0] == 5000          # now the last (southern) row
    assert np.isnan(obs.top[40 - 1 - 5, 5])
    assert obs.cloudy[-1, 0] and not obs.cloudy[0, 0]
    g = obs.grid
    assert g.nx == 60 and g.ny == 40
    assert g.west == pytest.approx(-20.015) and g.south == pytest.approx(35.005)
    assert g.north == pytest.approx(35.02 + 39 * 0.03 + 0.015)


def test_north_up_file_is_not_flipped(tmp_path):
    cth = np.zeros((40, 60), np.int16)
    cth[0, 0] = 7000  # first row = north in this file
    obs = read_cth(make_cth_file(tmp_path, cth=cth, south_up=False))
    assert obs.top[0, 0] == 7000


@pytest.mark.parametrize("units,t0", [("seconds since 2026-11-29 13:00:00 ", 480.0),
                                       ("seconds since 2026-11-29 13 ", 47280.0)])
def test_observation_time_handles_both_unit_styles(tmp_path, units, t0):
    obs = read_cth(make_cth_file(tmp_path, units=units, t0=t0))
    assert obs.nominal_time == datetime(2026, 11, 29, 13, 0, tzinfo=timezone.utc)
    assert obs.obs_time == datetime(2026, 11, 29, 13, 8, tzinfo=timezone.utc)


def test_934_row_grid(tmp_path):
    obs = read_cth(make_cth_file(tmp_path, ny=34, lat0=35.0, step=0.03))
    assert obs.grid.ny == 34
    assert obs.grid.south == pytest.approx(34.985)


def test_rejects_truncated_and_foreign_files(tmp_path):
    good = make_cth_file(tmp_path)
    with pytest.raises(DecodeError):
        read_cth(good[: len(good) // 2])
    with pytest.raises(DecodeError):
        read_cth(b"\x89HDF\r\n\x1a\n" + b"\0" * 100)


def test_grid_bbox_and_index():
    g = Grid(west=-20.015, south=35.005, east=28.015, north=62.995, nx=1601, ny=933)
    assert g.wms_bbox_130() == "35.005000,-20.015000,62.995000,28.015000"
    assert g.dlat == pytest.approx(0.03)
    assert g.index(62.98, -20.0) == (0, 0)
    assert g.index(35.02, 28.0) == (932, 1600)
    assert g.index(70, 0) is None
    assert Grid.from_json(g.to_json()) == g
