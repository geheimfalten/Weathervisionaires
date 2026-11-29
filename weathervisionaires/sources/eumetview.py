"""EUMETSAT EUMETView WMS: time extents per layer and pixel-aligned GetMap requests."""
from __future__ import annotations

import io
import re
import time
from datetime import datetime, timedelta, timezone

from PIL import Image

from ..grid import Grid

WMS = "https://view.eumetsat.int/geoserver/wms"
WCS = "https://view.eumetsat.int/geoserver/ows"

_DIM = re.compile(r'<Dimension name="time"[^>]*>([^<]+)</Dimension>')
_PERIOD = re.compile(r"PT(?:(\d+)H)?(?:(\d+)M)?")


def _iso(s: str) -> datetime:
    return datetime.fromisoformat(s.replace("Z", "+00:00")).astimezone(timezone.utc)


def parse_time_extent(xml: str) -> tuple[datetime, datetime, timedelta] | None:
    m = _DIM.search(xml)
    if not m:
        return None
    last = m.group(1).strip().split(",")[-1]
    parts = last.split("/")
    if len(parts) != 3:
        t = _iso(parts[0])
        return t, t, timedelta(minutes=10)
    p = _PERIOD.match(parts[2])
    period = timedelta(hours=int(p.group(1) or 0), minutes=int(p.group(2) or 0)) if p else timedelta(minutes=10)
    return _iso(parts[0]), _iso(parts[1]), period


class EumetView:
    def __init__(self, session, cache_seconds: float = 120):
        self.s = session
        self.cache_seconds = cache_seconds
        self._ext: dict[str, tuple[float, tuple]] = {}

    def time_extent(self, layer: str):
        hit = self._ext.get(layer)
        if hit and time.time() - hit[0] < self.cache_seconds:
            return hit[1]
        ws, name = layer.split(":", 1)
        url = f"https://view.eumetsat.int/geoserver/{ws}/{name}/ows"
        r = self.s.get(url, params={"service": "WMS", "version": "1.3.0", "request": "GetCapabilities"}, timeout=60)
        r.raise_for_status()
        ext = parse_time_extent(r.text)
        self._ext[layer] = (time.time(), ext)
        return ext

    def available(self, layer: str, t: datetime) -> bool:
        ext = self.time_extent(layer)
        return bool(ext) and ext[0] <= t <= ext[1]

    def latest(self, layer: str) -> datetime | None:
        ext = self.time_extent(layer)
        return ext[1] if ext else None

    def get_map(self, layer: str, t: datetime | None, grid: Grid, style: str = "", fmt: str = "image/png",
                transparent: bool = True) -> bytes:
        """JPEG renders ~10x faster than PNG on EUMETView; use it for opaque RGB products."""
        params = {
            "service": "WMS", "version": "1.3.0", "request": "GetMap", "layers": layer, "styles": style,
            "crs": "EPSG:4326", "bbox": grid.wms_bbox_130(), "width": grid.nx, "height": grid.ny,
            "format": fmt, "transparent": "true" if transparent else "false",
        }
        if t is not None:
            params["time"] = t.strftime("%Y-%m-%dT%H:%M:%SZ")
        r = self.s.get(WMS, params=params, timeout=120)
        r.raise_for_status()
        if not r.headers.get("content-type", "").startswith("image/"):
            raise ValueError(f"WMS returned {r.headers.get('content-type')}: {r.text[:200]}")
        img = Image.open(io.BytesIO(r.content))
        if img.size != (grid.nx, grid.ny):
            raise ValueError(f"unexpected image size {img.size}")
        return r.content

    def get_coverage_tiff(self, coverage: str, t: datetime, grid: Grid) -> bytes:
        params = [
            ("service", "WCS"), ("version", "2.0.1"), ("request", "GetCoverage"), ("coverageId", coverage),
            ("format", "image/tiff"),
            ("subset", f"Lat({grid.south},{grid.north})"), ("subset", f"Long({grid.west},{grid.east})"),
            ("subset", f'time("{t.strftime("%Y-%m-%dT%H:%M:%SZ")}")'),
        ]
        r = self.s.get(WCS, params=params, timeout=120)
        r.raise_for_status()
        return r.content
