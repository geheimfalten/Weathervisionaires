// Bootstrap: globe, data tracks, layers, timeline and UI.
import * as Cesium from "cesium";
import { api, loadImage } from "./api.js";
import { Relief } from "./clouds/relief.js";
import { Volume } from "./clouds/volume.js";
import { ATTRIBUTION, CAMERA_PRESETS, IMAGERY, QUALITY } from "./config.js";
import { addOverlays, ImageDrape, SatelliteDrape } from "./drape.js";
import { TextureTrack, toMs } from "./frames.js";
import { applyDom, loadLanguages, onLanguage, t } from "./i18n.js";
import { Cells } from "./layers/cells.js";
import { Lightning } from "./layers/lightning.js";
import { Wind } from "./layers/wind.js";
import { settings } from "./state.js";
import { setTerrain } from "./terrain.js";
import { Timeline } from "./timeline.js";
import { Panel } from "./ui/panel.js";
import { fmtHeight, Legend, Probe, Status } from "./ui/widgets.js";
import { createViewer, flyTo, fpsMeter, makeBaseLayer, webglInfo } from "./viewer.js";

const EN_NAMES = { München: "Munich", Köln: "Cologne", Wien: "Vienna", Genf: "Geneva", Brüssel: "Brussels", Luxemburg: "Luxembourg",
  Kopenhagen: "Copenhagen", Göteborg: "Gothenburg", Warschau: "Warsaw", Krakau: "Kraków", Danzig: "Gdańsk", Prag: "Prague",
  Brünn: "Brno", Belgrad: "Belgrade", Bukarest: "Bucharest", Athen: "Athens", Kiew: "Kyiv", Rom: "Rome", Mailand: "Milan",
  Venedig: "Venice", Neapel: "Naples", Lissabon: "Lisbon", Algier: "Algiers" };

const testMode = new URLSearchParams(location.search).has("test");
const W = (window.__wv = { ready: false, errors: [], settings });
window.addEventListener("error", (e) => W.errors.push(String(e.message)));
window.addEventListener("unhandledrejection", (e) => W.errors.push(String(e.reason && e.reason.message ? e.reason.message : e.reason)));

