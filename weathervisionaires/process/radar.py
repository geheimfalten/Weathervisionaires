"""Regrid radar composites to lat/lon and encode them as drape and value textures."""
from __future__ import annotations

from functools import lru_cache

import numpy as np
from PIL import Image
from pyproj import CRS, Transformer

from ..grid import Grid
from .encode import png_bytes

# Germany radar domain on a 0.01 deg lat/lon grid (covers the DE1200 composite)
RADAR_GRID = Grid(west=1.4, south=45.6, east=18.8, north=55.95, nx=1740, ny=1035)

RATE_K = 38.0  # value = K*log2(1 + rate)


def encode_rate(rate: np.ndarray) -> np.ndarray:
    v = RATE_K * np.log2(1.0 + np.nan_to_num(rate, nan=0.0))
    return np.clip(np.rint(v), 0, 255).astype(np.uint8)


def decode_rate(v: np.ndarray) -> np.ndarray:
    return np.power(2.0, np.asarray(v, dtype=np.float64) / RATE_K) - 1.0


@lru_cache(maxsize=4)
def _index_map(projdef: str, ul_lat: float, ul_lon: float, xscale: float, yscale: float,
               shape: tuple[int, int], grid: Grid):
    """For every target cell the (row, col) of the source radar pixel (-1 outside)."""
    tr = Transformer.from_crs(CRS.from_epsg(4326), CRS.from_proj4(projdef), always_xy=True)
    x0, y0 = tr.transform(ul_lon, ul_lat)
    lat, lon = grid.mesh()
    x, y = tr.transform(lon, lat)
    col = np.floor((x - x0) / xscale).astype(np.int64)
    row = np.floor((y0 - y) / yscale).astype(np.int64)
    ny, nx = shape
    ok = (row >= 0) & (row < ny) & (col >= 0) & (col < nx)
    return np.where(ok, row, -1), np.where(ok, col, -1)


def regrid(field, grid: Grid = RADAR_GRID) -> np.ndarray:
    rows, cols = _index_map(field.projdef, field.ul_lat, field.ul_lon, field.xscale, field.yscale,
                            field.rate_mmh.shape, grid)
    out = np.full(rows.shape, np.nan, dtype=np.float32)
    ok = rows >= 0
    out[ok] = field.rate_mmh[rows[ok], cols[ok]]
    return out


# Colour scale (mm/h -> RGBA), similar to common radar palettes
_STOPS = [(0.1, (160, 210, 255, 0)), (0.3, (120, 190, 255, 150)), (1, (40, 140, 255, 190)),
          (2, (20, 200, 80, 210)), (5, (250, 230, 30, 225)), (10, (255, 140, 0, 235)),
          (20, (230, 30, 30, 245)), (50, (200, 0, 200, 250)), (100, (255, 255, 255, 255))]


def colorize(rate: np.ndarray) -> np.ndarray:
    r = np.nan_to_num(rate, nan=0.0)
    xs = np.log10([s[0] for s in _STOPS])
    lr = np.log10(np.maximum(r, 1e-3))
    out = np.zeros(r.shape + (4,), dtype=np.float32)
    for ch in range(4):
        out[..., ch] = np.interp(lr, xs, [s[1][ch] for s in _STOPS])
    out[r < 0.1] = 0
    return out.astype(np.uint8)


def drape_png(rate: np.ndarray) -> bytes:
    return png_bytes(Image.fromarray(colorize(rate), mode="RGBA"))


def value_png(rate: np.ndarray) -> bytes:
    """Single-channel log-encoded rate (L mode PNG) for the probe and the rain-shaft shader."""
    return png_bytes(Image.fromarray(encode_rate(rate), mode="L"))


def on_grid(value_png: bytes, target: Grid, source: Grid = RADAR_GRID) -> np.ndarray:
    """Rain rate (mm/h) from a stored value.png resampled (nearest) onto another lat/lon grid; NaN outside."""
    import io as _io
    v = np.asarray(Image.open(_io.BytesIO(value_png)).convert("L"))
    lat, lon = target.mesh()
    rows = np.floor((source.north - lat) / source.dlat).astype(np.int64)
    cols = np.floor((lon - source.west) / source.dlon).astype(np.int64)
    ok = (rows >= 0) & (rows < source.ny) & (cols >= 0) & (cols < source.nx)
    out = np.full(lat.shape, np.nan, np.float32)
    out[ok] = decode_rate(v[rows[ok], cols[ok]])
    return out


def legend() -> list[dict]:
    return [{"value": s[0], "rgba": list(s[1])} for s in _STOPS]
