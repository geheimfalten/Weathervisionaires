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
          float edge = 1.0 - smoothstep(0.55, 1.0, abs(mi.st.t * 2.0 - 1.0));   // soft rim on the wider line
          m.alpha = u_color.a * (0.14 + 0.86 * a) * edge;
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
    this.ground = null;
    this.lines = null;
    this._loadGround();
  }

  // terrain heights; lines are rebuilt once they arrive
  async _loadGround(tries = 4) {
    try {
      const r = await fetch("api/ground");
      if (!r.ok) throw new Error(`ground ${r.status}`);
      const [west, north, step, nx, ny] = r.headers.get("X-Grid").split(",").map(Number);
      this.ground = groundSampler({ west, north, step, nx, ny, data: new Int16Array(await r.arrayBuffer()) });
      if (this.lines) this._draw();
    } catch (e) {
      console.warn(e.message);
      if (tries > 1) setTimeout(() => this._loadGround(tries - 1), 20000);
    }
  }

  set show(v) { this.coll.show = v; }

  async setField(wind, level, timeMs, count, exag) {
    if (!wind) return;
    // linear interpolation between the two model hours around timeMs (in steps of 1/6 h)
    const { i0, i1, f } = hourBracket(wind.times, timeMs);
    const key = `${wind.fid}|${level}|${i0}|${i1}|${f.toFixed(2)}|${count}|${exag}`;
    if (key === this.key) return;
    this.key = key;
    const id = ++this.req;
    const [a, b] = await Promise.all([api.wind(wind.fid, level, i0), i1 !== i0 ? api.wind(wind.fid, level, i1) : null]);
    if (id !== this.req) return;
    const field = b ? { ...a, u: lerpGrid(a.u, b.u, f), v: lerpGrid(a.v, b.v, f) } : a;
    this.exag = exag;
    this.height = Math.max(field.height_m, 150);
    this.worker.postMessage({ id, field, count });
  }

  _build({ id, lines }) {
    if (id !== this.req) return;
    this.lines = lines;
    this._draw();
  }

  _draw() {
    this.coll.removeAll();
    this.lines.forEach((ln, n) => {
      const bin = BINS.findIndex((b) => ln.speed <= b.max);
      const path = lineHeights(ln.pts, this.height, this.ground);
      const pos = path.map(([lon, lat, h]) => Cesium.Cartesian3.fromDegrees(lon, lat, h * this.exag + 150));
      this.coll.add({ positions: pos, width: 4, material: this.materials[bin][n % PHASES] });
    });
    this.viewer.scene.requestRender();
  }

  animate(speed) {
    const t = (performance.now() / 1000) * 0.25 * speed;
    for (const row of this.materials) for (const m of row) m.uniforms.u_time = t;
  }

  static legend() { return BINS; }
}

// Highest ground (m) around a point: maximum over the 3x3 cells, so a line also clears nearby ridges.
export function groundSampler({ west, north, step, nx, ny, data }) {
  return (lon, lat) => {
    const c = Math.floor((lon - west) / step), r = Math.floor((north - lat) / step);
    let m = 0;
    for (let j = Math.max(r - 1, 0); j <= Math.min(r + 1, ny - 1); j++)
      for (let i = Math.max(c - 1, 0); i <= Math.min(c + 1, nx - 1); i++) m = Math.max(m, data[j * nx + i]);
    return m;
  };
}

const CLEARANCE_M = 300;

// Densify a [lon, lat, ...] line and give every point max(level height, ground + clearance), smoothed
// along the line without ever dropping below the clearance.
export function lineHeights(pts, level, ground) {
  const out = [];
  for (let i = 0; i + 3 < pts.length; i += 2) {
    for (const f of [0, 0.5]) out.push([pts[i] + (pts[i + 2] - pts[i]) * f, pts[i + 1] + (pts[i + 3] - pts[i + 1]) * f, 0]);
  }
  out.push([pts[pts.length - 2], pts[pts.length - 1], 0]);
  const floor = out.map(([lon, lat]) => Math.max(level, ground ? ground(lon, lat) + CLEARANCE_M : 0));
  const at = (a, i) => a[Math.min(Math.max(i, 0), a.length - 1)];
  const smooth = floor.map((_, i) => (at(floor, i - 2) + at(floor, i - 1) + floor[i] + at(floor, i + 1) + at(floor, i + 2)) / 5);
  return out.map(([lon, lat], i) => [lon, lat, Math.max(floor[i], smooth[i])]);
}

export function hourBracket(isoTimes, tMs) {
  const ts = isoTimes.map((s) => Date.parse(s));
  if (tMs <= ts[0]) return { i0: 0, i1: 0, f: 0 };
  for (let i = 0; i < ts.length - 1; i++) {
    if (tMs < ts[i + 1]) return { i0: i, i1: i + 1, f: Math.round(((tMs - ts[i]) / (ts[i + 1] - ts[i])) * 6) / 6 };
  }
  return { i0: ts.length - 1, i1: ts.length - 1, f: 0 };
}

const lerpGrid = (a, b, f) => a.map((row, j) => row.map((v, i) => v + (b[j][i] - v) * f));

export function nearestIndex(isoTimes, tMs) {
  let best = 0, bd = Infinity;
  isoTimes.forEach((s, i) => { const d = Math.abs(Date.parse(s) - tMs); if (d < bd) { bd = d; best = i; } });
  return best;
}
