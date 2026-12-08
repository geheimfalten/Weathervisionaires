# Project knowledge: Weathervisionaires

These are the facts, decisions and pitfalls someone (human or AI) needs before changing this project. Everything here was learned while building it (Nov 2026). The README covers usage; this file covers *why* things are as they are.

## 1. What it is

- A local web app showing **observed** satellite clouds in 3D over Europe.
- **Backend:** Python 3.12 / FastAPI (`weathervisionaires/`). It polls public data servers, processes the data and caches it under `data/`.
- **Frontend:** plain ES modules (`web/`) with **CesiumJS 1.147.0** from jsDelivr. There is no Node.js, no bundler and no build step.
- **Run:** `python -m weathervisionaires` on http://127.0.0.1:8777. Port 8765 is avoided because another local project uses it.

## 2. Data sources: verified facts and traps

### DWD cloud-top height (the core of the 3D view)

- **Location:** `opendata.dwd.de/weather/satellite/clouds/CTH/`.
  - `CTHin<YYYYMMDDHHMM>nEU.nc.bz2` comes from MTG every 10 min, about 1 MB, with about 20 min latency.
  - Files without `nEU` come from Meteosat-10, every 15 min.
  - About 48 h of history is kept on the server.
- **No CORS** on opendata.dwd.de, so everything from DWD goes through the backend.
- **Format:** NetCDF3 classic. Read it with `scipy.io.netcdf_file(BytesIO(bz2.decompress(raw)), mmap=False, maskandscale=False)`.
- **Grid:** 933×1601, lat 35.02–62.98, lon −20–28, step 0.03°, stored **south-up** (we flip to north-up). The MSG variant has **934** rows. Always read the grid from the file.
- **`opa` is not opacity.** It only contains 0 or 100, so it is a cloud mask. About 1 % of pixels are cloudy with CTH = 0 (height unknown); QC fills them.
- **Inconsistent time units:** some files say `"seconds since 2026-11-29 13:00:00"` + 480 s, others `"seconds since 2026-11-29 13 "` + 47280 s (seconds since midnight). `decode/netcdf3.py: observation_time()` picks the reading that lands just after the nominal slot. The observation time is about 8 min after nominal because Europe is scanned late in the cycle.
- **Units of `CTH`:** standard name `height_at_cloud_top`. Whether it is above sea level or above ground is not stated; we treat it as above sea level.

### EUMETView WMS

- **Endpoint:** `view.eumetsat.int/geoserver/wms`. It allows CORS, so the browser fetches tiles directly.
- **Time extent:** use the per-layer GetCapabilities (`/geoserver/<ws>/<layer>/ows?...`, about 6 KB). The global capabilities document is 280 KB and slow.
- **Silent nearest-slot answers:** a TIME between slots returns the nearest image with no warning, and a time past the end returns 502. Always check the extent first (`EumetView.available`).
- **PNG GetMap is ~10× slower than JPEG** (measured 148 s vs 13 s for 1601×933). Use JPEG for opaque RGB layers; the backend does.
- **Pixel alignment:** the WMS 1.3.0 EPSG:4326 bbox is **lat,lon order and must use cell edges** (`35.005,-20.015,62.995,28.015`), not cell centres.
- **WCS rate limit:** 75 requests/h. The only numeric coverage is `mtg_fd__h40b`.
- **Lightning:** `mtg_fd:li_afa` is a raster with a yellow → dark-red palette; intensity ≈ 1 − green/255.

### DWD radar and storm cells

- **Radar:** `radar/composite/rv/composite_rv_<YYYYMMDD_HHMM>.tar` holds 25 ODIM HDF5 members (`_000` analysis, `_005`…`_120` nowcast).
  - **Each member carries its own valid time.** Do not add the lead time again (that was a bug once).
  - Quantity `ACRR` is mm per 5 min. Grid: polar stereographic 1100×1200 at 1 km; projdef and UL corner are in `/where`.
- **Storm cells:** `radar/konrad3d/KONRAD3D_<t>.xml` every 5 min.
  - Each cell is a `<feature>` element. Missing values are `-1000000000`.
  - In winter the files usually contain no cells. Files of about 21 KB are the ones with cells.
- **NWP feed migration:** DWD is moving its NWP feed to `weather/nwp/v1/m/...`. The legacy ICON paths still worked on 29 Nov 2026. We deliberately use **Open-Meteo** for model data instead.

