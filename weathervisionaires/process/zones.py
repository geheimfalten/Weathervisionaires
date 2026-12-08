"""Weather zones: false-colour temperature plus event classes (rain, snow, ice, thunderstorm, ...)."""
from __future__ import annotations

import numpy as np
from PIL import Image
from scipy import ndimage

from ..grid import Grid
from .encode import png_bytes

GRID = Grid(west=-24.0, south=30.0, east=45.0, north=71.0, nx=1104, ny=656)   # 0.0625 deg like ICON-EU

NONE, FOG, RAIN, SNOW, ICE, THUNDER, STORM, SNOWCOVER = range(8)
CLASS_NAMES = ["none", "fog", "rain", "snow", "ice", "thunder", "storm", "snowcover"]
COLORS = {FOG: (214, 196, 120), RAIN: (38, 104, 255), SNOW: (120, 226, 255), ICE: (255, 64, 150),
          THUNDER: (176, 38, 255), STORM: (255, 128, 20), SNOWCOVER: (255, 255, 255)}
STORM_MS = 20.8          # 75 km/h, severe gale gusts
SNOW_MIN_M, GLACIER_M = 0.02, 10.0

TEMP_STOPS = [(-25, (91, 42, 134)), (-15, (63, 63, 181)), (-10, (47, 111, 214)), (-5, (79, 166, 232)), (0, (176, 226, 240)),
              (0.01, (170, 222, 150)), (5, (108, 192, 74)), (10, (201, 217, 74)), (15, (247, 210, 62)), (20, (245, 154, 35)),
              (25, (232, 80, 42)), (30, (192, 31, 46)), (40, (107, 15, 26))]


def classify(ww, gust_ms, snow_m) -> np.ndarray:
    """Event class per cell from the model's WMO weather code, gusts (m/s) and snow depth (m)."""
    w = np.nan_to_num(np.asarray(ww), nan=0).astype(int)
    g, s = np.nan_to_num(gust_ms), np.nan_to_num(snow_m)
    c = np.zeros(w.shape, np.uint8)
    c[(s >= SNOW_MIN_M) & (s < GLACIER_M)] = SNOWCOVER
    c[(w == 45) | (w == 48)] = FOG
    c[np.isin(w, (51, 53, 55, 61, 63, 65, 80, 81, 82))] = RAIN
    c[((w >= 71) & (w <= 77)) | (w == 85) | (w == 86)] = SNOW
    c[g >= STORM_MS] = STORM
    c[np.isin(w, (56, 57, 66, 67))] = ICE
    c[w >= 95] = THUNDER
    return c


def temperature_rgb(temp_c: np.ndarray) -> np.ndarray:
    xs = [s[0] for s in TEMP_STOPS]
    t = np.nan_to_num(temp_c)
    return np.stack([np.interp(t, xs, [s[1][k] for s in TEMP_STOPS]) for k in range(3)], axis=-1)


def color_png(temp_c: np.ndarray, cls: np.ndarray, valid: np.ndarray) -> bytes:
    """Map drape at 2x resolution: temperature colours, 0 deg C line, patterned event zones with outlines."""
    t = np.clip(ndimage.zoom(np.nan_to_num(temp_c), 2, order=1), -60, 60)
    c = cls.repeat(2, 0).repeat(2, 1)
    v = valid.repeat(2, 0).repeat(2, 1)
    rgb = temperature_rgb(t)
    yy, xx = np.indices(c.shape)
    pattern = {RAIN: (xx + yy) % 6 < 4, SNOW: (xx // 2 + yy // 2) % 2 == 0, ICE: ((xx + yy) % 6 < 2) | ((xx - yy) % 6 < 2),
               THUNDER: np.ones(c.shape, bool), STORM: (xx - yy) % 8 < 4, FOG: yy % 4 < 2,
               SNOWCOVER: (xx % 4 == 0) & (yy % 4 == 0)}
    for k, pat in pattern.items():
        m = c == k
        if not m.any():
            continue
        col = np.array(COLORS[k], float)
        tint = 0.15 if k == SNOWCOVER else 0.45
        rgb[m] = rgb[m] * (1 - tint) + col * tint
        rgb[m & pat] = col
        if k != SNOWCOVER:
            rgb[m & ~ndimage.binary_erosion(m, iterations=1, border_value=1)] = col * 0.45
    cold = ndimage.gaussian_filter(t, 2) < 0
    rgb[cold & ~ndimage.binary_erosion(cold, iterations=2, border_value=1)] = (20, 30, 120)   # 0 deg C line
    a = np.where(v, 255, 0)
    return png_bytes(Image.fromarray(np.dstack([rgb, a]).clip(0, 255).astype(np.uint8), mode="RGBA"))


def cloud_png(cls: np.ndarray) -> bytes:
    """Tint for the 3D clouds: white = no event, otherwise the event colour (shader: non-white = event)."""
    rgb = np.full(cls.shape + (3,), 255, np.uint8)
    for k in (FOG, RAIN, SNOW, ICE, THUNDER, STORM):
        rgb[cls == k] = COLORS[k]
    return png_bytes(Image.fromarray(rgb, mode="RGB"))


def value_png(temp_c, cls, gust_ms, valid) -> bytes:
    """Exact values for city labels and probe: R = deg C + 100 (0 = no data), G = class, B = gust m/s x 4."""
    r = np.where(valid, np.clip(np.rint(np.nan_to_num(temp_c)) + 100, 1, 255), 0)
    b = np.clip(np.rint(np.nan_to_num(gust_ms) * 4), 0, 255)
    return png_bytes(Image.fromarray(np.dstack([r, cls, b]).astype(np.uint8), mode="RGB"))


def cluster_warnings(features: list[dict], cell_deg: float = 1.0) -> list[dict]:
    """Merge the many municipal DWD warning areas into one marker per event and ~1 degree cell."""
    out: dict = {}
    for f in features:
        p, b = f.get("properties") or {}, f.get("bbox")
        if not b or len(b) < 4 or not p.get("EVENT"):
            continue
        # GeoServer gives lat,lon here; Germany's latitudes (47+) are always larger than its longitudes (<16)
        lat, lon = (b[0] + b[2]) / 2, (b[1] + b[3]) / 2
        if lat < lon:
            lat, lon = lon, lat
        key = (p["EVENT"], int(lat // cell_deg), int(lon // (cell_deg * 1.5)))
        w = out.setdefault(key, {"event": p["EVENT"], "severity": p.get("SEVERITY", ""), "headline": p.get("HEADLINE", ""),
                                 "color": p.get("EC_AREA_COLOR", "255 200 0"), "onset": p.get("ONSET"), "expires": p.get("EXPIRES"),
                                 "lat": 0.0, "lon": 0.0, "n": 0})
        w["lat"] += lat
        w["lon"] += lon
        w["n"] += 1
        w["expires"] = max(filter(None, (w["expires"], p.get("EXPIRES"))), default=None)
        w["onset"] = min(filter(None, (w["onset"], p.get("ONSET"))), default=None)
    for w in out.values():
        w["lat"], w["lon"] = round(w["lat"] / w["n"], 3), round(w["lon"] / w["n"], 3)
    rank = {"Extreme": 0, "Severe": 1, "Moderate": 2, "Minor": 3}
    return sorted(out.values(), key=lambda w: (rank.get(w["severity"], 4), -w["n"]))
