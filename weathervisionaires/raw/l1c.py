"""MTG FCI Level-1C access via the EUMETSAT Data Store (eumdac): pick only the chunks covering Europe."""
from __future__ import annotations

import math
import re
from datetime import datetime, timedelta, timezone
from pathlib import Path

COLLECTION_FDHSI = "EO:EUM:DAT:0662"   # FCI L1C normal resolution (FDHSI), 0 deg, 10-min full disc
N_BODY_CHUNKS = 40
TRAILER_CHUNK = 41
# FCI 2-km grid: 5568 lines with a step of 5.5998e-5 rad -> scan extent +-8.93 deg
HALF_SCAN_DEG = 5568 * 5.5998e-5 / 2 * 180 / math.pi
_CHUNK = re.compile(r"_(\d{4})\.nc$")
EARTH_R = 6378.137
GEO_R = 42164.16


def scan_angle_deg(lat_deg: float, lon_deg: float = 0.0, sat_lon: float = 0.0) -> float:
    """North-south scan angle of a surface point seen from the geostationary satellite."""
    lat, dlon = math.radians(lat_deg), math.radians(lon_deg - sat_lon)
    x = EARTH_R * math.cos(lat) * math.cos(dlon)
    y = EARTH_R * math.cos(lat) * math.sin(dlon)
    z = EARTH_R * math.sin(lat)
    return math.degrees(math.atan2(z, math.hypot(GEO_R - x, y)))


def chunk_of_lat(lat_deg: float, lon_deg: float = 0.0) -> int:
    """Body chunk number (1 = south, 40 = north) that contains the latitude. FCI scans south to north."""
    frac = (scan_angle_deg(lat_deg, lon_deg) + HALF_SCAN_DEG) / (2 * HALF_SCAN_DEG)
    return min(N_BODY_CHUNKS, max(1, int(frac * N_BODY_CHUNKS) + 1))


def europe_chunks(south: float = 30.0, north: float = 72.0, west: float = -30.0, east: float = 45.0, margin: int = 1) -> list[int]:
    lows = [chunk_of_lat(south, lo) for lo in (west, 0.0, east)]
    highs = [chunk_of_lat(north, lo) for lo in (west, 0.0, east)]
    lo, hi = max(1, min(lows) - margin), min(N_BODY_CHUNKS, max(highs) + margin)
    return list(range(lo, hi + 1))


def chunk_number(entry_name: str) -> int | None:
    m = _CHUNK.search(entry_name)
    return int(m.group(1)) if m else None


def select_entries(entries: list[str], chunks: list[int]) -> list[str]:
    want = set(chunks) | {TRAILER_CHUNK}
    return [e for e in entries if e.endswith(".nc") and chunk_number(e) in want]


class DataStoreClient:
    """Thin wrapper around eumdac so the rest of the code (and tests) does not depend on it."""

    def __init__(self, key: str, secret: str):
        import eumdac  # optional dependency (requirements-raw.txt)
        self._eumdac = eumdac
        self.token = eumdac.AccessToken((key, secret))
        self.store = eumdac.DataStore(self.token)

    def find_product(self, when: datetime | None):
        coll = self.store.get_collection(COLLECTION_FDHSI)
        if when is None:
            end = datetime.now(timezone.utc)
            start = end - timedelta(hours=2)
        else:
            start, end = when - timedelta(minutes=10), when + timedelta(minutes=10)
        products = list(coll.search(dtstart=start.replace(tzinfo=None), dtend=end.replace(tzinfo=None)))
        if not products:
            raise LookupError(f"no FCI L1C product between {start:%Y-%m-%d %H:%M} and {end:%H:%M} UTC")
        target = when or end
        return min(products, key=lambda p: abs((p.sensing_start.replace(tzinfo=timezone.utc) - target).total_seconds()))

    def download(self, product, entries: list[str], dest: Path, progress=None) -> list[Path]:
        dest.mkdir(parents=True, exist_ok=True)
        out = []
        for i, name in enumerate(entries):
            target = dest / Path(name).name
            if not target.exists():
                tmp = target.with_suffix(".part")
                with product.open(entry=name) as src, open(tmp, "wb") as dst:
                    while True:
                        buf = src.read(1 << 20)
                        if not buf:
                            break
                        dst.write(buf)
                tmp.replace(target)
            out.append(target)
            if progress:
                progress(i + 1, len(entries))
        return out
