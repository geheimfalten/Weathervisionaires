"""Background ingest loop: polls all sources, processes new data, prunes the cache."""
from __future__ import annotations

import io
import json
import logging
import threading
import time
import traceback
from datetime import datetime, timedelta, timezone

import numpy as np

from . import pipeline
from .config import Settings
from .decode import konrad3d, odim
from .process import cloudbase
from .process import lightning as lightning_proc
from .process import zones as zones_proc
from .process.dem import DemCache
from .process import radar as radar_proc
from .sources import dwd, openmeteo
from .sources.eumetview import EumetView
from .sources.icon import IconEU
from .store import Store, fid_of, time_of

log = logging.getLogger(__name__)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Poller:
    def __init__(self, settings: Settings, store: Store, session):
        self.s = settings
        self.store = store
        self.http = session
        self.ev = EumetView(session)
        self.dem = DemCache(settings.data_dir, session)
        self.icon = IconEU(session, settings.data_dir, zones_proc.GRID)
        self.warnings: list[dict] = []
        self.status: dict[str, dict] = {}
        self._stop = threading.Event()
        self._wakes: dict[str, threading.Event] = {}
        self._threads: list[threading.Thread] = []
        self._rv_done: set[str] = set()

    # --- lifecycle -------------------------------------------------------------------------
    def tasks(self) -> dict:
        """name -> (function, interval seconds). Each runs in its own thread so a slow source never
        blocks the others."""
        p = self.s.poll_seconds
        t = {"clouds": (self.task_clouds, p), "imagery": (self.task_imagery, max(p // 2, 30))}
        if self.s.radar_enabled:
            t["radar"] = (self.task_radar, p)
        if self.s.cells_enabled:
            t["cells"] = (self.task_cells, max(p, 150))
        if self.s.lightning_enabled:
            t["lightning"] = (self.task_lightning, max(p, 150))
        if self.s.wind_enabled:
            t["wind"] = (self.task_wind, 1800)
        if self.s.zones_enabled:
            t["zones"] = (self.task_zones, 300)
            t["warnings"] = (self.task_warnings, 300)
        t["prune"] = (self.task_prune, 900)
        return t

    def start(self) -> None:
        for name, (fn, interval) in self.tasks().items():
            ev = threading.Event()
            self._wakes[name] = ev
            th = threading.Thread(target=self._loop, args=(name, fn, interval, ev), name=f"wv-{name}", daemon=True)
            th.start()
            self._threads.append(th)

    def stop(self) -> None:
        self._stop.set()
        for ev in self._wakes.values():
            ev.set()
        for th in self._threads:
            th.join(timeout=5)

    def wake(self, name: str | None = None) -> None:
        name = name or threading.current_thread().name.removeprefix("wv-")
        if name in self._wakes:
            self._wakes[name].set()

    def _loop(self, name, fn, interval, ev) -> None:
        while not self._stop.is_set():
            self.run_task(name, fn)
            ev.wait(interval)
            ev.clear()

    def run_task(self, name, fn) -> None:
        t0 = time.time()
        try:
            info = fn() or {}
            self.status[name] = {"ok": True, "at": utcnow().isoformat(timespec="seconds"),
                                 "seconds": round(time.time() - t0, 2), **info}
        except Exception as e:  # keep the loop alive whatever one source does
            log.warning("task %s failed: %s", name, e)
            self.status[name] = {"ok": False, "at": utcnow().isoformat(timespec="seconds"),
                                 "error": f"{type(e).__name__}: {e}", "trace": traceback.format_exc(limit=3)}

    def cycle(self) -> None:
        """Run every task once, one after another (used by tests)."""
        for name, (fn, _interval) in self.tasks().items():
            self.run_task(name, fn)

    # --- tasks -----------------------------------------------------------------------------

    def task_clouds(self) -> dict:
        html = self.http.get(dwd.CTH_DIR, timeout=60).text
        done = 0
        for product in self.s.cloud_products:
            refs = dwd.cth_files(html, product)
            since = utcnow() - timedelta(hours=self.s.backfill_hours)
            todo = [r for r in refs if r.time >= since and not self._current(product, fid_of(r.time))]
            sat_lon = dwd.CTH_PRODUCTS[product][1]
            for ref in sorted(todo, key=lambda r: r.time, reverse=True)[: self.s.frames_per_cycle]:
                raw = self.http.get(ref.url, timeout=120).content
                try:
                    pipeline.process_cloud_file(self.store, product, raw, ref.url, sat_lon=sat_lon,
                                                ground_fn=self.dem.for_grid, precip_fn=self.radar_for)
                    done += 1
                except ValueError as e:  # DecodeError: partial upload, retried next cycle
                    log.info("skip %s: %s", ref.name, e)
            if len(todo) > self.s.frames_per_cycle:
                self.wake()  # more backlog: run again soon
        return {"processed": done}

    def _current(self, product: str, fid: str) -> bool:
        """Frame exists and was made with the current cloud model (older ones are reprocessed)."""
        m = self.store.meta(product, fid)
        return bool(m) and m.get("base_model") == cloudbase.MODEL

    def radar_for(self, grid, when: datetime):
        """Radar analysis within 6 min of `when`, resampled onto `grid` (None if there is none yet)."""
        best = None
        for fid in self.store.frames("radar"):
            m = self.store.meta("radar", fid) or {}
            if m.get("forecast"):
                continue
            d = abs((time_of(fid) - when).total_seconds())
            if d <= 360 and (best is None or d < best[0]):
                best = (d, fid)
        if not best:
            return None
        return radar_proc.on_grid(self.store.asset_path("radar", best[1], "value.png").read_bytes(), grid)

    def task_imagery(self) -> dict:
        done = 0
        cutoff = utcnow() - timedelta(hours=self.s.imagery_max_age_hours)
        for product in self.s.cloud_products:
            for fid in reversed(self.store.frames(product)):
                t = time_of(fid)
                if t < cutoff:
                    break
                meta = self.store.meta(product, fid) or {}
                missing = [L for L in self.s.imagery_layers if f"img_{pipeline.layer_asset(L)}" not in meta.get("assets", [])]
                if not missing:
                    continue
                arrays = None
                grid = pipeline.Grid.from_json(meta["grid"])
                for layer in missing:
                    if not self.ev.available(layer, t):
                        continue
                    data = self.ev.get_map(layer, t, grid, fmt="image/jpeg", transparent=False)
                    arrays = arrays or pipeline.load_arrays(self.store, product, fid)
                    pipeline.add_imagery(self.store, product, fid, layer, data, arrays)
                    done += 1
                if done >= 3:
                    self.wake()
                    return {"fetched": done}
        return {"fetched": done}

    def task_radar(self) -> dict:
        html = self.http.get(dwd.RADAR_RV_DIR, timeout=60).text
        refs = dwd.rv_files(html)
        if not refs:
            return {"processed": 0}
        since = utcnow() - timedelta(hours=1)
        todo = [r for r in refs if r.time >= since and r.name not in self._rv_done
                and not self.store.has("radar", fid_of(r.time))]
        latest = refs[-1]
        todo = sorted(set(todo) | ({latest} if latest.name not in self._rv_done else set()), key=lambda r: r.time)
        done = 0
        for ref in todo[-6:]:
            fields = odim.read_rv_tar(self.http.get(ref.url, timeout=120).content)
            is_latest = ref == latest
            for fld in fields:
                if fld.lead_min and not is_latest:
                    continue
                fid = fid_of(fld.valid_time)
                existing = self.store.meta("radar", fid)
                if fld.lead_min and existing and not existing.get("forecast"):
                    continue  # never replace an analysis with a nowcast
                rate = radar_proc.regrid(fld)
                self.store.put_asset("radar", fid, "drape.png", radar_proc.drape_png(rate))
                self.store.put_asset("radar", fid, "value.png", radar_proc.value_png(rate))
                self.store.put_meta("radar", fid, {
                    "product": "radar", "fid": fid, "time": pipeline.iso(fld.valid_time),
                    "forecast": bool(fld.lead_min), "lead_min": fld.lead_min, "issued": pipeline.iso(ref.time),
                    "grid": radar_proc.RADAR_GRID.to_json(), "assets": ["drape", "value"],
                    "encoding": {"value": {"var": "rate", "unit": "mm/h", "formula": "2^(v/38)-1"}},
                    "max_mmh": round(float(np.nanmax(rate)) if np.isfinite(rate).any() else 0.0, 1),
                    "provenance": {"url": ref.url, "provider": "DWD Open Data", "product": "RV composite"},
                })
            # drop nowcast frames older than the newest analysis
            if is_latest:
                for fid in self.store.frames("radar"):
                    m = self.store.meta("radar", fid) or {}
                    if m.get("forecast") and m.get("issued") != pipeline.iso(ref.time) and time_of(fid) <= latest.time:
                        self.store.update_meta("radar", fid, stale=True)
            self._rv_done.add(ref.name)
            done += 1
        return {"processed": done}

    def task_cells(self) -> dict:
        html = self.http.get(dwd.KONRAD_DIR, timeout=60).text
        since = utcnow() - timedelta(hours=min(self.s.backfill_hours, 3))
        refs = [r for r in dwd.konrad_files(html) if r.time >= since and not self.store.has("cells", fid_of(r.time))]
        done = 0
        for ref in refs[-24:]:
            data = konrad3d.parse(self.http.get(ref.url, timeout=60).content)
            fid = fid_of(ref.time)
            self.store.put_asset("cells", fid, "cells.json", json.dumps(data).encode())
            self.store.put_meta("cells", fid, {"product": "cells", "fid": fid, "time": pipeline.iso(ref.time),
                                               "count": len(data["cells"]), "assets": ["cells"],
                                               "provenance": {"url": ref.url, "provider": "DWD KONRAD3D"}})
            done += 1
        return {"processed": done}

    def task_lightning(self) -> dict:
        layer = "mtg_fd:li_afa"
        ext = self.ev.time_extent(layer)
        if not ext:
            return {"processed": 0}
        start, end, period = ext
        done = 0
        t = end
        oldest = utcnow() - timedelta(hours=1)
        while t >= oldest and done < 12:
            fid = fid_of(t)
            if not self.store.has("lightning", fid):
                png = self.ev.get_map(layer, t, lightning_proc.LIGHTNING_GRID)
                pts = lightning_proc.flashes_from_png(png)
                self.store.put_asset("lightning", fid, "flashes.json", json.dumps(pts).encode())
                self.store.put_meta("lightning", fid, {
                    "product": "lightning", "fid": fid, "time": pipeline.iso(t), "count": len(pts),
                    "assets": ["flashes"], "accumulation_min": int(period.total_seconds() // 60),
                    "provenance": {"provider": "EUMETSAT EUMETView", "layer": layer}})
                done += 1
            t -= period
        return {"processed": done}

    def task_wind(self) -> dict:
        frames = self.store.frames("wind")
        fresh = frames and (utcnow() - time_of(frames[-1])) < timedelta(hours=self.s.wind_refresh_hours)
        if fresh:
            return {"skipped": "fresh"}
        w = openmeteo.wind_grid(self.http, step=self.s.wind_grid_step, model=self.s.wind_model)
        fid = fid_of(utcnow())
        buf = io.BytesIO()
        np.savez_compressed(buf, u=w["u"].astype(np.float16), v=w["v"].astype(np.float16))
        self.store.put_asset("wind", fid, "wind.npz", buf.getvalue())
        self.store.put_meta("wind", fid, {
            "product": "wind", "fid": fid, "time": w["fetched"], "model": w["model"], "times": w["times"],
            "lats": w["lats"], "lons": w["lons"], "levels": w["levels"],
            "level_height_m": openmeteo.NOMINAL_HEIGHT_M, "assets": ["wind"], "pinned": True,
            "provenance": {"provider": "Open-Meteo.com", "model": w["model"], "licence": "CC BY 4.0"}})
        for old in frames[:-1]:  # keep the latest two runs
            self.store.update_meta("wind", old, pinned=False)
        return {"times": len(w["times"])}

    def task_zones(self) -> dict:
        """Hourly temperature and event zones, 6 h back to 3 h ahead, hours nearest to now first."""
        now = utcnow().replace(minute=0, second=0, microsecond=0)
        runs = self.icon.runs()
        done = 0
        for off in (0, 1, -1, -2, 2, -3, -4, 3, -5, -6):
            t = now + timedelta(hours=off)
            fid = fid_of(t)
            have = (self.store.meta("zones", fid) or {}).get("run", "")
            # gusts are a maximum over the hour before, so a run's step 0 has none: use step >= 1
            for run in [r for r in reversed(runs) if r < t and t - r <= timedelta(hours=48)][:3]:
                if pipeline.iso(run) <= have or (have and off < 0):
                    break
                f = self.icon.fields(run, int((t - run).total_seconds() // 3600))
                if f is None:
                    continue            # run still being uploaded: use the one before
                self.save_zones(t, run, f)
                done += 1
                break
            if self._stop.is_set():
                break
        return {"processed": done}

    def save_zones(self, t: datetime, run: datetime, f: dict) -> None:
        fid, temp = fid_of(t), f["T_2M"] - 273.15
        valid = np.isfinite(temp)
        cls = zones_proc.classify(f["WW"], f["VMAX_10M"], f["H_SNOW"])
        cls[~valid] = 0
        self.store.put_asset("zones", fid, "color.png", zones_proc.color_png(temp, cls, valid))
        self.store.put_asset("zones", fid, "cloud.png", zones_proc.cloud_png(cls))
        self.store.put_asset("zones", fid, "value.png", zones_proc.value_png(temp, cls, f["VMAX_10M"], valid))
        self.store.put_meta("zones", fid, {
            "product": "zones", "fid": fid, "time": pipeline.iso(t), "run": pipeline.iso(run),
            "grid": zones_proc.GRID.to_json(), "assets": ["color", "cloud", "value"], "classes": zones_proc.CLASS_NAMES,
            "provenance": {"provider": "DWD Open Data", "model": "ICON-EU"}})

    def task_warnings(self) -> dict:
        r = self.http.get("https://maps.dwd.de/geoserver/dwd/ows", timeout=90, params={
            "service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeName": "dwd:Warnungen_Gemeinden_vereinigt",
            "outputFormat": "application/json", "propertyName": "EVENT,SEVERITY,HEADLINE,ONSET,EXPIRES,EC_AREA_COLOR"})
        r.raise_for_status()
        self.warnings = zones_proc.cluster_warnings(r.json().get("features", []))
        return {"markers": len(self.warnings)}

    def task_prune(self) -> dict:
        return {"removed": self.store.prune(self.s.retention_hours)}
