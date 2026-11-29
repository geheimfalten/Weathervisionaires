# Weathervisionaires

**3D satellite weather for Germany and Europe.** Cloud tops measured by Meteosat Third Generation (MTG) are turned into a 3D cloud field on a globe with terrain. On top come DWD precipitation radar with a 2-h nowcast, MTG lightning, DWD thunderstorm cells and ECMWF wind flow. The interface is switchable between German and English.

*Deutsch weiter unten.*

## Quick start (Windows)

```powershell
cd C:\Users\User\Documents\Weathervisionaires
powershell -ExecutionPolicy Bypass -File run.ps1
```

- The first start creates `.venv` and installs `requirements.txt`, then opens http://127.0.0.1:8777/.
- The server immediately starts downloading the last 6 hours of data. The first clouds appear within about 1–2 minutes, and the timeline fills up while you watch.
- Requirements: Python 3.11+ and a browser with WebGL 2 (current Chrome, Edge or Firefox). No Node.js, and no API key for the default data.

Manual start: `.\.venv\Scripts\python -m weathervisionaires [--port 8777] [--no-browser] [--no-poller]`

## What you see

| Layer | Source | Update | Coverage |
|---|---|---|---|
| 3D clouds (relief or volumetric) | Cloud-top height from MTG FCI IR10.5 (DWD Open Data), parallax-corrected; cloud base estimated | 10 min | 35–63° N, 20° W–28° E |
| Cloud colour "satellite" | EUMETSAT GeoColour, pixel-aligned and shifted with the parallax correction | 10 min | same |
| 2D satellite products | EUMETView WMS: GeoColour, true colour, IR 10.5, VIS 0.6, cloud type/phase, dust, fog, snow, airmass, H40B precipitation | 10–15 min | full Meteosat disc |
| Precipitation radar + nowcast, rain shafts | DWD RV composite (ODIM HDF5), RADVOR nowcast to +2 h | 5 min | Germany and neighbours |
| Lightning | MTG Lightning Imager accumulated flash area | 5 min | Europe/Africa |
| Storm cells | DWD KONRAD3D (echo top/bottom, VIL, hail/gust flags, track forecast) | 5 min | Germany |
| Wind flow lines | ECMWF IFS 0.25° via Open-Meteo, 10 m / 850 / 700 / 500 / 300 / 250 hPa | 6 h fetch, hourly steps | 30–72° N, 30° W–45° E |
| Own L1C processing (optional) | EUMETSAT Data Store MTG FCI L1C → satpy composites + own cloud-top heights | on demand / schedule | 30–72° N, 30° W–45° E, historical dates since 09/2024 |

## Using it

- **Mouse:** drag to rotate, right-drag or wheel to zoom, middle-drag to tilt.
- **Click the globe** to see cloud top and base, rain rate and wind at all levels at that spot.
- **Timeline:** ▶ plays, **Live** follows the newest image. Keyboard: Space plays or pauses, ← → step one frame. Yellow ticks are radar nowcast frames.
- **Settings panel** (left; every setting is remembered in the browser):
  - **3D clouds:** off / relief / volume, vertical exaggeration ×1–30, colour (lit, by height, satellite, Infra+ style), density, detail noise, cover threshold, parallax correction.
  - **Time & source:** time window 3–48 h, playback speed, cloud product (MTG 10 min, Meteosat-10 15 min, own L1C).
  - **Satellite image (2D):** 11 EUMETView products with opacity.
  - **Precipitation, lightning and storm cells, wind:** on/off, opacity, nowcast, rain shafts, labels, wind level, line count, speed.
  - **Map & view:** camera presets (Europe, Germany, Alps, North Sea, low flight, top view), terrain (Esri / open AWS terrarium / none), base map (Blue Marble, Sentinel-2 cloudless, OSM), real sun or always day, borders, cities, atmosphere.
  - **Performance:** quality preset, cloud resolution, ray-marching steps, light steps, FPS display, depth-debug view.
  - **Language & units:** DE/EN, km or ft, km/h, m/s or kt.
- The URL hash holds the camera position, so a view can be bookmarked.

## Optional: EUMETSAT raw data (Level-1C)

