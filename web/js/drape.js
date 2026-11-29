// Imagery drapes that change with time, swapped without flicker (new layer fades in over the old one).
import * as Cesium from "cesium";
import { EUMETVIEW_WMS, OVERLAYS } from "./config.js";

class Swapper {
  constructor(viewer, { minIntervalMs = 700, fadeMs = 350 } = {}) {
    this.viewer = viewer;
    this.layers = [];
    this.key = null;
    this.alpha = 1;
    this.minInterval = minIntervalMs;
    this.fadeMs = fadeMs;
    this._lastSwap = 0;
    this._pendingKey = null;
    this.visible = true;
  }

  get interval() { return this.minInterval * (Swapper.playing ? 2.5 : 1); }

  async show(key, makeProvider) {
    if (key === this.key || key === this._pendingKey) return;
    const now = performance.now();
    if (now - this._lastSwap < this.interval) {
      clearTimeout(this._timer);
      this._timer = setTimeout(() => this.show(key, makeProvider), this.interval);
      return;
    }
    // never keep more than one layer underneath the incoming one (limits globe re-tiling and memory)
    while (this.layers.length > 1) this.viewer.imageryLayers.remove(this.layers.shift(), true);
    this._lastSwap = now;
    this._pendingKey = key;
    let provider;
    try { provider = await makeProvider(); } catch (e) { console.warn("drape failed", e); this._pendingKey = null; return; }
    if (this._pendingKey !== key) return;
    const layer = new Cesium.ImageryLayer(provider, { alpha: 0 });
    layer.show = this.visible;
    this.viewer.imageryLayers.add(layer, this.insertIndex ? this.insertIndex() : undefined);
    this.key = key;
    this._pendingKey = null;
    const start = performance.now();
    const old = this.layers.slice();
    this.layers.push(layer);
    Swapper.fading++;
    const step = () => {
      const f = Math.min(1, (performance.now() - start) / this.fadeMs);
      layer.alpha = this.alpha * f;
      this.viewer.scene.requestRender();
      if (f < 1) requestAnimationFrame(step);
      else {
        Swapper.fading--;
        setTimeout(() => {
          for (const l of old) {
            const i = this.layers.indexOf(l);
            if (i >= 0) { this.viewer.imageryLayers.remove(l, true); this.layers.splice(i, 1); }
          }
          this.viewer.scene.requestRender();
        }, 600);
      }
    };
    setTimeout(step, 250);
  }

  setAlpha(a) { this.alpha = a; for (const l of this.layers) l.alpha = a; }
  setVisible(v) { this.visible = v; for (const l of this.layers) l.show = v; }
  clear() {
    for (const l of this.layers) this.viewer.imageryLayers.remove(l, true);
    this.layers = [];
    this.key = null;
    this.viewer.scene.requestRender();
  }
}
Swapper.fading = 0;      // number of running fades (render-on-demand keeps rendering while > 0)
Swapper.playing = false; // slower swaps during playback

export const drapeState = {
  get fading() { return Swapper.fading > 0; },
  set playing(v) { Swapper.playing = v; },
};

// 2D satellite product straight from EUMETView (tiles, any zoom level, whole disc).
export class SatelliteDrape {
  constructor(viewer) { this.sw = new Swapper(viewer); this.layer = null; }
  update(layer, timeIso, alpha) {
    this.sw.setAlpha(alpha);
    if (!layer) { this.sw.clear(); return; }
    this.sw.show(`${layer}@${timeIso}`, async () => new Cesium.WebMapServiceImageryProvider({
      url: EUMETVIEW_WMS, layers: layer,
      parameters: { format: "image/png", transparent: "true", version: "1.1.1", time: timeIso },
      tilingScheme: new Cesium.GeographicTilingScheme(), tileWidth: 512, tileHeight: 512, maximumLevel: 9,
      credit: "EUMETSAT EUMETView",
    }));
  }
}

// Pre-rendered single image (radar) on a lat/lon grid.
export class ImageDrape {
  constructor(viewer) { this.sw = new Swapper(viewer, { minIntervalMs: 250, fadeMs: 200 }); }
  update(url, grid, alpha) {
    this.sw.setAlpha(alpha);
    if (!url) { this.sw.clear(); return; }
    const e = grid.edges;
    this.sw.show(url, () => Cesium.SingleTileImageryProvider.fromUrl(url, {
      rectangle: Cesium.Rectangle.fromDegrees(e.west, e.south, e.east, e.north), tileWidth: grid.width, tileHeight: grid.height,
    }));
  }
}

export function addOverlays(viewer) {
  const make = (layer) => new Cesium.ImageryLayer(new Cesium.WebMapServiceImageryProvider({
    url: EUMETVIEW_WMS, layers: layer, parameters: { format: "image/png", transparent: "true", version: "1.1.1" },
    tilingScheme: new Cesium.GeographicTilingScheme(), tileWidth: 512, tileHeight: 512, maximumLevel: 10,
  }), { alpha: 0.75 });
  const layers = [make(OVERLAYS.coast), make(OVERLAYS.borders)];
  for (const l of layers) viewer.imageryLayers.add(l);
  return {
    layers,
    set show(v) { for (const l of layers) l.show = v; },
    raise() { for (const l of layers) viewer.imageryLayers.raiseToTop(l); },
  };
}
