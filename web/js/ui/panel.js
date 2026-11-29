// Settings panel built from a declarative schema; rebuilt on language change.
import { CAMERA_PRESETS, IMAGERY, QUALITY, WIND_LEVELS } from "../config.js";
import { onLanguage, t } from "../i18n.js";
import { settings } from "../state.js";

const opt = (values, prefix) => values.map((v) => [v, () => t(`${prefix}.${v}`)]);

function schema(ctx) {
  return [
    { id: "clouds", open: true, items: [
      { k: "cloudMode", type: "seg", options: opt(["off", "relief", "volume"], "clouds") },
      { k: "exaggeration", type: "range", min: 1, max: 30, step: 1, fmt: (v) => `×${v}` },
      { k: "cloudColor", type: "select", options: opt(["lit", "height", "satellite", "infra"], "color") },
      { k: "density", type: "range", min: 0.2, max: 3, step: 0.1, fmt: (v) => v.toFixed(1), show: () => settings.get("cloudMode") === "volume" },
      { k: "noise", type: "range", min: 0, max: 1, step: 0.05, fmt: (v) => v.toFixed(2), show: () => settings.get("cloudMode") === "volume" },
      { k: "reliefAlpha", type: "range", min: 0.2, max: 1, step: 0.02, fmt: (v) => v.toFixed(2), show: () => settings.get("cloudMode") === "relief" },
      { k: "coverThreshold", type: "range", min: 0.05, max: 0.9, step: 0.05, fmt: (v) => v.toFixed(2) },
      { k: "parallax", type: "toggle" },
      { type: "hint", text: "clouds.hint" },
    ] },
    { id: "time", items: [
      { k: "windowHours", type: "select", options: [3, 6, 12, 24, 48].map((h) => [h, () => `${h} h`]), num: true },
      { k: "playSpeed", type: "select", options: [10, 30, 60, 120, 240].map((m) => [m, () => t("time.speed_val", { m })]), num: true },
      { k: "product", type: "select", options: () => ctx.products().map((p) => [p, () => t(`product.${p}`)]) },
      { type: "hint", text: "time.hint" },
    ] },
    { id: "imagery", items: [
      { k: "imagery2d", type: "select", options: [["off", () => t("imagery.off")], ...IMAGERY.map((i) => [i.key, () => t(`imagery.${i.key}`)])] },
      { k: "imageryOpacity", type: "range", min: 0.1, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)} %` },
      { type: "hint", text: "imagery.hint" },
    ] },
    { id: "precip", items: [
      { k: "radar", type: "toggle" },
      { k: "radarOpacity", type: "range", min: 0.1, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)} %` },
      { k: "nowcast", type: "toggle" },
      { k: "rainShafts", type: "toggle" },
      { type: "hint", text: "precip.hint" },
    ] },
    { id: "storms", items: [
      { k: "lightning", type: "toggle" },
      { k: "cells", type: "toggle" },
      { k: "cellLabels", type: "toggle" },
      { type: "hint", text: "storms.hint" },
    ] },
    { id: "wind", items: [
      { k: "wind", type: "toggle" },
      { k: "windLevel", type: "select", options: WIND_LEVELS.map((l) => [l, () => t(`wind.level_${l}`)]) },
      { k: "windLines", type: "range", min: 300, max: 3000, step: 100, fmt: (v) => String(v) },
      { k: "windSpeed", type: "range", min: 0.2, max: 3, step: 0.1, fmt: (v) => `${v.toFixed(1)}×` },
      { type: "hint", text: "wind.hint" },
    ] },
    { id: "map", items: [
      { type: "presets" },
      { k: "terrain", type: "select", options: opt(["esri", "terrarium", "none"], "terrain") },
      { k: "basemap", type: "select", options: opt(["bluemarble", "s2cloudless", "osm"], "basemap") },
      { k: "lighting", type: "seg", options: opt(["sun", "day"], "lighting") },
      { k: "borders", type: "toggle" },
      { k: "cities", type: "toggle" },
      { k: "atmosphere", type: "toggle" },
    ] },
    { id: "perf", items: [
      { k: "quality", type: "seg", options: opt(["low", "medium", "high"], "quality"),
        onChange: (v) => settings.patch(QUALITY[v]) },
      { k: "resScale", type: "range", min: 0.25, max: 1, step: 0.05, fmt: (v) => `${Math.round(v * 100)} %` },
      { k: "steps", type: "range", min: 24, max: 256, step: 8, fmt: (v) => String(v) },
      { k: "lightSteps", type: "range", min: 0, max: 6, step: 1, fmt: (v) => (v ? String(v) : t("perf.column")) },
      { k: "showFps", type: "toggle" },
      { k: "debug", type: "select", options: [[0, () => t("debug.none")], [1, () => t("debug.depth")]], num: true },
    ] },
    { id: "units", items: [
      { k: "lang", type: "seg", options: [["de", () => "Deutsch"], ["en", () => "English"]] },
      { k: "heightUnit", type: "seg", options: [["m", () => "km"], ["ft", () => "ft"]] },
      { k: "speedUnit", type: "seg", options: [["kmh", () => "km/h"], ["ms", () => "m/s"], ["kt", () => "kt"]] },
    ] },
    { id: "raw", items: [{ type: "raw" }] },
    { id: "about", items: [{ type: "hint", text: "about.text" }, { type: "reset" }] },
  ];
}

export class Panel {
  constructor(el, ctx) {
    this.el = el;
    this.ctx = ctx;
    this.openState = {};
    document.getElementById("btn-panel").addEventListener("click", () => el.classList.toggle("open"));
    if (window.innerWidth < 700) el.classList.remove("open");
    onLanguage(() => this.render());
    settings.on("*", (_v, k) => this.sync(k));
    this.render();
  }

