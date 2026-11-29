// Probe popup, legends, status chips and unit formatting.
import { api } from "../api.js";
import { locale, t } from "../i18n.js";
import { settings } from "../state.js";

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

export class Probe {
  constructor(el) { this.el = el; this.req = 0; }
  hide() { this.el.classList.add("hidden"); }
  async show(lat, lon, timeIso, plx) {
    const id = ++this.req;
    this.el.classList.remove("hidden");
    this.el.innerHTML = `<h4>${t("probe.title")}<button aria-label="close">✕</button></h4><div class="hint">…</div>`;
    this.el.querySelector("button").onclick = () => this.hide();
    let d;
    try { d = await api.probe(lat, lon, timeIso, plx); } catch (e) { d = { error: e.message }; }
    if (id !== this.req) return;
    const rows = [];
    const loc = `${Math.abs(lat).toFixed(2)}°${lat >= 0 ? "N" : "S"} ${Math.abs(lon).toFixed(2)}°${lon >= 0 ? "E" : "W"}`;
    rows.push(`<tr class="sec"><td colspan="2">${loc}</td></tr>`);
    if (d.clouds && d.clouds.row !== undefined) {
      rows.push(`<tr class="sec"><td colspan="2">${t("probe.satellite")} · ${new Date(d.clouds.time).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}</td></tr>`);
      if (d.clouds.cloudy) {
        rows.push(`<tr><td>${t("probe.cloud_top")}</td><td>${fmtHeight(d.clouds.top_m)}</td></tr>`);
        rows.push(`<tr><td>${t("probe.cloud_base")}</td><td>≈ ${fmtHeight(d.clouds.base_m)}</td></tr>`);
      } else rows.push(`<tr><td colspan="2">${t("probe.clear")}</td></tr>`);
    } else {
      rows.push(`<tr><td colspan="2" class="hint">${t("probe.outside")}</td></tr>`);
    }
    if (d.radar) {
      rows.push(`<tr class="sec"><td colspan="2">${t("probe.radar")}</td></tr>`);
      rows.push(`<tr><td>${t("probe.rain_rate")}</td><td>${d.radar.rate_mmh >= 0.1 ? `${d.radar.rate_mmh.toLocaleString(locale())} mm/h` : t("probe.rain_none")}</td></tr>`);
    }
    if (d.wind) {
      rows.push(`<tr class="sec"><td colspan="2">${t("probe.wind")} (${d.wind.model})</td></tr>`);
      for (const [lev, w] of Object.entries(d.wind.levels)) {
        rows.push(`<tr><td>${t(`wind.level_${lev}`)}</td><td>${compass(w.dir_deg)} ${fmtSpeed(w.speed_ms)}</td></tr>`);
      }
    }
    this.el.innerHTML = `<h4>${t("probe.title")}<button aria-label="close">✕</button></h4><table>${rows.join("")}</table>`;
    this.el.querySelector("button").onclick = () => this.hide();
  }
}

const HEIGHT_GRAD = "linear-gradient(90deg, rgb(140,217,140), rgb(242,242,140) 25%, rgb(250,166,89) 50%, rgb(217,102,217) 75%, rgb(242,242,255))";
const INFRA_GRAD = "linear-gradient(90deg, #5a5a5a, #c8c8c8 50%, #3399ff 54%, #1ae64d 69%, #ffe61a 80%, #ff2619 92%, #ffffff)";

export class Legend {
  constructor(el) { this.el = el; this.radar = null; }
  async init() {
    try { this.radar = await (await fetch("api/legend/radar")).json(); } catch { this.radar = null; }
  }
  render({ cloudColor, cloudMode, radar, wind, windBins }) {
    const parts = [];
    if (cloudMode !== "off" && (cloudColor === "height" || cloudColor === "infra")) {
      parts.push(`<div class="leg"><div class="t">${t("legend.height")}</div><div class="bar" style="background:${cloudColor === "height" ? HEIGHT_GRAD : INFRA_GRAD}"></div>
        <div class="lbl"><span>0</span><span>${fmtHeight(4000)}</span><span>${fmtHeight(8000)}</span><span>${fmtHeight(13000)}</span></div></div>`);
    }
    if (radar && this.radar) {
      const stops = this.radar.map((s, i) => `rgba(${s.rgba[0]},${s.rgba[1]},${s.rgba[2]},${Math.max(s.rgba[3] / 255, 0.6)}) ${(i / (this.radar.length - 1)) * 100}%`);
      parts.push(`<div class="leg"><div class="t">${t("legend.radar")}</div><div class="bar" style="background:linear-gradient(90deg, ${stops.join(",")})"></div>
        <div class="lbl">${this.radar.filter((_, i) => i % 2 === 0).map((s) => `<span>${s.value}</span>`).join("")}</div></div>`);
    }
    if (wind && windBins) {
      parts.push(`<div class="leg"><div class="t">${t("legend.wind")}</div><div class="bar" style="background:linear-gradient(90deg, ${windBins.map((b) => b.color).join(",")})"></div>
        <div class="lbl">${[0, ...windBins.slice(0, -1).map((b) => b.max)].map((v) => `<span>${fmtSpeed(v).replace(/ .*/, "")}</span>`).join("")}<span>${settings.get("speedUnit") === "kmh" ? "km/h" : settings.get("speedUnit") === "kt" ? "kt" : "m/s"}</span></div></div>`);
    }
    this.el.innerHTML = parts.join("");
  }
}

export class Status {
  constructor() {
    this.age = document.getElementById("status-age");
    this.fps = document.getElementById("status-fps");
    this.warn = document.getElementById("status-warn");
  }
  setAge(latestMs) {
    if (!latestMs) { this.age.textContent = t("status.no_data"); return; }
    const min = Math.max(0, Math.round((Date.now() - latestMs) / 60000));
    this.age.textContent = t("status.age", { min });
    this.age.classList.toggle("warn", min > 60);
  }
  setFps(v, show) {
    this.fps.classList.toggle("hidden", !show);
    if (show) this.fps.textContent = `${v.toFixed(0)} fps`;
  }
  setHealth(h) {
    const bad = Object.entries(h.tasks || {}).filter(([, s]) => !s.ok);
    this.warn.classList.toggle("hidden", !bad.length);
    if (bad.length) {
      this.warn.textContent = t("status.task_error", { n: bad.length });
      this.warn.title = bad.map(([k, s]) => `${k}: ${s.error}`).join("\n");
    }
  }
}
