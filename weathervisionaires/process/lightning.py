"""MTG Lightning Imager accumulated flash area (EUMETView raster) -> flash points."""
from __future__ import annotations

import io

import numpy as np
from PIL import Image

from ..grid import Grid

# Coarse grid for the lightning request (5-minute accumulation, Europe-wide)
LIGHTNING_GRID = Grid(west=-30.0, south=30.0, east=45.0, north=72.0, nx=1500, ny=840)


def flashes_from_png(png: bytes, grid: Grid = LIGHTNING_GRID, cell_deg: float = 0.1, max_points: int = 4000) -> list[dict]:
    """The layer uses a yellow -> dark red palette; intensity ~ 1 - green. Pixels are clustered into
    cells of `cell_deg` keeping the strongest value per cell."""
    a = np.asarray(Image.open(io.BytesIO(png)).convert("RGBA")).astype(np.float32)
    hit = a[..., 3] > 0
    if not hit.any():
        return []
    inten = np.clip((255.0 - a[..., 1]) / 255.0, 0.05, 1.0)
    rows, cols = np.nonzero(hit)
    lat = grid.north - (rows + 0.5) * grid.dlat
    lon = grid.west + (cols + 0.5) * grid.dlon
    ci = np.floor((lat - grid.south) / cell_deg).astype(np.int64)
    cj = np.floor((lon - grid.west) / cell_deg).astype(np.int64)
    key = ci * 100000 + cj
    val = inten[rows, cols]
    order = np.lexsort((val, key))
    key_s = key[order]
    last = np.ones(len(key_s), dtype=bool)
    last[:-1] = key_s[1:] != key_s[:-1]
    sel = order[last]
    count = np.bincount(np.searchsorted(np.unique(key_s), key_s))
    pts = [{"lat": round(float(lat[i]), 3), "lon": round(float(lon[i]), 3), "i": round(float(val[i]), 2),
            "n": int(c)} for i, c in zip(sel, count)]
    pts.sort(key=lambda p: -p["i"])
    return pts[:max_points]
