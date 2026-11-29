import io

import numpy as np
from PIL import Image

from weathervisionaires.pipeline import pack_src_index, unpack_src_index
from weathervisionaires.process import cloudbase, encode, qc


def test_qc_fills_unknown_heights_and_removes_speckle():
    top = np.zeros((30, 30), np.float32)
    top[10:20, 10:20] = 5000
    top[15, 15] = 0                       # cloudy but height unknown
    cloudy = top > 0
    cloudy[15, 15] = True
    cloudy[2, 2] = True                   # isolated speckle
    valid = np.ones_like(cloudy)
    t, c, info = qc.clean(top, cloudy, valid)
    assert t[15, 15] == 5000
    assert not c[2, 2]
    assert info["stats"]["speckle_removed"] == 1
    assert info["flags"] == []


def test_qc_fog_default_without_neighbours():
    top = np.zeros((10, 10), np.float32)
    cloudy = np.zeros((10, 10), bool)
    cloudy[4:6, 4:6] = True
    t, c, _ = qc.clean(top, cloudy, np.ones_like(cloudy))
    assert (t[c] == qc.FOG_TOP_M).all()


def test_cloud_base_rules():
    tops = np.array([[500, 1500, 3000, 5000, 7000, 9000, 11000, 13000]], np.float32).repeat(8, axis=0)
    cloudy = np.ones_like(tops, bool)
    base = cloudbase.estimate_base(tops, cloudy)
    assert (base >= 0).all()
    assert (base <= tops - 150).all()
    assert base[0, 0] < 500 and base[0, 1] < 1500
    thick = tops - base
    assert thick[0, 6] > thick[0, 2]          # high cloud layers are thicker
    rough = tops.copy()
    rough[::2, 6:] += 1500                     # rough, deep convective tops
    base_cb = cloudbase.estimate_base(rough, cloudy)
    assert base_cb[2:6, 7].mean() < 3000       # deep cloud reaches low
    rain = np.zeros_like(tops)
    rain[:, 3] = 5
    assert (cloudbase.estimate_base(tops, cloudy, precip=rain)[:, 3] <= 800).all()


def test_field_png_round_trip_and_format():
    top = np.zeros((20, 30), np.float32)
    top[5:15, 5:25] = 7777
    base = np.where(top > 0, 1234, 0).astype(np.float32)
    cloudy = top > 0
    png = encode.field_png(top, base, cloudy)
    img = Image.open(io.BytesIO(png))
    assert img.mode == "RGB" and "gamma" not in img.info and "icc_profile" not in img.info
    t, cov, b = encode.decode_field_png(png)
    assert abs(t[10, 10] - 7777) <= 30 and abs(b[10, 10] - 1234) <= 30
    assert cov[10, 10] > 0.7 and cov[0, 0] == 0
    assert abs(t[2, 10] - 7777) <= 30          # clear pixels near clouds inherit the top (mesh edges)


def test_src_index_pack_round_trip():
    ny, nx = 12, 9
    src = np.full((ny, nx), -1, np.int64)
    src[5, 4] = 2 * nx + 3
    src[0, 0] = 0
    packed = pack_src_index(src)
    out = unpack_src_index(packed["src_dr"], packed["src_dc"])
    assert (out == src).all()


def test_shift_image_moves_cloud_pixels():
    img = np.zeros((4, 4, 3), np.uint8)
    img[0, 0] = 200
    buf = io.BytesIO()
    Image.fromarray(img).save(buf, format="PNG")
    src = np.full((4, 4), -1, np.int64)
    src[2, 2] = 0
    cloudy = src >= 0
    out = np.asarray(Image.open(io.BytesIO(encode.shift_image(buf.getvalue(), src, cloudy))))
    assert (out[2, 2] == 200).all()
