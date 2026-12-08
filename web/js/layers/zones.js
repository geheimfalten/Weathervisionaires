// Weather zones: exact values (temperature, event class, gust) for city labels and probes, and warning markers.
import * as Cesium from "cesium";
import { loadImage } from "../api.js";
import { boxesOverlap, project } from "../project.js";

export const CLASSES = ["none", "fog", "rain", "snow", "ice", "thunder", "storm", "snowcover"];
export const ICON = { fog: "🌫️", rain: "🌧️", snow: "❄️", ice: "🧊", thunder: "⛈️", storm: "💨" };
// keep in step with weathervisionaires/process/zones.py
export const COLOR = { thunder: "rgb(176,38,255)", ice: "rgb(255,64,150)", storm: "rgb(255,128,20)", snow: "rgb(120,226,255)",
  rain: "rgb(38,104,255)", fog: "rgb(214,196,120)" };
export const TEMP_STOPS = [[-25, [91, 42, 134]], [-15, [63, 63, 181]], [-10, [47, 111, 214]], [-5, [79, 166, 232]], [0, [176, 226, 240]],
  [0.01, [170, 222, 150]], [5, [108, 192, 74]], [10, [201, 217, 74]], [15, [247, 210, 62]], [20, [245, 154, 35]],
  [25, [232, 80, 42]], [30, [192, 31, 46]], [40, [107, 15, 26]]];

export function tempColor(c) {
  const s = TEMP_STOPS;
  if (c <= s[0][0]) return `rgb(${s[0][1]})`;
  for (let i = 1; i < s.length; i++) {
    if (c <= s[i][0]) {
      const f = (c - s[i - 1][0]) / (s[i][0] - s[i - 1][0]);
      return `rgb(${s[i][1].map((v, k) => Math.round(s[i - 1][1][k] + (v - s[i - 1][1][k]) * f))})`;
    }
  }
  return `rgb(${s[s.length - 1][1]})`;
}

export function decodeZone(r, g, b) {
  return r === 0 ? null : { temp: r - 100, cls: CLASSES[g] || "none", gust: b / 4 };
}

export class ZoneValues {
  constructor() { this.key = null; this.px = null; }
  async load(url, grid) {
    if (url === this.key) return false;
    const img = await loadImage(url);
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    Object.assign(this, { px: ctx.getImageData(0, 0, img.width, img.height).data, grid, key: url });
    return true;
  }
  at(lat, lon) {
    if (!this.px) return null;
    const { edges: e, width: w, height: h } = this.grid;
    const c = Math.floor(((lon - e.west) / (e.east - e.west)) * w), r = Math.floor(((e.north - lat) / (e.north - e.south)) * h);
    if (c < 0 || r < 0 || c >= w || r >= h) return null;
    const k = (r * w + c) * 4;
    return decodeZone(this.px[k], this.px[k + 1], this.px[k + 2]);
  }
}

// Official DWD warnings as small coloured markers above everything; text is hidden where it would overlap.
export class Warnings {
  constructor(viewer, el) {
    Object.assign(this, { viewer, el, items: [], data: [], visible: false, t: 0, view: "" });
    viewer.scene.postRender.addEventListener(() => this.place());
    window.addEventListener("resize", () => { this.view = ""; viewer.scene.requestRender(); });
  }
  active() { return this.data.filter((w) => (!w.onset || Date.parse(w.onset) <= this.t) && (!w.expires || Date.parse(w.expires) >= this.t)); }
  set({ data = this.data, visible = this.visible, t = this.t }) {
    Object.assign(this, { data, visible, t });
    this.el.classList.toggle("hidden", !visible);
    this.el.innerHTML = "";
    this.view = "";
    this.items = !visible ? [] : this.active().map((w) => {
      const node = document.createElement("div");
      node.className = "warning";
      node.title = `${w.headline || w.event}${w.expires ? `\n→ ${new Date(w.expires).toLocaleString()}` : ""}`;
      node.style.setProperty("--c", `rgb(${w.color.trim().split(/\s+/).join(",")})`);
      node.innerHTML = "<b>⚠</b><span></span>";
      node.querySelector("span").textContent = w.event;
      this.el.appendChild(node);
      const minor = w.severity === "Minor" || !w.severity;      // minor warnings: icon only
      node.classList.toggle("minor", minor);
      return { node, minor, width: node.offsetWidth, pos: Cesium.Cartesian3.fromDegrees(w.lon, w.lat, 300) };
    });
    this.viewer.scene.requestRender();
  }
  place() {
    if (!this.items.length) return;
    const p = this.viewer.camera.positionWC, d = this.viewer.camera.directionWC;
    const view = `${p.x | 0},${p.y | 0},${p.z | 0},${d.x.toFixed(4)},${d.y.toFixed(4)}`;
    if (view === this.view) return;
    this.view = view;
    const icons = [], texts = [];
    for (const it of this.items) {
      const s = project(this.viewer.scene, it.pos);
      const ib = s && { x: s.x - 14, y: s.y - 14, w: 28, h: 28 };
      if (!s || icons.some((k) => boxesOverlap(k, ib))) { it.node.style.display = "none"; continue; }
      icons.push(ib);
      const tb = { x: s.x - 9, y: s.y - 10, w: it.width + 6, h: 22 };
      const fits = !it.minor && !texts.some((k) => boxesOverlap(k, tb));
      if (fits) texts.push(tb);
      it.node.style.display = "";
      it.node.classList.toggle("small", !fits);
      it.node.style.transform = `translate(${s.x - 9}px, ${s.y - 10}px)`;
    }
  }
}
