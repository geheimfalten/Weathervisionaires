// Wind flow lines at a pressure level: streamlines traced in a worker, animated "comets" in a material.
import * as Cesium from "cesium";
import { api } from "../api.js";

const BINS = [
  { max: 5, color: "#7fd3ff" }, { max: 10, color: "#6cf0a5" }, { max: 18, color: "#f3e36b" },
  { max: 28, color: "#ff9d4d" }, { max: 45, color: "#ff4f6b" }, { max: 999, color: "#f07cff" },
];
const PHASES = 3;

function flowMaterial(color, phase) {
  return new Cesium.Material({
    fabric: {
      uniforms: { u_color: Cesium.Color.fromCssColorString(color), u_time: 0, u_phase: phase, u_rep: 2.0 },
      source: `
        czm_material czm_getMaterial(czm_materialInput mi) {
          czm_material m = czm_getDefaultMaterial(mi);
          float s = fract(mi.s * u_rep - u_time + u_phase);
          float a = smoothstep(0.0, 0.85, s) * (1.0 - smoothstep(0.85, 1.0, s));
          m.diffuse = u_color.rgb;
          m.emission = u_color.rgb * 0.35;
          m.alpha = u_color.a * (0.12 + 0.88 * a);
          return m;
        }`,
    },
    translucent: true,
  });
}

export class Wind {
  constructor(viewer) {
    this.viewer = viewer;
    this.coll = viewer.scene.primitives.add(new Cesium.PolylineCollection());
    this.materials = BINS.map((b) => Array.from({ length: PHASES }, (_, p) => flowMaterial(b.color, p / PHASES)));
    this.worker = new Worker(new URL("../workers/streamlines.js", import.meta.url));
    this.key = null;
    this.req = 0;
    this.worker.onmessage = (e) => this._build(e.data);
    this.exag = 8;
    this.height = 5500;
  }

  set show(v) { this.coll.show = v; }

  async setField(wind, level, timeMs, count, exag) {
    if (!wind) return;
    const idx = nearestIndex(wind.times, timeMs);
    const key = `${wind.fid}|${level}|${idx}|${count}|${exag}`;
    if (key === this.key) return;
    this.key = key;
    const id = ++this.req;
    const field = await api.wind(wind.fid, level, idx);
    if (id !== this.req) return;
    this.exag = exag;
    this.height = Math.max(field.height_m, 150);
    this.worker.postMessage({ id, field, count });
  }

  _build({ id, lines }) {
    if (id !== this.req) return;
    this.coll.removeAll();
    const h = this.height * this.exag;
    lines.forEach((ln, n) => {
      const bin = BINS.findIndex((b) => ln.speed <= b.max);
      const pos = [];
      for (let i = 0; i < ln.pts.length; i += 2) pos.push(Cesium.Cartesian3.fromDegrees(ln.pts[i], ln.pts[i + 1], h));
      this.coll.add({ positions: pos, width: 2.2, material: this.materials[bin][n % PHASES] });
    });
  }

  animate(speed) {
    const t = (performance.now() / 1000) * 0.25 * speed;
    for (const row of this.materials) for (const m of row) m.uniforms.u_time = t;
  }

  static legend() { return BINS; }
}

export function nearestIndex(isoTimes, tMs) {
  let best = 0, bd = Infinity;
  isoTimes.forEach((s, i) => { const d = Math.abs(Date.parse(s) - tMs); if (d < bd) { bd = d; best = i; } });
  return best;
}