### Open-Meteo

- Requests can list several locations, comma-separated; the answer is a JSON list. We batch 100 per request.
- The free tier allows < 10 000 calls/day, and each location counts.
- The default model is `ecmwf_ifs025`. Its ICON models moved to native grids on 30 Nov 2026.
- Use `start_hour`/`end_hour` for a specific time. Dates older than about 60 days go to `historical-forecast-api.open-meteo.com`. Older runs can lack a level (e.g. 150 hPa = NaN); `temperature_profiles()` drops incomplete levels.

### EUMETSAT Data Store (optional raw L1C)

- **Collection:** `EO:EUM:DAT:0662` (FCI L1C FDHSI), about **1.0 GB per 10-min cycle**, split into 40 body chunks plus trailer chunk 41.
- **Chunk files:** names end with `_<chunk 4 digits>.nc`. Chunks run south (1) to north (40). Europe 30–72° N = chunks 30–40, about 270 MB.
- **Reading:** `import hdf5plugin` (FCIDECOMP filter) before satpy's `fci_l1c_nc` reader.
- **Verified APIs:** eumdac 4.0: `AccessToken`, `DataStore`, `Product.entries`, `Product.open(entry=…)`, `Product.sensing_start`. satpy 0.60 FCI composites: `true_color`, `natural_color`, `airmass`, `geo_color`, …
- **Never run end-to-end** against real data (no key during development). The chunk math, BT→height inversion and frame builder are unit-tested.

### Keyless globe basics (CORS ok)

- Esri `WorldElevation3D/Terrain3D` ImageServer: default terrain.
- AWS terrarium tiles: open fallback.
- NASA GIBS Blue Marble (EPSG:3857, max level 8).
- EOX s2cloudless-2024 (CC BY-NC-SA).

## 3. Processing decisions

- **Parallax correction** (`process/parallax.py`):
  - The satellite sees cloud tops displaced away from the sub-satellite point. We move each cloud back along the line of sight: C = P + (h/sin ε)·u, refined twice. The satellite sits at 0° E, r = 42 164 160 m.
  - The shift is linear in h, so a per-pixel shift per metre is cached (`lru_cache`, about 3 s the first time).
  - Forward splat where the highest cloud wins, then a 2-pass hole fill.
  - Reference values, checked in the tests: 51° N 10° E at 10 km → 16.7 km (16.25 S, 3.67 W); 60° N 0° E → 24.6 km.
- **Cloud base** (`process/cloudbase.py`): a heuristic, because the satellite only sees tops. It uses top-height classes, 5×5 roughness for convection, precipitation, and base ≥ ground + 100 m.
- **Texture encoding:** `field.png` is RGB8, north-up, R = top/60 m, G = cover, B = base/60 m, with no gamma/ICC chunks.
  - Clear pixels inherit the nearest cloud top (≤ 12 px), so the relief mesh edges don't collapse to the ground.
  - The cover channel decides visibility.
- **`arrays.npz`:** stores full-resolution values for the probe. The parallax source map is stored as int8 row/col offsets (`pack_src_index`) to keep frames small (about 9 MB per cloud frame in total).

- **Weather zones** (`process/zones.py`, `sources/icon.py`): ICON-EU from the v1 feed `nwp/v1/m/icon-eu/p/<PARAM>/r/<run>/s/PT###H00M.grib2` (uncompressed GRIB2, native triangular grid, ~1 MB; needs `eccodes`). The legacy `nwp/icon-eu/grib` paths are gone (checked 8 Dec 2026). Cell positions come from CLAT/CLON; the nearest-cell index is cached in `data/static/icon_eu_index.npy`. Gusts at step 0 are empty, so use step >= 1. Zone colours exist twice: `zones.py` and `web/js/layers/zones.js`.
- **Cloud colour "zones":** the shader treats any non-white colour in `cloud.png` as an event; plain clouds are drawn as a 38 % veil so the temperature map stays readable.
- **Start profile:** `settings.startProfile` (default `weather`) overrides stored settings on every load (`PROFILES` in `config.js`); `last` keeps them.

## 4. Rendering decisions (CesiumJS 1.147)

