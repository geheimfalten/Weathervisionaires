"""Raw L1C job queue: search -> download Europe chunks -> satpy -> own cloud-top heights -> cloud frame."""
from __future__ import annotations

import logging
import queue
import shutil
import threading
import time
import uuid
from datetime import datetime, timedelta, timezone

import numpy as np

from .. import pipeline
from ..config import Settings
from ..grid import EUROPE_WIDE, Grid
from ..process import cloudbase, parallax, qc
from ..sources import openmeteo
from ..store import Store, fid_of, time_of
from . import cth_retrieval, l1c

log = logging.getLogger(__name__)
PRODUCT = "l1c"


class RawPipeline:
    def __init__(self, settings: Settings, store: Store, session, client_factory=None):
        self.s = settings
        self.store = store
        self.http = session
        self.client_factory = client_factory or (lambda: l1c.DataStoreClient(settings.eumetsat_key, settings.eumetsat_secret))
        self._jobs: list[dict] = []
        self._q: queue.Queue = queue.Queue()
        self._stop = threading.Event()
        self._threads: list[threading.Thread] = []

    # --- queue -------------------------------------------------------------------------------
    def jobs(self) -> list[dict]:
        return [dict(j) for j in self._jobs[-20:]]

    def submit(self, when: datetime | None) -> dict:
        job = {"id": uuid.uuid4().hex[:8], "requested": when.strftime("%Y-%m-%dT%H:%MZ") if when else "latest",
               "state": "queued", "created": datetime.now(timezone.utc).isoformat(timespec="seconds")}
        self._jobs.append(job)
        self._q.put((job, when))
        return dict(job)

    def start(self) -> None:
        t = threading.Thread(target=self._worker, name="wv-raw", daemon=True)
        t.start()
        self._threads.append(t)
        if self.s.raw_interval_minutes > 0:
            s = threading.Thread(target=self._scheduler, name="wv-raw-sched", daemon=True)
            s.start()
            self._threads.append(s)

    def stop(self) -> None:
        self._stop.set()
        self._q.put((None, None))

    def _scheduler(self) -> None:
        while not self._stop.wait(5):
            if not any(j["state"] not in ("done", "failed") for j in self._jobs):
                self.submit(None)
            self._stop.wait(self.s.raw_interval_minutes * 60)

    def _worker(self) -> None:
        while not self._stop.is_set():
            job, when = self._q.get()
            if job is None:
                return
            t0 = time.time()
            try:
                self.run(job, when)
                job["state"] = "done"
            except Exception as e:
                log.exception("raw job failed")
                job["state"] = "failed"
                job["error"] = f"{type(e).__name__}: {e}"
            job["seconds"] = round(time.time() - t0, 1)

    # --- the job -----------------------------------------------------------------------------
    def run(self, job: dict, when: datetime | None) -> str:
        grid = EUROPE_WIDE
        job["state"] = "searching"
        try:
            client = self.client_factory()
        except ImportError as e:
            raise RuntimeError(f"missing optional packages, run: pip install -r requirements-raw.txt ({e})") from e
        product = client.find_product(when)
        slot = product.sensing_start.replace(tzinfo=timezone.utc)
        job["slot"] = slot.strftime("%Y-%m-%dT%H:%MZ")
        entries = l1c.select_entries(list(product.entries), l1c.europe_chunks(grid.south, grid.north, grid.west, grid.east))
        if not entries:
            raise LookupError("product has no chunk entries for Europe")
        job["state"] = "downloading"
        dest = self.store.raw_path("l1c", fid_of(slot))
        files = client.download(product, entries, dest, progress=lambda i, n: job.update(progress=f"{i}/{n}"))
        job["state"] = "processing"
        from .composites import process_chunks, solar_elevation
        res = process_chunks(files, grid)
        fid = self.build_frame(grid, slot, res, solar_elevation)
        if self.s.raw_keep_slots <= 0:
            shutil.rmtree(dest, ignore_errors=True)
        job["fid"] = fid
        return fid

    def build_frame(self, grid: Grid, slot: datetime, res: dict, solar_elevation) -> str:
        lat, lon = grid.mesh()
        prof = openmeteo.temperature_profiles(self.http, grid.south, grid.north, grid.west, grid.east, slot, step=2.5)
        times = [datetime.fromisoformat(t).replace(tzinfo=timezone.utc) for t in prof["times"]]
        ti = int(np.argmin([abs((t - slot).total_seconds()) for t in times]))
        T = cth_retrieval.regrid_profiles(prof["T"][ti], prof["lats"], prof["lons"], lat, lon)
        Z = cth_retrieval.regrid_profiles(prof["Z"][ti], prof["lats"], prof["lons"], lat, lon)
        T2 = cth_retrieval.regrid_profiles(prof["T2m"][ti], prof["lats"], prof["lons"], lat, lon)
        bt = res["bt105"]
        day = solar_elevation(lat, lon, slot) > 5
        cloudy = cth_retrieval.cloud_mask(bt, T2, res.get("vis06"), day)
        h = cth_retrieval.cth_from_bt(bt, T, Z)
        top = np.where(cloudy, np.nan_to_num(h), 0).astype(np.float32)
        valid = np.isfinite(bt)
        extra = {}
        # merge with DWD's product where it exists (same slot within 10 min) and report agreement
        top, cloudy, extra = self._merge_dwd(grid, slot, top, cloudy, h, extra)
        top, cloudy, q = qc.clean(top, cloudy, valid)
        base = cloudbase.estimate_base(top, cloudy)
        top_p, cloudy_p, src, pstats = parallax.apply(top, cloudy, grid, 0.0)
        base_p = cloudbase.estimate_base(top_p, cloudy_p)
        fid = pipeline.save_cloud_frame(
            self.store, PRODUCT, grid, slot, slot + timedelta(minutes=8), top, base, cloudy, top_p, base_p, cloudy_p,
            src, q, pstats, provenance={"provider": "EUMETSAT Data Store", "collection": l1c.COLLECTION_FDHSI,
                                        "method": "BT10.5 vs ECMWF temperature profile (Open-Meteo)"},
            extra={"merge": extra, "pinned": True})
        arrays = pipeline.load_arrays(self.store, PRODUCT, fid)
        for name, jpg in res["images"].items():
            pipeline.add_imagery(self.store, PRODUCT, fid, f"fci:{name}", jpg, arrays)
        return fid

    def _merge_dwd(self, grid, slot, top, cloudy, h, extra):
        frames = self.store.frames("mtg")
        near = [f for f in frames if abs((time_of(f) - slot).total_seconds()) <= 600]
        if not near:
            return top, cloudy, {"dwd": None}
        fid = min(near, key=lambda f: abs((time_of(f) - slot).total_seconds()))
        meta = self.store.meta("mtg", fid)
        dg = Grid.from_json(meta["grid"])
        arr = pipeline.load_arrays(self.store, "mtg", fid)
        lat, lon = dg.mesh()
        rows = np.floor((grid.north - lat) / grid.dlat).astype(int)
        cols = np.floor((lon - grid.west) / grid.dlon).astype(int)
        ok = (rows >= 0) & (rows < grid.ny) & (cols >= 0) & (cols < grid.nx)
        ref_top = np.zeros_like(top)
        ref_cl = np.zeros_like(cloudy)
        inside = np.zeros_like(cloudy)
        ref_top[rows[ok], cols[ok]] = arr["top"][ok]
        ref_cl[rows[ok], cols[ok]] = arr["cloudy"][ok].astype(bool)
        inside[rows[ok], cols[ok]] = True
        qcr = cth_retrieval.qc_against_reference(h, cloudy & inside, ref_top, ref_cl & inside)
        top = np.where(inside, ref_top, top)
        cloudy = np.where(inside, ref_cl, cloudy)
        return top, cloudy, {"dwd": fid, "qc_vs_dwd": qcr}
