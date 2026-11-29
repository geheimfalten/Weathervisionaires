# Data sources, pipeline and formats

## Pipeline (backend, `weathervisionaires/`)

```
source listing / capabilities → download (requests, retries) → decode → QC → derive → parallax → encode → write-once cache → API
```

Each source runs in its own poller thread (`poller.py`), so a slow server never blocks the others:

| Task | Interval | Source | Output product |
|---|---|---|---|
| clouds | 120 s | DWD `weather/satellite/clouds/CTH/CTHin<YYYYMMDDHHMM>nEU.nc.bz2` (MTG, 10 min); optional `msg` product from the 15-min Meteosat-10 files | `mtg` |
| imagery | 60 s | EUMETView WMS GetMap, pixel-aligned to the cloud grid (JPEG, about 10× faster than PNG on that server) | `img_rgb_geocolour[_plx].jpg` in the cloud frame |
| radar | 120 s | DWD `weather/radar/composite/rv/composite_rv_<t>.tar` (25 ODIM HDF5 members: analysis + nowcast +5…+120 min) | `radar` |
| cells | 150 s | DWD `weather/radar/konrad3d/KONRAD3D_<t>.xml` | `cells` |
| lightning | 150 s | EUMETView `mtg_fd:li_afa` (5-min accumulated flash area) | `lightning` |
| wind | 30 min (refetch every 6 h) | Open-Meteo forecast API, 2° grid, batches of 100 locations | `wind` |
| raw L1C | on demand / `WV_RAW_INTERVAL_MINUTES` | EUMETSAT Data Store `EO:EUM:DAT:0662` | `l1c` |

### Cloud frames

1. **Decode** (`decode/netcdf3.py`):
   - NetCDF3 classic read with `scipy.io.netcdf_file` from the bz2 bytes. The variables are `CTH` (m, fill −1) and `opa` (0/100, a binary cloud mask).
   - The grid is read from the file and flipped to north-up.
   - The observation time is about 8 min after the nominal slot, because Europe is scanned late in each cycle. The files' time units come in two styles; both are handled.
2. **QC** (`process/qc.py`): removes isolated single-pixel speckle and fills cloudy pixels with unknown height (about 1 %) from the nearest cloud within 5 px, else 600 m (fog). Flags low coverage and implausible tops.
3. **Cloud base** (`process/cloudbase.py`, heuristic v2; `meta.base_inputs` lists the extra inputs used): thickness by top-height class, with deep convection where tops are high and rough (5×5 standard deviation), a lower base where the DWD radar (analysis within 6 min) shows rain, and base ≥ ground + 100 m with ground heights from AWS terrain tiles (z6, built once per grid, `data/static/dem_*.npy`).
4. **Parallax** (`process/parallax.py`):
   - Line of sight from the apparent ground point to the satellite (0° E, r = 42 164 km). The cloud-top point is C = P + (h / sin ε)·u, refined twice.
   - The shift per metre of height is cached per grid. Pixels are forward-splatted with the highest cloud winning, then holes are filled in 2 passes.
   - A 10 km cloud over Germany moves about 16.7 km toward south-south-west.
5. **Encode** (`process/encode.py`):
   - `field.png` / `field_plx.png`: RGB8, north-up, R = top / 60 m, G = cover, B = base / 60 m.
   - `arrays.npz`: full-resolution top and base (uint16 m), masks, and the parallax source map as int8 row/column offsets.
   - `meta.json`: schema `weathervisionaires.cloudfield/1` with grid edges, encoding, times, parallax stats, QC and provenance (URL, sha256).

### Radar frames

- ODIM `ACRR` (mm per 5 min) → mm/h.
- Reprojected from the DWD polar-stereographic 1-km grid to a 0.01° lat/lon grid (1.4–18.8° E, 45.6–55.95° N) with pyproj; the index map is cached.
- Assets:
  - `drape.png`: RGBA colour scale.
  - `value.png`: L8 encoding, v = 38·log2(1 + rate).
- A nowcast frame never replaces an analysis. Nowcasts from older runs are marked stale.

### Raw L1C (optional)

1. eumdac search, then the product closest to the requested time.
2. Download only the body chunks covering 30–72° N (chunks 30–40) plus the trailer, about 270 MB.
3. satpy `fci_l1c_nc` with `hdf5plugin` (FCIDECOMP): `ir_105`, `vis_06`, `true_color`, `natural_color`, `airmass`, nearest-neighbour resampled to the 0.03° Europe grid.
4. Cloud mask: BT10.5 < T2m − 6 K, or bright in daylight (VIS0.6 > 0.28).
5. Cloud-top height: the lowest crossing of BT10.5 with the ECMWF temperature profile (12 pressure levels from Open-Meteo, 2.5° grid, interpolated bilinearly). It is capped at the coldest level; semi-transparent cirrus is placed too low, which is a known limitation.
6. Inside DWD's domain DWD's heights are used. The difference (bias, RMSE, mask agreement) is stored as `merge.qc_vs_dwd`.
7. Then the same QC, cloud base, parallax and encoding as above.

## Cache layout (`data/`, git-ignored)

```
data/frames/<product>/<YYYYMMDDTHHMMZ>/meta.json   written last = frame complete
data/frames/<product>/<fid>/field.png, field_plx.png, arrays.npz, img_*.jpg, drape.png, value.png, cells.json, flashes.json, wind.npz
data/raw/<source>/...                               downloads (pruned)
```

Assets are written atomically (temporary file, then `os.replace`, with retries while Windows holds the file open). Frames older than `WV_RETENTION_HOURS` are pruned; L1C frames and the latest wind run are pinned.

## API

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | versions, task status, raw-pipeline jobs |
| `GET /api/catalog` | frames per product (time, assets, nowcast flags, top_max), latest wind run |
| `GET /api/frames/{product}/{fid}[/{asset}]` | metadata or asset |
| `GET /api/probe?lat&lon&time&plx` | cloud top/base, rain rate, wind at all levels |
| `GET /api/wind/{fid}/{level}/{index}` | u/v grid for one level and hour |
| `GET /api/legend/radar` | radar colour stops |
| `POST /api/raw/process[?time=ISO]` · `GET /api/raw/jobs` | L1C jobs |

## Licences and attribution

| Data | Terms | Attribution shown |
|---|---|---|
| EUMETSAT (MTG/Meteosat imagery, EUMETView, Data Store) | EUMETSAT data policy (free for non-commercial use; check the policy for commercial use) | "Contains modified EUMETSAT data 2026" |
| Deutscher Wetterdienst Open Data (cloud-top height, radar, KONRAD3D) | GeoNutzV / CC BY 4.0-compatible | "Datenbasis: Deutscher Wetterdienst" |
| Open-Meteo (ECMWF IFS wind and profiles) | CC BY 4.0, non-commercial free tier (< 10 000 calls/day) | "Weather data by Open-Meteo.com" |
| Esri World Elevation (terrain) | Esri terms of use | "Terrain: Esri World Elevation" |
| AWS Terrain Tiles (terrarium) | various open sources (SRTM, GMTED, ETOPO1, …) | "AWS Terrain Tiles (Mapzen …)" |
| NASA GIBS Blue Marble | NASA open data | "NASA GIBS / Blue Marble" |
| EOX Sentinel-2 cloudless 2024 | CC BY-NC-SA 4.0 | shown when selected |
| OpenStreetMap tiles | ODbL, tile usage policy (light personal use) | "© OpenStreetMap contributors" |
| CesiumJS 1.147.0 (jsDelivr) | Apache-2.0 | footer |