  render() {
    this.el.querySelectorAll("details").forEach((d) => { this.openState[d.dataset.id] = d.open; });
    this.el.innerHTML = "";
    for (const sec of schema(this.ctx)) {
      const d = document.createElement("details");
      d.dataset.id = sec.id;
      d.open = this.openState[sec.id] ?? !!sec.open;
      d.innerHTML = `<summary>${t(`sec.${sec.id}`)}</summary>`;
      const body = document.createElement("div");
      body.className = "body";
      for (const it of sec.items) body.appendChild(this.control(it));
      d.appendChild(body);
      this.el.appendChild(d);
    }
    this.sync();
  }

  control(it) {
    const row = document.createElement("div");
    row.className = "row";
    if (it.k) row.dataset.k = it.k;
    if (it.show) row._show = it.show;
    const label = it.k ? `<label>${t(`set.${it.k}`)}</label>` : "";
    const val = settings.get(it.k);
    if (it.type === "hint") {
      row.className = "row full";
      row.innerHTML = `<div class="hint">${t(it.text)}</div>`;
    } else if (it.type === "toggle") {
      row.innerHTML = `${label}<input type="checkbox" class="toggle" ${val ? "checked" : ""}>`;
      row.querySelector("input").addEventListener("change", (e) => settings.set(it.k, e.target.checked));
    } else if (it.type === "range") {
      row.className = "row full";
      row.innerHTML = `${label}<div class="range-wrap"><input type="range" min="${it.min}" max="${it.max}" step="${it.step}" value="${val}"><span class="val"></span></div>`;
      const inp = row.querySelector("input"), out = row.querySelector(".val");
      out.textContent = it.fmt(Number(val));
      inp.addEventListener("input", () => { out.textContent = it.fmt(Number(inp.value)); settings.set(it.k, Number(inp.value)); });
      row._fmt = it.fmt;
    } else if (it.type === "select") {
      const options = typeof it.options === "function" ? it.options() : it.options;
      row.innerHTML = `${label}<select>${options.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? "selected" : ""}>${l()}</option>`).join("")}</select>`;
      row.querySelector("select").addEventListener("change", (e) => settings.set(it.k, it.num ? Number(e.target.value) : e.target.value));
    } else if (it.type === "seg") {
      row.innerHTML = `${label}<div class="seg">${it.options.map(([v, l]) => `<button data-v="${v}" class="${v === val ? "on" : ""}">${l()}</button>`).join("")}</div>`;
      row.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
        settings.set(it.k, b.dataset.v);
        if (it.onChange) it.onChange(b.dataset.v);
      }));
    } else if (it.type === "presets") {
      row.className = "row full";
      row.innerHTML = `<label>${t("map.presets")}</label><div class="presets">${Object.keys(CAMERA_PRESETS)
        .map((k) => `<button class="btn-wide" data-p="${k}">${t(`preset.${k}`)}</button>`).join("")}</div>`;
      row.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => this.ctx.flyTo(b.dataset.p)));
    } else if (it.type === "reset") {
      row.className = "row full";
      row.innerHTML = `<button class="btn-wide">${t("ui.reset")}</button>`;
      row.querySelector("button").addEventListener("click", () => settings.reset());
    } else if (it.type === "raw") {
      row.className = "row full";
      row.innerHTML = `<div class="hint raw-status"></div>
        <button class="btn-wide raw-latest">${t("raw.process_latest")}</button>
        <div class="row"><input type="datetime-local" class="raw-time" step="600"><button class="btn-wide raw-at">${t("raw.process_time")}</button></div>
        <div class="hint raw-jobs"></div><div class="hint">${t("raw.hint")}</div>`;
      row.querySelector(".raw-latest").addEventListener("click", () => this.ctx.rawProcess(null));
      row.querySelector(".raw-at").addEventListener("click", () => {
        const v = row.querySelector(".raw-time").value;
        if (v) this.ctx.rawProcess(new Date(`${v}Z`).toISOString());
      });
      this.rawRow = row;
      this.updateRaw(this.ctx.rawState());
    }
    return row;
  }

  updateRaw(state) {
    if (!this.rawRow || !state) return;
    this.rawRow.querySelector(".raw-status").textContent = state.enabled ? t("raw.status_on") : t("raw.status_off");
    for (const b of this.rawRow.querySelectorAll("button,input")) b.disabled = !state.enabled;
    this.rawRow.querySelector(".raw-jobs").innerHTML = (state.jobs || []).slice(-5).reverse()
      .map((j) => `${j.slot || j.requested || ""}: <b>${t(`raw.job_${j.state}`)}</b>${j.error ? ` (${j.error})` : ""}`).join("<br>");
  }

  sync(changed) {
    this.el.querySelectorAll(".row[data-k]").forEach((row) => {
      const k = row.dataset.k;
      if (row._show) row.style.display = row._show() ? "" : "none";
      if (changed && changed !== k) return;
      const v = settings.get(k);
      const inp = row.querySelector("input[type=range]");
      if (inp && Number(inp.value) !== v) { inp.value = v; row.querySelector(".val").textContent = row._fmt(v); }
      const cb = row.querySelector("input[type=checkbox]");
      if (cb) cb.checked = !!v;
      row.querySelectorAll(".seg button").forEach((b) => b.classList.toggle("on", b.dataset.v === String(v)));
      const sel = row.querySelector("select");
      if (sel && sel.value !== String(v)) sel.value = String(v);
    });
  }
}
