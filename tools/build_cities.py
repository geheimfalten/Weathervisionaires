"""Build web/data/cities500k.json from Natural Earth populated places (public domain).

Run once (the output is committed):  python tools/build_cities.py [--min-pop 500000]
Output rows: [name_en, name_de, lat, lon, population], sorted by population (largest first).
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from urllib.request import Request, urlopen

URL = "https://cdn.jsdelivr.net/gh/nvkelso/natural-earth-vector@v5.1.2/geojson/ne_10m_populated_places.geojson"
OUT = Path(__file__).resolve().parent.parent / "web" / "data" / "cities500k.json"
BOX = {"west": -30.0, "east": 45.0, "south": 30.0, "north": 72.0}  # app's Europe domain


def select(features: list[dict], min_pop: int = 500_000, box: dict = BOX) -> list[list]:
    rows = {}
    for f in features:
        p = f.get("properties") or {}
        lon, lat = (f.get("geometry") or {}).get("coordinates", [None, None])[:2]
        pop = int(p.get("POP_MAX") or p.get("pop_max") or 0)
        if lon is None or pop < min_pop:
            continue
        if not (box["west"] <= lon <= box["east"] and box["south"] <= lat <= box["north"]):
            continue
        en = p.get("NAME_EN") or p.get("name_en") or p.get("NAME") or p.get("name")
        de = p.get("NAME_DE") or p.get("name_de") or en
        key = (round(lat, 1), round(lon, 1))
        if key not in rows or rows[key][4] < pop:     # drop duplicate points of the same city
            rows[key] = [en, de, round(lat, 4), round(lon, 4), pop]
    return sorted(rows.values(), key=lambda r: -r[4])


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--min-pop", type=int, default=500_000)
    ap.add_argument("--source", help="local GeoJSON instead of downloading")
    args = ap.parse_args()
    if args.source:
        data = json.loads(Path(args.source).read_text(encoding="utf-8"))
    else:
        req = Request(URL, headers={"User-Agent": "Weathervisionaires build_cities"})
        with urlopen(req, timeout=120) as r:
            data = json.loads(r.read().decode("utf-8"))
    rows = select(data["features"], args.min_pop)
    OUT.write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n]\n", encoding="utf-8")
    print(f"{len(rows)} cities with >= {args.min_pop} inhabitants -> {OUT}", file=sys.stderr)


if __name__ == "__main__":
    main()
