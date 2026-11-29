"""Checks against the real data servers. Run with:  python -m pytest -m live"""
import numpy as np
import pytest

from weathervisionaires.decode.netcdf3 import read_cth
from weathervisionaires.net import make_session
from weathervisionaires.sources import dwd
from weathervisionaires.sources.eumetview import EumetView

pytestmark = pytest.mark.live


def test_latest_dwd_cth_file():
    s = make_session()
    refs = dwd.cth_files(s.get(dwd.CTH_DIR, timeout=60).text, "mtg")
    assert refs, "no MTG cloud-top-height files listed"
    obs = read_cth(s.get(refs[-1].url, timeout=120).content)
    assert obs.top.shape == (933, 1601)
    assert obs.grid.west == pytest.approx(-20.015) and obs.grid.north == pytest.approx(62.995)
    tops = obs.top[obs.cloudy]
    assert 0 < np.nanmax(tops) < 20000
    assert 0 <= (obs.obs_time - obs.nominal_time).total_seconds() <= 45 * 60


def test_eumetview_geocolour_extent():
    ext = EumetView(make_session()).time_extent("mtg_fd:rgb_geocolour")
    assert ext and ext[2].total_seconds() == 600