- **Loading Cesium:** import map `"cesium"` → `cdn.jsdelivr.net/npm/cesium@1.147.0/Build/Cesium/index.js` (ES module), with `window.CESIUM_BASE_URL` set before it. **Pin the version.** The code uses private APIs.
- **Private API, all in `web/js/gpu.js`:** `Cesium.Texture` and `Sampler` from decoded images, with `flipY: true` so v = 0 is south.
- **Relief mode:**
  - A static grid `Geometry` (every 4th cell, DOUBLE positions) drawn by a `Primitive` with `asynchronous: false`.
  - A custom `Appearance` whose vertex shader samples the field texture to displace vertices.
  - Uniforms live in `appearance.uniforms` and are mutated in place, so time steps never rebuild geometry.
- **Volumetric mode:** a `PostProcessStageComposite` (`inputPreviousStageTexture: false`) with two stages.
  - **March stage, at `textureScale` = resolution scale.**
    - Depth: use `czm_windowToEyeCoordinates(uv * czm_viewport.zw + czm_viewport.xy, rawDepth)`, then `xyz / w`. **`czm_screenToEyeCoordinates(vec2, float)` does not exist.**
    - Validated with debug mode 1 (depth bands).
    - Rays intersect ellipsoid-scaled shells. A sphere would be about 5 km off.
    - Jitter is white noise, because interleaved-gradient noise produced diagonal stripes.
    - Steps are adaptive: 0.5× near the cloud layer and 1.6× in empty air. The shell top comes from the frame's `top_max` from the catalog; the full 15.3 km gave too long rays and speckle.
  - **Accumulation stage** (between march and composite; progressive refinement, no reprojection):
    - While camera, data, light and settings are unchanged (`Volume.update` builds a key), each frame adds one sample to the running mean: `mix(history, current, 1/(n+1))`.
    - Each sample uses a different ray start (white noise + golden-ratio rotation by `u_seed`) and a sub-pixel Halton jitter.
    - After `MAX_ACCUM` = 16 the march early-outs (`u_skip`), and the accumulation keeps the history (`u_w = 0`).
    - Stage outputs do **not** persist between frames (Cesium reuses framebuffers), so `postRender` copies the accumulation output into our own history texture. `gpu.copyTexture` uses `blitFramebuffer` and restores READ/DRAW framebuffer bindings and the scissor test, because Cesium caches GL state.
    - `scene.postProcessStages.getOutputTexture(name)` works for stages nested in a composite.
    - The noise drift over time was removed on purpose: an animated `u_time` would reset accumulation every frame.
  - **Empty-space skipping:** field textures have mipmaps. The march reads `textureLod(…, 4.0).g` (≈50 km block cover) and takes 3× steps through empty blocks. All other field reads use `textureLod(…, 0.0)`: implicit LOD inside loops is undefined.
  - **Composite stage:**
    - Stage outputs are NEAREST-sampled, so it does a 4×4 Gaussian-weighted upsample with `texelFetch`. The kernel narrows as accumulation converges (`u_sharp`).
    - Then `cloud + scene·(1 − α)`.
- **Render on demand:**
  - `requestRenderMode: true`; the animator in `main.js` calls `scene.requestRender()` only while something animates: playback, wind, lightning, drape fades, pending uploads, accumulation.
  - Everything that changes state must request a render. Settings changes do this globally (`settings.on("*")`).
  - Code in `preRender` only runs when a frame renders. Loops waiting on it (e.g. "loading finished") must request renders themselves.
- **City overlay:** DOM labels, not Cesium labels.
  - They stay crisp and are always above the post-processed clouds; Cesium labels get composited under the volumetric clouds.
  - Labels are decluttered in screen space by population each time the camera changes, in `postRender`.
  - Data: Natural Earth 10m populated places (`pop_max ≥ 500 000`, box 30–72° N / 30° W–45° E) gives 186 cities, including `name_de`.
- **Lightning:** a `Primitive` with `PrimitiveType.POINTS`, `st` = (phase, intensity) and a custom `Appearance` with additive blending. The flicker runs in the vertex shader with a `u_time` uniform.
  - **Shader errors stop Cesium's render loop.** `viewer.js` uses `showRenderLoopErrors: false` plus a `renderError` listener. It switches to relief mode, shows a status message and restarts the loop.
- **Exaggeration:** one factor drives `scene.verticalExaggeration` (terrain) and all our heights (clouds, cells, lightning, wind, city labels).
- **No double clouds:** in 3D modes the ground shows a cloud-free base map. The satellite image only colours the clouds.

