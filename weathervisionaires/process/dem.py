"""Ground height on a lat/lon grid from AWS Terrain Tiles (terrarium PNG), built once and cached.

Used by the cloud-base estimate (base >= ground + 100 m) so that fog and low stratus sit on the terrain
instead of below the mountains.
"""
from __future__ import annotations

import hashlib
import io
import logging
import math
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

from ..grid import Grid

log = logging.getLogger(__name__)
TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"


def lonlat_to_tile(lon: float, lat: float, z: int) -> tuple[float, float]:
    n = 2 ** z
    x = (lon + 180.0) / 360.0 * n
    lat_r = math.radians(max(min(lat, 85.0511), -85.0511))
    y = (1.0 - math.asinh(math.tan(lat_r)) / math.pi) / 2.0 * n
    return x, y


def decode_terrarium(rgb: np.ndarray) -> np.ndarray:
    a = rgb.astype(np.float32)
    return np.maximum(a[..., 0] * 256.0 + a[..., 1] + a[..., 2] / 256.0 - 32768.0, 0.0)


def build(grid: Grid, fetch, z: int = 6) -> np.ndarray:
    """fetch(url) -> PNG bytes. Returns float32 ground height (m) per grid cell, north-up."""
    x0, y0 = lonlat_to_tile(grid.west, grid.north, z)
    x1, y1 = lonlat_to_tile(grid.east, grid.south, z)
    tx0, ty0, tx1, ty1 = int(x0), int(y0), int(x1), int(y1)
    mosaic = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.float32)
    tiles = [(tx, ty) for ty in range(ty0, ty1 + 1) for tx in range(tx0, tx1 + 1)]
    with ThreadPoolExecutor(8) as pool:
        pngs = pool.map(lambda t: fetch(TILE_URL.format(z=z, x=t[0], y=t[1])), tiles)
        for (tx, ty), png in zip(tiles, pngs):
            rgb = np.asarray(Image.open(io.BytesIO(png)).convert("RGB"))
            mosaic[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = decode_terrarium(rgb)
    lat, lon = grid.mesh()
    out = np.empty(lat.shape, np.float32)
    for r in range(lat.shape[0]):                       # row by row keeps memory small
        xs, ys = zip(*(lonlat_to_tile(lo, lat[r, 0], z) for lo in lon[r]))
        px = np.clip(((np.array(xs) - tx0) * 256).astype(int), 0, mosaic.shape[1] - 1)
        py = np.clip(int((ys[0] - ty0) * 256), 0, mosaic.shape[0] - 1)
        out[r] = mosaic[py, px]
    return out


WIDE = Grid(west=-30.0, south=30.0, east=45.0, north=72.0, nx=2500, ny=1400)
POOL = 5


def pooled_max(dem: np.ndarray, k: int = POOL) -> np.ndarray:
    ny, nx = dem.shape[0] // k, dem.shape[1] // k
    return dem[:ny * k, :nx * k].reshape(ny, k, nx, k).max(axis=(1, 3))


class DemCache:
    def __init__(self, data_dir: Path, session):
        self.dir = Path(data_dir) / "static"
        self.http = session
        self.mem: dict[str, np.ndarray] = {}
        self.lock = threading.Lock()

    def for_grid(self, grid: Grid) -> np.ndarray | None:
        key = hashlib.sha1(repr(grid).encode()).hexdigest()[:12]
        with self.lock:
            if key in self.mem:
                return self.mem[key]
            path = self.dir / f"dem_{key}.npy"
            try:
                if path.exists():
                    dem = np.load(path)
                else:
                    def fetch(url):
                        r = self.http.get(url, timeout=60)
                        r.raise_for_status()
                        return r.content
                    dem = build(grid, fetch)
                    self.dir.mkdir(parents=True, exist_ok=True)
                    np.save(path, dem)
                    log.info("built DEM %s for %s", path.name, grid)
            except Exception as e:  # without a DEM the base estimate simply uses sea level
                log.warning("DEM unavailable: %s", e)
                return None
            self.mem[key] = dem
            return dem
