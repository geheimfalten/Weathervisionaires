// Bootstrap: globe, data tracks, layers, timeline and UI.
import * as Cesium from "cesium";
import { api, loadImage } from "./api.js";
import { Relief } from "./clouds/relief.js";
import { MAX_ACCUM, Volume } from "./clouds/volume.js";
import { ATTRIBUTION, CAMERA_PRESETS, IMAGERY, QUALITY } from "./config.js";
import { addOverlays, drapeState, ImageDrape, SatelliteDrape } from "./drape.js";
import { pendingUploads, pumpUploads, TextureTrack, toMs } from "./frames.js";
import { applyDom, loadLanguages, onLanguage, t } from "./i18n.js";
import { Cells } from "./layers/cells.js";
import { Cities } from "./layers/cities.js";
import { Lightning } from "./layers/lightning.js";
import { Wind } from "./layers/wind.js";
import { Warnings, ZoneValues } from "./layers/zones.js";
import { settings } from "./state.js";
import { setTerrain } from "./terrain.js";
import { Timeline } from "./timeline.js";
import { coach, renderHelp, Shell } from "./ui/shell.js";
import { distanceKm, fmtHeight, Hud, Legend, Probes, Status } from "./ui/widgets.js";
import { createViewer, flyTo, fpsMeter, makeBaseLayer, webglInfo } from "./viewer.js";

const testMode = new URLSearchParams(location.search).has("test");
const W = (window.__wv = { ready: false, errors: [], settings });
window.addEventListener("error", (e) => W.errors.push(String(e.message)));
window.addEventListener("unhandledrejection", (e) => W.errors.push(String(e.reason && e.reason.message ? e.reason.message : e.reason)));

