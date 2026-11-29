// Cesium Viewer setup without Cesium ion; render-error guard; FPS helper.
import * as Cesium from "cesium";
import { BASEMAPS } from "./config.js";

export function makeBaseLayer(key) {
  const b = BASEMAPS[key] || BASEMAPS.bluemarble;
  return new Cesium.ImageryLayer(new Cesium.UrlTemplateImageryProvider({
    url: b.url, maximumLevel: b.maximumLevel, credit: b.credit,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
  }));
}

export function createViewer(container, settings, { testMode = false } = {}) {
  const viewer = new Cesium.Viewer(container, {
    baseLayer: makeBaseLayer(settings.get("basemap")),
    terrainProvider: new Cesium.EllipsoidTerrainProvider(),
    geocoder: false, baseLayerPicker: false, timeline: false, animation: false, homeButton: false,
    sceneModePicker: false, navigationHelpButton: false, fullscreenButton: false, infoBox: false,
    selectionIndicator: false, scene3DOnly: true, showRenderLoopErrors: false,
    msaaSamples: 4,
    // render on demand: the GPU idles while nothing changes (main.js requests frames for animations)
    requestRenderMode: true, maximumRenderTimeChange: Infinity,
    contextOptions: { requestWebgl1: false, webgl: { preserveDrawingBuffer: testMode, alpha: false } },
  });
  const scene = viewer.scene;
  scene.globe.depthTestAgainstTerrain = true;
  scene.globe.showGroundAtmosphere = true;
  scene.globe.baseColor = Cesium.Color.fromCssColorString("#0b1a2e");
  scene.highDynamicRange = false;
  scene.postProcessStages.fxaa.enabled = true;
  scene.screenSpaceCameraController.minimumZoomDistance = 3000;
  scene.screenSpaceCameraController.maximumZoomDistance = 25e6;
  viewer.clock.shouldAnimate = false;
  viewer.errors = [];

  scene.renderError.addEventListener((_scene, err) => {
    console.error("render error", err);
    viewer.errors.push(String(err && err.message ? err.message : err));
    if (viewer.onRenderError) viewer.onRenderError(err);
    setTimeout(() => { viewer.useDefaultRenderLoop = true; }, 50);
  });
  return viewer;
}

export function webglInfo(scene) {
  const gl = scene.context._gl;
  let renderer = "unknown";
  try {
    const ext = gl.getExtension("WEBGL_debug_renderer_info");
    renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  } catch { /* ignore */ }
  return { webgl2: !!scene.context.webgl2, renderer, software: /swiftshader|llvmpipe|software/i.test(renderer) };
}

export function fpsMeter(scene) {
  let frames = 0, last = performance.now(), fps = 0;
  scene.postRender.addEventListener(() => {
    frames++;
    const now = performance.now();
    if (now - last >= 1000) { fps = (frames * 1000) / (now - last); frames = 0; last = now; }
  });
  return {
    get fps() { return fps; },
    measure(ms = 5000) {
      return new Promise((resolve) => {
        let n = 0;
        const start = performance.now();
        const cb = () => { n++; };
        scene.postRender.addEventListener(cb);
        setTimeout(() => { scene.postRender.removeEventListener(cb); resolve((n * 1000) / (performance.now() - start)); }, ms);
      });
    },
  };
}

export function flyTo(viewer, p, duration = 2.0) {
  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, p.height),
    orientation: { heading: Cesium.Math.toRadians(p.heading), pitch: Cesium.Math.toRadians(p.pitch), roll: 0 },
    duration,
  });
}
