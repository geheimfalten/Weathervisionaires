// Timeline: continuous time cursor with play, speed, live-follow and frame ticks.
import { locale, t as tr } from "./i18n.js";
import { settings } from "./state.js";

export class Timeline {
  constructor() {
    this.el = {
      play: document.getElementById("tl-play"), live: document.getElementById("tl-live"),
      slider: document.getElementById("tl-slider"), ticks: document.getElementById("tl-ticks"),
      now: document.getElementById("tl-now-mark"), time: document.getElementById("tl-time"),
      utc: document.getElementById("tl-utc"), kind: document.getElementById("tl-kind"),
    };
    this.start = Date.now() - 6 * 3600e3;
    this.end = Date.now();
    this.liveEnd = Date.now();
    this.t = this.end;
    this.playing = false;
    this.listeners = [];
    this.obsTicks = [];
    this.fcTicks = [];
    this._last = performance.now();
    this.el.slider.addEventListener("input", () => {
      this.setLive(false);
      this.set(this.start + (this.el.slider.value / 1000) * (this.end - this.start));
    });
    this.el.play.addEventListener("click", () => this.toggle());
    this.el.live.addEventListener("click", () => this.setLive(!settings.get("live")));
    window.addEventListener("keydown", (e) => {
      if (e.target.closest("input,select,textarea")) return;
      if (e.code === "Space") { e.preventDefault(); this.toggle(); }
      if (e.code === "ArrowLeft") this.step(-1);
      if (e.code === "ArrowRight") this.step(1);
    });
    this.setLive(settings.get("live"));
  }

  onChange(fn) { this.listeners.push(fn); }

  setRange({ obs = [], forecast = [], liveTime }) {
    const hours = settings.get("windowHours");
    this.obsTicks = obs;
    this.fcTicks = forecast;
    const lastObs = obs.length ? obs[obs.length - 1] : Date.now();
    this.liveEnd = liveTime || lastObs;
    this.end = Math.max(lastObs, forecast.length ? forecast[forecast.length - 1] : 0);
    this.start = this.liveEnd - hours * 3600e3;
    if (settings.get("live") && !this.playing) this.t = this.liveEnd;
    this.t = Math.min(Math.max(this.t, this.start), this.end);
    this.renderTicks();
    this.emit();
  }

  set(t) {
    this.t = Math.min(Math.max(t, this.start), this.end);
    this.emit();
  }

  step(dir) {
    this.setLive(false);
    const all = [...this.obsTicks, ...this.fcTicks].sort((a, b) => a - b);
    const next = dir > 0 ? all.find((x) => x > this.t + 1000) : [...all].reverse().find((x) => x < this.t - 1000);
    if (next) this.set(next);
  }

  setLive(on) {
    settings.set("live", on);
    this.el.live.classList.toggle("on", on);
    if (on) { this.playing = false; this.el.play.textContent = "▶"; this.set(this.liveEnd); }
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
    if (t > this.end) t = this.start;
    this.set(t);
  }

  get isForecast() { return this.t > this.liveEnd + 60000; }

  emit() {
    const f = (this.t - this.start) / Math.max(this.end - this.start, 1);
    this.el.slider.value = String(Math.round(f * 1000));
    const d = new Date(this.t);
    const loc = locale();
    this.el.time.textContent = d.toLocaleString(loc, { weekday: "short", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
    this.el.utc.textContent = `${d.toISOString().slice(11, 16)} UTC`;
    const fc = this.isForecast;
    this.el.kind.textContent = fc ? tr("time.nowcast") : (settings.get("live") ? tr("time.latest") : tr("time.observed"));
    this.el.kind.classList.toggle("fc", fc);
    for (const fn of this.listeners) fn(this.t);
  }

  renderTicks() {
    const span = Math.max(this.end - this.start, 1);
    const pos = (x) => `${((x - this.start) / span) * 100}%`;
    const html = [];
    for (const x of this.obsTicks) if (x >= this.start) html.push(`<i style="left:${pos(x)}"></i>`);
    for (const x of this.fcTicks) if (x > this.liveEnd) html.push(`<i class="fc" style="left:${pos(x)}"></i>`);
    // hour labels
    const step = span > 18 * 3600e3 ? 6 : span > 8 * 3600e3 ? 3 : 1;
    const first = Math.ceil(this.start / 3600e3) * 3600e3;
    for (let x = first; x <= this.end; x += 3600e3) {
      const d = new Date(x);
      if (d.getHours() % step === 0) html.push(`<b style="left:${pos(x)}">${d.toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" })}</b>`);
    }
    this.el.ticks.innerHTML = html.join("");
    this.el.now.style.left = pos(this.liveEnd);
  }
}
