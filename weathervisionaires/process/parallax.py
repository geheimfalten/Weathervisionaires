"""Parallax correction for geostationary imagery.

A geostationary satellite sees a cloud top at height h along its line of sight, so the product places
the cloud where that line hits the ground: too far from the sub-satellite point. We move each cloudy
pixel back toward the satellite. The shift is linear in h (to ~0.2 %), so a per-pixel shift per metre
is computed once per grid and satellite longitude and cached.
"""
from __future__ import annotations

from functools import lru_cache

import numpy as np

from ..geo.geodesy import ecef_to_geodetic, geodetic_to_ecef, satellite_position, surface_normal
from ..grid import Grid


def corrected_position(lat, lon, h, sat_lon: float = 0.0):
    """True (lat, lon) of a cloud top at height h seen at apparent ground position (lat, lon)."""
    lat = np.asarray(lat, dtype=np.float64)
    lon = np.asarray(lon, dtype=np.float64)
    h = np.asarray(h, dtype=np.float64)
    p = geodetic_to_ecef(lat, lon, 0.0)
    s = satellite_position(sat_lon)
    u = s - p
    u /= np.linalg.norm(u, axis=-1, keepdims=True)
    sin_e = np.sum(u * surface_normal(lat, lon), axis=-1)
    sin_e = np.maximum(sin_e, 0.02)
    dist = h / sin_e
    for _ in range(2):
        c = p + dist[..., None] * u
        _, _, hc = ecef_to_geodetic(c)
        dist = dist + (h - hc) / sin_e
    c = p + dist[..., None] * u
    la, lo, _ = ecef_to_geodetic(c)
    return la, lo


def shift_km(lat, lon, h, sat_lon: float = 0.0):
    """(north_km, east_km) displacement of the correction; handy for tests and stats."""
    la, lo = corrected_position(lat, lon, h, sat_lon)
    north = (la - lat) * 111.32
    east = (lo - lon) * 111.32 * np.cos(np.radians(lat))
    return north, east


@lru_cache(maxsize=8)
def shift_per_metre(grid: Grid, sat_lon: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
    """Row/column shift per metre of cloud height (float32 arrays, north-up rows)."""
    lat, lon = grid.mesh()
    ref = 10000.0
    la, lo = corrected_position(lat, lon, np.full(lat.shape, ref), sat_lon)
    drow = -(la - lat) / grid.dlat / ref   # rows grow southward
    dcol = (lo - lon) / grid.dlon / ref
    return drow.astype(np.float32), dcol.astype(np.float32)


def apply(top: np.ndarray, cloudy: np.ndarray, grid: Grid, sat_lon: float = 0.0, fill_passes: int = 2):
    """Forward-splat cloudy pixels to their corrected position; the highest cloud wins.

    Returns (top_corrected, cloudy_corrected, src_index, stats). src_index holds the flat index of the
    source pixel for each destination (-1 = none), used to shift imagery the same way.
    """
    ny, nx = top.shape
    kr, kc = shift_per_metre(grid, sat_lon)
    h = np.where(cloudy, np.nan_to_num(top, nan=0.0), 0.0)
    src = np.flatnonzero(cloudy & (h > 0))
    rows, cols = np.divmod(src, nx)
    dr = np.rint(rows + h.flat[src] * kr.flat[src]).astype(np.int64)
    dc = np.rint(cols + h.flat[src] * kc.flat[src]).astype(np.int64)
    ok = (dr >= 0) & (dr < ny) & (dc >= 0) & (dc < nx)
    src, dr, dc = src[ok], dr[ok], dc[ok]
    dst = dr * nx + dc
    # one integer sort key: destination, then height (metres, 15 bits) ascending -> last per destination wins
    key = dst * 32768 + np.clip(h.flat[src], 0, 32767).astype(np.int64)
    order = np.argsort(key)
    dst_sorted, src_sorted = dst[order], src[order]
    last = np.ones(len(dst_sorted), dtype=bool)
    last[:-1] = dst_sorted[1:] != dst_sorted[:-1]
    src_index = np.full(ny * nx, -1, dtype=np.int64)
    src_index[dst_sorted[last]] = src_sorted[last]
    # cloudy pixels with unknown height (0) stay where they are
    unknown = np.flatnonzero(cloudy & (h <= 0))
    free = src_index[unknown] < 0
    src_index[unknown[free]] = unknown[free]
    src_index = src_index.reshape(ny, nx)

    filled = 0
    for _ in range(fill_passes):
        hit = src_index >= 0
        pad = np.pad(hit, 1)
        n = sum(pad[1 + dy:1 + dy + ny, 1 + dx:1 + dx + nx]
                for dy in (-1, 0, 1) for dx in (-1, 0, 1) if (dy, dx) != (0, 0))
        holes = (~hit) & (n >= 5)
        hr, hc = np.nonzero(holes)
        if not len(hr):
            break
        # only the hole pixels: take the source of the highest neighbour
        pad_src = np.pad(src_index, 1, constant_values=-1)
        hflat = h.ravel()
        best = np.full(len(hr), -1, dtype=np.int64)
        best_h = np.full(len(hr), -1.0)
        for dy in (-1, 0, 1):
            for dx in (-1, 0, 1):
                if (dy, dx) == (0, 0):
                    continue
                s = pad_src[hr + 1 + dy, hc + 1 + dx]
                hs = np.where(s >= 0, hflat[np.maximum(s, 0)], -1.0)
                better = hs > best_h
                best[better] = s[better]
                best_h[better] = hs[better]
        src_index[hr, hc] = best
        filled += len(hr)

    has = src_index >= 0
    top_c = np.zeros_like(top, dtype=np.float32)
    top_c[has] = h.ravel()[src_index[has]]
    top_c[~np.isfinite(top)] = np.nan
    cloudy_c = has
    if len(src):
        lat = grid.north - (rows[ok] + 0.5) * grid.dlat
        north_km = h.flat[src] * kr.flat[src] * grid.dlat * 111.32
        east_km = h.flat[src] * kc.flat[src] * grid.dlon * 111.32 * np.cos(np.radians(lat))
        moved = np.hypot(north_km, east_km)
    stats = {"shift_km_p50": round(float(np.percentile(moved, 50)), 2) if len(src) else 0.0,
             "shift_km_max": round(float(moved.max()), 2) if len(src) else 0.0,
             "holes_filled": filled, "sat_lon": sat_lon}
    return top_c, cloudy_c, src_index, stats
