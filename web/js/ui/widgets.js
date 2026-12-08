// Probes (anchored, pinnable), legend chips, status chip + popover, performance HUD, unit formatting.
import * as Cesium from "cesium";
import { api } from "../api.js";
import { locale, t } from "../i18n.js";
import { COLOR, ICON, tempColor } from "../layers/zones.js";
import { project } from "../project.js";
import { settings } from "../state.js";
import { ICONS } from "./icons.js";

export function fmtHeight(m) {
  if (m === null || m === undefined || Number.isNaN(m)) return "–";
  return settings.get("heightUnit") === "ft"
    ? `${Math.round(m * 3.28084).toLocaleString(locale())} ft`
    : `${(m / 1000).toLocaleString(locale(), { maximumFractionDigits: 1, minimumFractionDigits: 1 })} km`;
}

export function fmtSpeed(ms) {
  const u = settings.get("speedUnit");
  if (u === "ms") return `${ms.toFixed(1)} m/s`;
  if (u === "kt") return `${Math.round(ms * 1.94384)} kt`;
  return `${Math.round(ms * 3.6)} km/h`;
}

const COMPASS_DE = ["N", "NO", "O", "SO", "S", "SW", "W", "NW"];
const COMPASS_EN = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const compass = (deg) => (settings.get("lang") === "de" ? COMPASS_DE : COMPASS_EN)[Math.round(deg / 45) % 8];

export function distanceKm(lat1, lon1, lat2, lon2) {
  const r = Math.PI / 180, a = Math.sin(((lat2 - lat1) * r) / 2) ** 2
    + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(a));
}

// ---- probes ---------------------------------------------------------------------------------
export class Probes {
  constructor(viewer, container, ctx) {
    this.viewer = viewer;
    this.el = container;
    this.ctx = ctx;           // { time(), plx(), lightningNear(lat, lon), nearestCell(lat, lon) }
    this.items = [];
    this.req = 0;
    viewer.scene.postRender.addEventListener(() => this.place());
  }

  async add(lat, lon) {
    // replace the unpinned probe, keep up to 3 pinned ones
    for (const p of this.items.filter((p) => !p.pinned)) this.remove(p);
    if (this.items.length >= 3) this.remove(this.items[0]);
    const p = { lat, lon, pinned: false, pos: Cesium.Cartesian3.fromDegrees(lon, lat, 0) };
    p.marker = Object.assign(document.createElement("div"), { className: "probe-marker" });
    p.card = Object.assign(document.createElement("div"), { className: "probe-card" });
    this.el.append(p.marker, p.card);
    this.items.push(p);
    await this.refresh(p);
    this.viewer.scene.requestRender();
  }

  remove(p) {
    p.marker.remove();
    p.card.remove();
    this.items = this.items.filter((x) => x !== p);
    this.viewer.scene.requestRender();
  }

  refreshAll() { for (const p of this.items) this.refresh(p); }

