"""DWD ICON-EU model fields (open data v1 feed, GRIB2 on the native triangular grid)."""
from __future__ import annotations

import re
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

from ..grid import Grid

BASE = "https://opendata.dwd.de/weather/nwp/v1/m/icon-eu/p"


def parse_runs(html: str) -> list[datetime]:
    return sorted({datetime.strptime(m, "%Y-%m-%dT%H").replace(tzinfo=timezone.utc)
                   for m in re.findall(r'href="(\d{4}-\d\d-\d\dT\d\d)(?:%3A|:)\d\d/"', html)})


def file_url(param: str, run: datetime, step_h: int) -> str:
    return f"{BASE}/{param}/r/{run:%Y-%m-%dT%H}%3A00/s/PT{step_h:03d}H00M.grib2"


def decode(grib: bytes) -> np.ndarray:
    import eccodes
    h = eccodes.codes_new_from_message(grib)
    try:
        return np.asarray(eccodes.codes_get_values(h))
    finally:
        eccodes.codes_release(h)


def _xyz(lat, lon):
    la, lo = np.radians(lat), np.radians(lon)
    return np.stack([np.cos(la) * np.cos(lo), np.cos(la) * np.sin(lo), np.sin(la)], axis=-1)


def nearest_index(clat, clon, grid: Grid, max_km: float = 12.0) -> np.ndarray:
    """Model cell for every target pixel (-1 where the model has none nearby)."""
    lat, lon = grid.mesh()
    d, i = cKDTree(_xyz(clat, clon)).query(_xyz(lat, lon).reshape(-1, 3), workers=-1)
    i = np.where(d * 6371 <= max_km, i, -1)
    return i.reshape(lat.shape).astype(np.int32)


class IconEU:
    def __init__(self, session, data_dir: Path, grid: Grid):
        self.http, self.grid = session, grid
        self.path = Path(data_dir) / "static" / "icon_eu_index.npy"
        self._idx = None

    def _get(self, url: str) -> bytes | None:
        r = self.http.get(url, timeout=120)
        if r.status_code == 404:
            return None
        r.raise_for_status()
        return r.content

    def runs(self) -> list[datetime]:
        html = self._get(f"{BASE}/WW/r/")
        return parse_runs((html or b"").decode("latin1"))

    def index(self, run: datetime) -> np.ndarray:
        if self._idx is None:
            if self.path.exists():
                self._idx = np.load(self.path)
            else:
                c = [decode(self._get(file_url(p, run, 0))) for p in ("CLAT", "CLON")]
                self._idx = nearest_index(c[0], c[1], self.grid)
                self.path.parent.mkdir(parents=True, exist_ok=True)
                np.save(self.path, self._idx)
        return self._idx

    def fields(self, run: datetime, step: int, params=("T_2M", "WW", "VMAX_10M", "H_SNOW")) -> dict | None:
        """Fields on the lat/lon grid (NaN outside the model); None while the run is not complete yet."""
        idx = self.index(run)
        out = {}
        for p in params:
            raw = self._get(file_url(p, run, step))
            if raw is None:
                return None
            v = decode(raw)
            out[p] = np.where(idx >= 0, v[np.maximum(idx, 0)], np.nan).astype(np.float32)
        return out
