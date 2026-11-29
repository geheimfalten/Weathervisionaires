"""Encode cloud fields as GPU-friendly PNG textures plus metadata."""
from __future__ import annotations

import io

import numpy as np
from PIL import Image
from scipy import ndimage

SCALE_M = 60.0  # metres per 8-bit step: 255 -> 15.3 km


def _fill_nearest(arrays: list[np.ndarray], mask: np.ndarray, max_px: int = 12) -> list[np.ndarray]:
    """Give non-masked pixels the value of the nearest masked pixel (within max_px), else 0.
    One distance transform serves all arrays (it is the expensive part)."""
    if not mask.any():
        return [np.zeros_like(a) for a in arrays]
    # the distance only matters up to max_px: run the transform on a coarse "near" test first
    dist, (ri, ci) = ndimage.distance_transform_edt(~mask, return_indices=True)
    near = mask | (dist <= max_px)
    return [np.where(near, a[ri, ci], 0) for a in arrays]


def field_png(top: np.ndarray, base: np.ndarray, cloudy: np.ndarray) -> bytes:
    """RGB8 north-up: R = top/60 m, G = cover (soft edges), B = base/60 m.

    Clear pixels inherit the nearest cloud's top/base so that interpolated mesh edges don't collapse to
    the ground; the cover channel decides what is visible.
    """
    t = np.nan_to_num(top).astype(np.float32)
    b = np.nan_to_num(base).astype(np.float32)
    t_f, b_f = _fill_nearest([t, b], cloudy)
    cover = ndimage.uniform_filter(cloudy.astype(np.float32), 3)
    cover = np.maximum(cover, cloudy * 0.75)
    r = np.clip(np.rint(t_f / SCALE_M), 0, 255).astype(np.uint8)
    g = np.clip(np.rint(cover * 255), 0, 255).astype(np.uint8)
    bb = np.clip(np.rint(b_f / SCALE_M), 0, 255).astype(np.uint8)
    img = Image.fromarray(np.dstack([r, g, bb]), mode="RGB")
    return png_bytes(img)


def png_bytes(img: Image.Image) -> bytes:
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=False, compress_level=3)   # ~2x faster than 6, ~5 % larger
    return buf.getvalue()


def decode_field_png(data: bytes) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    a = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"))
    return a[..., 0] * SCALE_M, a[..., 1] / 255.0, a[..., 2] * SCALE_M


def jpeg_bytes(img: Image.Image, quality: int = 90) -> bytes:
    buf = io.BytesIO()
    img.convert("RGB").save(buf, format="JPEG", quality=quality)
    return buf.getvalue()


def shift_image(data: bytes, src_index: np.ndarray, cloudy: np.ndarray) -> bytes:
    """Move image pixels the same way the parallax correction moved the clouds (keeps PNG/JPEG format)."""
    img = Image.open(io.BytesIO(data))
    is_jpeg = img.format == "JPEG"
    mode = "RGBA" if img.mode in ("RGBA", "LA", "P") and not is_jpeg else "RGB"
    a = np.asarray(img.convert(mode))
    if a.shape[:2] != src_index.shape:
        raise ValueError("image size does not match the cloud grid")
    out = a.copy()
    flat = a.reshape(-1, a.shape[2])
    sel = cloudy & (src_index >= 0)
    out[sel] = flat[src_index[sel]]
    res = Image.fromarray(out, mode=mode)
    return jpeg_bytes(res) if is_jpeg else png_bytes(res)
