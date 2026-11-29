// Terrain providers: Esri World Elevation (default), open AWS terrarium tiles, or none.
import * as Cesium from "cesium";

const ESRI = "https://elevation3d.arcgis.com/arcgis/rest/services/WorldElevation3D/Terrain3D/ImageServer";
const TERRARIUM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
const SIZE = 65;

// Decode a 256x256 terrarium PNG into a SIZE x SIZE heightmap (rows north -> south).
export function decodeTerrarium(rgba, w, h, size = SIZE) {
  const out = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    const y = (j / (size - 1)) * (h - 1);
    const y0 = Math.floor(y), y1 = Math.min(y0 + 1, h - 1), fy = y - y0;
    for (let i = 0; i < size; i++) {
      const x = (i / (size - 1)) * (w - 1);
      const x0 = Math.floor(x), x1 = Math.min(x0 + 1, w - 1), fx = x - x0;
      const e = (xx, yy) => {
        const k = (yy * w + xx) * 4;
        return rgba[k] * 256 + rgba[k + 1] + rgba[k + 2] / 256 - 32768;
      };
      const v = (e(x0, y0) * (1 - fx) + e(x1, y0) * fx) * (1 - fy) + (e(x0, y1) * (1 - fx) + e(x1, y1) * fx) * fy;
      out[j * size + i] = Math.max(v, 0);
    }
  }
  return out;
}

function terrariumProvider() {
  let inflight = 0;
  const canvas = new OffscreenCanvas(256, 256);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const p = new Cesium.CustomHeightmapTerrainProvider({
    width: SIZE, height: SIZE,
    tilingScheme: new Cesium.WebMercatorTilingScheme(),
    credit: "Terrain: AWS Terrain Tiles (Mapzen; SRTM, GMTED, ETOPO1 and others)",
    callback: (x, y, level) => {
      if (inflight >= 8) return undefined; // deferred, retried next frame
      inflight++;
      return fetch(TERRARIUM.replace("{z}", level).replace("{x}", x).replace("{y}", y))
        .then((r) => (r.ok ? r.blob() : Promise.reject(r.status)))
        .then((b) => createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" }))
        .then((bmp) => {
          ctx.clearRect(0, 0, 256, 256);
          ctx.drawImage(bmp, 0, 0);
          return decodeTerrarium(ctx.getImageData(0, 0, 256, 256).data, 256, 256);
        })
        .finally(() => { inflight--; });
    },
  });
  p.getTileDataAvailable = (_x, _y, level) => level <= 12;
  return p;
}

export async function setTerrain(viewer, kind) {
  try {
    if (kind === "esri") {
      viewer.terrainProvider = await Cesium.ArcGISTiledElevationTerrainProvider.fromUrl(ESRI);
    } else if (kind === "terrarium") {
      viewer.terrainProvider = terrariumProvider();
    } else {
      viewer.terrainProvider = new Cesium.EllipsoidTerrainProvider();
    }
  } catch (e) {
    console.warn("terrain failed, falling back", e);
    viewer.terrainProvider = kind === "esri" ? terrariumProvider() : new Cesium.EllipsoidTerrainProvider();
  }
}
