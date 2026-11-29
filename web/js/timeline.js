// Timeline: time cursor, play/step, speed chips, live follow, per-source availability lanes.
import { locale, t as tr } from "./i18n.js";
import { settings } from "./state.js";

const SPEEDS = [[15, "½×"], [30, "1×"], [60, "2×"], [120, "4×"]];   // data minutes per second
const LANES = ["clouds", "radar", "nowcast", "lightning"];
const CADENCE = { clouds: 10, radar: 5, nowcast: 5, lightning: 5 };   // minutes

// Merge frame times into contiguous [start, end] bars (gap tolerance 1.6x cadence).
export function toBars(times, cadenceMin) {
  const c = cadenceMin * 60000, bars = [];
  for (const x of [...times].sort((a, b) => a - b)) {
    const last = bars[bars.length - 1];
    if (last && x - last[1] <= c * 1.6) last[1] = x;
    else bars.push([x, x]);
  }
  return bars.map(([a, b]) => [a - c / 2, b + c / 2]);
}

export class Timeline {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.el = { play: $("tl-play"), prev: $("tl-prev"), next: $("tl-next"), live: $("tl-live"), slider: $("tl-slider"),
      lanes: $("tl-lanes"), days: $("tl-days"), now: $("tl-now"), cursor: $("tl-cursor"), tip: $("tl-tip"),
      time: $("tl-time"), sub: $("tl-sub"), speed: $("tl-speed"), track: $("tl-track") };
    this.start = Date.now() - 6 * 3600e3;
    this.end = Date.now();
    this.liveEnd = Date.now();
    this.t = this.end;
    this.playing = false;
    this.listeners = [];
    this.data = {};
    this.canAdvance = () => true;
    this._last = performance.now();
    const e = this.el;
    e.slider.addEventListener("input", () => { this.setLive(false); this.set(this.fracToTime(e.slider.value / 1000)); });
    e.track.addEventListener("pointermove", (ev) => this.hover(ev));
    e.track.addEventListener("pointerleave", () => e.tip.classList.add("hidden"));
    e.play.addEventListener("click", () => this.toggle());
    e.prev.addEventListener("click", () => this.step(-1));
    e.next.addEventListener("click", () => this.step(1));
    e.live.addEventListener("click", () => this.setLive(!settings.get("live")));
    window.addEventListener("keydown", (ev) => {
      if (ev.target instanceof Element && ev.target.closest("input:not([type=range]),select,textarea")) return;
      if (ev.code === "Space") { ev.preventDefault(); this.toggle(); }
      if (ev.code === "ArrowLeft") { ev.preventDefault(); this.step(-1); }
      if (ev.code === "ArrowRight") { ev.preventDefault(); this.step(1); }
    });
    this.renderSpeed();
    this.setLive(settings.get("live"));
  }

  onChange(fn) { this.listeners.push(fn); }
  fracToTime(f) { return this.start + f * (this.end - this.start); }
  pos(x) { return `${((x - this.start) / Math.max(this.end - this.start, 1)) * 100}%`; }

  renderSpeed() {
    const cur = settings.get("playSpeed");
    this.el.speed.innerHTML = SPEEDS.map(([v, l]) => `<button data-v="${v}" class="${v === cur ? "on" : ""}" title="${tr("time.speed_val", { m: v })}">${l}</button>`).join("");
    this.el.speed.querySelectorAll("button").forEach((b) => (b.onclick = () => { settings.set("playSpeed", Number(b.dataset.v)); this.renderSpeed(); }));
  }

  // data: {clouds: [ms], radar: [ms], nowcast: [ms], lightning: [ms]}
  setRange(data, liveTime) {
    this.data = data;
    const obs = data.clouds || [];
    const lastObs = obs.length ? obs[obs.length - 1] : Date.now();
    this.liveEnd = liveTime || lastObs;
    const fc = data.nowcast || [];
    this.end = Math.max(lastObs, fc.length ? fc[fc.length - 1] : 0);
    this.start = this.liveEnd - settings.get("windowHours") * 3600e3;
    if (settings.get("live") && !this.playing) this.t = this.liveEnd;
    this.t = Math.min(Math.max(this.t, this.start), this.end);
    this.render();
    this.emit();
  }

  set(t) {
    this.t = Math.min(Math.max(t, this.start), this.end);
    this.emit();
  }

  frames() {
    return [...(this.data.clouds || []), ...(this.data.nowcast || [])].sort((a, b) => a - b);
  }

  step(dir) {
    this.setLive(false);
    const all = this.frames();
    const next = dir > 0 ? all.find((x) => x > this.t + 1000) : [...all].reverse().find((x) => x < this.t - 1000);
    if (next) this.set(next);
  }

  setLive(on) {
    settings.set("live", on);
    this.el.live.classList.toggle("on", on);
    if (on) { this.playing = false; this.el.play.textContent = "▶"; this.set(this.liveEnd); }
    this.updateLivePill();
  }

  toggle() {
    this.playing = !this.playing;
    this.el.play.textContent = this.playing ? "❚❚" : "▶";
    if (this.playing) { settings.set("live", false); this.el.live.classList.remove("on"); }
    this._last = performance.now();
  }

  tick() {
    const now = performance.now();
    const dt = Math.min((now - this._last) / 1000, 0.25);
    this._last = now;
    if (!this.playing) return;
    let t = this.t + dt * settings.get("playSpeed") * 60000;
    if (!this.canAdvance(t)) return;            // buffering: wait for the next frame's textures
    if (t > this.end) t = this.start;
    this.set(t);
  }

  get isForecast() { return this.t > this.liveEnd + 60000; }

  updateLivePill() {
    const min = Math.max(0, Math.round((Date.now() - this.liveEnd) / 60000));
    this.el.live.querySelector(".txt").textContent = `${tr("time.live")} · ${tr("time.age_short", { min })}`;
  }

  emit() {
    const f = (this.t - this.start) / Math.max(this.end - this.start, 1);
    this.el.slider.value = String(Math.round(f * 1000));
    this.el.cursor.style.left = this.pos(this.t);
    const d = new Date(this.t);
    this.el.time.textContent = d.toLocaleString(locale(), { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    const fc = this.isForecast;
    this.el.sub.textContent = `${d.toISOString().slice(11, 16)} UTC · ${fc ? tr("time.nowcast") : settings.get("live") ? tr("time.latest") : tr("time.observed")}`;
    this.el.sub.classList.toggle("fc", fc);
    this.updateLivePill();
    for (const fn of this.listeners) fn(this.t);
  }

  render() {
    const lanes = LANES.filter((k) => (this.data[k] || []).length);
    this.el.lanes.innerHTML = lanes.map((k) => {
      const bars = toBars(this.data[k].filter((x) => x >= this.start - 3600e3), CADENCE[k]);
      return `<div class="lane ${k}" title="${tr(`time.lane_${k}`)}">${bars.map(([a, b]) => {
        const l = Math.max(0, (a - this.start) / (this.end - this.start)), r = Math.min(1, (b - this.start) / (this.end - this.start));
        return r > 0 && l < 1 ? `<i style="left:${(l * 100).toFixed(3)}%;width:${(Math.max(r - l, 0.002) * 100).toFixed(3)}%"></i>` : "";
      }).join("")}</div>`;
    }).join("");
    // hour labels + day separators
    const span = Math.max(this.end - this.start, 1), html = [];
    const step = span > 30 * 3600e3 ? 6 : span > 14 * 3600e3 ? 3 : span > 5 * 3600e3 ? 2 : 1;
    for (let x = Math.ceil(this.start / 3600e3) * 3600e3; x <= this.end; x += 3600e3) {
      const d = new Date(x);
      if (d.getHours() === 0) {
        html.push(`<s style="left:${this.pos(x)}"></s><b class="day" style="left:${this.pos(x)}">${d.toLocaleDateString(locale(), { weekday: "short", day: "numeric" })}</b>`);
      } else if (d.getHours() % step === 0) {
        html.push(`<b style="left:${this.pos(x)}">${d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}</b>`);
      }
    }
    this.el.days.innerHTML = html.join("");
    this.el.now.style.left = this.pos(this.liveEnd);
    this.el.cursor.style.left = this.pos(this.t);
  }

  hover(ev) {
    const r = this.el.track.getBoundingClientRect();
    const f = Math.min(Math.max((ev.clientX - r.left) / r.width, 0), 1);
    const x = this.fracToTime(f);
    const d = new Date(x);
    this.el.tip.textContent = `${d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}${x > this.liveEnd + 60000 ? ` · ${tr("time.nowcast_short")}` : ""}`;
    this.el.tip.style.left = `${f * 100}%`;
    this.el.tip.classList.remove("hidden");
  }
}
