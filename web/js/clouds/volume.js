// Volumetric mode: ray-march stage (reduced resolution) -> progressive accumulation -> upsample + composite.
// While camera, data and settings stay the same, jittered frames are averaged; after MAX_ACCUM frames the
// march is skipped entirely and the converged image is reused (render-on-demand then lets the GPU idle).
import * as Cesium from "cesium";
import { copyTexture, destroy, placeholder, renderTexture } from "../gpu.js";
import { ACCUM_FS, COMPOSITE_FS, MARCH_FS } from "./glsl.js";

const COLOR_MODES = { lit: 0, height: 1, satellite: 2, infra: 3, zones: 4 };
const R = Cesium.Math.toRadians;
export const MAX_ACCUM = 16;
let seq = 0;

function halton(i, b) { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; }

export class Volume {
  constructor(viewer) {
    this.viewer = viewer;
    this.composite = null;
    this.scale = null;
    this.n = 0;
    this.key = "";
    this.history = null;
    this.motionScale = 1;
    this._lastUpdate = performance.now();
    const ph = placeholder(viewer.scene);
    this.u = {
      fieldA: ph, fieldB: ph, colA: ph, colB: ph, rain: ph, mix: 0, exag: 8, density: 1, hTop: 140000,
      threshold: 0.35, noise: 0.6, time: 0, rainOn: 0, hasColor: 0, steps: 96, lightSteps: 0, colorMode: 0, debug: 0,
      domain: new Cesium.Cartesian4(0, 0, 1, 1), rainDomain: new Cesium.Cartesian4(0, 0, 0, 0),
      zone: ph, zoneDomain: new Cesium.Cartesian4(0, 0, 0, 0),
      seed: 0, jit: new Cesium.Cartesian2(0, 0), skip: 0, w: 1, sharp: 0,
    };
    this._enabled = false;
    viewer.scene.postRender.addEventListener(() => this.storeHistory());
  }

  ensure(resScale) {
    if (this.composite && this.scale === resScale) return;
    if (this.composite) this.viewer.scene.postProcessStages.remove(this.composite);
    this.scale = resScale;
    const u = this.u, name = `wv_march_${seq++}`;
    this.names = { march: name, accum: `${name}_acc` };
    const march = new Cesium.PostProcessStage({
      name, fragmentShader: MARCH_FS, textureScale: resScale,
      uniforms: {
        u_fieldA: () => u.fieldA, u_fieldB: () => u.fieldB, u_colA: () => u.colA, u_colB: () => u.colB,
        u_rain: () => u.rain, u_mix: () => u.mix, u_exag: () => u.exag, u_density: () => u.density,
        u_hTop: () => u.hTop, u_threshold: () => u.threshold, u_noise: () => u.noise, u_time: () => u.time,
        u_rainOn: () => u.rainOn, u_hasColor: () => u.hasColor, u_domain: () => u.domain, u_rainDomain: () => u.rainDomain,
        u_steps: () => u.steps, u_lightSteps: () => u.lightSteps, u_colorMode: () => u.colorMode, u_debug: () => u.debug,
        u_seed: () => u.seed, u_jit: () => u.jit, u_skip: () => u.skip, u_zone: () => u.zone, u_zoneDomain: () => u.zoneDomain,
      },
    });
    const accum = new Cesium.PostProcessStage({
      name: this.names.accum, fragmentShader: ACCUM_FS, textureScale: resScale,
      uniforms: { u_cur: name, u_hist: () => this.history || placeholder(this.viewer.scene), u_w: () => u.w },
    });
    const comp = new Cesium.PostProcessStage({
      name: `${name}_comp`, fragmentShader: COMPOSITE_FS, uniforms: { u_clouds: this.names.accum, u_sharp: () => u.sharp },
    });
    this.composite = new Cesium.PostProcessStageComposite({ name: `${name}_all`, stages: [march, accum, comp], inputPreviousStageTexture: false });
    this.composite.enabled = this._enabled;
    this.viewer.scene.postProcessStages.add(this.composite);
    this.n = 0;
    this.key = "";
  }

  set enabled(v) {
    if (v !== this._enabled) this.n = 0;
    this._enabled = v;
    if (this.composite) this.composite.enabled = v;
  }
  get enabled() { return this._enabled; }

