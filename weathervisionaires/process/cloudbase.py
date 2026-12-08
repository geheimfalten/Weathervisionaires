"""Cloud-base estimate from satellite data alone (heuristic v1).

The DWD product has only a binary cloud mask, so the base is derived from the top height, the local
roughness of the top (convective towers are rough) and, when available, precipitation and ground height.
"""
from __future__ import annotations

import numpy as np
from scipy import ndimage

MODEL = "heuristic-v3"  # v2: ground height (DEM) + radar; v3: whole cloud lifted above surrounding peaks


def _smooth(x: np.ndarray, lo: float, hi: float) -> np.ndarray:
    t = np.clip((x - lo) / (hi - lo), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def local_std(top: np.ndarray, cloudy: np.ndarray, size: int = 5) -> np.ndarray:
    w = cloudy.astype(np.float64)
    t = np.where(cloudy, np.nan_to_num(top), 0.0).astype(np.float64)
    n = ndimage.uniform_filter(w, size)
    m1 = ndimage.uniform_filter(t, size)
    m2 = ndimage.uniform_filter(t * t, size)
    with np.errstate(invalid="ignore", divide="ignore"):
        mean = np.where(n > 0, m1 / n, 0)
        var = np.where(n > 0, m2 / n - mean * mean, 0)
    return np.sqrt(np.maximum(var, 0)).astype(np.float32)


def surrounding_ground(ground: np.ndarray) -> np.ndarray:
    """Highest ground in the 3x3 neighbourhood: the coarse DEM smooths peaks away."""
    return ndimage.maximum_filter(np.nan_to_num(ground), size=3)


def lift_above_ground(top: np.ndarray, cloudy: np.ndarray, ground: np.ndarray | None) -> np.ndarray:
    """A cloud the satellite sees from above cannot be inside the mountain: keep tops >= peaks + 500 m."""
    if ground is None:
        return top
    return np.where(cloudy, np.maximum(top, surrounding_ground(ground) + 500), top).astype(np.float32)


def estimate_base(top: np.ndarray, cloudy: np.ndarray, precip: np.ndarray | None = None,
                  ground: np.ndarray | None = None) -> np.ndarray:
    t = np.where(cloudy, np.nan_to_num(top), 0.0).astype(np.float32)
    sigma = local_std(t, cloudy)
    # thickness by height class, blended smoothly between classes
    thick_low = np.clip(0.4 * t, 150, 800)
    thick_mid = 800 + 0.35 * (t - 2000)
    thick_high = 2000 + 0.25 * (t - 6000)
    w_mid = _smooth(t, 1600, 2400)
    w_high = _smooth(t, 5500, 6500)
    thick = thick_low * (1 - w_mid) + thick_mid * w_mid
    thick = thick * (1 - w_high) + thick_high * w_high
    base = t - thick
    # deep convection: high, rough tops reach down to ~1.2 km
    w_cb = _smooth(t, 6500, 7500) * _smooth(sigma, 500, 900)
    base = base * (1 - w_cb) + 1200 * w_cb
    if precip is not None:
        raining = (np.nan_to_num(precip) > 0.2) & (t >= 3000)
        base = np.where(raining, np.minimum(base, 800), base)
    floor = 0.0 if ground is None else surrounding_ground(ground) + 150
    base = np.maximum(base, floor)
    base = np.minimum(base, t - 150)
    base = np.maximum(base, 0)
    return np.where(cloudy, base, 0).astype(np.float32)
