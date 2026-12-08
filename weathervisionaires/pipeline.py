"""Per-frame processing: raw file -> QC -> cloud base -> parallax -> textures + metadata."""
from __future__ import annotations

import hashlib
import io
import zipfile
import logging
from datetime import datetime, timezone

import numpy as np

from .config import VERSION
from .decode.netcdf3 import read_cth
from .grid import Grid
from .process import cloudbase, encode, parallax, qc
from .store import Store, fid_of

log = logging.getLogger(__name__)

SCHEMA = "weathervisionaires.cloudfield/1"


def layer_asset(layer: str) -> str:
    return layer.split(":", 1)[-1]


def iso(t: datetime) -> str:
    return t.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def process_cloud_file(store: Store, product: str, raw: bytes, url: str, sat_lon: float = 0.0,
                       provider: str = "DWD Open Data", ground_fn=None, precip_fn=None) -> str:
    """ground_fn(grid) -> ground height array or None; precip_fn(grid, obs_time) -> rain rate (mm/h) or None.
    Both refine the cloud-base estimate (heuristic v2) when available."""
    obs = read_cth(raw)
    ground = _safe(ground_fn, obs.grid)
    precip = _safe(precip_fn, obs.grid, obs.obs_time)
    top, cloudy, q = qc.clean(obs.top, obs.cloudy, obs.valid)
    top = cloudbase.lift_above_ground(top, cloudy, ground)
    base = cloudbase.estimate_base(top, cloudy, precip=precip, ground=ground)
    top_p, cloudy_p, src_index, pstats = parallax.apply(top, cloudy, obs.grid, sat_lon)
    top_p = cloudbase.lift_above_ground(top_p, cloudy_p, ground)
    base_p = cloudbase.estimate_base(top_p, cloudy_p, precip=precip, ground=ground)
    inputs = [n for n, v in (("dem", ground), ("radar", precip)) if v is not None]
    return save_cloud_frame(store, product, obs.grid, obs.nominal_time, obs.obs_time, top, base, cloudy,
                            top_p, base_p, cloudy_p, src_index, q, pstats,
                            provenance={"url": url, "sha256": hashlib.sha256(raw).hexdigest(), "bytes": len(raw),
                                        "institution": obs.attrs.get("institution", "EUMETSAT"),
                                        "source": obs.attrs.get("source", ""), "title": obs.attrs.get("title", ""),
                                        "provider": provider},
                            extra={"base_inputs": inputs})


def _safe(fn, *args):
    if fn is None:
        return None
    try:
        return fn(*args)
    except Exception as e:  # optional refinements must never block a frame
        log.warning("optional input failed: %s", e)
        return None


def save_cloud_frame(store: Store, product: str, grid: Grid, nominal: datetime, observed: datetime,
                     top, base, cloudy, top_p, base_p, cloudy_p, src_index, q: dict, pstats: dict,
                     provenance: dict, extra: dict | None = None) -> str:
    fid = fid_of(nominal)
    store.put_asset(product, fid, "field.png", encode.field_png(top, base, cloudy))
    store.put_asset(product, fid, "field_plx.png", encode.field_png(top_p, base_p, cloudy_p))
    store.put_asset(product, fid, "arrays.npz", npz_fast(
        top=np.clip(np.nan_to_num(top), 0, 65535).astype(np.uint16),
        base=np.clip(base, 0, 65535).astype(np.uint16),
        cloudy=cloudy.astype(np.uint8),
        top_plx=np.clip(np.nan_to_num(top_p), 0, 65535).astype(np.uint16),
        base_plx=np.clip(base_p, 0, 65535).astype(np.uint16),
        cloudy_plx=cloudy_p.astype(np.uint8),
        **pack_src_index(src_index),
    ))
    meta = {
        "schema": SCHEMA, "product": product, "fid": fid,
        "nominal_time": iso(nominal), "observation_time": iso(observed),
        "grid": grid.to_json(),
        "encoding": {"R": {"var": "top", "unit": "m", "scale": encode.SCALE_M},
                     "G": {"var": "cover", "scale": 1 / 255},
                     "B": {"var": "base", "unit": "m", "scale": encode.SCALE_M}},
        "parallax": {"applied_in": "field_plx", **pstats},
        "base_model": cloudbase.MODEL,
        "stats": q["stats"], "qc": {"status": "warn" if q["flags"] else "ok", "flags": q["flags"]},
        "assets": ["field", "field_plx"],
        "provenance": {**provenance, "pipeline": VERSION, "processed": iso(datetime.now(timezone.utc))},
    }
    if extra:
        meta.update(extra)
    store.put_meta(product, fid, meta)
    return fid


