"""Parse DWD KONRAD3D convective-cell XML into plain dicts."""
from __future__ import annotations

import xml.etree.ElementTree as ET

MISSING = -1e8  # the files use -1000000000 for "no value"


def _num(el, path: str):
    if el is None:
        return None
    x = el.find(path)
    if x is None or x.text is None:
        return None
    try:
        v = float(x.text.strip())
    except ValueError:
        return None
    return None if v <= MISSING else v


def _floats(text: str | None) -> list[float]:
    return [float(t) for t in (text or "").split()]


def parse(xml: bytes | str) -> dict:
    root = ET.fromstring(xml)
    cells_el = root.find(".//cells")
    ref = cells_el.get("reference_time") if cells_el is not None else None
    cells = []
    for f in root.iter("feature"):
        geo = f.find("geometry")
        inten = f.find("intensity")
        c = geo.find("centroid_3d/geodetic_coordinate") if geo is not None else None
        lat, lon = _num(c, "latitude"), _num(c, "longitude")
        if lat is None or lon is None:
            continue
        polys = []
        if geo is not None:
            for p in geo.iterfind(".//polygons_projected/geodetic_coordinates/polygon"):
                la, lo = _floats(p.findtext("latitudes")), _floats(p.findtext("longitudes"))
                if len(la) >= 3 and len(la) == len(lo):
                    polys.append([[round(b, 5), round(a, 5)] for a, b in zip(la, lo)])  # [lon, lat]
        track = [
            {"time": fc.get("forecast_time"),
             "lat": _num(fc, "geodetic_coordinate/latitude"), "lon": _num(fc, "geodetic_coordinate/longitude")}
            for fc in f.iterfind(".//forecast/centroid_forecasts/centroid_forecast")
        ]
        flag = lambda n: int(_num(inten, n) or 0)  # noqa: E731
        cells.append({
            "id": f.get("identifier"),
            "lat": lat, "lon": lon,
            "top_m": _num(geo, "echo_top_msl"), "bottom_m": _num(geo, "echo_bottom_msl"),
            "area_km2": _num(geo, "covered_area"), "volume_km3": _num(geo, "volume"),
            "severity": _num(inten, "severity_decimal"),
            "vil": _num(inten, "cell_based_VIL"), "max_dbz": _num(inten, "max_value"),
            "gust_kmh": _num(inten, "maximum_estimated_wind_gust"),
            "hail": flag("hail_flag"), "heavy_rain": flag("heavy_rain_flag"), "gust": flag("gust_flag"),
            "speed_kmh": _num(f, "tracking/cell_speed"),
            "polygons": polys,
            "track": [t for t in track if t["lat"] is not None],
        })
    return {"reference_time": ref, "cells": cells}
