"""Disk cache with write-once assets and an in-memory catalog.

Layout under data/:
  raw/<source>/<file>                         downloaded originals (pruned)
  frames/<product>/<fid>/meta.json            per-frame metadata (written last = frame complete)
  frames/<product>/<fid>/<asset>.png|npz|json assets
Frame ids look like 20261129T1150Z (no colons, safe on Windows).
"""
from __future__ import annotations

import json
import os
import shutil
import threading
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path


def fid_of(t: datetime) -> str:
    return t.astimezone(timezone.utc).strftime("%Y%m%dT%H%MZ")


def time_of(fid: str) -> datetime:
    return datetime.strptime(fid, "%Y%m%dT%H%MZ").replace(tzinfo=timezone.utc)


def write_atomic(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_bytes(data)
    for attempt in range(5):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:  # target open by a reader on Windows
            time.sleep(0.2 * (attempt + 1))
    tmp.unlink(missing_ok=True)
    raise PermissionError(f"could not replace {path}")


class Store:
    def __init__(self, root: Path):
        self.root = Path(root)
        self.lock = threading.RLock()
        self._meta: dict[str, dict[str, dict]] = {}
        self.scan()

    # --- paths -----------------------------------------------------------------------------
    def frame_dir(self, product: str, fid: str) -> Path:
        return self.root / "frames" / product / fid

    def asset_path(self, product: str, fid: str, asset: str) -> Path:
        return self.frame_dir(product, fid) / asset

    def raw_path(self, source: str, name: str) -> Path:
        return self.root / "raw" / source / name

    # --- catalog ---------------------------------------------------------------------------
    def scan(self) -> None:
        meta: dict[str, dict[str, dict]] = {}
        base = self.root / "frames"
        if base.exists():
            for pdir in base.iterdir():
                if not pdir.is_dir():
                    continue
                for fdir in pdir.iterdir():
                    m = fdir / "meta.json"
                    if m.exists():
                        try:
                            meta.setdefault(pdir.name, {})[fdir.name] = json.loads(m.read_text("utf-8"))
                        except (OSError, json.JSONDecodeError):
                            pass
        with self.lock:
            self._meta = meta

    def has(self, product: str, fid: str) -> bool:
        with self.lock:
            return fid in self._meta.get(product, {})

    def meta(self, product: str, fid: str) -> dict | None:
        with self.lock:
            return self._meta.get(product, {}).get(fid)

    def frames(self, product: str) -> list[str]:
        with self.lock:
            return sorted(self._meta.get(product, {}))

    def products(self) -> list[str]:
        with self.lock:
            return sorted(self._meta)

    def put_asset(self, product: str, fid: str, asset: str, data: bytes) -> None:
        write_atomic(self.asset_path(product, fid, asset), data)

    def put_meta(self, product: str, fid: str, meta: dict) -> None:
        write_atomic(self.asset_path(product, fid, "meta.json"), json.dumps(meta, indent=1).encode("utf-8"))
        with self.lock:
            self._meta.setdefault(product, {})[fid] = meta

    def update_meta(self, product: str, fid: str, **changes) -> dict:
        with self.lock:
            m = dict(self.meta(product, fid) or {})
            for k, v in changes.items():
                if isinstance(v, dict) and isinstance(m.get(k), dict):
                    m[k] = {**m[k], **v}
                else:
                    m[k] = v
            self.put_meta(product, fid, m)
            return m

    def catalog(self) -> dict:
        with self.lock:
            out = {}
            for product, frames in self._meta.items():
                out[product] = [
                    {"fid": fid, "time": m.get("observation_time") or m.get("time"), "nominal": m.get("nominal_time"),
                     "assets": m.get("assets", [])}
                    for fid, m in sorted(frames.items())
                ]
            return out

    # --- pruning ---------------------------------------------------------------------------
    def prune(self, retention_hours: float, now: datetime | None = None, keep_future: bool = True) -> int:
        now = now or datetime.now(timezone.utc)
        cutoff = now - timedelta(hours=retention_hours)
        removed = 0
        with self.lock:
            items = [(p, f) for p, fr in self._meta.items() for f in fr]
        for product, fid in items:
            m = self.meta(product, fid) or {}
            if m.get("pinned"):
                continue
            try:
                t = time_of(fid)
            except ValueError:
                continue
            if t < cutoff:
                try:
                    shutil.rmtree(self.frame_dir(product, fid))
                except PermissionError:
                    continue  # still being served; retry next cycle
                except FileNotFoundError:
                    pass
                with self.lock:
                    self._meta.get(product, {}).pop(fid, None)
                removed += 1
        raw = self.root / "raw"
        if raw.exists():
            for f in raw.rglob("*"):
                if f.is_file() and datetime.fromtimestamp(f.stat().st_mtime, timezone.utc) < cutoff:
                    try:
                        f.unlink()
                    except OSError:
                        pass
        return removed
