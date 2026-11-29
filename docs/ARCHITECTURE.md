# Architecture

```
┌──────────── Python backend (FastAPI, uvicorn) ────────────┐        ┌──────────── Browser (CesiumJS 1.147, no build) ─────────────┐
│ poller threads: clouds · imagery · radar · cells ·         │  HTTP  │ main.js: catalog polling, timeline, per-frame updates        │
│   lightning · wind · prune      raw L1C job worker         │ ─────▶ │ frames.js: texture tracks A/B + crossfade, prefetch, LRU     │
│ decode/ process/ raw/ → store (data/) → api.py             │        │ clouds/relief.js · clouds/volume.js · layers/* · ui/*         │
└────────────────────────────────────────────────────────────┘        └──────────────────────────────────────────────────────────────┘
```

## Backend modules

| Module | Responsibility |
|---|---|
| `config.py` | Settings (pydantic model) from defaults, `.env` and `WV_*` variables |
| `net.py` | `requests` session with user agent, timeouts, retries |
| `store.py` | Cache layout, write-once assets, in-memory catalog, pruning |
| `grid.py`, `geo/geodesy.py` | Lat/lon grids (north-up, cell edges, WMS bbox), WGS84 ↔ ECEF |
| `sources/dwd.py`, `sources/eumetview.py`, `sources/openmeteo.py` | Listings, WMS/WCS requests, batched multi-location requests |
| `decode/netcdf3.py`, `decode/odim.py`, `decode/konrad3d.py` | DWD cloud-top height, radar HDF5, storm-cell XML |
| `process/qc.py`, `cloudbase.py`, `parallax.py`, `encode.py`, `radar.py`, `lightning.py`, `dem.py` | Derivation and encoding; `dem.py` builds and caches ground heights for the cloud base |
| `pipeline.py` | Cloud-frame orchestration, imagery alignment, probe |
| `poller.py` | One thread per source with status for `/api/health` |
| `raw/l1c.py`, `raw/composites.py`, `raw/cth_retrieval.py`, `raw/jobs.py` | EUMETSAT L1C: chunk choice, satpy, height retrieval, job queue |
| `api.py`, `app.py`, `__main__.py` | HTTP API, app factory with lifespan, entry point |

## Rendering

- **Globe:**
  - Cesium Viewer without Cesium ion: GIBS/EOX/OSM base layer, Esri or terrarium terrain via `CustomHeightmapTerrainProvider`, EUMETView borders and coastlines.
  - `scene.verticalExaggeration` uses the same factor as the clouds.
- **Data textures:**
  - PNGs are uploaded as `Cesium.Texture` with flipY, so v = 0 is south, plus a linear sampler. This is the only private-API use, kept in `gpu.js` and pinned to 1.147.0.
  - Two textures (frames A and B) plus a mix factor give a smooth crossfade between 10-min frames.
- **Relief mode:**
  - One static 401×234 grid (`Geometry` with DOUBLE positions, geodetic normals, texel-centred `st`) drawn by a `Primitive` with a custom `Appearance`.
  - The vertex shader displaces each vertex along its normal by top × exaggeration, sampling the field texture in the vertex shader. The fragment shader discards clear pixels and colours by light, height, satellite image or Infra+ ramp.
  - Time steps only change uniforms.
- **Volumetric mode** (`PostProcessStageComposite`; the march → **accumulation** → composite chain and empty-space skipping are described in KNOWLEDGE.md §4):
  1. **March stage (half resolution).**
     - Reconstructs the view ray, and the scene distance from the depth texture via `czm_windowToEyeCoordinates`. Validated with the depth-band debug view.
     - Intersects the ray with ellipsoid shells (0 to max top × exaggeration).
     - Marches with adaptive steps: fine near the cloud layer, coarse in empty air.
     - Density = cover × vertical profile (base to top) × value-noise erosion; cirrus is thinner. Rain shafts from radar below the cloud base.
     - Lighting: column shadow toward `czm_lightDirectionWC` or a short light march, a two-lobe Henyey-Greenstein phase, a powder term and sky ambient.
     - Path lengths are corrected for exaggeration, so optical depth stays physical.
  2. **Composite stage.** A 4×4 Gaussian-weighted bilinear upsample removes jitter grain, then `cloud + scene·(1 − α)`.
- **Render on demand:** `requestRenderMode`; frames are requested only while something animates or the volume is still converging.
- **Interface:** `ui/shell.js` (rail, flyouts, layer bar, shortcuts, help, coach marks), `ui/widgets.js` (probes, legends, status, HUD), `layers/cities.js` (DOM city labels with decluttering).
- **Layers:**
  - Radar and 2D satellite products are draped as imagery layers that fade in over the previous frame.
  - Lightning is drawn as flickering billboards at cloud-top height.
  - Storm cells are extruded polygons from echo bottom to top, with forecast-track arrows.
  - Wind uses streamlines from a web worker, drawn as polylines with an animated "comet" material (no per-frame geometry updates).

## Verification hooks

- `window.__wv`: `ready`, `errors`, `viewer`, `fields`, `volume`, `measureFps(ms)`, `gl` (renderer, WebGL2).
- `?test=1` keeps the drawing buffer, for screenshots.
- `selftest.html` tests the pure JS functions in the browser.
- `pytest` covers offline unit and integration tests (43). `pytest -m live` runs against the real servers.
