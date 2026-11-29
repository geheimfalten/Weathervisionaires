"""Cloud-top height from the IR window brightness temperature (BT10.5) and model temperature profiles.

Principle (as in operational IR-window methods): an opaque cloud radiates at its top temperature, so the
cloud top is where the model temperature profile reaches the observed brightness temperature. We take the
lowest crossing above the surface, interpolated linearly between pressure levels, and cap at the coldest
level (tropopause). Semi-transparent cirrus looks too warm and is therefore placed too low: a known
limitation, reported in the QC numbers against DWD's product.
"""
from __future__ import annotations

import numpy as np
from scipy import ndimage


def regrid_profiles(field: np.ndarray, src_lats: np.ndarray, src_lons: np.ndarray, lat: np.ndarray, lon: np.ndarray) -> np.ndarray:
    """Bilinear interpolation of [..., ny, nx] fields on a coarse regular grid to target lat/lon arrays."""
    fy = (lat - src_lats[0]) / (src_lats[1] - src_lats[0])
    fx = (lon - src_lons[0]) / (src_lons[1] - src_lons[0])
    coords = np.array([fy.ravel(), fx.ravel()])
    lead = field.shape[:-2]
    flat = field.reshape((-1,) + field.shape[-2:])
    out = np.stack([ndimage.map_coordinates(np.nan_to_num(f), coords, order=1, mode="nearest") for f in flat])
    return out.reshape(lead + lat.shape)


def cth_from_bt(bt: np.ndarray, T: np.ndarray, Z: np.ndarray) -> np.ndarray:
    """bt: [ny, nx] K; T, Z: [nlev, ny, nx] ordered from the lowest (1000 hPa) to the highest level.
    Returns height in metres (NaN where bt is missing)."""
    nlev = T.shape[0]
    h = np.full(bt.shape, np.nan, dtype=np.float32)
    done = ~np.isfinite(bt)
    # warmer than the lowest level: the cloud (or fog) sits at/below the first level
    warm = ~done & (bt >= T[0])
    h[warm] = np.maximum(Z[0][warm], 0)
    done |= warm
    for k in range(1, nlev):
        cross = ~done & (bt >= T[k])           # profile cooled down to the BT between level k-1 and k
        if cross.any():
            t0, t1 = T[k - 1][cross], T[k][cross]
            z0, z1 = Z[k - 1][cross], Z[k][cross]
            w = np.clip((t0 - bt[cross]) / np.maximum(t0 - t1, 1e-3), 0, 1)
            h[cross] = z0 + w * (z1 - z0)
            done |= cross
    # colder than the whole profile: cap at the coldest level (tropopause / overshooting tops)
    rest = ~done
    if rest.any():
        k_cold = np.argmin(T, axis=0)
        zc = np.take_along_axis(Z, k_cold[None], axis=0)[0]
        h[rest] = zc[rest]
    return h


def cloud_mask(bt: np.ndarray, t_surface: np.ndarray, vis: np.ndarray | None = None, day: np.ndarray | None = None,
               delta_k: float = 6.0, vis_thresh: float = 0.28) -> np.ndarray:
    """Simple threshold cloud mask: noticeably colder than the surface, or bright in daylight."""
    cold = np.isfinite(bt) & (bt < t_surface - delta_k)
    if vis is not None and day is not None:
        bright = day & np.isfinite(vis) & (vis > vis_thresh) & (bt < t_surface - 2.0)
        cold |= bright
    return cold


def qc_against_reference(h: np.ndarray, cloudy: np.ndarray, ref_h: np.ndarray, ref_cloudy: np.ndarray) -> dict:
    both = cloudy & ref_cloudy & np.isfinite(h) & (ref_h > 0)
    if both.sum() < 100:
        return {"pixels": int(both.sum())}
    d = h[both] - ref_h[both]
    agree = float((cloudy == ref_cloudy)[np.isfinite(h) | ref_cloudy].mean())
    return {"pixels": int(both.sum()), "bias_m": round(float(d.mean()), 0), "rmse_m": round(float(np.sqrt((d * d).mean())), 0),
            "mask_agreement": round(agree, 3)}
