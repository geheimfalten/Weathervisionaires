"""HTTP API used by the web frontend."""
from __future__ import annotations

import re
from collections import OrderedDict
from datetime import datetime, timezone

import numpy as np
from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse, JSONResponse, Response

from . import pipeline
from .config import VERSION
from .grid import Grid
from .process import dem as dem_proc
from .process import radar as radar_proc
from .store import time_of

_NAME = re.compile(r"^[A-Za-z0-9_\-]+$")
_ASSET = re.compile(r"^[A-Za-z0-9_\-]+\.(png|jpg|json|npz)$")


class _LRU(OrderedDict):
    def __init__(self, size: int):
        super().__init__()
        self.size = size

    def get_or(self, key, fn):
        if key in self:
            self.move_to_end(key)
            return self[key]
        val = fn()
        self[key] = val
        if len(self) > self.size:
            self.popitem(last=False)
        return val


def _nearest(frames: list[str], t: datetime, max_minutes: float | None = None) -> str | None:
    if not frames:
        return None
    best = min(frames, key=lambda f: abs((time_of(f) - t).total_seconds()))
    if max_minutes is not None and abs((time_of(best) - t).total_seconds()) > max_minutes * 60:
        return None
    return best


def _parse_time(s: str | None) -> datetime:
    if not s:
        return datetime.now(timezone.utc)
    return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)