async function main() {
  await loadLanguages();
  applyDom();
  document.getElementById("btn-lang").textContent = settings.get("lang").toUpperCase();
  document.getElementById("btn-lang").onclick = () => settings.set("lang", settings.get("lang") === "de" ? "en" : "de");

  const viewer = createViewer("globe", settings, { testMode });
  const scene = viewer.scene;
  W.viewer = viewer;
  const gl = webglInfo(scene);
  W.gl = gl;
  if (!gl.webgl2) {
    document.getElementById("loading").innerHTML = `<span>${t("ui.no_webgl2")}</span>`;
    return;
  }
  if (gl.software && !localStorage.getItem("wv.softwareChecked")) {
    settings.patch({ quality: "low", ...QUALITY.low });
    try { localStorage.setItem("wv.softwareChecked", "1"); } catch { /* ignore */ }
  }

  // --- globe basics ---------------------------------------------------------------------------
  setTerrain(viewer, settings.get("terrain"));
  scene.verticalExaggeration = settings.get("exaggeration");
  const overlays = addOverlays(viewer);
  overlays.show = settings.get("borders");
  const cities = scene.primitives.add(new Cesium.LabelCollection());
  const cityList = await (await fetch("data/cities.json")).json();
  const drawCities = () => {
    cities.removeAll();
    const en = settings.get("lang") === "en";
    for (const [name, lat, lon, rank] of cityList) {
      cities.add({
        position: Cesium.Cartesian3.fromDegrees(lon, lat, 300 * settings.get("exaggeration")),
        text: en ? EN_NAMES[name] || name : name, font: `${rank === 1 ? 13 : 11}px Segoe UI, sans-serif`,
        fillColor: Cesium.Color.WHITE.withAlpha(0.92), outlineColor: Cesium.Color.BLACK.withAlpha(0.85), outlineWidth: 3,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE, verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, rank === 1 ? 9e6 : rank === 2 ? 3e6 : 1.2e6),
        disableDepthTestDistance: 2.5e5,
      });
    }
    cities.show = settings.get("cities");
  };
  drawCities();
  onLanguage(drawCities);

  document.getElementById("attribution").innerHTML = ATTRIBUTION
    .map(([txt, url]) => (url ? `<a href="${url}" target="_blank" rel="noopener">${txt}</a>` : txt)).join(" · ");

  // camera: URL hash > default preset
  const hash = location.hash.slice(1).split(",").map(Number);
  if (hash.length === 5 && hash.every(Number.isFinite)) {
    flyTo(viewer, { lon: hash[0], lat: hash[1], height: hash[2], heading: hash[3], pitch: hash[4] }, 0);
  } else flyTo(viewer, CAMERA_PRESETS.germany, 0);
  viewer.camera.moveEnd.addEventListener(() => {
    const c = viewer.camera.positionCartographic;
    const h = [Cesium.Math.toDegrees(c.longitude).toFixed(3), Cesium.Math.toDegrees(c.latitude).toFixed(3), Math.round(c.height),
      Cesium.Math.toDegrees(viewer.camera.heading).toFixed(1), Cesium.Math.toDegrees(viewer.camera.pitch).toFixed(1)];
    history.replaceState(null, "", `${location.pathname}${location.search}#${h.join(",")}`);
  });

  // --- data tracks and layers -----------------------------------------------------------------
  const fields = new TextureTrack(scene, { maxTextures: 12 });
  const colors = new TextureTrack(scene, { maxTextures: 8 });
  const rain = new TextureTrack(scene, { maxTextures: 6, maxGapMin: 8, prefetch: 1 });
  const relief = new Relief(viewer);
  const volume = new Volume(viewer);
  const satDrape = new SatelliteDrape(viewer);
  const radarDrape = new ImageDrape(viewer);
  const lightning = new Lightning(viewer);
  const cells = new Cells(viewer);
  const wind = new Wind(viewer);
  const timeline = new Timeline();
  const probe = new Probe(document.getElementById("probe"));
  const legend = new Legend(document.getElementById("legend"));
  const status = new Status();
  const fps = fpsMeter(scene);
  Object.assign(W, { fields, colors, rain, relief, volume, timeline, measureFps: (ms) => fps.measure(ms) });
  legend.init().then(() => renderLegend());

  let catalog = null, grid = null, rainGrid = null, health = null;
  const lists = { clouds: [], radar: [], lightning: [], cells: [] };

  viewer.onRenderError = () => {
    volume.enabled = false;
    settings.set("cloudMode", "relief");
    status.warn.classList.remove("hidden");
    status.warn.textContent = "Render error: volumetric clouds disabled";
  };

  const plxSuffix = () => (settings.get("parallax") ? "_plx" : "");
  const product = () => settings.get("product");

  async function refreshCatalog() {
    try { catalog = await api.catalog(); } catch (e) { console.warn(e); return; }
    W.catalog = catalog;
    const P = catalog.products || {};
    lists.clouds = (P[product()] || []).map((f) => ({ ...f, t: toMs(f.time) }));
    if (!lists.clouds.length && product() !== "mtg" && P.mtg) { settings.set("product", "mtg"); return refreshCatalog(); }
    lists.radar = (P.radar || []).filter((f) => !f.stale && (settings.get("nowcast") || !f.forecast)).map((f) => ({ ...f, t: toMs(f.time) }));
    lists.lightning = (P.lightning || []).map((f) => ({ ...f, t: toMs(f.time) }));
    lists.cells = (P.cells || []).map((f) => ({ ...f, t: toMs(f.time) }));
    fields.setFrames(lists.clouds, (fid) => api.asset(product(), fid, `field${plxSuffix()}.png`));
    const colorAsset = product() === "l1c" ? "img_true_color" : "img_rgb_geocolour";
    colors.setFrames(lists.clouds.filter((f) => f.assets.includes(colorAsset)),
      (fid) => api.asset(product(), fid, `${colorAsset}${plxSuffix()}.jpg`));
    rain.setFrames(lists.radar, (fid) => api.asset("radar", fid, "value.png"));
    if (!grid && lists.clouds.length) {
      const m = await api.json(product(), lists.clouds[lists.clouds.length - 1].fid, "meta.json");
      grid = m.grid;
      relief.build(grid);
    }
    if (!rainGrid && lists.radar.length) {
      rainGrid = (await api.json("radar", lists.radar[0].fid, "meta.json")).grid;
    }
    const obs = lists.clouds.map((f) => f.t);
    const fc = settings.get("radar") && settings.get("nowcast") ? lists.radar.filter((f) => f.forecast).map((f) => f.t) : [];
    timeline.setRange({ obs, forecast: fc, liveTime: obs.length ? obs[obs.length - 1] : undefined });
    status.setAge(obs.length ? obs[obs.length - 1] : null);
    document.getElementById("loading").querySelector("span").textContent = lists.clouds.length ? t("ui.loading") : t("ui.waiting");
    updateLayers(timeline.t, true);
  }

  async function refreshHealth() {
    try { health = await api.health(); status.setHealth(health); panel.updateRaw(health.raw); } catch { /* server restarting */ }
  }

  // --- per-time updates (cheap work only; heavy work debounced) ------------------------------------
  let fieldPixels = null, fieldPixelsKey = null;
  async function heightSampler() {
    const cur = fields.current;
    if (!cur.a || !grid) return null;
    const url = api.asset(product(), cur.a.fid, `field${plxSuffix()}.png`);
    if (fieldPixelsKey !== url) {
      const img = await loadImage(url);
      const c = new OffscreenCanvas(img.width, img.height);
      const g = c.getContext("2d", { willReadFrequently: true });
      g.drawImage(img, 0, 0);
      fieldPixels = g.getImageData(0, 0, img.width, img.height).data;
      fieldPixelsKey = url;
    }
    const e = grid.edges, w = grid.width, h = grid.height;
    return (lat, lon) => {
      const col = Math.floor(((lon - e.west) / (e.east - e.west)) * w), row = Math.floor(((e.north - lat) / (e.north - e.south)) * h);
      if (col < 0 || row < 0 || col >= w || row >= h) return null;
      const k = (row * w + col) * 4;
      return fieldPixels[k + 1] > 60 ? fieldPixels[k] * 60 : null;
    };
  }

  const nearest = (list, tt, maxMin) => {
    let best = null, bd = Infinity;
    for (const f of list) { const d = Math.abs(f.t - tt); if (d < bd) { bd = d; best = f; } }
    return best && bd <= maxMin * 60000 ? best : null;
  };
  const latestBefore = (list, tt, maxMin) => {
    let best = null;
    for (const f of list) if (f.t <= tt + 1000) best = f;
    return best && tt - best.t <= maxMin * 60000 ? best : null;
  };

  let layerTimer = null;
  function updateLayers(tt, now = false) {
    clearTimeout(layerTimer);
    layerTimer = setTimeout(async () => {
      const s = settings.v;
      // 2D satellite drape (snap to the product's period)
      const im = IMAGERY.find((i) => i.key === s.imagery2d);
      if (im) {
        const p = im.period * 60000;
        const snapped = new Date(Math.floor(Math.min(tt, Date.now() - 20 * 60000) / p) * p).toISOString().replace(".000", "");
        satDrape.update(im.layer, snapped, s.imageryOpacity);
      } else satDrape.update(null);
      // radar drape
      const rf = s.radar ? nearest(lists.radar, tt, 6) : null;
      radarDrape.update(rf && rainGrid ? api.asset("radar", rf.fid, "drape.png") : null, rainGrid, s.radarOpacity);
      overlays.raise();
      // lightning
      lightning.show = s.lightning;
      const lf = s.lightning ? latestBefore(lists.lightning, tt, 15) : null;
      if (lf) {
        const pts = await api.json("lightning", lf.fid, "flashes.json").catch(() => []);
        lightning.setData(`${lf.fid}|${s.exaggeration}`, pts, await heightSampler().catch(() => null), s.exaggeration);
      } else lightning.setData("none", [], null, 1);
      // storm cells
      cells.show = s.cells;
      const cf = s.cells ? latestBefore(lists.cells, tt, 15) : null;
      if (cf) cells.setData(cf.fid, await api.json("cells", cf.fid, "cells.json").catch(() => null), s.exaggeration, s.cellLabels, fmtHeight);
      else cells.setData("none", null, 1, false, fmtHeight);
      // wind
      wind.show = s.wind;
      if (s.wind && catalog && catalog.wind) wind.setField(catalog.wind, s.windLevel, tt, s.windLines, s.exaggeration);
    }, now ? 0 : 120);
  }

  timeline.onChange((tt) => {
    viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(tt));
    updateLayers(tt);
  });

  // --- render loop hook ----------------------------------------------------------------------
  const dayLight = new Cesium.DirectionalLight({ direction: new Cesium.Cartesian3(0, 0, -1) });
  const sunLight = new Cesium.SunLight();
  scene.preRender.addEventListener(() => {
    timeline.tick();
    const s = settings.v;
    const tt = timeline.t;
    fields.update(tt);
    colors.update(tt);
    rain.update(tt);
    if (s.lighting === "day") {
      const c = viewer.camera.positionWC;
      const up = Cesium.Cartesian3.normalize(c, new Cesium.Cartesian3());
      const east = Cesium.Cartesian3.cross(Cesium.Cartesian3.UNIT_Z, up, new Cesium.Cartesian3());
      const dir = Cesium.Cartesian3.add(Cesium.Cartesian3.negate(up, up), Cesium.Cartesian3.multiplyByScalar(Cesium.Cartesian3.normalize(east, east), 0.45, east), new Cesium.Cartesian3());
      dayLight.direction = Cesium.Cartesian3.normalize(dir, dir);
      scene.light = dayLight;
    } else scene.light = sunLight;
    const mode = s.cloudMode;
    relief.show = mode === "relief";
    if (mode === "relief") relief.update({ fields, colors, exag: s.exaggeration, alpha: s.reliefAlpha, threshold: s.coverThreshold, colorMode: s.cloudColor });
    if (mode === "volume") { volume.ensure(s.resScale); volume.update({ fields, colors, rain, rainGrid, grid, s }); }
    volume.enabled = mode === "volume" && fields.current.ready;
    lightning.animate();
    if (s.wind) wind.animate(s.windSpeed);
    status.setFps(fps.fps, s.showFps);
  });

  // --- settings reactions ----------------------------------------------------------------------
  settings.on("exaggeration", (v) => { scene.verticalExaggeration = v; drawCities(); updateLayers(timeline.t, true); });
  settings.on("terrain", (v) => setTerrain(viewer, v));
  settings.on("basemap", (v) => {
    const old = viewer.imageryLayers.get(0);
    viewer.imageryLayers.add(makeBaseLayer(v), 0);
    viewer.imageryLayers.remove(old, true);
  });
  settings.on("borders", (v) => { overlays.show = v; });
  settings.on("cities", (v) => { cities.show = v; });
  settings.on("atmosphere", (v) => { scene.skyAtmosphere.show = v; scene.globe.showGroundAtmosphere = v; scene.fog.enabled = v; });
  settings.on("lighting", (v) => { scene.globe.enableLighting = v === "sun"; });
  scene.globe.enableLighting = settings.get("lighting") === "sun";
  settings.on(["parallax", "product", "nowcast", "radar"], () => { grid = null; fieldPixelsKey = null; refreshCatalog(); });
  settings.on(["imagery2d", "imageryOpacity", "radarOpacity", "lightning", "cells", "cellLabels", "wind", "windLevel", "windLines"], () => updateLayers(timeline.t, true));
  settings.on(["cloudColor", "cloudMode", "radar", "wind", "heightUnit", "speedUnit"], () => renderLegend());
  settings.on("windowHours", () => refreshCatalog());
  onLanguage(() => {
    renderLegend();
    timeline.emit();
    document.getElementById("btn-lang").textContent = settings.get("lang").toUpperCase();
    status.setAge(lists.clouds.length ? lists.clouds[lists.clouds.length - 1].t : null);
  });
  function renderLegend() {
    legend.render({ cloudColor: settings.get("cloudColor"), cloudMode: settings.get("cloudMode"), radar: settings.get("radar"),
      wind: settings.get("wind"), windBins: Wind.legend() });
  }

  // --- panel + probe ---------------------------------------------------------------------------
  const panel = new Panel(document.getElementById("panel"), {
    products: () => {
      const have = Object.keys((catalog && catalog.products) || {}).filter((p) => ["mtg", "msg", "l1c"].includes(p));
      return have.length ? have : ["mtg"];
    },
    flyTo: (k) => flyTo(viewer, CAMERA_PRESETS[k]),
    rawState: () => health && health.raw,
    rawProcess: async (time) => {
      await fetch(`api/raw/process${time ? `?time=${encodeURIComponent(time)}` : ""}`, { method: "POST" });
      refreshHealth();
    },
  });

  const handler = new Cesium.ScreenSpaceEventHandler(scene.canvas);
  handler.setInputAction((e) => {
    const ray = viewer.camera.getPickRay(e.position);
    const pos = ray && scene.globe.pick(ray, scene);
    if (!pos) { probe.hide(); return; }
    const c = Cesium.Cartographic.fromCartesian(pos);
    probe.show(Cesium.Math.toDegrees(c.latitude), Cesium.Math.toDegrees(c.longitude), new Date(timeline.t).toISOString(), settings.get("parallax"));
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  // --- start -----------------------------------------------------------------------------------
  await refreshCatalog();
  refreshHealth();
  setInterval(refreshCatalog, 60000);
  setInterval(refreshHealth, 60000);
  const done = () => { document.getElementById("loading").classList.add("done"); W.ready = true; };
  if (lists.clouds.length) {
    const wait = setInterval(() => { if (fields.current.ready) { clearInterval(wait); done(); } }, 200);
    setTimeout(() => { clearInterval(wait); done(); }, 15000);
  } else {
    const wait = setInterval(async () => { if (lists.clouds.length) { clearInterval(wait); done(); } }, 2000);
  }
}

main().catch((e) => {
  console.error(e);
  W.errors.push(String(e && e.message ? e.message : e));
  document.getElementById("loading").innerHTML = `<span>Error: ${e && e.message ? e.message : e}</span>`;
});
