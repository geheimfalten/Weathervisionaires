// Volumetric mode: half-resolution ray-march post-process stage + bilinear composite.
import * as Cesium from "cesium";
import { placeholder } from "../gpu.js";
import { COMPOSITE_FS, MARCH_FS } from "./glsl.js";

const COLOR_MODES = { lit: 0, height: 1, satellite: 2, infra: 3 };
const R = Cesium.Math.toRadians;
let seq = 0;

export class Volume {
  constructor(viewer) {
    this.viewer = viewer;
    this.composite = null;
    this.scale = null;
    const ph = placeholder(viewer.scene);
    this.u = {
      fieldA: ph, fieldB: ph, colA: ph, colB: ph, rain: ph, mix: 0, exag: 8, density: 1, hTop: 140000,
      threshold: 0.35, noise: 0.6, time: 0, rainOn: 0, hasColor: 0, steps: 96, lightSteps: 0, colorMode: 0, debug: 0,
      domain: new Cesium.Cartesian4(0, 0, 1, 1), rainDomain: new Cesium.Cartesian4(0, 0, 0, 0),
    };
    this._enabled = false;
  }

  ensure(resScale) {
    if (this.composite && this.scale === resScale) return;
    if (this.composite) this.viewer.scene.postProcessStages.remove(this.composite);
    this.scale = resScale;
    const u = this.u, name = `wv_march_${seq++}`;
    const march = new Cesium.PostProcessStage({
      name, fragmentShader: MARCH_FS, textureScale: resScale,
      uniforms: {
        u_fieldA: () => u.fieldA, u_fieldB: () => u.fieldB, u_colA: () => u.colA, u_colB: () => u.colB,
        u_rain: () => u.rain, u_mix: () => u.mix, u_exag: () => u.exag, u_density: () => u.density,
        u_hTop: () => u.hTop, u_threshold: () => u.threshold, u_noise: () => u.noise, u_time: () => u.time,
        u_rainOn: () => u.rainOn, u_hasColor: () => u.hasColor, u_domain: () => u.domain, u_rainDomain: () => u.rainDomain,
        u_steps: () => u.steps, u_lightSteps: () => u.lightSteps, u_colorMode: () => u.colorMode, u_debug: () => u.debug,
      },
    });
    const comp = new Cesium.PostProcessStage({ name: `${name}_comp`, fragmentShader: COMPOSITE_FS, uniforms: { u_clouds: name } });
    this.composite = new Cesium.PostProcessStageComposite({ name: `${name}_all`, stages: [march, comp], inputPreviousStageTexture: false });
    this.composite.enabled = this._enabled;
    this.viewer.scene.postProcessStages.add(this.composite);
  }

  set enabled(v) { this._enabled = v; if (this.composite) this.composite.enabled = v; }
  get enabled() { return this._enabled; }

  update({ fields, colors, rain, rainGrid, grid, s }) {
    const u = this.u;
    u.fieldA = fields.texA; u.fieldB = fields.texB; u.mix = fields.current.mix;
    u.colA = colors.texA; u.colB = colors.texB; u.hasColor = colors.current.ready ? 1 : 0;
    if (grid) { const e = grid.edges; u.domain = new Cesium.Cartesian4(R(e.west), R(e.south), R(e.east), R(e.north)); }
    u.rainOn = s.rainShafts && s.radar && rain && rain.current.ready && rainGrid ? 1 : 0;
    u.rain = rain ? rain.texA : placeholder(this.viewer.scene);
    if (rainGrid) { const e = rainGrid.edges; u.rainDomain = new Cesium.Cartesian4(R(e.west), R(e.south), R(e.east), R(e.north)); }
    u.exag = s.exaggeration; u.density = s.density; u.threshold = s.coverThreshold; u.noise = s.noise;
    u.steps = s.steps; u.lightSteps = s.lightSteps; u.colorMode = COLOR_MODES[s.cloudColor] ?? 0; u.debug = s.debug;
    // march only up to the highest cloud top of the two frames in use (shorter rays, less noise)
    const tops = [fields.current.a, fields.current.b].map((f) => (f && f.top_max) || 15300);
    u.hTop = (Math.max(...tops) + 600) * s.exaggeration;
    u.time = performance.now() / 1000;
  }
}
