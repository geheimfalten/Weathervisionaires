import bz2
from datetime import datetime, timezone

import numpy as np
import pytest
from scipy.io import netcdf_file


def make_cth_file(tmp_path, ny=40, nx=60, lat0=35.02, lon0=-20.0, step=0.03, units="seconds since 2026-11-29 13:00:00 ",
                  t0=480.0, south_up=True, cth=None, opa=None, nominal="2026-11-29 13:00:00") -> bytes:
    """Synthetic DWD-like CTH NetCDF3 file (bz2-compressed bytes)."""
    path = tmp_path / "cth.nc"
    f = netcdf_file(str(path), "w", version=1)
    f.Conventions = "CF-1.6"
    f.institution = "EUMETSAT"
    f.source = "Meteosat"
    f.nominal_product_time = nominal
    f.createDimension("lat", ny)
    f.createDimension("lon", nx)
    f.createDimension("time", 1)
    lat = f.createVariable("lat", "f", ("lat",))
    lats = lat0 + np.arange(ny) * step
    lat[:] = lats if south_up else lats[::-1]
    lon = f.createVariable("lon", "f", ("lon",))
    lon[:] = lon0 + np.arange(nx) * step
    tv = f.createVariable("time", "f", ("time",))
    tv.units = units
    tv[:] = [t0]
    c = f.createVariable("CTH", "h", ("time", "lat", "lon"))
    c._FillValue = np.int16(-1)
    c.valid_range = np.array([0, 25000], dtype=np.int16)
    c.units = "m"
    o = f.createVariable("opa", "h", ("time", "lat", "lon"))
    o._FillValue = np.int16(-1)
    if cth is None:
        cth = np.zeros((ny, nx), np.int16)
        cth[10:20, 20:40] = 8000   # rows counted in file order
    if opa is None:
        opa = np.where(cth > 0, 100, 0).astype(np.int16)
    c[:] = cth[None]
    o[:] = opa[None]
    f.close()
    return bz2.compress(path.read_bytes())


@pytest.fixture
def cth_bytes(tmp_path):
    return make_cth_file(tmp_path)


@pytest.fixture
def now():
    return datetime(2026, 11, 29, 13, 30, tzinfo=timezone.utc)
