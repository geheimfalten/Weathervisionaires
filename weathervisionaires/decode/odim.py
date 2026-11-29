"""Read DWD radar composites (ODIM HDF5) from the RV tar archives."""
from __future__ import annotations

import io
import re
import tarfile
from dataclasses import dataclass
from datetime import datetime, timezone

import h5py
import numpy as np


@dataclass
class RadarField:
    rate_mmh: np.ndarray   # float32, row 0 = north, NaN = no data
    projdef: str
    ul_lat: float
    ul_lon: float
    xscale: float
    yscale: float
    valid_time: datetime   # end of the 5-min accumulation
    lead_min: int          # 0 = analysis, >0 = nowcast


def _s(v) -> str:
    return v.decode() if isinstance(v, (bytes, np.bytes_)) else str(v)


def read_odim(data: bytes, lead_min: int = 0) -> RadarField:
    with h5py.File(io.BytesIO(data), "r") as f:
        where = f["where"].attrs
        d = f["dataset1/data1"]
        w = d["what"].attrs
        raw = d["data"][:].astype(np.float64)
        gain, offset = float(w["gain"]), float(w["offset"])
        nodata, undetect = float(w["nodata"]), float(w["undetect"])
        quantity = _s(w["quantity"])
        dwhat = f["dataset1/what"].attrs
        end = datetime.strptime(_s(dwhat["enddate"]) + _s(dwhat["endtime"]), "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
        start = datetime.strptime(_s(dwhat["startdate"]) + _s(dwhat["starttime"]), "%Y%m%d%H%M%S").replace(tzinfo=timezone.utc)
        val = raw * gain + offset
        val[raw == undetect] = 0.0
        val[raw == nodata] = np.nan
        val = np.maximum(val, 0)
        if quantity == "ACRR":  # accumulation in mm over the interval -> rate in mm/h
            hours = max((end - start).total_seconds() / 3600, 1 / 60)
            val = val / hours
        return RadarField(
            rate_mmh=val.astype(np.float32), projdef=_s(where["projdef"]),
            ul_lat=float(where["UL_lat"]), ul_lon=float(where["UL_lon"]),
            xscale=float(where["xscale"]), yscale=float(where["yscale"]),
            valid_time=end, lead_min=lead_min,
        )


def read_rv_tar(data: bytes) -> list[RadarField]:
    """All members of an RV tar: analysis (_000) plus nowcast steps (_005 ... _120)."""
    out = []
    with tarfile.open(fileobj=io.BytesIO(data)) as t:
        for m in t.getmembers():
            mm = re.search(r"_(\d{3})-hd5$", m.name)
            if not m.isfile() or not mm:
                continue
            lead = int(mm.group(1))
            out.append(read_odim(t.extractfile(m).read(), lead_min=lead))  # members carry their own valid time
    return sorted(out, key=lambda f: f.lead_min)
