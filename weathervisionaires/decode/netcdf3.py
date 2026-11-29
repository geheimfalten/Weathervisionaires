"""Decode DWD satellite cloud-top-height files (NetCDF3 classic, bz2-compressed)."""
from __future__ import annotations

import bz2
import io
import re
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone

import numpy as np
from scipy.io import netcdf_file

from ..grid import Grid


class DecodeError(ValueError):
    pass


@dataclass
class CloudObs:
    grid: Grid
    top: np.ndarray      # float32 metres, north-up, NaN = no data; 0 = clear or unknown height
    cloudy: np.ndarray   # bool cloud mask, north-up
    valid: np.ndarray    # bool, data present
    nominal_time: datetime
    obs_time: datetime
    attrs: dict = field(default_factory=dict)


def _s(v) -> str:
    return v.decode("latin1") if isinstance(v, bytes) else str(v)


def _parse_since(units: str) -> datetime:
    m = re.search(r"since\s+(\d{4})-(\d{1,2})-(\d{1,2})[ T]*(\d{1,2})?[: ]*(\d{1,2})?[: ]*(\d{1,2})?", units)
    if not m:
        raise DecodeError(f"cannot parse time units {units!r}")
    parts = [int(p) if p else 0 for p in m.groups()]
    return datetime(*parts, tzinfo=timezone.utc)


def _var(f, name: str) -> np.ndarray:
    v = f.variables[name]
    data = np.array(v[:], dtype=np.float32)
    att = v._attributes
    fill = att.get("_FillValue")
    invalid = np.zeros(data.shape, dtype=bool)
    if fill is not None:
        invalid |= data == float(np.asarray(fill).ravel()[0])
    vr = att.get("valid_range")
    if vr is not None and len(np.atleast_1d(vr)) == 2:
        lo, hi = np.atleast_1d(vr)
        invalid |= (data < lo) | (data > hi)
    scale = float(np.asarray(att.get("scale_factor", 1.0)).ravel()[0])
    offset = float(np.asarray(att.get("add_offset", 0.0)).ravel()[0])
    data = data * scale + offset
    data[invalid] = np.nan
    return data


def read_cth(raw: bytes) -> CloudObs:
    try:
        blob = bz2.decompress(raw) if raw[:3] == b"BZh" else raw
    except (OSError, EOFError, ValueError) as e:
        raise DecodeError(f"incomplete bz2 stream: {e}") from e
    if blob[:3] != b"CDF" or blob[3] not in (1, 2):
        raise DecodeError(f"not a NetCDF3 classic file (magic {blob[:4]!r})")
    f = netcdf_file(io.BytesIO(blob), "r", mmap=False, maskandscale=False)
    try:
        lat = np.array(f.variables["lat"][:], dtype=np.float64)
        lon = np.array(f.variables["lon"][:], dtype=np.float64)
        top = _var(f, "CTH")
        cover = _var(f, "opa") if "opa" in f.variables else np.where(np.isfinite(top), np.where(top > 0, 100.0, 0.0), np.nan)
        units = _s(f.variables["time"].units)
        t0 = float(np.array(f.variables["time"][:]).ravel()[0])
        attrs = {k: _s(v) for k, v in f._attributes.items()}
    finally:
        f.close()
    if top.ndim == 3:
        top, cover = top[0], cover[0]
    for arr, name in ((lat, "lat"), (lon, "lon")):
        d = np.diff(arr)
        if not np.allclose(d, d[0], rtol=1e-3, atol=1e-5):
            raise DecodeError(f"{name} spacing is not uniform")
    if lat[0] < lat[-1]:  # file is south-up -> flip to north-up
        top, cover = top[::-1], cover[::-1]
    grid = Grid.from_centers(lon, lat)
    since = _parse_since(units)
    nominal = since
    npt = attrs.get("nominal_product_time")
    if npt:
        nums = [int(x) for x in re.findall(r"\d+", npt)]
        if len(nums) >= 5:
            nominal = datetime(*nums[:5], tzinfo=timezone.utc)
    valid = np.isfinite(top) & np.isfinite(cover)
    cloudy = valid & (cover >= 50)
    top = np.where(valid, top, np.nan).astype(np.float32)
    return CloudObs(grid=grid, top=np.ascontiguousarray(top), cloudy=np.ascontiguousarray(cloudy),
                    valid=np.ascontiguousarray(valid), nominal_time=nominal,
                    obs_time=observation_time(since, t0, nominal), attrs=attrs)


def observation_time(since: datetime, t0: float, nominal: datetime) -> datetime:
    """The files' time units are inconsistent ('since 13:00:00' + 480 s, or 'since 13 ' + 47280 s, which is
    really seconds since midnight). Pick the reading that lands just after the nominal slot."""
    midnight = since.replace(hour=0, minute=0, second=0)
    for cand in (since + timedelta(seconds=t0), midnight + timedelta(seconds=t0)):
        if timedelta(minutes=-10) <= cand - nominal <= timedelta(minutes=45):
            return cand
    return nominal
