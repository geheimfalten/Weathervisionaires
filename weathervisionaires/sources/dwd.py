"""DWD Open Data (opendata.dwd.de): directory listings and file references."""
from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import datetime, timezone

BASE = "https://opendata.dwd.de/weather"
CTH_DIR = f"{BASE}/satellite/clouds/CTH/"
RADAR_RV_DIR = f"{BASE}/radar/composite/rv/"
KONRAD_DIR = f"{BASE}/radar/konrad3d/"

_LINK = re.compile(r'<a href="([^"?/][^"]*)">[^<]*</a>\s+(\d{2}-\w{3}-\d{4} \d{2}:\d{2}(?::\d{2})?)\s+(\d+|-)')

# product key -> (regex on the file name, satellite longitude, cadence in minutes)
CTH_PRODUCTS = {
    "mtg": (re.compile(r"^CTHin(\d{12})nEU\.nc\.bz2$"), 0.0, 10),
    "msg": (re.compile(r"^CTHin(\d{12})\.nc\.bz2$"), 0.0, 15),
}


@dataclass(frozen=True)
class FileRef:
    name: str
    url: str
    size: int
    time: datetime  # nominal time parsed from the name


def parse_listing(html: str) -> list[tuple[str, int]]:
    out = []
    for name, _mtime, size in _LINK.findall(html):
        out.append((name, int(size) if size.isdigit() else -1))
    return out


def _t(stamp: str) -> datetime:
    fmt = "%Y%m%d%H%M" if len(stamp) == 12 else "%Y%m%d%H%M%S"
    return datetime.strptime(stamp, fmt).replace(tzinfo=timezone.utc)


def cth_files(html: str, product: str) -> list[FileRef]:
    rx = CTH_PRODUCTS[product][0]
    refs = []
    for name, size in parse_listing(html):
        m = rx.match(name)
        if m:
            refs.append(FileRef(name, CTH_DIR + name, size, _t(m.group(1))))
    return sorted(refs, key=lambda r: r.time)


def rv_files(html: str) -> list[FileRef]:
    rx = re.compile(r"^composite_rv_(\d{8})_(\d{4})\.tar$")
    refs = []
    for name, size in parse_listing(html):
        m = rx.match(name)
        if m:
            refs.append(FileRef(name, RADAR_RV_DIR + name, size, _t(m.group(1) + m.group(2))))
    return sorted(refs, key=lambda r: r.time)


def konrad_files(html: str) -> list[FileRef]:
    rx = re.compile(r"^KONRAD3D_(\d{8})T(\d{6})\.xml$")
    refs = []
    for name, size in parse_listing(html):
        m = rx.match(name)
        if m:
            refs.append(FileRef(name, KONRAD_DIR + name, size, _t(m.group(1) + m.group(2))))
    return sorted(refs, key=lambda r: r.time)
