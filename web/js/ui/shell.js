// Interface shell: icon rail with flyout panels, quick layer bar, help overlay and first-run hints.
// Panels are declared in schema(); "expert" items only show in expert mode.
import { CAMERA_PRESETS, IMAGERY, PROFILES, QUALITY, WIND_LEVELS } from "../config.js";
import { onLanguage, t } from "../i18n.js";
import { settings } from "../state.js";
import { ICONS } from "./icons.js";

const opt = (values, prefix) => values.map((v) => [v, () => t(`${prefix}.${v}`)]);
const pct = (v) => `${Math.round(v * 100)} %`;
const vol = () => settings.get("cloudMode") === "volume";

function schema(ctx) {
  return {
    layers: [
      { group: "layers.zones" },
      { k: "zones", type: "toggle" },
      { k: "zonesOpacity", type: "range", min: 0.2, max: 1, step: 0.05, fmt: pct, show: () => settings.get("zones") },
      { k: "warnings", type: "toggle" },
      { type: "hint", text: "zones.hint" },
      { group: "layers.satellite" },
      { k: "imagery2d", type: "select", options: [["off", () => t("imagery.off")], ...IMAGERY.map((i) => [i.key, () => t(`imagery.${i.key}`)])] },
      { k: "imageryOpacity", type: "range", min: 0.1, max: 1, step: 0.05, fmt: pct, show: () => settings.get("imagery2d") !== "off" },
      { type: "hint", text: "imagery.hint", expert: true },
      { group: "layers.precip" },
      { k: "radar", type: "toggle" },
      { k: "radarOpacity", type: "range", min: 0.1, max: 1, step: 0.05, fmt: pct, show: () => settings.get("radar") },
      { k: "nowcast", type: "toggle", show: () => settings.get("radar") },
      { k: "rainShafts", type: "toggle", show: () => settings.get("radar") },
      { group: "layers.storms" },
      { k: "lightning", type: "toggle" },
      { k: "cells", type: "toggle" },
      { k: "cellLabels", type: "toggle", show: () => settings.get("cells") },
      { group: "layers.wind" },
      { k: "wind", type: "toggle" },
      { k: "windLevel", type: "select", options: WIND_LEVELS.map((l) => [l, () => t(`wind.level_${l}`)]), show: () => settings.get("wind") },
      { k: "windLines", type: "range", min: 300, max: 3000, step: 100, fmt: String, show: () => settings.get("wind"), expert: true },
      { k: "windSpeed", type: "range", min: 0.2, max: 3, step: 0.1, fmt: (v) => `${v.toFixed(1)}×`, show: () => settings.get("wind"), expert: true },
      { group: "layers.cities" },
      { k: "cities", type: "toggle" },
      { k: "cityMinPop", type: "select", num: true, show: () => settings.get("cities"),
        options: [500000, 1000000, 2000000, 5000000].map((p) => [p, () => t("cities.min", { n: (p / 1e6).toLocaleString(undefined, { maximumFractionDigits: 1 }) })]) },
      { k: "borders", type: "toggle" },
    ],
    clouds: [
      { k: "cloudMode", type: "seg", options: opt(["off", "relief", "volume"], "clouds") },
      { k: "exaggeration", type: "range", min: 1, max: 30, step: 1, fmt: (v) => `×${v}` },
      { k: "cloudColor", type: "select", options: opt(["zones", "lit", "height", "satellite", "infra"], "color") },
      { k: "parallax", type: "toggle" },
      { k: "reliefAlpha", type: "range", min: 0.2, max: 1, step: 0.02, fmt: (v) => v.toFixed(2), show: () => settings.get("cloudMode") === "relief" },
      { k: "density", type: "range", min: 0.2, max: 3, step: 0.1, fmt: (v) => v.toFixed(1), show: vol, expert: true },
      { k: "noise", type: "range", min: 0, max: 1, step: 0.05, fmt: (v) => v.toFixed(2), show: vol, expert: true },
      { k: "coverThreshold", type: "range", min: 0.05, max: 0.9, step: 0.05, fmt: (v) => v.toFixed(2), expert: true },
      { type: "hint", text: "clouds.hint" },
    ],
    time: [
      { k: "windowHours", type: "select", num: true, options: [3, 6, 12, 24, 48].map((h) => [h, () => `${h} h`]) },
      { k: "product", type: "select", options: () => ctx.products().map((p) => [p, () => t(`product.${p}`)]) },
      { type: "hint", text: "time.hint" },
      { group: "sec.raw" },
      { type: "raw" },
    ],
    view: [
      { group: "profile.title" },
      { type: "button", text: "profile.weather", action: () => settings.patch(PROFILES.weather) },
      { type: "button", text: "profile.natural", action: () => settings.patch(PROFILES.natural) },
      { k: "startProfile", type: "select", options: opt(["weather", "natural", "last"], "profile") },
      { type: "presets" },
      { k: "lighting", type: "seg", options: opt(["sun", "day"], "lighting") },
      { k: "terrain", type: "select", options: opt(["esri", "terrarium", "none"], "terrain") },
      { k: "basemap", type: "select", options: opt(["bluemarble", "s2cloudless", "osm"], "basemap") },
      { k: "atmosphere", type: "toggle" },
    ],
    settings: [
      { k: "lang", type: "seg", options: [["de", () => "Deutsch"], ["en", () => "English"]] },
      { k: "heightUnit", type: "seg", options: [["m", () => "km"], ["ft", () => "ft"]] },
      { k: "speedUnit", type: "seg", options: [["kmh", () => "km/h"], ["ms", () => "m/s"], ["kt", () => "kt"]] },
      { k: "expert", type: "toggle" },
      { group: "sec.perf" },
      { k: "quality", type: "seg", options: opt(["low", "medium", "high"], "quality"), onChange: (v) => settings.patch(QUALITY[v]) },
      { k: "resScale", type: "range", min: 0.25, max: 1, step: 0.05, fmt: pct, expert: true },
      { k: "steps", type: "range", min: 24, max: 256, step: 8, fmt: String, expert: true },
      { k: "lightSteps", type: "range", min: 0, max: 6, step: 1, fmt: (v) => (v ? String(v) : t("perf.column")), expert: true },
      { k: "showFps", type: "toggle" },
      { k: "debug", type: "select", num: true, options: [[0, () => t("debug.none")], [1, () => t("debug.depth")]], expert: true },
      { group: "sec.about" },
      { type: "hint", text: "about.text" },
      { type: "button", text: "ui.help", action: () => ctx.help() },
      { type: "button", text: "ui.reset", action: () => settings.reset() },
    ],
  };
}

