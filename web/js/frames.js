// Time-indexed texture tracks: picks the two frames around the current time, loads them as GPU
// textures (with prefetch) and reports the crossfade factor. Never shows a gap while loading.
// Uploads go through a shared queue so at most UPLOADS_PER_FRAME textures are created per frame.
import { loadImage } from "./api.js";
import { destroy, placeholder, textureFromImage } from "./gpu.js";

const UPLOADS_PER_FRAME = 2;
const queue = [];

// Called once per rendered frame (preRender). Returns true while work is pending.
export function pumpUploads() {
  for (let i = 0; i < UPLOADS_PER_FRAME && queue.length; i++) queue.shift()();
  return queue.length > 0;
}
export const pendingUploads = () => queue.length;

export class TextureTrack {
  constructor(scene, { maxTextures = 10, maxGapMin = 25, prefetch = 2, linear = true, mipmap = false } = {}) {
    this.scene = scene;
    this.maxTextures = maxTextures;
    this.maxGap = maxGapMin * 60000;
    this.prefetch = prefetch;
    this.linear = linear;
    this.mipmap = mipmap;
    this.frames = [];
    this.urlFor = null;
    this.tex = new Map();      // key -> Texture
    this.pending = new Set();
    this.order = [];           // LRU of keys
    this.current = { texA: null, texB: null, mix: 0, a: null, b: null, ready: false };
    this.version = 0;
    this.onLoad = null;
  }

  setFrames(frames, urlFor) {
    const urlChanged = urlFor && this.urlFor && urlFor("x") !== this.urlFor("x");
    this.frames = frames.slice().sort((p, q) => p.t - q.t);
    if (urlFor) this.urlFor = urlFor;
    if (urlChanged) this.flush();
  }

  flush() {
    this.version++;
    const keep = new Set([this.current.texA, this.current.texB]);
    for (const [k, t] of [...this.tex]) if (!keep.has(t)) { destroy(t); this.tex.delete(k); }
    this.order = this.order.filter((k) => this.tex.has(k));
    this.pending.clear();
  }

  key(f) { return this.urlFor(f.fid); }

  _load(f) {
    const k = this.key(f);
    if (this.tex.has(k) || this.pending.has(k)) return;
    this.pending.add(k);
    const v = this.version;
    loadImage(k).then((img) => {
      queue.push(() => {
        this.pending.delete(k);
        if (v !== this.version || this.scene.isDestroyed()) return;
        this.tex.set(k, textureFromImage(this.scene, img, { linear: this.linear, mipmap: this.mipmap }));
        this.order.push(k);
        this._evict();
        if (this.onLoad) this.onLoad(f);
      });
      this.scene.requestRender();
    }).catch((e) => { this.pending.delete(k); console.warn(e.message); });
  }

  _evict() {
    const inUse = new Set([this.current.texA, this.current.texB]);
    while (this.order.length > this.maxTextures) {
      const idx = this.order.findIndex((k) => !inUse.has(this.tex.get(k)));
      if (idx < 0) break;
      const [k] = this.order.splice(idx, 1);
      destroy(this.tex.get(k));
      this.tex.delete(k);
    }
  }

  bracket(t) {
    const fr = this.frames;
    if (!fr.length) return null;
    let lo = 0, hi = fr.length - 1;
    if (t < fr[0].t) return fr[0].t - t <= this.maxGap ? { a: 0, b: -1, mix: 0 } : null;
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (fr[m].t <= t) lo = m; else hi = m - 1; }
    const a = lo, b = a + 1 < fr.length && fr[a + 1].t - fr[a].t <= this.maxGap ? a + 1 : -1;
    if (b < 0 && t - fr[a].t > this.maxGap) return null;
    const mix = b < 0 ? 0 : Math.min(1, Math.max(0, (t - fr[a].t) / (fr[b].t - fr[a].t)));
    return { a, b, mix };
  }

  // Playback buffering: are the textures for time t loaded? (starts loading them if not)
  isReady(t) {
    const br = this.bracket(t);
    if (!br) return true;
    const need = [this.frames[br.a], br.b >= 0 ? this.frames[br.b] : null].filter(Boolean);
    let ok = true;
    for (const f of need) if (!this.tex.has(this.key(f))) { this._load(f); ok = false; }
    return ok;
  }

  update(t, prefetch = this.prefetch) {
    const br = this.bracket(t);
    if (!br || !this.urlFor) {
      this.current = { texA: null, texB: null, mix: 0, a: null, b: null, ready: false };
      return this.current;
    }
    const fa = this.frames[br.a], fb = br.b >= 0 ? this.frames[br.b] : fa;
    this._load(fa);
    this._load(fb);
    for (let i = 1; i <= prefetch; i++) {
      const f = this.frames[br.a + i + 1];
      if (f) this._load(f);
    }
    const ta = this.tex.get(this.key(fa)), tb = this.tex.get(this.key(fb));
    if (ta && tb) {
      this.current = { texA: ta, texB: tb, mix: br.mix, a: fa, b: fb, ready: true };
    } else if (ta) {
      this.current = { texA: ta, texB: ta, mix: 0, a: fa, b: fa, ready: true };
    } // else keep the previous pair until the new one is loaded
    return this.current;
  }

  get texA() { return this.current.texA || placeholder(this.scene); }
  get texB() { return this.current.texB || placeholder(this.scene); }
}

export const toMs = (iso) => Date.parse(iso);