  async refresh(p) {
    const id = (p.req = ++this.req);
    let d;
    try { d = await api.probe(p.lat, p.lon, new Date(this.ctx.time()).toISOString(), this.ctx.plx()); } catch (e) { d = { error: e.message }; }
    if (id !== p.req || !p.card.isConnected) return;
    const rows = [];
    const z = this.ctx.zoneAt(p.lat, p.lon);
    if (z) {
      rows.push(`<tr><td>${t("probe.temp")}</td><td><b>${z.temp} °C</b></td></tr>`);
      if (z.cls !== "none") rows.push(`<tr><td>${t("probe.weather")}</td><td>${ICON[z.cls] || ""} ${t(`zones.${z.cls}`)}</td></tr>`);
      rows.push(`<tr><td>${t("probe.gust")}</td><td>${fmtSpeed(z.gust)}</td></tr>`);
    }
    if (d.clouds && d.clouds.row !== undefined) {
      rows.push(`<tr class="sec"><td colspan="2">${t("probe.satellite")} · ${new Date(d.clouds.time).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}</td></tr>`);
      if (d.clouds.cloudy) {
        rows.push(`<tr><td>${t("probe.cloud_top")}</td><td>${fmtHeight(d.clouds.top_m)}</td></tr>`);
        rows.push(`<tr><td>${t("probe.cloud_base")}</td><td>≈ ${fmtHeight(d.clouds.base_m)}</td></tr>`);
      } else rows.push(`<tr><td colspan="2">${t("probe.clear")}</td></tr>`);
    } else rows.push(`<tr><td colspan="2" class="hint">${t("probe.outside")}</td></tr>`);
    if (d.radar) rows.push(`<tr><td>${t("probe.rain_rate")}</td><td>${d.radar.rate_mmh >= 0.1 ? `${d.radar.rate_mmh.toLocaleString(locale())} mm/h` : t("probe.rain_none")}</td></tr>`);
    const lt = this.ctx.lightningNear(p.lat, p.lon);
    if (lt !== null) rows.push(`<tr><td>${t("probe.lightning")}</td><td>${lt ? t("probe.lightning_n", { n: lt }) : t("probe.rain_none")}</td></tr>`);
    const cell = this.ctx.nearestCell(p.lat, p.lon);
    if (cell) {
      rows.push(`<tr class="sec"><td colspan="2">${t("probe.cell", { km: Math.round(cell.km) })}</td></tr>`);
      rows.push(`<tr><td>${t("cells.top")}</td><td>${fmtHeight(cell.top_m)}</td></tr>`);
      if (cell.vil) rows.push(`<tr><td>VIL</td><td>${cell.vil.toFixed(1)} kg/m²</td></tr>`);
      if (cell.hail || cell.heavy_rain || cell.gust) rows.push(`<tr><td colspan="2">${[cell.hail && t("cells.hail"), cell.heavy_rain && t("cells.heavy_rain"), cell.gust && t("cells.gust")].filter(Boolean).join(" · ")}</td></tr>`);
    }
    if (d.wind) {
      rows.push(`<tr class="sec"><td colspan="2">${t("probe.wind")}</td></tr>`);
      for (const [lev, w] of Object.entries(d.wind.levels)) rows.push(`<tr><td>${t(`wind.level_${lev}`)}</td><td>${compass(w.dir_deg)} ${fmtSpeed(w.speed_ms)}</td></tr>`);
    }
    const loc = `${Math.abs(p.lat).toFixed(2)}°${p.lat >= 0 ? "N" : "S"} ${Math.abs(p.lon).toFixed(2)}°${p.lon >= 0 ? "E" : "W"}`;
    p.card.innerHTML = `<header><span>${loc}</span><span class="acts">
      <button class="icon-btn pin ${p.pinned ? "pinned" : ""}" title="${t("probe.pin")}" aria-pressed="${p.pinned}">${ICONS.pin}</button>
      <button class="icon-btn close" title="${t("ui.close")}">${ICONS.close}</button></span></header><table>${rows.join("")}</table>`;
    p.card.querySelector(".pin").onclick = () => { p.pinned = !p.pinned; this.refresh(p); };
    p.card.querySelector(".close").onclick = () => this.remove(p);
    this.viewer.scene.requestRender();
  }

  place() {
    const scene = this.viewer.scene, W = scene.canvas.clientWidth, H = scene.canvas.clientHeight;
    const cw = 256, bottom = H - 96;       // keep cards clear of the timeline
    let dock = 56;
    for (const p of this.items) {
      const s = project(scene, p.pos);
      const ch = p.card.offsetHeight || 120;
      let x, y;
      if (s && s.x > 0 && s.x < W - 10 && s.y > 50 && s.y < bottom) {
        p.marker.style.display = "";
        p.marker.style.transform = `translate(${s.x}px, ${s.y}px)`;
        x = s.x + 14 + cw > W ? s.x - cw - 14 : s.x + 14;
        y = Math.min(Math.max(54, s.y - 20), Math.max(54, bottom - ch));
      } else {           // off-screen: dock at the top right
        p.marker.style.display = "none";
        x = W - cw - 6; y = dock; dock += ch + 8;
      }
      p.card.style.transform = `translate(${Math.max(56, x)}px, ${y}px)`;
    }
  }
}

