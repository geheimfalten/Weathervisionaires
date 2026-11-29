"""Quality control of the cloud-top field."""
from __future__ import annotations

import numpy as np
from scipy import ndimage

FOG_TOP_M = 600.0


def clean(top: np.ndarray, cloudy: np.ndarray, valid: np.ndarray) -> tuple[np.ndarray, np.ndarray, dict]:
    """Fill cloudy pixels with unknown height, drop isolated speckle. Returns (top, cloudy, flags/stats)."""
    top = np.where(valid, np.nan_to_num(top, nan=0.0), np.nan).astype(np.float32)
    cloudy = cloudy & valid
    # speckle: single cloudy pixels without any cloudy neighbour
    n = ndimage.convolve(cloudy.astype(np.uint8), np.ones((3, 3), np.uint8), mode="constant") - cloudy
    speckle = cloudy & (n == 0)
    cloudy = cloudy & ~speckle

    known = cloudy & (top > 0)
    unknown = cloudy & ~(top > 0)
    if unknown.any() and known.any():
        dist, (ri, ci) = ndimage.distance_transform_edt(~known, return_indices=True)
        near = top[ri, ci]
        fill = np.where(dist <= 5, near, FOG_TOP_M)
        top = np.where(unknown, fill, top)
    elif unknown.any():
        top = np.where(unknown, FOG_TOP_M, top)
    top = np.where(cloudy, top, np.where(valid, 0.0, np.nan)).astype(np.float32)

    tops = top[cloudy]
    stats = {
        "valid_fraction": round(float(valid.mean()), 4),
        "cloud_fraction": round(float(cloudy[valid].mean()) if valid.any() else 0.0, 4),
        "unknown_height_fraction": round(float(unknown.mean()), 4),
        "speckle_removed": int(speckle.sum()),
        "top_p50": round(float(np.percentile(tops, 50)), 0) if tops.size else 0.0,
        "top_p90": round(float(np.percentile(tops, 90)), 0) if tops.size else 0.0,
        "top_max": round(float(tops.max()), 0) if tops.size else 0.0,
    }
    flags = []
    if stats["valid_fraction"] < 0.5:
        flags.append("low_coverage")
    if tops.size and stats["top_max"] > 20000:
        flags.append("implausible_top")
    return top, cloudy, {"stats": stats, "flags": flags}
