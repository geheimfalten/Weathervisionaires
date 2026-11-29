// Lightning: MTG LI flash clusters drawn as flickering bolts at cloud-top height.
import * as Cesium from "cesium";

function boltImage() {
  const c = document.createElement("canvas");
  c.width = 32; c.height = 48;
  const g = c.getContext("2d");
  g.shadowColor = "rgba(180,200,255,0.95)"; g.shadowBlur = 8;
  g.fillStyle = "#fffbe0";
  g.beginPath();
  g.moveTo(19, 2); g.lineTo(7, 26); g.lineTo(15, 26); g.lineTo(11, 46); g.lineTo(26, 18); g.lineTo(17, 18); g.lineTo(23, 2);
  g.closePath(); g.fill();
  return c;
}

export class Lightning {
  constructor(viewer) {
    this.viewer = viewer;
    this.coll = viewer.scene.primitives.add(new Cesium.BillboardCollection({ scene: viewer.scene }));
    this.img = boltImage();
    this.key = null;
    this.items = [];
    this._t = 0;
  }

  set show(v) { this.coll.show = v; }

  setData(key, points, heightAt, exag) {
    if (key === this.key) return;
    this.key = key;
    this.coll.removeAll();
    this.items = [];
    for (const p of points || []) {
      const h = (heightAt ? heightAt(p.lat, p.lon) : 9000) || 9000;
      const b = this.coll.add({
        position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, h * exag),
        image: this.img, scale: 0.35 + 0.55 * p.i, verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        color: new Cesium.Color(1, 1, 0.9, 0.0),
        scaleByDistance: new Cesium.NearFarScalar(2e5, 1.4, 6e6, 0.35),
        disableDepthTestDistance: 5e5,
      });
      this.items.push({ b, i: p.i, phase: Math.random() * 10 });
    }
  }

  animate() {
    const t = performance.now() / 1000;
    if (t - this._t < 0.06) return;
    this._t = t;
    for (const it of this.items) {
      const x = Math.sin(t * (2.0 + it.i * 3.0) + it.phase * 7.3) + Math.sin(t * 5.3 + it.phase);
      it.b.color.alpha = x > 1.2 ? 1.0 : 0.15 + 0.35 * it.i;
      it.b.color = it.b.color;
    }
  }
}
