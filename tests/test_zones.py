"""Weather zones: classification, colours, value encoding, warnings, ICON-EU helpers."""
import io
from datetime import datetime, timezone

import numpy as np
from PIL import Image

from weathervisionaires.grid import Grid
from weathervisionaires.process import zones as z
from weathervisionaires.sources import icon


def test_classify_priorities():
    ww = np.array([0, 45, 61, 73, 66, 95, 61, 0, 0, 96.0])
    gust = np.array([0, 0, 0, 0, 30, 30, 25, 25, 0, 0.0])
    snow = np.array([0, 0, 0, 0, 0, 0, 0, 0, 0.3, 40.0])
    assert z.classify(ww, gust, snow).tolist() == [z.NONE, z.FOG, z.RAIN, z.SNOW, z.ICE, z.THUNDER, z.STORM, z.STORM, z.SNOWCOVER, z.THUNDER]
    assert z.classify(np.array([np.nan]), np.array([np.nan]), np.array([np.nan])).tolist() == [0]


def test_images_encode_values():
    temp = np.full((20, 30), 7.4)
    temp[:, 15:] = -12.0
    cls = np.zeros((20, 30), np.uint8)
    cls[5:10, 5:10] = z.THUNDER
    valid = np.ones((20, 30), bool)
    valid[0] = False
    v = np.asarray(Image.open(io.BytesIO(z.value_png(temp, cls, np.full((20, 30), 10.0), valid))))
    assert v[10, 2].tolist() == [107, 0, 40] and v[10, 20, 0] == 88 and v[7, 7, 1] == z.THUNDER and v[0, 0, 0] == 0
    c = np.asarray(Image.open(io.BytesIO(z.color_png(temp, cls, valid))))
    assert c.shape == (40, 60, 4) and c[0, 0, 3] == 0 and c[30, 4, 3] == 255
    assert tuple(c[14, 14, :3]) == z.COLORS[z.THUNDER] and c[30, 50, 2] > c[30, 50, 0]      # cold = blue
    k = np.asarray(Image.open(io.BytesIO(z.cloud_png(cls))))
    assert tuple(k[7, 7]) == z.COLORS[z.THUNDER] and tuple(k[15, 15]) == (255, 255, 255)


def test_every_event_colour_is_recognisable_as_event_by_the_shader():
    for k, col in z.COLORS.items():
        if k != z.SNOWCOVER:
            assert min(col) < 150          # "non-white" test in the cloud shader


def test_cluster_warnings_merges_and_ranks():
    def f(ev, sev, lat, lon):
        return {"properties": {"EVENT": ev, "SEVERITY": sev, "ONSET": "2026-12-08T14:00:00Z", "EXPIRES": "2026-12-09T07:00:00Z"},
                "bbox": [lat, lon, lat + 0.1, lon + 0.1]}
    w = z.cluster_warnings([f("FROST", "Minor", 51.1, 10.1), f("FROST", "Minor", 51.3, 10.2), f("ORKAN", "Extreme", 54.0, 9.0), {"properties": {}}])
    assert [x["event"] for x in w] == ["ORKAN", "FROST"] and w[1]["n"] == 2 and 51 < w[1]["lat"] < 52


def test_icon_urls_runs_and_nearest():
    run = datetime(2026, 12, 8, 15, tzinfo=timezone.utc)
    assert icon.file_url("T_2M", run, 5).endswith("/T_2M/r/2026-12-08T15%3A00/s/PT005H00M.grib2")
    assert icon.parse_runs('<a href="../"><a href="2026-12-08T15%3A00/">x</a><a href="2026-12-08T12%3A00/">') == [run.replace(hour=12), run]
    g = Grid(west=9.95, south=49.95, east=10.05, north=50.05, nx=1, ny=1)
    assert icon.nearest_index(np.array([50.0, 20.0]), np.array([10.0, 10.0]), g).tolist() == [[0]]
    assert icon.nearest_index(np.array([20.0]), np.array([10.0]), g).tolist() == [[-1]]