// ---- legends ---------------------------------------------------------------------------------
const HEIGHT_GRAD = "linear-gradient(90deg, rgb(140,217,140), rgb(242,242,140) 25%, rgb(250,166,89) 50%, rgb(217,102,217) 75%, rgb(242,242,255))";
const INFRA_GRAD = "linear-gradient(90deg, #5a5a5a, #c8c8c8 50%, #3399ff 54%, #1ae64d 69%, #ffe61a 80%, #ff2619 92%, #ffffff)";

export class Legend {
  constructor(el) { this.el = el; this.radar = null; }
  async init() { try { this.radar = await (await fetch("api/legend/radar")).json(); } catch { this.radar = null; } }
  render({ cloudColor, cloudMode, radar, wind, windBins, zones, warnings }) {
    const parts = [];
    if (warnings && warnings.length) {
      const by = new Map();
      for (const w of warnings) { const e = by.get(w.event) || { ...w, n: 0 }; e.n += w.n; by.set(w.event, e); }
      const list = [...by.values()].slice(0, 5);
      const box = document.createElement("div");
      for (const w of list) {
        const row = document.createElement("div");
        row.className = "row-i";
        const sw = document.createElement("i");
        sw.style.background = `rgb(${w.color.trim().split(/\s+/).join(",")})`;
        row.append(sw, w.event);
        box.append(row);
      }
      parts.push(`<div class="leg wide"><div class="t">⚠ ${t("legend.warnings")}</div>${box.innerHTML}${by.size > 5 ? `<div class="t">+${by.size - 5}</div>` : ""}</div>`);
    }
    if (zones) {
      const ts = [-20, -10, -5, -0.5, 0.5, 5, 10, 15, 20, 25, 30, 35];
      parts.push(`<div class="leg wide"><div class="t">${t("legend.zones")}</div>
        <div class="cls">${Object.keys(COLOR).map((k) => `<div class="row-i"><i style="background:${COLOR[k]}"></i>${ICON[k]} ${t(`zones.${k}`)}</div>`).join("")}</div>
        <div class="t">${t("legend.temp")}</div>
        <div class="bar" style="background:linear-gradient(90deg, ${ts.map((v) => `${tempColor(v)} ${((v + 20) / 55) * 100}%`).join(",")})"></div>
        <div class="lbl">${[-20, -10, 0, 10, 20, 35].map((v) => `<span style="left:${((v + 20) / 55) * 100}%">${v}°</span>`).join("")}</div></div>`);
    }
    if (cloudMode !== "off" && (cloudColor === "height" || cloudColor === "infra")) {
      parts.push(`<div class="leg" tabindex="0"><div class="t">${t("legend.height")}</div><div class="bar" style="background:${cloudColor === "height" ? HEIGHT_GRAD : INFRA_GRAD}"></div>
        <div class="lbl"><span>0</span><span>${fmtHeight(4000)}</span><span>${fmtHeight(8000)}</span><span>${fmtHeight(13000)}</span></div></div>`);
    }
    if (radar && this.radar) {
      const stops = this.radar.map((s, i) => `rgba(${s.rgba[0]},${s.rgba[1]},${s.rgba[2]},${Math.max(s.rgba[3] / 255, 0.6)}) ${(i / (this.radar.length - 1)) * 100}%`);
      parts.push(`<div class="leg" tabindex="0"><div class="t">${t("legend.radar")}</div><div class="bar" style="background:linear-gradient(90deg, ${stops.join(",")})"></div>
        <div class="lbl">${this.radar.filter((_, i) => i % 2 === 0).map((s) => `<span>${s.value}</span>`).join("")}</div></div>`);
    }
    if (wind && windBins) {
      const unit = { kmh: "km/h", ms: "m/s", kt: "kt" }[settings.get("speedUnit")];
      parts.push(`<div class="leg" tabindex="0"><div class="t">${t("legend.wind")} (${unit})</div><div class="bar" style="background:linear-gradient(90deg, ${windBins.map((b) => b.color).join(",")})"></div>
        <div class="lbl">${[0, ...windBins.slice(0, -1).map((b) => b.max)].map((v) => `<span>${fmtSpeed(v).replace(/ .*/, "")}</span>`).join("")}</div></div>`);
    }
    this.el.innerHTML = parts.join("");
  }
}

