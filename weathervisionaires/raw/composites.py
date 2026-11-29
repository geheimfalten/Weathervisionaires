"""satpy processing of MTG FCI L1C chunks: calibrated channels and RGB composites on the Europe grid."""
from __future__ import annotations

import io
import logging

import numpy as np

from ..grid import Grid

log = logging.getLogger(__name__)

COMPOSITES = ["true_color", "natural_color", "airmass"]
CHANNELS = ["ir_105", "vis_06"]


def area_for(grid: Grid):
    from pyresample.geometry import AreaDefinition
    return AreaDefinition("wv_europe", "Weathervisionaires Europe", "wv_europe",
                          {"proj": "longlat", "datum": "WGS84", "no_defs": None}, grid.nx, grid.ny,
                          (grid.west, grid.south, grid.east, grid.north))


def process_chunks(files, grid: Grid) -> dict:
    """Returns {'bt105': array K, 'vis06': reflectance 0..1, 'start_time': datetime, 'images': {name: jpeg bytes}}."""
    import hdf5plugin  # noqa: F401  registers the FCIDECOMP filter for the compressed chunks
    from PIL import Image
    from satpy import Scene
    from satpy.writers import get_enhanced_image

    scn = Scene(filenames=[str(f) for f in files], reader="fci_l1c_nc")
    available = set(scn.available_composite_names())
    comps = [c for c in COMPOSITES if c in available]
    scn.load(CHANNELS + comps)
    res = scn.resample(area_for(grid), resampler="nearest", radius_of_influence=10000)
    out = {"start_time": scn.start_time, "images": {}}
    out["bt105"] = np.asarray(res["ir_105"].values, dtype=np.float32)
    vis = np.asarray(res["vis_06"].values, dtype=np.float32)
    out["vis06"] = vis / 100.0 if np.nanmax(vis) > 2 else vis
    for name in comps:
        try:
            img = get_enhanced_image(res[name]).pil_image()
            buf = io.BytesIO()
            img.convert("RGB").save(buf, format="JPEG", quality=90)
            out["images"][name] = buf.getvalue()
        except Exception as e:  # one failing composite must not lose the others
            log.warning("composite %s failed: %s", name, e)
    return out


def solar_elevation(lat: np.ndarray, lon: np.ndarray, when) -> np.ndarray:
    """Approximate solar elevation in degrees (good to ~0.5 deg), used for the day/night cloud mask."""
    doy = when.timetuple().tm_yday
    hour = when.hour + when.minute / 60
    decl = np.radians(23.44) * np.sin(2 * np.pi * (284 + doy) / 365)
    ha = np.radians((hour - 12) * 15 + lon)
    la = np.radians(lat)
    return np.degrees(np.arcsin(np.sin(la) * np.sin(decl) + np.cos(la) * np.cos(decl) * np.cos(ha)))
