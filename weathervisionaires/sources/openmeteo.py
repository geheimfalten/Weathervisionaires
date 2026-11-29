"""Open-Meteo forecast API: batched multi-location requests for wind and temperature profiles."""
from __future__ import annotations

from datetime import datetime, timedelta, timezone

import numpy as np

API = "https://api.open-meteo.com/v1/forecast"
WIND_LEVELS = ["10m", "850hPa", "700hPa", "500hPa", "300hPa", "250hPa"]
NOMINAL_HEIGHT_M = {"10m": 10, "850hPa": 1460, "700hPa": 3010, "500hPa": 5570, "300hPa": 9160, "250hPa": 10360}
PROFILE_LEVELS = [1000, 925, 850, 700, 600, 500, 400, 300, 250, 200, 150, 100]


def grid_points(south: float, north: float, west: float, east: float, step: float):
    lats = np.arange(north, south - 1e-9, -step)   # north-up
    lons = np.arange(west, east + 1e-9, step)
    return lats, lons


def fetch_points(session, lats_flat, lons_flat, hourly: list[str], model: str, batch: int = 100,
                 past_hours: int | None = 6, forecast_hours: int | None = 48, extra: dict | None = None,
                 api: str = API) -> list[dict]:
    out: list[dict] = []
    for i in range(0, len(lats_flat), batch):
        la = ",".join(f"{v:.2f}" for v in lats_flat[i:i + batch])
        lo = ",".join(f"{v:.2f}" for v in lons_flat[i:i + batch])
        params = {"latitude": la, "longitude": lo, "hourly": ",".join(hourly), "models": model,
                  "timezone": "GMT", "wind_speed_unit": "ms", **(extra or {})}
        if past_hours is not None:
            params["past_hours"] = past_hours
        if forecast_hours is not None:
            params["forecast_hours"] = forecast_hours
        r = session.get(api, params=params, timeout=120)
        r.raise_for_status()
        data = r.json()
        out.extend(data if isinstance(data, list) else [data])
    return out


def wind_variables(levels=WIND_LEVELS) -> list[str]:
    v = []
    for lev in levels:
        v += [f"wind_speed_{lev}", f"wind_direction_{lev}"]
    return v


def wind_grid(session, south=30.0, north=72.0, west=-30.0, east=45.0, step=2.0, model="ecmwf_ifs025"):
    """Returns dict with times, lats, lons, levels and u/v arrays shaped [level, time, lat, lon] (m/s)."""
    lats, lons = grid_points(south, north, west, east, step)
    LA, LO = np.meshgrid(lats, lons, indexing="ij")
    pts = fetch_points(session, LA.ravel(), LO.ravel(), wind_variables(), model)
    if len(pts) != LA.size:
        raise ValueError(f"expected {LA.size} locations, got {len(pts)}")
    times = pts[0]["hourly"]["time"]
    nl, nt = len(WIND_LEVELS), len(times)
    u = np.full((nl, nt, LA.size), np.nan, np.float32)
    v = np.full_like(u, np.nan)
    for k, p in enumerate(pts):
        h = p["hourly"]
        for li, lev in enumerate(WIND_LEVELS):
            sp = np.array(h.get(f"wind_speed_{lev}", [None] * nt), dtype=np.float64)
            dr = np.radians(np.array(h.get(f"wind_direction_{lev}", [None] * nt), dtype=np.float64))
            # meteorological direction = where the wind comes FROM
            u[li, :, k] = -sp * np.sin(dr)
            v[li, :, k] = -sp * np.cos(dr)
    shape = (nl, nt, len(lats), len(lons))
    return {"times": [t + "Z" if not t.endswith("Z") else t for t in times], "lats": lats.tolist(),
            "lons": lons.tolist(), "levels": WIND_LEVELS, "model": model,
            "u": u.reshape(shape), "v": v.reshape(shape),
            "fetched": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")}


HISTORICAL_API = "https://historical-forecast-api.open-meteo.com/v1/forecast"


def temperature_profiles(session, south, north, west, east, when: datetime, step=2.0, model="ecmwf_ifs025"):
    """Temperature (K) and geopotential height (m) at pressure levels on a coarse grid around `when`.
    Recent times use the forecast API, older ones the historical-forecast archive (from 2022)."""
    lats, lons = grid_points(south, north, west, east, step)
    LA, LO = np.meshgrid(lats, lons, indexing="ij")
    hourly = [f"temperature_{p}hPa" for p in PROFILE_LEVELS] + [f"geopotential_height_{p}hPa" for p in PROFILE_LEVELS] \
        + ["temperature_2m"]
    hour = when.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)
    window = {"start_hour": hour.strftime("%Y-%m-%dT%H:%M"),
              "end_hour": (hour + timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M")}
    old = datetime.now(timezone.utc) - hour > timedelta(days=60)
    pts = fetch_points(session, LA.ravel(), LO.ravel(), hourly, model, past_hours=None, forecast_hours=None,
                       extra=window, api=HISTORICAL_API if old else API)
    times = pts[0]["hourly"]["time"]
    nt, npl = len(times), len(PROFILE_LEVELS)
    T = np.full((nt, npl, LA.size), np.nan, np.float32)
    Z = np.full_like(T, np.nan)
    T2 = np.full((nt, LA.size), np.nan, np.float32)
    for k, p in enumerate(pts):
        h = p["hourly"]
        for j, lev in enumerate(PROFILE_LEVELS):
            T[:, j, k] = np.array(h.get(f"temperature_{lev}hPa", [None] * nt), dtype=np.float64) + 273.15
            Z[:, j, k] = np.array(h.get(f"geopotential_height_{lev}hPa", [None] * nt), dtype=np.float64)
        T2[:, k] = np.array(h.get("temperature_2m", [None] * nt), dtype=np.float64) + 273.15
    # drop pressure levels the model/archive does not provide everywhere (e.g. 150 hPa in older runs)
    keep = np.isfinite(T).all(axis=(0, 2)) & np.isfinite(Z).all(axis=(0, 2))
    if keep.sum() < 4:
        raise ValueError("too few complete pressure levels in the temperature profiles")
    T, Z = T[:, keep], Z[:, keep]
    npl = int(keep.sum())
    return {"times": times, "lats": lats, "lons": lons, "levels": [p for p, k in zip(PROFILE_LEVELS, keep) if k],
            "T": T.reshape(nt, npl, len(lats), len(lons)), "Z": Z.reshape(nt, npl, len(lats), len(lons)),
            "T2m": T2.reshape(nt, len(lats), len(lons))}