async function main() {
  await loadLanguages();
  applyDom();
  const langBtn = document.getElementById("btn-lang");
  langBtn.textContent = settings.get("lang").toUpperCase();
  langBtn.onclick = () => settings.set("lang", settings.get("lang") === "de" ? "en" : "de");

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
  const cities = new Cities(viewer, document.getElementById("cities"));
  await cities.load("data/cities500k.json");
  const configureCities = () => cities.configure({ show: settings.get("cities"), minPop: settings.get("cityMinPop"),
    lang: settings.get("lang"), exag: settings.get("exaggeration") });
  configureCities();
  W.cities = cities;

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
  const fields = new TextureTrack(scene, { maxTextures: 12, mipmap: true });
  const colors = new TextureTrack(scene, { maxTextures: 8 });
  const rain = new TextureTrack(scene, { maxTextures: 6, maxGapMin: 8, prefetch: 1 });
  const zones = new TextureTrack(scene, { maxTextures: 4, maxGapMin: 95, prefetch: 0 });
  const zoneValues = new ZoneValues();
  const warnings = new Warnings(viewer, document.getElementById("warnings"));
  const relief = new Relief(viewer);
  const volume = new Volume(viewer);
  const satDrape = new SatelliteDrape(viewer);
  const radarDrape = new ImageDrape(viewer);
  const zonesDrape = new ImageDrape(viewer);
  zonesDrape.sw.insertIndex = () => 1;          // directly on the base map, below radar and borders
  const lightning = new Lightning(viewer);
  const cells = new Cells(viewer);
  const wind = new Wind(viewer);
  const timeline = new Timeline();
  const legend = new Legend(document.getElementById("legend"));
  const status = new Status();
  const fps = fpsMeter(scene);
  let forceRender = 0;
  Object.assign(W, {
    zones, zoneValues, warnings, fields, colors, rain, relief, volume, timeline,
    // measuring FPS needs continuous rendering (render-on-demand would otherwise idle)
    measureFps: async (ms = 5000) => { forceRender++; try { return await fps.measure(ms); } finally { forceRender--; } },
  });
  legend.init().then(() => renderLegend());

  let catalog = null, grid = null, rainGrid = null, zonesGrid = null, health = null;
  const lists = { clouds: [], radar: [], lightning: [], cells: [], zones: [] };
  const current = { flashes: [], cells: null, flashFid: null };

  viewer.onRenderError = () => {
    volume.enabled = false;
    settings.set("cloudMode", "relief");
    W.errors.push("Render error: volumetric clouds disabled");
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
    if (!rainGrid && lists.radar.length) rainGrid = (await api.json("radar", lists.radar[0].fid, "meta.json")).grid;
    lists.zones = (P.zones || []).map((f) => ({ ...f, t: toMs(f.time) }));
    zones.setFrames(lists.zones, (fid) => api.asset("zones", fid, "cloud.png"));
    if (!zonesGrid && lists.zones.length) zonesGrid = (await api.json("zones", lists.zones[0].fid, "meta.json")).grid;
    const obs = lists.clouds.map((f) => f.t);
    const showRadar = settings.get("radar");
    timeline.setRange({
      clouds: obs,
      radar: showRadar ? lists.radar.filter((f) => !f.forecast).map((f) => f.t) : [],
      nowcast: showRadar && settings.get("nowcast") ? lists.radar.filter((f) => f.forecast).map((f) => f.t) : [],
      lightning: settings.get("lightning") ? lists.lightning.map((f) => f.t) : [],
    }, obs.length ? obs[obs.length - 1] : undefined);
    status.setAge(obs.length ? obs[obs.length - 1] : null);
    document.getElementById("loading").querySelector("span").textContent = lists.clouds.length ? t("ui.loading") : t("ui.waiting");
    updateLayers(timeline.t, true);
    scene.requestRender();
  }

  async function refreshHealth() {
    try { health = await api.health(); status.setHealth(health); shell.updateRaw(health.raw); } catch { /* server restarting */ }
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
      // temperature + event zones, city temperatures, warnings
      const zf = nearest(lists.zones, tt, 95);
      zonesDrape.update(s.zones && zf && zonesGrid ? api.asset("zones", zf.fid, "color.png") : null, zonesGrid, s.zonesOpacity);
      if (zf && zonesGrid) {
        const fresh = await zoneValues.load(api.asset("zones", zf.fid, "value.png"), zonesGrid).catch(() => false);
        if (fresh || current.cityWeather !== s.zones) {
          current.cityWeather = s.zones;
          cities.setWeather(s.zones ? (lat, lon) => zoneValues.at(lat, lon) : null);
        }
      }
      const wKey = `${s.warnings}|${Math.floor(tt / 600000)}|${(health && health.now) || ""}`;
      if (wKey !== current.warnKey) {
        current.warnKey = wKey;
        if (s.warnings) current.warnings = await fetch("api/warnings").then((r) => r.json()).catch(() => current.warnings || []);
        warnings.set({ data: current.warnings || [], visible: s.warnings, t: tt });
        renderLegend();
      }
      // radar drape
      const rf = s.radar ? nearest(lists.radar, tt, 6) : null;
      radarDrape.update(rf && rainGrid ? api.asset("radar", rf.fid, "drape.png") : null, rainGrid, s.radarOpacity);
      overlays.raise();
      // lightning (last 15 min, keep the points for the probe)
      lightning.show = s.lightning;
      const lf = s.lightning ? latestBefore(lists.lightning, tt, 15) : null;
      if (lf) {
        if (current.flashFid !== lf.fid) {
          current.flashes = await api.json("lightning", lf.fid, "flashes.json").catch(() => []);
          current.flashFid = lf.fid;
        }
        lightning.setData(`${lf.fid}|${s.exaggeration}`, current.flashes, await heightSampler().catch(() => null), s.exaggeration);
      } else { lightning.setData("none", [], null, 1); current.flashes = []; current.flashFid = null; }
      // storm cells
      cells.show = s.cells;
      const cf = s.cells ? latestBefore(lists.cells, tt, 15) : null;
      current.cells = cf ? await api.json("cells", cf.fid, "cells.json").catch(() => null) : null;
      if (cf) cells.setData(cf.fid, current.cells, s.exaggeration, s.cellLabels, fmtHeight);
      else cells.setData("none", null, 1, false, fmtHeight);
      // wind
      wind.show = s.wind;
      if (s.wind && catalog && catalog.wind) wind.setField(catalog.wind, s.windLevel, tt, s.windLines, s.exaggeration);
      scene.requestRender();
    }, now ? 0 : 120);
  }

  let probeTimer = null;
  timeline.onChange((tt) => {
    viewer.clock.currentTime = Cesium.JulianDate.fromDate(new Date(tt));
    updateLayers(tt);
    clearTimeout(probeTimer);
    probeTimer = setTimeout(() => probes.refreshAll(), 400);
    scene.requestRender();
  });
  // playback buffering: hold the time cursor until the next frame's textures are on the GPU
  timeline.canAdvance = (tt) => fields.isReady(tt);

  // --- render loop hook ----------------------------------------------------------------------
  const dayLight = new Cesium.DirectionalLight({ direction: new Cesium.Cartesian3(0, 0, -1) });
  const sunLight = new Cesium.SunLight();
  let lastCam = "";
  scene.preRender.addEventListener(() => {
    timeline.tick();
    pumpUploads();
    const s = settings.v;
    const tt = timeline.t;
    const playing = timeline.playing;
    drapeState.playing = playing;
    fields.update(tt, playing ? 5 : 2);
    colors.update(tt, playing ? 4 : 2);
    rain.update(tt);
    if (s.cloudColor === "zones") zones.update(tt);
    if (s.lighting === "day") {
      const c = viewer.camera.positionWC;
      const up = Cesium.Cartesian3.normalize(c, new Cesium.Cartesian3());
      const east = Cesium.Cartesian3.cross(Cesium.Cartesian3.UNIT_Z, up, new Cesium.Cartesian3());
      const dir = Cesium.Cartesian3.add(Cesium.Cartesian3.negate(up, up), Cesium.Cartesian3.multiplyByScalar(Cesium.Cartesian3.normalize(east, east), 0.45, east), new Cesium.Cartesian3());
      dayLight.direction = Cesium.Cartesian3.normalize(dir, dir);
      scene.light = dayLight;
    } else scene.light = sunLight;
    const p = viewer.camera.positionWC, d = viewer.camera.directionWC;
    const camKey = `${p.x.toFixed(0)},${p.y.toFixed(0)},${p.z.toFixed(0)},${d.x.toFixed(4)},${d.y.toFixed(4)}`;
    const moving = camKey !== lastCam || playing;
    lastCam = camKey;
    const mode = s.cloudMode;
    relief.show = mode === "relief";
    if (mode === "relief") relief.update({ fields, colors, exag: s.exaggeration, alpha: s.reliefAlpha * (s.cloudColor === "zones" ? 0.5 : 1), threshold: s.coverThreshold, colorMode: s.cloudColor });
    if (mode === "volume") { volume.ensure(s.resScale); volume.update({ fields, colors, rain, rainGrid, zones, zonesGrid, grid, s, moving }); }
    volume.enabled = mode === "volume" && fields.current.ready;
    lightning.animate();
    if (s.wind) wind.animate(s.windSpeed);
  });

  // render on demand: keep requesting frames only while something animates or converges
  const animating = () => forceRender > 0 || timeline.playing || volume.accumulating || drapeState.fading
    || pendingUploads() > 0 || (settings.get("wind") && wind.coll.length > 0) || lightning.animating;
  (function animator() {
    if (animating()) scene.requestRender();
    requestAnimationFrame(animator);
  })();

  // --- settings reactions ----------------------------------------------------------------------
  settings.on("*", () => scene.requestRender());
  settings.on("exaggeration", (v) => { scene.verticalExaggeration = v; configureCities(); updateLayers(timeline.t, true); });
  settings.on(["cities", "cityMinPop", "lang"], () => configureCities());
  settings.on("terrain", (v) => setTerrain(viewer, v));
  settings.on("basemap", (v) => {
    const old = viewer.imageryLayers.get(0);
    viewer.imageryLayers.add(makeBaseLayer(v), 0);
    viewer.imageryLayers.remove(old, true);
  });
  settings.on("borders", (v) => { overlays.show = v; });
  settings.on("atmosphere", (v) => { scene.skyAtmosphere.show = v; scene.globe.showGroundAtmosphere = v; scene.fog.enabled = v; });
  settings.on("lighting", (v) => { scene.globe.enableLighting = v === "sun"; });
  scene.globe.enableLighting = settings.get("lighting") === "sun";
  settings.on("cloudMode", (v) => { if (v !== "off") settings.set("lastCloudMode", v); });
  settings.on("imagery2d", (v) => { if (v !== "off") settings.set("lastImagery", v); });
  settings.on(["parallax", "product", "nowcast", "radar", "lightning"], () => { grid = null; fieldPixelsKey = null; refreshCatalog(); });
  settings.on(["zones", "zonesOpacity", "warnings", "imagery2d", "imageryOpacity", "radarOpacity", "cells", "cellLabels", "wind", "windLevel", "windLines"], () => updateLayers(timeline.t, true));
  settings.on(["zones", "warnings", "cloudColor", "cloudMode", "radar", "wind", "heightUnit", "speedUnit"], () => renderLegend());
  settings.on(["heightUnit", "speedUnit", "parallax"], () => probes.refreshAll());
  settings.on("windowHours", () => refreshCatalog());
  settings.on("showFps", (v) => hud.setVisible(v));
  onLanguage(() => {
    renderLegend();
    timeline.renderSpeed();
    timeline.render();
    timeline.emit();
    langBtn.textContent = settings.get("lang").toUpperCase();
    status.render();
    probes.refreshAll();
  });
  function renderLegend() {
    legend.render({ cloudColor: settings.get("cloudColor"), cloudMode: settings.get("cloudMode"), radar: settings.get("radar"),
      wind: settings.get("wind"), windBins: Wind.legend(), zones: settings.get("zones"),
      warnings: settings.get("warnings") ? warnings.active() : [] });
  }

  // --- shell, probes, HUD ----------------------------------------------------------------------
  const helpEl = document.getElementById("help");
  const shell = new Shell({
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
    help: (show = true) => renderHelp(helpEl, show),
    live: () => timeline.setLive(true),
  });
  W.shell = shell;

  const probes = new Probes(viewer, document.getElementById("probes"), {
    time: () => timeline.t,
    zoneAt: (lat, lon) => zoneValues.at(lat, lon),
    plx: () => settings.get("parallax"),
    lightningNear: (lat, lon) => (settings.get("lightning")
      ? current.flashes.filter((f) => distanceKm(lat, lon, f.lat, f.lon) <= 20).reduce((n, f) => n + (f.n || 1), 0) : null),
    nearestCell: (lat, lon) => {
      if (!settings.get("cells") || !current.cells) return null;
      let best = null;
      for (const c of current.cells.cells || []) {
        const km = distanceKm(lat, lon, c.lat, c.lon);
        if (km <= 50 && (!best || km < best.km)) best = { ...c, km };
      }
      return best;
    },
  });
  W.probes = probes;

  const hud = new Hud(scene, document.getElementById("hud"), () =>
    `MODE  ${settings.get("cloudMode")}  steps ${volume.u.steps}  ${settings.get("cloudMode") === "volume" ? `accum ${Math.min(volume.n, MAX_ACCUM)}/${MAX_ACCUM}` : ""}\n`
    + `TEX   uploads ${pendingUploads()}  render ${animating() ? "active" : "on demand"}`);
  hud.setVisible(settings.get("showFps"));
  W.hud = hud;

  const handler = new Cesium.ScreenSpaceEventHandler(scene.canvas);
  handler.setInputAction((e) => {
    const ray = viewer.camera.getPickRay(e.position);
    const pos = ray && scene.globe.pick(ray, scene);
    if (!pos) return;
    const c = Cesium.Cartographic.fromCartesian(pos);
    probes.add(Cesium.Math.toDegrees(c.latitude), Cesium.Math.toDegrees(c.longitude));
  }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

  // --- start -----------------------------------------------------------------------------------
  await refreshCatalog();
  refreshHealth();
  setInterval(refreshCatalog, 60000);
  setInterval(refreshHealth, 60000);
  setInterval(() => { status.render(); timeline.updateLivePill(); }, 30000);
  const done = () => {
    if (W.ready) return;
    document.getElementById("loading").classList.add("done");
    W.ready = true;
    if (!testMode) coach(document.getElementById("coach"));
    scene.requestRender();
  };
  const wait = setInterval(() => {
    scene.requestRender();
    if (lists.clouds.length && fields.current.ready) { clearInterval(wait); done(); }
  }, 250);
  setTimeout(() => { if (lists.clouds.length) { clearInterval(wait); done(); } }, 15000);
}

main().catch((e) => {
  console.error(e);
  W.errors.push(String(e && e.message ? e.message : e));
  document.getElementById("loading").innerHTML = `<span>Error: ${e && e.message ? e.message : e}</span>`;
});