def build_router(app_state) -> APIRouter:
    r = APIRouter(prefix="/api")
    arrays_cache = _LRU(6)
    wind_cache = _LRU(2)

    def store():
        return app_state.store

    @r.get("/health")
    def health():
        s = app_state.settings
        return {"ok": True, "version": VERSION, "now": datetime.now(timezone.utc).isoformat(timespec="seconds"),
                "products": store().products(), "tasks": app_state.poller.status if app_state.poller else {},
                "raw": {"enabled": s.raw_enabled, "jobs": app_state.raw.jobs() if app_state.raw else []},
                "settings": {"retention_hours": s.retention_hours, "poll_seconds": s.poll_seconds,
                             "cloud_products": s.cloud_products, "imagery_layers": s.imagery_layers,
                             "wind_model": s.wind_model}}

    @r.get("/catalog")
    def catalog():
        cat = store().catalog()
        for p, frames in cat.items():
            for f in frames:
                m = store().meta(p, f["fid"]) or {}
                for k in ("forecast", "stale", "count", "max_mmh", "lead_min"):
                    if k in m:
                        f[k] = m[k]
                if "stats" in m:
                    f["top_max"] = m["stats"].get("top_max")
        wind = store().frames("wind")
        out = {"now": datetime.now(timezone.utc).isoformat(timespec="seconds"), "products": cat}
        if wind:
            m = store().meta("wind", wind[-1])
            out["wind"] = {k: m[k] for k in ("fid", "model", "times", "levels", "level_height_m", "lats", "lons")}
        return out

    @r.get("/frames/{product}/{fid}")
    def frame_meta(product: str, fid: str):
        m = store().meta(product, fid)
        if not m:
            raise HTTPException(404, "unknown frame")
        return m

    @r.get("/frames/{product}/{fid}/{asset}")
    def frame_asset(product: str, fid: str, asset: str):
        if not (_NAME.match(product) and _NAME.match(fid) and _ASSET.match(asset)):
            raise HTTPException(400, "bad name")
        m = store().meta(product, fid)
        path = store().asset_path(product, fid, asset)
        if not m or not path.exists():
            raise HTTPException(404, "not found")
        volatile = product == "zones" or (product == "radar" and m.get("forecast"))
        return FileResponse(path, headers={"Cache-Control": "no-cache" if volatile else "public, max-age=3600"})

    @r.get("/probe")
    def probe(lat: float, lon: float, time: str | None = None, product: str = "mtg", plx: bool = True):
        t = _parse_time(time)
        out: dict = {"lat": lat, "lon": lon}
        fid = _nearest(store().frames(product), t, 30)
        if fid:
            m = store().meta(product, fid)
            arrays = arrays_cache.get_or((product, fid), lambda: pipeline.load_arrays(store(), product, fid))
            out["clouds"] = {"fid": fid, "time": m["observation_time"],
                             **(pipeline.probe(arrays, Grid.from_json(m["grid"]), lat, lon, plx) or {})}
        rfid = _nearest(store().frames("radar"), t, 10)
        if rfid:
            ix = radar_proc.RADAR_GRID.index(lat, lon)
            if ix:
                from PIL import Image
                img = arrays_cache.get_or(("radar", rfid), lambda: np.asarray(
                    Image.open(store().asset_path("radar", rfid, "value.png"))))
                out["radar"] = {"fid": rfid, "rate_mmh": round(float(radar_proc.decode_rate(img[ix])), 2)}
        wf = store().frames("wind")
        if wf:
            m = store().meta("wind", wf[-1])
            w = wind_cache.get_or(wf[-1], lambda: dict(np.load(store().asset_path("wind", wf[-1], "wind.npz"))))
            times = [_parse_time(x) for x in m["times"]]
            ti = int(np.argmin([abs((x - t).total_seconds()) for x in times]))
            lats, lons = np.array(m["lats"]), np.array(m["lons"])
            i, j = int(np.argmin(abs(lats - lat))), int(np.argmin(abs(lons - lon)))
            levels = {}
            for li, lev in enumerate(m["levels"]):
                u, v = float(w["u"][li, ti, i, j]), float(w["v"][li, ti, i, j])
                levels[lev] = {"speed_ms": round(float(np.hypot(u, v)), 1),
                               "dir_deg": round(float((np.degrees(np.arctan2(-u, -v)) + 360) % 360))}
            out["wind"] = {"model": m["model"], "time": m["times"][ti], "levels": levels}
        return out

    @r.get("/wind/{fid}/{level}/{index}")
    def wind_field(fid: str, level: str, index: int):
        m = store().meta("wind", fid)
        if not m or level not in m["levels"]:
            raise HTTPException(404, "unknown wind field")
        w = wind_cache.get_or(fid, lambda: dict(np.load(store().asset_path("wind", fid, "wind.npz"))))
        li = m["levels"].index(level)
        index = max(0, min(index, len(m["times"]) - 1))
        u = np.nan_to_num(w["u"][li, index].astype(np.float32))
        v = np.nan_to_num(w["v"][li, index].astype(np.float32))
        return JSONResponse({"time": m["times"][index], "level": level, "lats": m["lats"], "lons": m["lons"],
                             "height_m": m["level_height_m"].get(level, 0),
                             "u": np.round(u, 1).tolist(), "v": np.round(v, 1).tolist()},
                            headers={"Cache-Control": "public, max-age=600"})

    @r.get("/ground")
    def ground():
        """Highest ground per 0.15 deg cell over Europe (int16 LE metres, north-up) for the wind lines."""
        dem = app_state.poller.dem.for_grid(dem_proc.WIDE) if app_state.poller else None
        if dem is None:
            raise HTTPException(503, "terrain heights unavailable")
        g, a = dem_proc.WIDE, dem_proc.pooled_max(dem).astype("<i2")
        return Response(a.tobytes(), media_type="application/octet-stream", headers={
            "X-Grid": f"{g.west},{g.north},{g.dlon * dem_proc.POOL},{a.shape[1]},{a.shape[0]}",
            "Cache-Control": "public, max-age=86400"})

    @r.get("/warnings")
    def warnings():
        return app_state.poller.warnings if app_state.poller else []

    @r.get("/legend/radar")
    def legend_radar():
        return radar_proc.legend()

    @r.post("/raw/process")
    async def raw_process(request: Request, time: str | None = Query(default=None)):
        if not app_state.raw:
            raise HTTPException(409, "raw pipeline disabled: add EUMETSAT_CONSUMER_KEY/SECRET to .env")
        job = app_state.raw.submit(_parse_time(time) if time else None)
        return job

    @r.get("/raw/jobs")
    def raw_jobs():
        return app_state.raw.jobs() if app_state.raw else []

    return r
