import io
import tarfile
from datetime import datetime, timezone

import h5py
import numpy as np
from PIL import Image

from weathervisionaires.decode import konrad3d, odim
from weathervisionaires.grid import Grid
from weathervisionaires.process import lightning, radar

PROJ = ("+proj=stere +lat_ts=60 +lat_0=90 +lon_0=10 +x_0=543196.83521776402 +y_0=3622588.8619310022 "
        "+units=m +a=6378137 +b=6356752.3142451802 +no_defs")

KONRAD = b"""<?xml version="1.0" ?>
<konrad3d data_model_name="KONRAD3D" data_model_version="1.7"><head/><data>
<cells reference_time="2026-07-01T15:00:00Z" ensemble_member_id="0">
 <feature identifier="7" type="3D_reflectivity_feature">
  <geometry>
   <covered_area unit="km^2">50.0</covered_area>
   <centroid_3d><geodetic_coordinate><latitude unit="degrees">50.1</latitude><longitude unit="degrees">8.7</longitude>
     <height_msl unit="m">5000</height_msl></geodetic_coordinate></centroid_3d>
   <echo_top_msl unit="m">11200</echo_top_msl><echo_bottom_msl unit="m">-1000000000</echo_bottom_msl>
   <volume unit="km^3">300</volume>
   <polygons_projected><geodetic_coordinates><polygon no="0" unit="degrees">
     <latitudes>50.0 50.2 50.2</latitudes><longitudes>8.6 8.6 8.8</longitudes></polygon></geodetic_coordinates></polygons_projected>
  </geometry>
  <intensity><severity_decimal>2.5</severity_decimal><hail_flag>1</hail_flag><heavy_rain_flag>0</heavy_rain_flag>
   <gust_flag>1</gust_flag><cell_based_VIL unit="kg/m^2">42.0</cell_based_VIL><max_value unit="dBZ">61.0</max_value>
   <maximum_estimated_wind_gust unit="km/h">-1000000000</maximum_estimated_wind_gust></intensity>
  <tracking><cell_speed unit="km/h">45.0</cell_speed></tracking>
  <forecast><centroid_forecasts>
   <centroid_forecast forecast_time="2026-07-01T15:05:00Z"><geodetic_coordinate><latitude unit="degrees">50.12</latitude>
     <longitude unit="degrees">8.75</longitude></geodetic_coordinate></centroid_forecast>
  </centroid_forecasts></forecast>
 </feature>
</cells></data></konrad3d>"""


def test_konrad3d_parse_with_sentinels():
    d = konrad3d.parse(KONRAD)
    assert d["reference_time"] == "2026-07-01T15:00:00Z"
    c = d["cells"][0]
    assert c["top_m"] == 11200 and c["bottom_m"] is None and c["gust_kmh"] is None
    assert c["hail"] == 1 and c["severity"] == 2.5 and c["vil"] == 42.0
    assert c["polygons"][0][0] == [8.6, 50.0]
    assert c["track"][0]["lat"] == 50.12


def _odim_bytes(data: np.ndarray, start="125500", end="130000") -> bytes:
    buf = io.BytesIO()
    with h5py.File(buf, "w") as f:
        f.create_group("what")
        w = f.create_group("where")
        w.attrs.update({"projdef": np.bytes_(PROJ), "UL_lat": 55.862087108249824, "UL_lon": 1.463301510256666,
                        "xscale": 1000.0, "yscale": 1000.0})
        dw = f.create_group("dataset1/what")
        dw.attrs.update({"startdate": np.bytes_("20261129"), "starttime": np.bytes_(start),
                         "enddate": np.bytes_("20261129"), "endtime": np.bytes_(end)})
        d1 = f.create_group("dataset1/data1")
        d1.create_dataset("data", data=data)
        d1.create_group("what").attrs.update({"gain": 0.001, "offset": 0.0, "nodata": 4294967295.0,
                                              "undetect": 0.0, "quantity": np.bytes_("ACRR")})
    return buf.getvalue()


def test_odim_rate_and_tar_members():
    data = np.zeros((1200, 1100), np.uint32)
    data[600, 550] = 500                  # 0.5 mm in 5 min = 6 mm/h
    data[0, 0] = 4294967295               # no data
    tar_buf = io.BytesIO()
    with tarfile.open(fileobj=tar_buf, mode="w") as t:
        for lead, (s, e) in {0: ("125500", "130000"), 5: ("130000", "130500")}.items():
            raw = _odim_bytes(data, s, e)
            ti = tarfile.TarInfo(f"composite_rv_20261129_1300_{lead:03d}-hd5")
            ti.size = len(raw)
            t.addfile(ti, io.BytesIO(raw))
    fields = odim.read_rv_tar(tar_buf.getvalue())
    assert [f.lead_min for f in fields] == [0, 5]
    assert fields[0].valid_time == datetime(2026, 11, 29, 13, 0, tzinfo=timezone.utc)
    assert fields[1].valid_time == datetime(2026, 11, 29, 13, 5, tzinfo=timezone.utc)
    assert abs(fields[0].rate_mmh[600, 550] - 6.0) < 1e-3
    assert np.isnan(fields[0].rate_mmh[0, 0])
    rate = radar.regrid(fields[0])
    assert rate.shape == (radar.RADAR_GRID.ny, radar.RADAR_GRID.nx)
    assert np.nanmax(rate) == np.float32(fields[0].rate_mmh[600, 550])


def test_rate_encoding_round_trip():
    r = np.array([0.0, 0.1, 1.0, 10.0, 80.0])
    back = radar.decode_rate(radar.encode_rate(r))
    assert np.allclose(back, r, rtol=0.05, atol=0.02)


def test_lightning_clusters_by_cell():
    g = Grid(west=0, south=40, east=10, north=50, nx=100, ny=100)
    a = np.zeros((100, 100, 4), np.uint8)
    a[10, 10] = [255, 255, 200, 255]     # weak
    a[10, 11] = [180, 2, 38, 255]        # strong, same 0.1-deg cell
    a[50, 50] = [254, 200, 100, 255]
    buf = io.BytesIO()
    Image.fromarray(a, "RGBA").save(buf, format="PNG")
    pts = lightning.flashes_from_png(buf.getvalue(), g, cell_deg=0.2)
    assert len(pts) == 2
    assert pts[0]["i"] > 0.9 and pts[0]["n"] == 2