const RAIL = ["layers", "clouds", "time", "view", "settings"];

export class Shell {
  constructor(ctx) {
    this.ctx = ctx;
    this.open = null;
    this.rail = document.getElementById("rail");
    this.fly = document.getElementById("flyout");
    this.body = document.getElementById("flyout-body");
    this.title = document.getElementById("flyout-title");
    document.getElementById("flyout-close").onclick = () => this.show(null);
    this.buildRail();
    this.buildLayerBar();
    onLanguage(() => { this.buildRail(); this.buildLayerBar(); if (this.open) this.render(); });
    settings.on("*", (_v, k) => { this.sync(k); this.syncLayerBar(); if (k === "expert") this.render(); });
    window.addEventListener("keydown", (e) => this.keys(e));
  }

  // ---- rail + flyout --------------------------------------------------------------------
  buildRail() {
    this.rail.innerHTML = RAIL.map((id) => `<button class="icon-btn" data-id="${id}" title="${t(`rail.${id}`)}" aria-label="${t(`rail.${id}`)}">${ICONS[id]}</button>`).join("")
      + `<div class="spacer"></div><button class="icon-btn" data-id="help" title="${t("ui.help")} (?)" aria-label="${t("ui.help")}">${ICONS.help}</button>`;
    this.rail.querySelectorAll("button").forEach((b) => {
      b.onclick = () => (b.dataset.id === "help" ? this.ctx.help() : this.show(this.open === b.dataset.id ? null : b.dataset.id));
    });
    this.markRail();
  }