// ---- status chip + popover ---------------------------------------------------------------------
export class Status {
  constructor() {
    this.chip = document.getElementById("status-chip");
    this.pop = document.getElementById("status-pop");
    this.latest = null;
    this.health = null;
    this.chip.onclick = () => { this.pop.classList.toggle("hidden"); this.renderPop(); };
    document.addEventListener("pointerdown", (e) => {
      if (!this.pop.contains(e.target) && !this.chip.contains(e.target)) this.pop.classList.add("hidden");
    });
  }
  setAge(latestMs) { this.latest = latestMs; this.render(); }
  setHealth(h) { this.health = h; this.render(); if (!this.pop.classList.contains("hidden")) this.renderPop(); }
  render() {
    const txt = this.chip.querySelector(".txt");
    const bad = Object.values((this.health && this.health.tasks) || {}).filter((s) => !s.ok).length;
    const min = this.latest ? Math.max(0, Math.round((Date.now() - this.latest) / 60000)) : null;
    txt.textContent = min === null ? t("status.no_data") : t("status.age", { min });
    this.chip.classList.toggle("bad", bad > 0 || min === null);
    this.chip.classList.toggle("warn", !bad && min !== null && min > 45);
    this.chip.title = bad ? t("status.task_error", { n: bad }) : t("status.age_title");
  }
  renderPop() {
    const tasks = (this.health && this.health.tasks) || {};
    const rows = Object.entries(tasks).sort().map(([k, s]) => {
      const ago = s.at ? Math.round((Date.now() - Date.parse(s.at)) / 60000) : null;
      return `<tr><td><b>${t(`status.task_${k}`)}</b>${s.ok ? "" : `<div class="err">${(s.error || "").replace(/</g, "&lt;")}</div>`}</td>
        <td>${s.ok ? "✔" : "✘"} ${ago === null ? "" : t("time.age_short", { min: ago })}${s.seconds !== undefined ? ` · ${s.seconds} s` : ""}</td></tr>`;
    }).join("");
    this.pop.innerHTML = `<b>${t("status.title")}</b><table>${rows || `<tr><td>${t("status.no_data")}</td></tr>`}</table><p class="hint">${t("status.hint")}</p>`;
  }
}

// ---- performance HUD (FPS, CPU frame ms, GPU ms via timer queries) ---------------------------------
export class Hud {
  constructor(scene, el, extra) {
    this.scene = scene;
    this.el = el;
    this.extra = extra;
    this.frames = 0; this.fps = 0; this.cpu = 0; this.gpu = null; this._t0 = 0; this._last = performance.now();
    const gl = scene.context._gl;
    this.gl = gl;
    this.ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    this.pending = [];
    this.active = null;
    scene.preRender.addEventListener(() => this.begin());
    scene.postRender.addEventListener(() => this.end());
    setInterval(() => this.draw(), 500);
  }
  begin() {
    this._t0 = performance.now();
    if (this.ext && !this.active && this.visible) {
      this.active = this.gl.createQuery();
      this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, this.active);
    }
  }
  end() {
    this.frames++;
    this.cpu = this.cpu * 0.9 + (performance.now() - this._t0) * 0.1;
    if (this.active) { this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.pending.push(this.active); this.active = null; }
    const gl = this.gl;
    while (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.pending.shift();
      if (!gl.getParameter(this.ext.GPU_DISJOINT_EXT)) {
        const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
        this.gpu = this.gpu === null ? ms : this.gpu * 0.85 + ms * 0.15;
      }
      gl.deleteQuery(q);
    }
  }
  get visible() { return !this.el.classList.contains("hidden"); }
  setVisible(v) { this.el.classList.toggle("hidden", !v); }
  draw() {
    const now = performance.now();
    this.fps = (this.frames * 1000) / (now - this._last);
    this.frames = 0; this._last = now;
    if (!this.visible) return;
    const x = this.extra();
    this.el.textContent = `FPS   ${this.fps.toFixed(0).padStart(4)}  ${this.fps < 0.5 ? "(idle)" : ""}\nCPU   ${this.cpu.toFixed(1).padStart(5)} ms\nGPU   ${this.gpu === null ? (this.ext ? "  …" : "  n/a") : `${this.gpu.toFixed(1).padStart(5)} ms`}\n${x}`;
  }
}
