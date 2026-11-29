# Research: state-of-the-art weather visualisation

How leading programs collect raw data, how they visualise it, and which settings they offer. The design of Weathervisionaires follows from this. Research date: 29 Nov 2026.

## 1. Consumer weather maps

| Program | Raw data accumulation | Visualisation | Settings |
|---|---|---|---|
| **Windy** | Global satellite composite stitched from Meteosat, GOES-East/West and Himawari. Seams show where two satellites meet, and the frame rate differs per satellite. NWP from ECMWF, GFS, ICON, ICON-EU/D2, AROME and others. Radar from national services. | WebGL 2D map plus a 3D globe mode, GPU wind particles. The INFRA+ palette colours cloud-top **temperature** (EUMETSAT convention), which is not cloud height. | Layer, model, altitude level (surface to 300 hPa), particles on/off, editable colour scales, isolines, timeline playback |
| **Ventusky** | Many NWP models (ICON, GFS, ECMWF, GEM, regional models) | 2D map and 3D globe; wind animated at 16 levels (0 m to 13 km), plus a second simultaneous upper-level wind animation | Model, level, layer, dual animation, units |
| **earth.nullschool** | GFS every 3 h (NOAA/NCEP), OSCAR currents, Copernicus Marine waves/SST, OVATION aurora, NASA FIRMS fires | D3 orthographic globe with particle animation | Mode, pressure height (1000 to 10 hPa), overlay, projection, grid |
| **Zoom Earth, meteoblue, NASA Worldview** | Geostationary composites (GOES-19/18, Himawari-9, Meteosat/MTG), polar-orbiter mosaics via NASA GIBS tile pyramids | 2D tiled imagery, day/night blends, storm tracks | Product, time slider, animation, compare mode (Worldview) |
| **EUMETView (EUMETSAT)** | Operational MSG/MTG/Metop products straight from EUMETSAT | 2D WMS/WMTS viewer and OGC services | Product, RGB recipe, opacity, time |
| **CIRA SLIDER** | Full-resolution geostationary imagery including MTG (2025+) | 2D zoomable imagery, GeoColor | Satellite, sector, band/product, number of frames, time step, enhancement (colour table), fader |

**Takeaway:** consumer apps excel at 2D satellite layers, time animation and particle wind. They show clouds as a flat image on the ground.

## 2. Professional and research tools

| Tool | Data | Visualisation | Settings |
|---|---|---|---|
| **Met.3D** (Univ. Hamburg / TU Munich, open source) | ECMWF ensemble forecasts on hybrid sigma-pressure levels | True 3D: direct volume rendering, isosurfaces, trajectories, 2D sections inside the 3D view, ensemble statistics | Transfer function, isovalue, section placement, ensemble member/statistic, vertical scaling |
| **Unidata IDV / McIDAS-V** | Satellite, radar and model data | 3D displays: imagery at altitude, isosurfaces, vertical exaggeration | Projection, vertical scale, time animation, display controls |
| **NinJo** (DWD and others) | Everything a forecaster needs | 2D workstation with cross-sections | Layer stacks, products |
| **NCAR VAPOR, ParaView** | Model output | GPU volume rendering | Transfer functions, lighting |

## 3. Games, simulators and digital twins

- **Microsoft Flight Simulator 2020/2024 (live weather by meteoblue):** NWP fields are converted into appearance-based cloud properties (coverage, density, type) and ray-marched as volumetric clouds. Individual observed clouds are **not** reproduced; the sim builds plausible clouds from the forecast state.
- **Real-time volumetric cloud rendering:**
  - Horizon Zero Dawn "Nubis" (Schneider, SIGGRAPH 2015–2023).
  - Frostbite physically based sky and clouds (Hillaire 2016).
  - On the web: takram three-geospatial (`@takram/three-clouds`, beta). It uses weather textures, beer shadow maps and temporal upscaling.
- **NVIDIA Earth-2:** kilometre-scale AI models with 3D cloud rendering in Omniverse.

## 4. Raw data accumulation: reference chains

1. **EUMETSAT.**
   - MTG FCI Level-1C: 16 channels, a full disc every 10 min, at 1–2 km (0.5–1 km for HRFI). About 1.0 GB per FDHSI cycle, split into 40 body chunks plus a trailer.
   - Distribution: EUMETCast (satellite broadcast), the Data Store (web/API, `eumdac`), Data Tailor (subset, reproject, reformat) and EUMETView (WMS/WMTS imagery).
   - Level-2 products: cloud mask, optimal cloud analysis, Lightning Imager flashes, precipitation (H SAF H40B) and more.
   - MTG-I2 launched on 27 Aug 2026 and will add a 2.5-min rapid scan over Europe.