  markRail() { this.rail.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.id === this.open)); }

  show(id) {
    this.open = id;
    this.fly.classList.toggle("hidden", !id);
    this.markRail();
    if (id) {
      this.render();
      const first = this.body.querySelector("button, input, select");
      if (first) first.focus({ preventScroll: true });
    }
  }

  render() {
    if (!this.open) return;
    this.title.textContent = t(`rail.${this.open}`);
    this.body.innerHTML = "";
    const expert = settings.get("expert");
    for (const it of schema(this.ctx)[this.open]) {
      if (it.expert && !expert) continue;
      this.body.appendChild(this.control(it));
    }
    this.sync();
  }

  control(it) {
    const row = document.createElement("div");
    row.className = "row";
    if (it.k) row.dataset.k = it.k;
    if (it.show) row._show = it.show;
    const id = it.k ? `set-${it.k}` : "";
    const label = it.k ? `<label for="${id}">${t(`set.${it.k}`)}</label>` : "";
    const val = settings.get(it.k);
    if (it.group) {
      row.className = "group-title";
      row.textContent = t(it.group);
    } else if (it.type === "hint") {
      row.className = "row full";
      row.innerHTML = `<div class="hint">${t(it.text)}</div>`;
    } else if (it.type === "toggle") {
      row.innerHTML = `${label}<input id="${id}" type="checkbox" class="toggle" ${val ? "checked" : ""}>`;
      row.querySelector("input").addEventListener("change", (e) => settings.set(it.k, e.target.checked));
    } else if (it.type === "range") {
      row.className = "row full";
      row.innerHTML = `${label}<div class="range-wrap"><input id="${id}" type="range" min="${it.min}" max="${it.max}" step="${it.step}" value="${val}"><span class="val"></span></div>`;
      const inp = row.querySelector("input"), out = row.querySelector(".val");
      out.textContent = it.fmt(Number(val));
      inp.addEventListener("input", () => { out.textContent = it.fmt(Number(inp.value)); settings.set(it.k, Number(inp.value)); });
      row._fmt = it.fmt;
    } else if (it.type === "select") {
      const options = typeof it.options === "function" ? it.options() : it.options;
      row.innerHTML = `${label}<select id="${id}">${options.map(([v, l]) => `<option value="${v}" ${String(v) === String(val) ? "selected" : ""}>${l()}</option>`).join("")}</select>`;
      row.querySelector("select").addEventListener("change", (e) => settings.set(it.k, it.num ? Number(e.target.value) : e.target.value));
    } else if (it.type === "seg") {
      row.innerHTML = `${label}<div class="seg" role="group">${it.options.map(([v, l]) => `<button data-v="${v}" class="${String(v) === String(val) ? "on" : ""}">${l()}</button>`).join("")}</div>`;
      row.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
        settings.set(it.k, b.dataset.v);
        if (it.onChange) it.onChange(b.dataset.v);
      }));
    } else if (it.type === "presets") {
      row.className = "row full";
      row.innerHTML = `<label>${t("map.presets")}</label><div class="presets">${Object.keys(CAMERA_PRESETS)
        .map((k) => `<button class="btn-wide" data-p="${k}">${t(`preset.${k}`)}</button>`).join("")}</div>`;
      row.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => this.ctx.flyTo(b.dataset.p)));
    } else if (it.type === "button") {
      row.className = "row full";
      row.innerHTML = `<button class="btn-wide">${t(it.text)}</button>`;
      row.querySelector("button").addEventListener("click", it.action);
    } else if (it.type === "raw") {
      row.className = "row full";
      row.innerHTML = `<div class="hint raw-status"></div>
        <button class="btn-wide raw-latest">${t("raw.process_latest")}</button>
        <div class="row"><input type="datetime-local" class="raw-time" step="600" aria-label="${t("raw.process_time")}"><button class="btn-wide raw-at">${t("raw.process_time")}</button></div>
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
    if (!this.rawRow || !this.rawRow.isConnected || !state) return;
    this.rawRow.querySelector(".raw-status").textContent = state.enabled ? t("raw.status_on") : t("raw.status_off");
    for (const b of this.rawRow.querySelectorAll("button,input")) b.disabled = !state.enabled;
    this.rawRow.querySelector(".raw-jobs").innerHTML = (state.jobs || []).slice(-5).reverse()
      .map((j) => `${j.slot || j.requested || ""}: <b>${t(`raw.job_${j.state}`)}</b>${j.progress ? ` ${j.progress}` : ""}${j.error ? ` (${j.error})` : ""}`).join("<br>");
  }

  sync(changed) {
    this.body.querySelectorAll(".row[data-k]").forEach((row) => {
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

  // ---- quick layer bar ------------------------------------------------------------------
  layerDefs() {
    return [
      { id: "zones", key: "zones" },
      { id: "clouds", on: () => settings.get("cloudMode") !== "off", panel: "clouds",
        toggle: (on) => settings.set("cloudMode", on ? settings.get("lastCloudMode") || "volume" : "off") },
      { id: "satellite", on: () => settings.get("imagery2d") !== "off", panel: "layers",
        toggle: (on) => settings.set("imagery2d", on ? settings.get("lastImagery") || "geocolour" : "off") },
      { id: "radar", key: "radar" }, { id: "lightning", key: "lightning" }, { id: "cells", key: "cells" },
      { id: "wind", key: "wind" }, { id: "cities", key: "cities" },
    ];
  }

  buildLayerBar() {
    const bar = document.getElementById("layerbar");
    bar.setAttribute("aria-label", t("layers.title"));
    bar.innerHTML = this.layerDefs().map((d) => `<button data-id="${d.id}" title="${t(`layerbar.${d.id}_tip`)}" aria-pressed="false">${ICONS[d.id]}<span class="lbl">${t(`layerbar.${d.id}`)}</span></button>`).join("");
    for (const d of this.layerDefs()) {
      const b = bar.querySelector(`[data-id="${d.id}"]`);
      const isOn = d.on || (() => settings.get(d.key));
      b.onclick = () => (d.toggle ? d.toggle(!isOn()) : settings.set(d.key, !isOn()));
      b.oncontextmenu = (e) => { e.preventDefault(); this.show(d.panel || "layers"); };
      let timer;
      b.onpointerdown = () => { timer = setTimeout(() => this.show(d.panel || "layers"), 600); };
      b.onpointerup = b.onpointerleave = () => clearTimeout(timer);
    }
    this.syncLayerBar();
  }

  syncLayerBar() {
    const bar = document.getElementById("layerbar");
    for (const d of this.layerDefs()) {
      const b = bar.querySelector(`[data-id="${d.id}"]`);
      if (!b) continue;
      const on = d.on ? d.on() : !!settings.get(d.key);
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", String(on));
    }
  }

  // ---- keyboard -------------------------------------------------------------------------
  keys(e) {
    if (e.target instanceof Element && e.target.closest("input,select,textarea")) return;
    if (e.key === "Escape") {
      if (!document.getElementById("help").classList.contains("hidden")) this.ctx.help(false);
      else this.show(null);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const map = {
      "?": () => this.ctx.help(), l: () => this.ctx.live(), c: () => settings.set("cities", !settings.get("cities")),
      1: () => settings.set("cloudMode", "off"), 2: () => settings.set("cloudMode", "relief"), 3: () => settings.set("cloudMode", "volume"),
      r: () => settings.set("radar", !settings.get("radar")), w: () => settings.set("wind", !settings.get("wind")),
    };
    const fn = map[e.key.toLowerCase()] || map[e.key];
    if (fn) { e.preventDefault(); fn(); }
  }
}

// ---- help overlay ------------------------------------------------------------------------
export function renderHelp(el, show = true) {
  if (!show) { el.classList.add("hidden"); return; }
  const rows = [
    ["mouse_rotate", t("help.drag")], ["mouse_zoom", t("help.wheel")], ["mouse_tilt", t("help.tilt")], ["mouse_click", t("help.click")],
    ["Space", t("help.play")], ["← →", t("help.step")], ["L", t("help.live")], ["1 / 2 / 3", t("help.modes")],
    ["R / W / C", t("help.toggles")], ["?", t("help.help")], ["Esc", t("help.esc")],
  ];
  el.innerHTML = `<div class="card"><h2>${t("help.title")}</h2><table>${rows.map(([k, v]) =>
    `<tr><td>${k.startsWith("mouse_") ? t(`help.${k}`) : `<kbd>${k}</kbd>`}</td><td>${v}</td></tr>`).join("")}</table>
    <p class="hint">${t("help.footer")}</p><button class="btn-wide" id="help-close">${t("ui.close")}</button></div>`;
  el.classList.remove("hidden");
  el.querySelector("#help-close").onclick = () => el.classList.add("hidden");
  el.onclick = (e) => { if (e.target === el) el.classList.add("hidden"); };
  el.querySelector("#help-close").focus();
}

// ---- first-run coach marks ------------------------------------------------------------------
export function coach(el) {
  const KEY = "wv.coach.v2";
  try { if (localStorage.getItem(KEY)) return; } catch { return; }
  let step = 0;
  const steps = ["coach.s1", "coach.s2", "coach.s3"];
  const draw = () => {
    el.innerHTML = `<div>${t(steps[step])}</div><div class="acts"><span>${step + 1} / ${steps.length}</span>
      <div><button class="btn-wide" id="coach-skip">${t("coach.skip")}</button>
      <button class="btn-wide" id="coach-next">${step < steps.length - 1 ? t("coach.next") : t("coach.done")}</button></div></div>`;
    el.querySelector("#coach-skip").onclick = finish;
    el.querySelector("#coach-next").onclick = () => (step < steps.length - 1 ? (step++, draw()) : finish());
  };
  const finish = () => { el.classList.add("hidden"); try { localStorage.setItem(KEY, "1"); } catch { /* ignore */ } };
  el.classList.remove("hidden");
  draw();
  onLanguage(() => { if (!el.classList.contains("hidden")) draw(); });
}
