# Installation guide

This guide is for everyone, no programming knowledge needed. *Deutsche Anleitung weiter unten.*

Weathervisionaires runs **on your own computer**. A small program (the "server") downloads the newest satellite and weather data, and your web browser shows it as a 3D globe. Nothing is uploaded and no account is needed.

## What you need

| | |
|---|---|
| Computer | Windows 10/11, macOS 12+ or Linux. 8 GB RAM recommended |
| Graphics | Any graphics chip from roughly 2016 or newer. The browser must support **WebGL 2**; check at https://get.webgl.org/webgl2/ |
| Browser | Current Chrome, Edge or Firefox (Safari 16+ works too) |
| Python | Version **3.11 or newer** (free, see step 1) |
| Internet | Needed all the time: the app loads live data, maps and terrain |
| Disk space | About 2 GB (program, packages and up to 24 h of cached weather data) |

## Windows

### 1. Install Python (once)

1. Open https://www.python.org/downloads/ and click **Download Python 3.x**.
2. Run the installer. **Tick "Add python.exe to PATH"** at the bottom of the first screen, then click **Install Now**.

Already have Python 3.11+? Skip this step.

### 2. Get the program

- **ZIP:** unpack it, for example to `Documents\Weathervisionaires`.
- **Git:** `git clone <repository address> Weathervisionaires`

### 3. Start it