2. **National services (example DWD).**
   - Ingest through EUMETCast, then in-house processing (NWC SAF software, own algorithms).
   - Open Data includes: cloud-top height from MTG IR10.5 every 10 min, radar composites every 5 min with a 2-h nowcast, KONRAD3D convective cells, and ICON forecasts.
3. **Pytroll / satpy** (the open-source standard).
   - Steps: reader → calibration (counts to radiance, reflectance or brightness temperature) → composites (EUMETSAT/WMO RGB recipes) → modifiers (solar-zenith and Rayleigh correction, parallax correction since satpy 0.37) → pyresample (nearest, bilinear or EWA) → writers.
   - trollflow2 orchestrates operational chains.
4. **Aggregators (Windy, Zoom Earth, meteoblue):** fetch several geostationary satellites, calibrate, reproject to Web-Mercator tile pyramids, blend at the seams, blend day/night (visible by day, IR by night), publish every 10–15 min through a CDN. A WebGL client colour-maps and animates the tiles.

## 5. Techniques and settings adopted in Weathervisionaires

| Finding | What the app does |
|---|---|
| Consumer apps only drape 2D imagery | Real 3D clouds from **observed** cloud-top heights (MTG IR10.5), in relief (2.5D) and volumetric modes |
| IR colours are temperature, not height | Cloud heights come from a retrieval (DWD product, or our own BT-vs-profile inversion), coloured by height or Infra+ style |
| Geostationary imagery is displaced by parallax (16 km for a 10 km cloud over Germany) | Satpy-style forward-splat parallax correction, toggleable, applied to clouds and imagery |
| Vertical exaggeration is essential at continental scale (Met.3D, IDV) | One exaggeration setting (×1–30) for terrain, clouds, storm cells, wind |
| Particle wind is the standard wind display | Animated flow lines at six levels from ECMWF IFS, coloured by speed |
| Timeline with live mode and playback (Windy, SLIDER) | Live follow, window 3–48 h, speed, keyboard stepping, radar nowcast up to +2 h |
| Product choice and RGB recipes (EUMETView, SLIDER) | 11 EUMETView products as a 2D layer, plus own satpy composites from L1C |
| Quality and performance controls (simulators) | Quality preset, resolution scale, ray steps, light steps, FPS display |

## Sources

- Windy satellite layer (community announcement and staff answers): https://community.windy.com/topic/8820/windy-launches-satellite-layer
- Windy 3D mode: https://community.windy.com/topic/16541/windy-3d-mode-is-back
- meteoblue satellite data sources: https://content.meteoblue.com/en/research-education/specifications/data-sources/observations/satellite-images
- Ventusky app description: https://apps.apple.com/us/app/id1280984498
- earth.nullschool about page: https://earth.nullschool.net/about.html
- Met.3D paper (GMD 8, 2329–2353, 2015): https://gmd.copernicus.org/articles/8/2329/2015/
- MSFS live weather (PC Gamer): https://www.pcgamer.com/uk/heres-how-microsoft-flight-simulator-creates-its-realistic-weather
- takram three-clouds: https://www.npmjs.com/package/@takram/three-clouds
- EUMETView WMS access: https://www-cdn.eumetsat.int/files/2020-07/Tutorial%20on%20EUMETView%20Service%20access%20through%20WMS%20GetCapabilities%20and%20GetMap%20requests.pdf
- MTG imaging services: https://www.eumetsat.int/meteosat-third-generation-imaging-services
- MTG-I2 launch (ESA press release): https://www.esa.int/Newsroom/Press_Releases/MTG-I2_completes_Europe_s_latest_weather_trio
- EUMETSAT service status, collection EO:EUM:DAT:0662: https://masif.eumetsat.int/ossi/pgd/mtgi_0deg_fdss.html
- satpy parallax correction: https://satpy.readthedocs.io/en/latest/api/satpy.modifiers.parallax.html
- Open-Meteo DWD API notes (native-grid change on 30 Nov 2026): https://open-meteo.com/en/docs/dwd-api
- CesiumJS reference documentation: https://cesium.com/learn/cesiumjs/ref-doc/
- DWD Open Data server: https://opendata.dwd.de/weather/ (directories probed on 29 Nov 2026)
