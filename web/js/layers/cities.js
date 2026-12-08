// Minimalist city overlay: cities >= 500 000 inhabitants (Natural Earth), DOM labels above the canvas.
// Labels are decluttered in screen space by population; a city whose label does not fit keeps its dot.
import * as Cesium from "cesium";
import { boxesOverlap, project } from "../project.js";
import { ICON, tempColor } from "./zones.js";

export const TIERS = [5e6, 1e6, 0];   // t1 >= 5 M, t2 >= 1 M, t3 >= 500 k
const tier = (pop) => (pop >= TIERS[0] ? 1 : pop >= TIERS[1] ? 2 : 3);

export class Cities {
  constructor(viewer, container) {
    this.viewer = viewer;
    this.el = container;
    this.items = [];
    this.minPop = 500000;
    this.lang = "en";
    this.visible = true;
    this.exag = 1;
    this.kept = [];
    this._dirty = true;
    this._lastView = null;
    viewer.scene.postRender.addEventListener(() => this.update());
    window.addEventListener("resize", () => { this._dirty = true; });
  }

  async load(url) {
    const rows = await (await fetch(url)).json();
    const frag = document.createDocumentFragment();
    this.items = rows.map(([en, de, lat, lon, pop]) => {
      const node = document.createElement("div");
      node.className = `city t${tier(pop)}`;
      node.innerHTML = `<i></i><span></span>`;
      frag.appendChild(node);
      return { en, de, lat, lon, pop, node, label: node.querySelector("span"), width: 0, pos: null };
    });
    this.el.appendChild(frag);
    this.configure({});
  }

  // weatherAt(lat, lon) -> {temp, cls} or null; null function = plain names
  setWeather(weatherAt) { this.weatherAt = weatherAt; this._relabel(); this._dirty = true; this.viewer.scene.requestRender(); }

  _relabel() {
    for (const c of this.items) {
      c.label.textContent = this.lang === "de" ? c.de : c.en;
      const w = this.weatherAt && this.weatherAt(c.lat, c.lon);
      if (w) {
        const b = document.createElement("b");
        b.textContent = `${w.temp}°`;
        b.style.background = tempColor(w.temp);
        b.style.color = w.temp <= -8 || w.temp >= 24 ? "#fff" : "#111";
        c.label.append(" ", b, ICON[w.cls] ? ` ${ICON[w.cls]}` : "");
      }
      c.width = 0;
    }
  }

  configure({ show = this.visible, minPop = this.minPop, lang = this.lang, exag = this.exag }) {
    const relabel = lang !== this.lang || !this.items[0]?.label.textContent;
    Object.assign(this, { visible: show, minPop, lang, exag });
    this.el.classList.toggle("hidden", !show);
    for (const c of this.items) {
      // a little above the ellipsoid so the label sits on lowland terrain even with exaggeration
      c.pos = Cesium.Cartesian3.fromDegrees(c.lon, c.lat, 150 * exag);
    }
    if (relabel) this._relabel();
    this._dirty = true;
    this.viewer.scene.requestRender();
  }

  update() {
    if (!this.visible || !this.items.length) return;
    const cam = this.viewer.camera;
    const key = `${cam.positionWC.x.toFixed(0)},${cam.positionWC.y.toFixed(0)},${cam.positionWC.z.toFixed(0)},${cam.heading.toFixed(4)},${cam.pitch.toFixed(4)}`;
    if (!this._dirty && key === this._lastView) return;
    this._lastView = key;
    this._dirty = false;
    const scene = this.viewer.scene;
    const kept = [];
    const W = scene.canvas.clientWidth, H = scene.canvas.clientHeight;
    for (const c of this.items) {            // rows are sorted by population (largest first)
      const p = c.pop >= this.minPop ? project(scene, c.pos) : null;
      if (!p || p.x < -40 || p.y < -20 || p.x > W + 40 || p.y > H + 20) {
        c.node.style.display = "none";
        continue;
      }
      if (!c.width) { c.node.style.display = ""; c.width = c.label.offsetWidth || c.label.textContent.length * 6.5; }
      const box = { x: p.x + 4, y: p.y - 9, w: c.width + 6, h: 18 };
      const fits = !kept.some((k) => boxesOverlap(k, box));
      if (fits) kept.push(box);
      c.node.style.display = "";
      c.node.classList.toggle("nolabel", !fits);
      c.node.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
    }
    this.kept = kept;
  }

  // for tests: label boxes currently shown
  visibleLabels() { return this.kept.map((b) => ({ ...b })); }
}
