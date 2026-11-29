// Lightning: MTG LI flash clusters as glowing points at cloud-top height. One draw call; the flicker is
// computed in the vertex shader from a time uniform and a per-point phase (no per-frame CPU work).
import * as Cesium from "cesium";

const VS = /* glsl */ `
in vec3 position3DHigh;
in vec3 position3DLow;
in vec2 st;            // x = phase, y = intensity 0..1
in float batchId;
uniform float u_time;
out float v_alpha;
out float v_flash;
void main() {
  vec4 p = czm_computePosition();
  float ph = st.x, inten = st.y;
  float x = sin(u_time * (2.0 + inten * 3.0) + ph * 7.3) + sin(u_time * 5.3 + ph);
  v_flash = step(1.2, x);
  v_alpha = mix(0.18 + 0.4 * inten, 1.0, v_flash);
  gl_Position = czm_modelViewProjectionRelativeToEye * p;
  gl_PointSize = (5.0 + 11.0 * inten) * (1.0 + 0.8 * v_flash) * czm_pixelRatio;
}`;

const FS = /* glsl */ `
in float v_alpha;
in float v_flash;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(c, c);
  if (r2 > 1.0) discard;
  float core = exp(-r2 * 9.0), glow = exp(-r2 * 2.5);
  vec3 col = mix(vec3(0.62, 0.72, 1.0), vec3(1.0, 0.98, 0.86), core + 0.5 * v_flash);
  out_FragColor = vec4(col, (0.55 * glow + core) * v_alpha);
}`;

export class Lightning {
  constructor(viewer) {
    this.viewer = viewer;
    this.primitive = null;
    this.key = null;
    this.count = 0;
    this._show = true;
    this.uniforms = { u_time: 0 };
  }

  set show(v) { this._show = v; if (this.primitive) this.primitive.show = v; }
  get animating() { return this._show && this.count > 0; }

  setData(key, points, heightAt, exag) {
    if (key === this.key) return;
    this.key = key;
    if (this.primitive) { this.viewer.scene.primitives.remove(this.primitive); this.primitive = null; }
    const pts = points || [];
    this.count = pts.length;
    if (!pts.length) return;
    const pos = new Float64Array(pts.length * 3), st = new Float32Array(pts.length * 2);
    const c = new Cesium.Cartesian3();
    pts.forEach((p, i) => {
      const h = (heightAt ? heightAt(p.lat, p.lon) : null) || 9000;
      Cesium.Cartesian3.fromDegrees(p.lon, p.lat, h * exag, Cesium.Ellipsoid.WGS84, c);
      pos[i * 3] = c.x; pos[i * 3 + 1] = c.y; pos[i * 3 + 2] = c.z;
      st[i * 2] = (Math.sin(i * 12.9898) * 43758.5453) % 10;
      st[i * 2 + 1] = p.i;
    });
    const attributes = new Cesium.GeometryAttributes();
    attributes.position = new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: pos });
    attributes.st = new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.FLOAT, componentsPerAttribute: 2, values: st });
    const geometry = new Cesium.Geometry({ attributes, primitiveType: Cesium.PrimitiveType.POINTS, boundingSphere: Cesium.BoundingSphere.fromVertices(pos) });
    const appearance = new Cesium.Appearance({
      translucent: true, closed: false, vertexShaderSource: VS, fragmentShaderSource: FS,
      renderState: { depthTest: { enabled: true }, depthMask: false, blending: Cesium.BlendingState.ADDITIVE_BLEND },
    });
    appearance.uniforms = this.uniforms;
    this.primitive = this.viewer.scene.primitives.add(new Cesium.Primitive({
      geometryInstances: new Cesium.GeometryInstance({ geometry }), appearance,
      asynchronous: false, compressVertices: false, allowPicking: false, cull: false,
    }));
    this.primitive.show = this._show;
  }

  animate() { this.uniforms.u_time = performance.now() / 1000; }
}