def npz_fast(**arrays) -> bytes:
    """Like np.savez_compressed, but with zlib level 1 (several times faster, files ~10 % larger).
    Readable with np.load."""
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", compression=zipfile.ZIP_DEFLATED, compresslevel=1) as zf:
        for name, arr in arrays.items():
            with zf.open(f"{name}.npy", "w", force_zip64=True) as f:
                np.lib.format.write_array(f, np.asanyarray(arr), allow_pickle=False)
    return buf.getvalue()


def pack_src_index(src_index: np.ndarray) -> dict[str, np.ndarray]:
    """Store the parallax source map as small row/col offsets (int8, -128 = no source)."""
    ny, nx = src_index.shape
    rows, cols = np.divmod(np.arange(ny * nx).reshape(ny, nx), nx)
    sr, sc = np.divmod(np.maximum(src_index, 0), nx)
    dr = np.clip(sr - rows, -127, 127).astype(np.int8)
    dc = np.clip(sc - cols, -127, 127).astype(np.int8)
    dr[src_index < 0] = -128
    dc[src_index < 0] = -128
    return {"src_dr": dr, "src_dc": dc}


def unpack_src_index(dr: np.ndarray, dc: np.ndarray) -> np.ndarray:
    ny, nx = dr.shape
    rows, cols = np.divmod(np.arange(ny * nx).reshape(ny, nx), nx)
    idx = (rows + dr.astype(np.int64)) * nx + cols + dc.astype(np.int64)
    idx[dr == -128] = -1
    return idx


def load_arrays(store: Store, product: str, fid: str) -> dict[str, np.ndarray]:
    with np.load(store.asset_path(product, fid, "arrays.npz")) as z:
        out = {k: z[k] for k in z.files}
    if "src_dr" in out:
        out["src_index"] = unpack_src_index(out.pop("src_dr"), out.pop("src_dc"))
    return out


def add_imagery(store: Store, product: str, fid: str, layer: str, png: bytes, arrays: dict | None = None) -> None:
    """Store a pixel-aligned satellite image plus its parallax-shifted copy for this frame."""
    name = layer_asset(layer)
    ext = "jpg" if png[:3] == b"\xff\xd8\xff" else "png"
    arrays = arrays or load_arrays(store, product, fid)
    store.put_asset(product, fid, f"img_{name}.{ext}", png)
    shifted = encode.shift_image(png, arrays["src_index"], arrays["cloudy_plx"].astype(bool))
    store.put_asset(product, fid, f"img_{name}_plx.{ext}", shifted)
    meta = store.meta(product, fid) or {}
    assets = list(dict.fromkeys([*meta.get("assets", []), f"img_{name}", f"img_{name}_plx"]))
    store.update_meta(product, fid, assets=assets)


def probe(arrays: dict[str, np.ndarray], grid: Grid, lat: float, lon: float, plx: bool = True) -> dict | None:
    ix = grid.index(lat, lon)
    if ix is None:
        return None
    r, c = ix
    sfx = "_plx" if plx else ""
    cloudy = bool(arrays["cloudy" + sfx][r, c])
    return {"row": r, "col": c, "cloudy": cloudy,
            "top_m": int(arrays["top" + sfx][r, c]) if cloudy else None,
            "base_m": int(arrays["base" + sfx][r, c]) if cloudy else None}
