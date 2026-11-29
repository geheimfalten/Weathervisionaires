# Roadmap: performance, Rust assessment, open features

Status as of 29 Nov 2026, after the interface overhaul.

## 1. Would a Rust program be better?

**Short answer: not as a rewrite.** The expensive work is the GPU ray-march of the volumetric clouds, and a GPU shader runs equally fast whether JavaScript or Rust started it.

| Question | Assessment |
|---|---|
| Faster rendering? | **Barely.** Measured: a full 96-step volumetric frame costs about 54 ms of GPU time on the dev machine (Radeon Vega 10); the JS side costs a few ms. Rust would only shave the JS part. |
| Higher fidelity? | **Only via features WebGL2 lacks.** Compute shaders, writable 3D textures, async compute and better timing come with **WebGPU**, in the browser (Chrome/Edge, recent Firefox) and natively through Rust's `wgpu`. The language is not the limit. The **data** limits fidelity more: we observe cloud *tops*, the base is estimated. |
| What a native Rust app (wgpu + egui) would cost | Losing CesiumJS: globe tiling, terrain and imagery streaming, picking and the camera. Months of rebuilding, and per-OS binaries instead of "open the browser". |
| Where Rust helps | The **backend hot path**: parallax splat and cloud-frame processing (now 3.2–3.6 s per frame), future 3D radar gridding. As an optional PyO3 module, only if profiling still shows Python as the bottleneck. |

**Decision:** stay with web + CesiumJS (WebGL2). Fidelity comes from better data (DEM, radar, own L1C heights) and rendering techniques (accumulation, empty-space skipping). A **WebGPU renderer** is the sensible next step for higher fidelity, as a separate prototype behind a flag.

## 2. Performance work in this round

| # | Change | Result |
|---|---|---|
| P1 | Render on demand (`requestRenderMode`) with an animation predicate (playback, wind, lightning, fades, uploads, accumulation) | **GPU idles when nothing changes**: measured 1 frame in 4 s once converged, instead of continuous rendering |
| P2 | Progressive accumulation for the volume pass: jittered frames (ray offset + sub-pixel Halton jitter) averaged while camera, data and settings are unchanged; after 16 frames the march is skipped and the converged image is reused | Noise-free, anti-aliased clouds when still; converged frames cost almost no ray-marching |
| P3 | Empty-space skipping: field textures are mipmapped, and the shader reads mip level 4 (≈50 km blocks) and takes 3× steps through cloud-free blocks | Fewer texture fetches and iterations over clear areas |
| P4 | Adaptive quality while the camera moves or playback runs (step count scaled by measured frame time, 35–100 %) | Smoother interaction on weak GPUs |
| P6 | Lightning as a GPU point primitive with flicker in the vertex shader | No per-frame CPU updates of thousands of billboards |
| P7 | Texture upload budget (≤ 2 per frame) through a shared queue | No upload spikes when many frames load |
| P8 | Playback buffering: the time cursor waits for the next frame's textures; prefetch 5 frames while playing | No frames skipped or shown stale during playback |
| P9 | Drapes: at most one old layer kept under the incoming one, slower swaps during playback, render requests during fades | Less globe re-tiling |
| P10 | Performance HUD: FPS, CPU ms, GPU ms (`EXT_disjoint_timer_query_webgl2`), accumulation state, render mode | Measurable decisions |
| Backend | One distance transform per field instead of per channel, zlib level 1 for arrays, PNG level 3, integer-key splat sort, hole fill only on hole pixels | Cloud frame **4.8 s → 3.2–3.6 s** |

**Not yet measured:** frame rate in a *visible* window. The development browser pane was hidden, which throttles rendering and distorts GPU timer values. Check with *Settings → Performance display*.

**Next candidates:**
- Precomputed sun-shadow texture (replaces the in-loop light march at "high").
- Temporal reprojection while the camera moves (accumulation currently restarts on every camera change).
- Move image decoding to a worker with `createImageBitmap`.

## 3. Feature status

| Area | Status | Still missing |
|---|---|---|
| City overlay | **Done:** 186 cities ≥ 500 k (Natural Earth), DOM labels with population-ordered decluttering, DE/EN names, minimum-size setting | – |
| Interface | **Done:** icon rail + flyouts, quick layer bar, essential/expert mode, timeline lanes, anchored and pinnable probes, status popover, help overlay, first-run hints, mobile bottom sheets, light/dark tokens | Screenshot regression tests |
| Cloud base | **Improved (v2):** ground height from a terrain DEM, radar precipitation lowers the base | Model cloud base (ICON) as an option |
| MSG 15-min product | **Configurable:** `WV_CLOUD_PRODUCTS=mtg,msg` | UI switch to enable it at runtime |
| Wind | **Improved:** linear interpolation between model hours | Model choice in the UI (now `.env` only); particle-trail style |
| Probe | **Improved:** lightning nearby, nearest storm cell, pinning, units | – |
| Server diagnostics | **Done:** rotating log `data/server.log`, port-in-use message | – |
| Raw L1C pipeline | Code + tests | **Never run against real EUMETSAT data** (needs the user's key) |
| Europe-wide precipitation | H40B as a 2D picture | Numeric WCS fetch for rain shafts outside Germany |
| Lightning | Raster-derived flash clusters | LI L2 flash points via the Data Store; DWD `Blitzdichte` layer |
| Storm cells | Parser tested on a real file | Never seen on screen (no convection in winter) |
| History | 24 h retention, older dates via L1C | "Save this event" (pin frames) in the UI |
| 3D radar volume | Deferred | `sweep_vol_z` gridding (17 sites) |
| MTG-I2 rapid scan | Not available yet | 2.5-min frames once EUMETSAT starts the service |
| Start scripts | `run.ps1` syntax-checked | End-to-end run on a clean Windows machine; `run.sh` on macOS/Linux |