1. Open the `Weathervisionaires` folder in Explorer.
2. Right-click `run.ps1` → **Run with PowerShell**. Or open PowerShell in the folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File run.ps1
```

- **The first start takes 1–3 minutes.** It creates a private Python environment (`.venv`) and installs the packages.
- Your browser then opens **http://127.0.0.1:8777/**.
- At the very first start the satellite data is still downloading. After about 1–2 minutes the first clouds appear, and the timeline fills with the last 6 hours over the next minutes.
- **Keep the PowerShell window open** while you use the app. Closing it stops the program.

**Next time:** just run `run.ps1` again. It starts in a few seconds.

## macOS and Linux

1. Install Python 3.11+.
   - **macOS:** installer from https://www.python.org/downloads/, or `brew install python`.
   - **Ubuntu/Debian:** `sudo apt install python3 python3-venv`.
2. Open a terminal in the `Weathervisionaires` folder and run:

```sh
chmod +x run.sh
./run.sh
```

3. Open http://127.0.0.1:8777/ if the browser doesn't open by itself.

## First steps in the app

- **Move the globe:**
  - Left-drag rotates, the mouse wheel zooms.
  - Middle-drag or Ctrl + left-drag tilts the view.
  - The camera buttons under **Map & view** jump to Europe, Germany or the Alps.
- **Click anywhere on the globe** to see cloud top and base height, rain and wind at that spot.
- **Timeline at the bottom:**
  - ▶ plays the last hours. **Live** jumps to the newest satellite image.
  - The yellow ticks are the radar forecast up to 2 hours ahead.
- **Settings panel** (left; the **Settings** button shows or hides it):
  - 3D cloud style, vertical exaggeration, colours.
  - Radar, lightning, storm cells, wind.
  - Language **DE/EN** (also the button at the top right) and units.
- **Too slow?** Under **Performance** choose **Low**, or switch **3D clouds → Display** to **Relief**.

## Updating

Replace the program files with the new version, or run `git pull`. Keep `.venv`, `data` and `.env`. The start script notices when `requirements.txt` changed and installs the new packages by itself. If anything breaks, delete the `.venv` folder and start again for a clean install.

## Uninstalling

Delete the `Weathervisionaires` folder. Nothing else is installed except Python itself, which you can remove via *Settings → Apps* if you don't need it.

## Troubleshooting

| Problem | Solution |
|---|---|
| "Python 3.11 or newer was not found" | Install Python (step 1) and tick **Add python.exe to PATH**. Then open a *new* PowerShell window. |
| PowerShell says scripts are disabled | Start with `powershell -ExecutionPolicy Bypass -File run.ps1` as shown above. |
| Windows Firewall asks about Python | Choose **Cancel** / private networks only. The app only listens on your own computer (127.0.0.1). |
| "Address already in use" / port busy | Another program uses port 8777. Start with `run.ps1 --port 8790` and open http://127.0.0.1:8790/. |
| Browser shows "WebGL 2 not supported" | Update the browser and graphics driver; in Chrome/Edge enable *Settings → System → Use graphics acceleration*. |
| Globe is black or the page hangs on "Loading" | Check the internet connection. Corporate networks may block jsDelivr, NASA GIBS or Esri. |
| "Waiting for the first satellite data" stays for long | The DWD server may be slow. Watch the top bar: a red chip lists failing data sources (hover for details). |
| Clouds look wrong after experimenting | **About & data sources → Reset all settings**. |
| Very slow / laptop gets hot | **Performance → Low**, or **Relief** mode, or a smaller browser window. |

## Optional: own satellite raw-data processing (advanced)

Lets the app process the original EUMETSAT measurements itself: 3D clouds for all of Europe, plus historical dates since September 2024. Each processed time step downloads **about 270 MB**.

1. Create a free account at https://user.eumetsat.int and copy your API key and secret from https://api.eumetsat.int/api-key/.
2. In the program folder, copy `.env.example` to `.env`, open it in a text editor and fill in:
   ```
   EUMETSAT_CONSUMER_KEY=your-key
   EUMETSAT_CONSUMER_SECRET=your-secret
   ```
   Keep this file private; never share or upload it.
   On Windows you can instead run `powershell -ExecutionPolicy Bypass -File tools\set_eumetsat_key.ps1` and paste both values (hidden input).
3. Install the extra packages (a few hundred MB):
   - Windows: `.\.venv\Scripts\python -m pip install -r requirements-raw.txt`
   - macOS/Linux: `.venv/bin/python -m pip install -r requirements-raw.txt`
4. Restart the app. Open **Raw data (EUMETSAT L1C)** in the settings panel and click **Process latest time slot**, or pick a date.

---

# Installationsanleitung (Deutsch)

Weathervisionaires läuft **auf deinem eigenen Computer**. Ein kleines Programm lädt die neuesten Satelliten- und Wetterdaten, und dein Browser zeigt sie als 3D-Globus. Es wird nichts hochgeladen, und du brauchst kein Konto.

**Du brauchst:**
- Windows 10/11, macOS oder Linux.
- Einen aktuellen Browser (Chrome, Edge, Firefox) mit WebGL 2; Test unter https://get.webgl.org/webgl2/.
- **Python 3.11 oder neuer**.
- Eine Internetverbindung und etwa 2 GB freien Speicher.

## Windows

1. **Python installieren** (einmalig): https://www.python.org/downloads/ → *Download Python 3.x*. Im ersten Fenster des Installers unbedingt **„Add python.exe to PATH“** anhaken und dann *Install Now* klicken.
2. **Programm entpacken**, zum Beispiel nach `Dokumente\Weathervisionaires`.
3. **Starten:** Rechtsklick auf `run.ps1` → **Mit PowerShell ausführen**. Oder in PowerShell im Ordner:
   ```powershell
   powershell -ExecutionPolicy Bypass -File run.ps1
   ```
   - **Der erste Start dauert 1–3 Minuten**, weil die Pakete installiert werden. Danach öffnet sich **http://127.0.0.1:8777/**.
   - Nach 1–2 Minuten erscheinen die ersten Wolken. Die Zeitleiste füllt sich danach mit den letzten 6 Stunden.
   - **Das PowerShell-Fenster offen lassen**, solange du die App benutzt.

## macOS / Linux

Python 3.11+ installieren (macOS: python.org oder `brew install python`; Ubuntu: `sudo apt install python3 python3-venv`). Dann im Terminal im Programmordner:
```sh
chmod +x run.sh
./run.sh
```

## Bedienung

- **Globus bewegen:** Ziehen dreht, das Mausrad zoomt, die mittlere Maustaste (oder Strg + Ziehen) neigt die Ansicht.
- **Klick auf den Globus:** zeigt Wolkenober- und -untergrenze, Niederschlag und Wind am Ort.
- **Zeitleiste:** ▶ spielt ab, **Live** springt zum neuesten Bild. Die gelben Striche sind die Radar-Vorhersage bis +2 h.
- **Einstellungen links:** Wolkendarstellung, Überhöhung, Radar, Blitze, Gewitterzellen, Wind und Sprache (**DE/EN**, auch oben rechts).
- **Zu langsam?** Unter **Leistung** die Qualität **Niedrig** wählen oder bei 3D-Wolken **Relief** einstellen.

## Probleme

| Problem | Lösung |
|---|---|
| „Python 3.11 or newer was not found“ | Python installieren und dabei „Add python.exe to PATH“ anhaken; danach ein *neues* PowerShell-Fenster öffnen |
| Skripte sind deaktiviert | Mit `powershell -ExecutionPolicy Bypass -File run.ps1` starten |
| Firewall fragt nach Python | Abbrechen bzw. nur private Netzwerke zulassen; die App läuft nur lokal (127.0.0.1) |
| Port belegt | `run.ps1 --port 8790` und dann http://127.0.0.1:8790/ öffnen |
| „WebGL 2 nicht unterstützt“ | Browser und Grafiktreiber aktualisieren und die Hardwarebeschleunigung einschalten |
| Seite bleibt bei „Lade …“ hängen | Internetverbindung prüfen; Firmennetze sperren manchmal jsDelivr, NASA oder Esri |
| Darstellung verstellt | **Über & Datenquellen → Alle Einstellungen zurücksetzen** |

## Optional: eigene Rohdatenverarbeitung

Damit verarbeitet die App die originalen EUMETSAT-Messdaten selbst: 3D-Wolken für ganz Europa, auch für vergangene Termine seit 09/2024. Pro Zeitpunkt werden etwa 270 MB geladen.

1. Kostenloses Konto unter https://user.eumetsat.int anlegen und den API-Schlüssel unter https://api.eumetsat.int/api-key/ holen.
2. `.env.example` in `.env` kopieren und `EUMETSAT_CONSUMER_KEY` und `EUMETSAT_CONSUMER_SECRET` eintragen. Diese Datei niemals weitergeben.
3. Zusatzpakete installieren mit `.\.venv\Scripts\python -m pip install -r requirements-raw.txt`.
4. Die App neu starten. Im Bereich **Rohdaten (EUMETSAT L1C)** einen Zeitpunkt verarbeiten lassen.