1. Create a free account at https://user.eumetsat.int and get your API key at https://api.eumetsat.int/api-key/.
2. `copy .env.example .env`, then enter `EUMETSAT_CONSUMER_KEY` and `EUMETSAT_CONSUMER_SECRET`. `.env` is git-ignored.
3. `.\.venv\Scripts\python -m pip install -r requirements-raw.txt` (satpy, eumdac, hdf5plugin, pyspectral, …).
4. Restart. Under *Raw data (EUMETSAT L1C)*, process the latest slot or any date since 09/2024.
   - Each slot downloads the 11 FCI chunks covering Europe, **about 270 MB**, which are deleted after processing.
   - `WV_RAW_INTERVAL_MINUTES=60` in `.env` processes a slot every hour.

The result is a `l1c` cloud product for all of Europe:
- Own satpy true-colour, natural-colour and airmass composites.
- Cloud tops from BT10.5 matched to ECMWF temperature profiles, merged with DWD's heights inside DWD's domain.
- Bias and RMSE against DWD, stored in each frame's `meta.json` under `merge.qc_vs_dwd`.

## Configuration (`.env` or environment)

| Variable | Default | Meaning |
|---|---|---|
| `WV_PORT` | 8777 | HTTP port |
| `WV_RETENTION_HOURS` | 24 | how long data stays in `data/` (about 9 MB per cloud frame) |
| `WV_BACKFILL_HOURS` | 6 | history fetched at start-up |
| `WV_POLL_SECONDS` | 120 | polling interval |
| `WV_WIND_MODEL` | ecmwf_ifs025 | Open-Meteo model for wind (e.g. `icon_seamless`) |
| `WV_RAW_INTERVAL_MINUTES` | 0 | automatic L1C processing interval (0 = on demand) |
| `WV_NO_BROWSER` | – | don't open the browser |

## Tests

```powershell
.\.venv\Scripts\python -m pip install -r requirements-dev.txt
.\.venv\Scripts\python -m pytest            # offline unit/integration tests
.\.venv\Scripts\python -m pytest -m live    # against the real DWD/EUMETSAT servers
```

The browser self-test is at http://127.0.0.1:8777/selftest.html.

## Documentation

- [INSTALL.md](INSTALL.md): installation guide for everyone (Windows, macOS, Linux; English and German)
- [KNOWLEDGE.md](KNOWLEDGE.md): project knowledge, including data-source facts, design decisions and pitfalls
- [web/README.md](web/README.md): frontend structure, data contract, how-tos
- [docs/RESEARCH.md](docs/RESEARCH.md): state-of-the-art programs, their data chains, visualisations and settings, with sources
- [docs/DATA.md](docs/DATA.md): data sources, processing pipeline, file formats, licences and attribution
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): code layout and rendering techniques

---

## Deutsch: Kurzanleitung

**Start:** `powershell -ExecutionPolicy Bypass -File run.ps1` im Projektordner ausführen. Der Browser öffnet http://127.0.0.1:8777/. Nach 1–2 Minuten erscheinen die ersten Wolken, und die Zeitleiste füllt sich nach und nach mit den letzten 6 Stunden.

**Bedienung:**
- Ziehen dreht den Globus, das Mausrad zoomt, Ziehen mit der mittleren Maustaste neigt die Ansicht.
- Ein Klick auf den Globus zeigt Wolkenober- und -untergrenze, Niederschlag und Wind am Ort.
- Leertaste spielt ab, die Pfeiltasten gehen Bild für Bild. „Live“ folgt dem neuesten Satellitenbild.
- Links liegen alle Einstellungen. Die Sprache schaltest du oben rechts (DE/EN) oder unter „Sprache & Einheiten“ um.

**Rohdaten (optional):**
1. Kostenloses EUMETSAT-Konto anlegen und den API-Schlüssel in `.env` eintragen (Vorlage: `.env.example`).
2. `pip install -r requirements-raw.txt` ausführen.
3. Im Bereich „Rohdaten (EUMETSAT L1C)“ einen Zeitpunkt verarbeiten.

Pro Zeitpunkt werden etwa 270 MB geladen. Danach gibt es eigene Komposite und eigene Wolkenhöhen für ganz Europa, auch für historische Termine.

**Datenquellen und Lizenzen:** siehe [docs/DATA.md](docs/DATA.md). Die Quellenangaben stehen in der Fußzeile der App.