- **Cloud lighting:** day/night depends on the sun height with full daylight from about 13° (German winter noon is only ~15°), plus a multiple-scattering term and a night floor. Form shading uses the cloud-top gradient as if exaggerated at least 8x, otherwise clouds look flat at 1x. The march also darkens the ground (cloud shadow) and rounds cloud rims.
- **Wind lines** sit at max(level height, highest ground in the 3x3 neighbourhood + 300 m), from `/api/ground` (first call builds a Europe-wide DEM, ~1 min). Fixed heights put 10 m and 850 hPa lines inside the terrain.
- **Clouds above terrain (base model v3):** measured tops are almost never below ground (<= 0.1 %), so CTH behaves like height above sea level. Tops are kept >= surrounding peaks + 500 m, because the coarse DEM smooths peaks. Cached frames from an older base model are reprocessed.

## 5. Operational notes

- **HTTP sessions:** `requests.Session` is not thread-safe; `net.ThreadSession` gives every poller thread its own. A shared one caused broken TLS reads.

- Each poller task runs in its own thread (`poller.py: tasks()`). A slow source (EUMETView imagery took minutes as PNG) never blocks the others. `/api/health` shows per-task status and errors.
- **Windows:**
  - Files that are open can't be replaced or deleted, so `store.write_atomic` retries `os.replace` and pruning skips `PermissionError`.
  - Frame ids avoid colons: `20261129T1150Z`.
- **Browser caching:** static files are served with `Cache-Control: no-cache` so edited JS is picked up. A stale `glsl.js` once hid a fix.
- **localStorage persistence:** settings persist in localStorage, so a forced fallback (e.g. `cloudMode = relief` after a render error) also persists. Use the "Reset all settings" button or `localStorage.clear()`.
- **Hidden browser pane:** an embedded or hidden browser pane is throttled to about 1 fps, and **GPU timer queries there are meaningless** (140 ms GPU with clouds off). Measure FPS and GPU ms only in a visible window. In a hidden pane, one 96-step volume frame measured about 54 ms GPU; treat that as an upper bound.
- **Key handlers:** `e.target` can be `window`/`document` (no `.closest`); check `instanceof Element` first.
- **Server log:** `data/server.log` (rotating). An exit because the port is in use is logged with a hint. Earlier unexplained exits (code 4) happened when the hosting session changed folders, not from app errors.
- **Cloud base v2:**
  - `process/dem.py` builds ground heights from AWS terrarium z6 tiles once per grid (about 80 tiles), cached in `data/static/dem_<hash>.npy`.
  - `Poller.radar_for` uses the radar analysis within 6 min. Both are optional: failures only log a warning.
  - `meta.base_inputs` records what was used.
- **Frame processing time:** about 3.2–3.6 s, after a one-time 3 s for the parallax shift table per process.
  - Reuse one distance transform for top and base.
  - `npz_fast` (zlib level 1) instead of `np.savez_compressed`.
  - PNG level 3.

## 6. Testing

- `python -m pytest`: 50 offline tests with synthetic NetCDF/HDF5/XML/PNG and fake HTTP sessions (including cities, DEM, radar-on-grid, base v2).
- `python -m pytest -m live`: real DWD and EUMETView servers.
- `/selftest.html`: 13 browser tests (terrarium decoding, frame bracketing, wind hour bracket, timeline lanes, label overlap, city file).
- **Debug handle:** `window.__wv` (`ready`, `errors`, `viewer.errors`, `fields`, `volume` (`.n` accumulation), `cities.visibleLabels()`, `shell`, `probes`, `hud`, `measureFps(ms)`, `gl`). `?test=1` keeps the drawing buffer for screenshots and skips the first-run hints.

## 7. Open ends / ideas

See `docs/ROADMAP.md` for the full list. Most important:
- Run the raw L1C job once with real credentials and check satpy output orientation, and the bias against DWD heights.
- Measure FPS and GPU ms in a visible window. Next performance candidates: precomputed sun-shadow texture, temporal reprojection while moving.
- 3D radar volume from `radar/sites/sweep_vol_z` (17 sites, ODIM): deferred by the user until the core is stable.
- MTG-I2 rapid scan (2.5 min over Europe), once operational.
- Rust only as an optional backend accelerator; WebGPU for higher-fidelity rendering (see ROADMAP).
