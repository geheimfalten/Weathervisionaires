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

- **Mouse:** drag to rotate, wheel to zoom, middle-drag or Ctrl + drag to tilt.
- **Start profile "Weather overview":** false-colour temperature (with a 0 °C line) and zones for rain, snowfall, freezing rain, thunderstorms, severe gusts and fog (DWD ICON-EU, hourly), event-coloured 3D clouds, city temperatures and official DWD warnings. Switch profiles, or what the app starts with, under *View*.
- **Quick layer bar** (top): Zones · Clouds · Satellite · Radar · Lightning · Cells · Wind · Cities. A click toggles; right-click or long-press opens that layer's settings.
- **Click the globe** for an anchored card with cloud top and base, rain rate, lightning nearby, the nearest storm cell and wind at all levels. Pin up to 3 cards to compare places; they update when the time changes.
- **Cities:** a minimalist overlay of the 186 cities with ≥ 500 000 inhabitants (Natural Earth), decluttered by population, in German or English. The minimum size is adjustable.
- **Timeline:** ▶ plays (it waits for frames to load), ⏮ ⏭ step, speed chips ½× to 4×, **Live** follows the newest image and shows its age. Coloured lanes show where satellite clouds, radar, radar nowcast (yellow, up to +2 h) and lightning data exist.
- **Icon rail** (left) opens one compact panel at a time: *Layers · 3D clouds · Time & source · View · Settings*. **Expert mode** (Settings) adds density, noise, cover threshold, ray steps, light steps and the depth-debug view.
- **Status chip** (top right): data age and health. A click lists every data source with its last update and any error.
- **Keyboard:** `?` help · Space play/pause · ← → frame · `L` live · `1`/`2`/`3` clouds off/relief/volume · `R`/`W`/`C` radar/wind/cities · Esc closes.
- **Performance display** (Settings) shows FPS, CPU and GPU milliseconds. The app renders on demand: when nothing moves, the volumetric clouds refine over 16 frames and then the GPU idles.
- The URL hash holds the camera position, so a view can be bookmarked. On phones the rail becomes a bottom tab bar with bottom-sheet panels.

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
| `WV_CLOUD_PRODUCTS` | mtg | `mtg,msg` also ingests the 15-min Meteosat-10 product |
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
- [docs/ROADMAP.md](docs/ROADMAP.md): Rust/WebGPU assessment, performance work, status of open features

---

## Deutsch: Kurzanleitung

**Start:** `powershell -ExecutionPolicy Bypass -File run.ps1` im Projektordner ausführen. Der Browser öffnet http://127.0.0.1:8777/. Nach 1–2 Minuten erscheinen die ersten Wolken, und die Zeitleiste füllt sich nach und nach mit den letzten 6 Stunden.

**Bedienung:**
- Ziehen dreht den Globus, das Mausrad zoomt, Ziehen mit der mittleren Maustaste neigt die Ansicht.
- Die Leiste oben schaltet Ebenen (Wolken, Satellit, Radar, Blitze, Zellen, Wind, Städte); Rechtsklick öffnet deren Einstellungen. `?` zeigt alle Tastenkürzel.
- Ein Klick auf den Globus zeigt Wolkenober- und -untergrenze, Niederschlag und Wind am Ort.
- Leertaste spielt ab, die Pfeiltasten gehen Bild für Bild. „Live“ folgt dem neuesten Satellitenbild.
- Links liegen alle Einstellungen. Die Sprache schaltest du oben rechts (DE/EN) oder unter „Sprache & Einheiten“ um.

**Rohdaten (optional):**
1. Kostenloses EUMETSAT-Konto anlegen und den API-Schlüssel in `.env` eintragen (Vorlage: `.env.example`).
2. `pip install -r requirements-raw.txt` ausführen.
3. Im Bereich „Rohdaten (EUMETSAT L1C)“ einen Zeitpunkt verarbeiten.

Pro Zeitpunkt werden etwa 270 MB geladen. Danach gibt es eigene Komposite und eigene Wolkenhöhen für ganz Europa, auch für historische Termine.

**Datenquellen und Lizenzen:** siehe [docs/DATA.md](docs/DATA.md). Die Quellenangaben stehen in der Fußzeile der App.

## License

The code in this repository is released under the **WTFPL** (Do What The Fuck You Want To Public License, v2). See [LICENSE](LICENSE). Use it however you please.

Things the code licence does not cover:
- **Weather and map data** loaded at runtime keeps its providers' terms: EUMETSAT, DWD, Open-Meteo (CC BY 4.0), Esri, NASA GIBS, EOX (CC BY-NC-SA) and OpenStreetMap. See [docs/DATA.md](docs/DATA.md) for attribution.
- **The city list** `web/data/cities500k.json` comes from Natural Earth (public domain).
- **The optional raw-data module** uses satpy, which is GPL-3.0. That matters only if you redistribute the app bundled together with satpy.
- **Dependencies** keep their own (MIT/BSD/Apache) licences.
