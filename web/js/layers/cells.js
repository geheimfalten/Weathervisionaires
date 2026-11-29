// DWD KONRAD3D convective cells as extruded 3D columns with labels and forecast tracks.
import * as Cesium from "cesium";
import { t } from "../i18n.js";

function cellColor(c) {
  if (c.hail) return Cesium.Color.fromCssColorString("#ff2bd6");
  const s = c.severity ?? 0;
  if (s >= 3) return Cesium.Color.fromCssColorString("#ff3030");
  if (s >= 2) return Cesium.Color.fromCssColorString("#ff9a1f");
  if (s >= 1) return Cesium.Color.fromCssColorString("#ffe14a");
  return Cesium.Color.fromCssColorString("#8fe36b");
}

export class Cells {
  constructor(viewer) {
    this.ds = new Cesium.CustomDataSource("cells");
    viewer.dataSources.add(this.ds);
    this.key = null;
  }

  set show(v) { this.ds.show = v; }

  setData(key, data, exag, labels, fmtHeight) {
    const k = `${key}|${exag}|${labels}`;
    if (k === this.key) return;
    this.key = k;
    const ents = this.ds.entities;
    ents.suspendEvents();
    ents.removeAll();
    for (const c of (data && data.cells) || []) {
      const col = cellColor(c);
      const bottom = (c.bottom_m ?? 500) * exag, top = (c.top_m ?? 5000) * exag;
      const poly = c.polygons && c.polygons[0];
      if (poly && poly.length >= 3) {
        ents.add({
          polygon: {
            hierarchy: Cesium.Cartesian3.fromDegreesArray(poly.flat()),
            height: bottom, extrudedHeight: top, material: col.withAlpha(0.45),
            outline: true, outlineColor: col.withAlpha(0.9), perPositionHeight: false,
          },
        });
      }
      if (c.track && c.track.length) {
        const pts = [c.lon, c.lat, ...c.track.flatMap((p) => [p.lon, p.lat])];
        ents.add({
          polyline: {
            positions: Cesium.Cartesian3.fromDegreesArrayHeights(pts.flatMap((v, i) => (i % 2 ? [v, top] : [v]))),
            width: 4, material: new Cesium.PolylineArrowMaterialProperty(col.withAlpha(0.95)),
          },
        });
      }
      if (labels) {
        const flags = [c.hail ? t("cells.hail") : null, c.heavy_rain ? t("cells.heavy_rain") : null, c.gust ? t("cells.gust") : null].filter(Boolean);
        ents.add({
          position: Cesium.Cartesian3.fromDegrees(c.lon, c.lat, top + 1500 * exag),
          label: {
            text: `${t("cells.top")} ${fmtHeight(c.top_m)}${c.max_dbz ? ` · ${Math.round(c.max_dbz)} dBZ` : ""}${flags.length ? `\n${flags.join(", ")}` : ""}`,
            font: "12px Segoe UI, sans-serif", fillColor: Cesium.Color.WHITE, outlineColor: Cesium.Color.BLACK,
            outlineWidth: 3, style: Cesium.LabelStyle.FILL_AND_OUTLINE, verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
            distanceDisplayCondition: new Cesium.DistanceDisplayCondition(0, 2.5e6), disableDepthTestDistance: 1e6,
          },
        });
      }
    }
    ents.resumeEvents();
  }
}