  // true while more frames are needed to converge (render-on-demand keeps rendering)
  get accumulating() { return this._enabled && this.n < MAX_ACCUM; }

  update({ fields, colors, rain, rainGrid, zones, zonesGrid, grid, s, moving }) {
    const u = this.u, scene = this.viewer.scene, cam = scene.camera;
    u.fieldA = fields.texA; u.fieldB = fields.texB; u.mix = fields.current.mix;
    u.colA = colors.texA; u.colB = colors.texB; u.hasColor = colors.current.ready ? 1 : 0;
    if (grid) { const e = grid.edges; u.domain = new Cesium.Cartesian4(R(e.west), R(e.south), R(e.east), R(e.north)); }
    u.rainOn = s.rainShafts && s.radar && rain && rain.current.ready && rainGrid ? 1 : 0;
    u.rain = rain ? rain.texA : placeholder(scene);
    if (rainGrid) { const e = rainGrid.edges; u.rainDomain = new Cesium.Cartesian4(R(e.west), R(e.south), R(e.east), R(e.north)); }
    const zonesReady = zones && zones.current.ready && zonesGrid;
    u.zone = zonesReady ? zones.texA : placeholder(scene);
    if (zonesReady) { const e = zonesGrid.edges; u.zoneDomain = new Cesium.Cartesian4(R(e.west), R(e.south), R(e.east), R(e.north)); }
    else u.zoneDomain = new Cesium.Cartesian4(9, 9, 10, 10);   // outside everything: plain clouds
    u.exag = s.exaggeration; u.density = s.density; u.threshold = s.coverThreshold; u.noise = s.noise;
    u.lightSteps = s.lightSteps; u.colorMode = COLOR_MODES[s.cloudColor] ?? 0; u.debug = s.debug;
    const tops = [fields.current.a, fields.current.b].map((f) => (f && f.top_max) || 15300);
    u.hTop = (Math.max(...tops) + 600) * s.exaggeration;

    // adaptive quality while the view changes: fewer steps, scaled by the measured frame time
    const now = performance.now(), dt = now - this._lastUpdate;
    this._lastUpdate = now;
    if (moving) {
      if (dt > 40) this.motionScale = Math.max(0.35, this.motionScale * 0.9);
      else if (dt < 22) this.motionScale = Math.min(1, this.motionScale * 1.05);
    }
    u.steps = Math.max(16, Math.round(s.steps * (moving ? this.motionScale : 1)));

    // progressive accumulation state
    const p = cam.positionWC, d = cam.directionWC, up = cam.upWC, l = scene.light.direction || Cesium.Cartesian3.ZERO;
    const key = [p.x.toFixed(1), p.y.toFixed(1), p.z.toFixed(1), d.x.toFixed(5), d.y.toFixed(5), d.z.toFixed(5),
      up.x.toFixed(4), up.y.toFixed(4), l.x.toFixed(4), l.y.toFixed(4), scene.canvas.width, scene.canvas.height,
      u.fieldA.wvId, u.fieldB.wvId, u.mix.toFixed(4), u.colA.wvId, u.rain.wvId, u.rainOn, u.zone.wvId, u.exag, u.density, u.threshold,
      u.noise, u.lightSteps, u.colorMode, u.debug, u.hasColor, s.steps].join("|");
    if (key !== this.key || u.debug) { this.key = key; this.n = 0; } else if (this.n < MAX_ACCUM) this.n++;
    const n = this.n;
    u.seed = n;
    u.jit = new Cesium.Cartesian2(n ? halton(n + 1, 2) - 0.5 : 0, n ? halton(n + 1, 3) - 0.5 : 0);
    u.skip = n >= MAX_ACCUM ? 1 : 0;
    u.w = n >= MAX_ACCUM ? 0 : 1 / (n + 1);
    u.sharp = Math.min(1, n / 6);
  }

  // copy the accumulation result into our history texture for the next frame
  storeHistory() {
    if (!this._enabled || !this.names) return;
    const scene = this.viewer.scene;
    const out = scene.postProcessStages.getOutputTexture(this.names.accum);
    if (!out) return;
    if (!this.history || this.history.width !== out.width || this.history.height !== out.height) {
      destroy(this.history);
      this.history = renderTexture(scene, out.width, out.height);
      this.n = 0;
      this.key = "";
    }
    copyTexture(scene, out, this.history);
  }
}
