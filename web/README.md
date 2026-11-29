# Frontend (`web/`)

The browser part of Weathervisionaires. It is plain ES modules with **no build step**: edit a file, reload the browser. The backend serves this folder at http://127.0.0.1:8777/ with `Cache-Control: no-cache`, so changes show up on reload.

- **Engine:** CesiumJS **1.147.0**, loaded from jsDelivr through the import map in `index.html` (`import * as Cesium from "cesium"`).
- **Requirements:** a browser with **WebGL 2**, and internet access for Cesium, map tiles and terrain.

## Files

| File | Responsibility |
|---|---|
| `index.html` | Page shell, import map, `CESIUM_BASE_URL`, top bar, panel, timeline, probe and legend containers |
| `css/app.css` | Layout and styles (dark glass UI; mobile layout below 700 px) |
| `js/main.js` | **Orchestrator:** creates the viewer, data tracks and layers; polls `/api/catalog` (60 s) and `/api/health`; per-frame `preRender` hook; reacts to settings |
| `js/config.js` | Camera presets, base maps, EUMETView product list, overlays, attribution, quality presets, wind levels |
| `js/state.js` | Settings store (`settings.get/set/patch/on`), defaults, persistence in `localStorage` |
| `js/i18n.js` + `i18n/de.json`, `i18n/en.json` | Translations: `t("key.path", {vars})`, `data-i18n` attributes, `onLanguage(fn)` |
| `js/api.js` | Backend calls (`api.catalog/health/probe/wind/asset/json`) and a decoded-image LRU cache |
| `js/viewer.js` | Cesium Viewer without Cesium ion, render-error guard, WebGL info, FPS meter, `flyTo` |
| `js/terrain.js` | Esri World Elevation, open AWS terrarium tiles (custom heightmap decoder), or none |
| `js/gpu.js` | **The only private Cesium API use:** creating `Texture` and `Sampler` objects from images |
| `js/frames.js` | `TextureTrack`: finds the two frames around the current time, loads them as textures (prefetch, LRU), returns `{texA, texB, mix}` for crossfades |
| `js/timeline.js` | Time cursor, play/pause, speed, live follow, keyboard (Space, ←, →), frame and nowcast ticks |
| `js/drape.js` | Time-varying imagery layers that fade in without flicker: EUMETView 2D products, the radar image, border and coastline overlays |
| `js/clouds/glsl.js` | All shaders: relief vertex/fragment, volumetric ray-march, composite, colour ramps |
| `js/clouds/relief.js` | Relief mode: static grid mesh displaced on the GPU by cloud-top height |
| `js/clouds/volume.js` | Volumetric mode: two post-process stages (march at reduced resolution, then blurred upsample + composite) |
| `js/layers/lightning.js` | Flickering lightning billboards at cloud-top height |
| `js/layers/cells.js` | KONRAD3D storm cells: extruded polygons, forecast-track arrows, labels |
| `js/layers/wind.js` + `js/workers/streamlines.js` | Streamlines traced in a web worker, drawn as polylines with an animated "comet" material |
| `js/ui/panel.js` | Settings panel built from a declarative schema (`schema()`); rebuilt on language change |
| `js/ui/widgets.js` | Probe popup, legends, status chips, unit formatting (`fmtHeight`, `fmtSpeed`) |
| `data/cities.json` | City labels `[name, lat, lon, rank]` (German names; English aliases in `main.js`) |
| `selftest.html` | Browser tests of the pure functions; results in `window.__selftest` |

## Data flow per frame

1. `timeline.tick()` advances the time `t` when playing. In live mode, `t` is the newest observation.
2. `fields`, `colors` and `rain` (`TextureTrack`s) pick frames A and B around `t`, plus the mix factor.
3. The relief or volume renderer copies those textures and the settings into its uniforms. No geometry is rebuilt.
4. Heavier work runs debounced (120 ms) after a time change, in `updateLayers`: drapes, lightning, cells, wind.

## Data contract with the backend

- **Catalog:** `/api/catalog` → `{products: {mtg|msg|l1c|radar|lightning|cells: [{fid, time, assets, …}]}, wind}`.
- **Cloud field:** `/api/frames/<product>/<fid>/field[_plx].png`.
  - RGB, north-up, R = top/60 m, G = cover, B = base/60 m.
  - Uploaded with `flipY`, so **v = 0 is south**. The domain edges come from `meta.json` (`grid.edges`).
- **Cloud colour:** `img_rgb_geocolour[_plx].jpg` for `mtg`/`msg`, `img_true_color[_plx].jpg` for `l1c`.
- **Radar:** `drape.png` (RGBA colour scale) and `value.png` (L8, rate = 2^(v/38) − 1 mm/h) on the 0.01° radar grid.
- **Lightning:** `flashes.json` `[{lat, lon, i, n}]`. **Storm cells:** `cells.json`, parsed KONRAD3D.
- **Wind:** `/api/wind/<fid>/<level>/<hourIndex>` returns `{lats, lons, u[][], v[][], height_m}`.

## How to …

- **Add a setting:**
  1. Add a default in `state.js` `DEFAULTS`.
  2. Add a control in `ui/panel.js` `schema()`.
  3. Add a label `set.<key>` in both `i18n/*.json`.
  4. React to it in `main.js` (`settings.on("key", …)`), or read `settings.v.key` in the `preRender` hook.
- **Add a 2D satellite product:** add `{layer, key, period}` to `IMAGERY` in `config.js`, plus `imagery.<key>` in both language files.
- **Add a language:** add `i18n/<lang>.json`, list it in `loadLanguages()` in `i18n.js`, and add a button in the `units` section of `panel.js`.
- **Change the cloud look:** edit `MARCH_FS` in `clouds/glsl.js`. The density is in `cloudSigma()`, lighting is in the main loop, and colours are in `wvHeightRamp`/`wvInfraRamp`. Use **Performance → Debug view → Depth buffer bands** to check depth reconstruction.
- **Upgrade Cesium:**
  1. Change the version in `index.html`, in `selftest.html` and in `CESIUM_BASE_URL`.
  2. Re-check `gpu.js` (private `Texture`/`Sampler`), the `czm_*` functions in the shaders, `Primitive` handling of `appearance.uniforms`, and `PostProcessStage` uniform functions.

## Debugging

- **`window.__wv`:**
  - `ready`, `errors` (JS errors), `viewer.errors` (render errors).
  - `catalog`, `fields.current`, `volume.u` (shader uniforms).
  - `gl` (renderer, WebGL2, software detection), `await __wv.measureFps(5000)`.
- **`?test=1`:** keeps the WebGL drawing buffer, so screenshots work.
- **URL hash:** `#lon,lat,height,heading,pitch` stores the camera.
- **Shader compile errors** appear in `__wv.viewer.errors` and switch the app to relief mode. **Reset all settings** (About section) clears the saved fallback.
- **Embedded or hidden browser panes** throttle rendering to about 1 fps. Measure performance in a normal, visible window.
