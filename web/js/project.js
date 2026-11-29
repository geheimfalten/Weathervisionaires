// Screen projection helpers shared by DOM overlays (cities, probe markers).
import * as Cesium from "cesium";

const toWindow = Cesium.SceneTransforms.worldToWindowCoordinates || Cesium.SceneTransforms.wgs84ToWindowCoordinates;
const scratch = new Cesium.Cartesian2();
const dir = new Cesium.Cartesian3();
const nrm = new Cesium.Cartesian3();

// Window position of a world point, or null when it is behind the globe or the camera.
export function project(scene, position) {
  const cam = scene.camera.positionWC;
  Cesium.Cartesian3.subtract(cam, position, dir);
  Cesium.Cartesian3.normalize(position, nrm);
  // horizon test: the point faces the camera (with a little slack for elevated points)
  if (Cesium.Cartesian3.dot(nrm, Cesium.Cartesian3.normalize(dir, dir)) < -0.02) return null;
  const w = toWindow(scene, position, scratch);
  if (!w || !Number.isFinite(w.x)) return null;
  // in front of the camera?
  Cesium.Cartesian3.subtract(position, cam, dir);
  if (Cesium.Cartesian3.dot(dir, scene.camera.directionWC) <= 0) return null;
  return { x: w.x, y: w.y };   // CSS pixels relative to the canvas
}

export function boxesOverlap(a, b) {
  return a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
}
