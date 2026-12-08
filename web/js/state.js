import { PROFILES } from "./config.js";

// Observable settings store, persisted in localStorage (per browser).
const KEY = "weathervisionaires.settings.v1";

export const DEFAULTS = {
  lang: (navigator.language || "de").toLowerCase().startsWith("de") ? "de" : "en",
  cloudMode: "volume",          // off | relief | volume
  exaggeration: 8,
  density: 1.0,
  coverThreshold: 0.35,
  parallax: true,
  cloudColor: "lit",            // lit | height | satellite | infra
  noise: 0.6,
  reliefAlpha: 0.92,
  imagery2d: "off",             // off | geocolour | truecolour | ...
  imageryOpacity: 0.85,
  product: "mtg",
  radar: true,
  radarOpacity: 0.8,
  rainShafts: true,
  nowcast: true,
  lightning: true,
  cells: true,
  cellLabels: true,
  wind: false,
  windLevel: "500hPa",
  windLines: 1400,
  windSpeed: 1.0,
  terrain: "esri",              // esri | terrarium | none
  basemap: "bluemarble",
  borders: true,
  cities: true,
  cityMinPop: 500000,           // minimalist overlay: cities with at least this population
  atmosphere: true,
  lighting: "sun",              // sun | day
  quality: "medium",
  resScale: 0.5,
  steps: 96,
  lightSteps: 0,
  showFps: false,
  heightUnit: "m",              // m | ft
  speedUnit: "kmh",             // kmh | ms | kt
  windowHours: 12,
  playSpeed: 30,                // data minutes per second
  live: true,
  debug: 0,
  expert: false,                // show advanced controls in the panels
  lastCloudMode: "volume",      // restored when 3D clouds are switched back on
  lastImagery: "geocolour",
  zones: true,                  // false-colour temperature + event zones
  zonesOpacity: 0.8,
  warnings: true,               // official DWD warnings
  startProfile: "weather",      // weather | natural | last (keep whatever was set before)
};

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    const v = { ...DEFAULTS, ...(raw ? JSON.parse(raw) : {}) };
    return { ...v, ...(PROFILES[v.startProfile] || {}) };
  } catch {
    return { ...DEFAULTS, ...PROFILES.weather };
  }
}

class Store {
  constructor() {
    this.v = load();
    this.listeners = new Map();
  }
  get(k) { return this.v[k]; }
  set(k, val) {
    if (this.v[k] === val) return;
    this.v[k] = val;
    this.save();
    for (const fn of this.listeners.get(k) || []) fn(val, k);
    for (const fn of this.listeners.get("*") || []) fn(val, k);
  }
  patch(obj) { for (const [k, v] of Object.entries(obj)) this.set(k, v); }
  on(keys, fn) {
    for (const k of [].concat(keys)) {
      if (!this.listeners.has(k)) this.listeners.set(k, []);
      this.listeners.get(k).push(fn);
    }
  }
  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.v)); } catch { /* storage unavailable */ }
  }
  reset() {
    this.v = { ...DEFAULTS, lang: this.v.lang };
    this.save();
    location.reload();
  }
}

export const settings = new Store();
