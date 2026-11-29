// Relief mode: a static grid mesh displaced on the GPU by the cloud-top height (2.5D cloud tops).
import * as Cesium from "cesium";
import { placeholder } from "../gpu.js";
import { RELIEF_FS, RELIEF_VS } from "./glsl.js";

const COLOR_MODES = { lit: 0, height: 1, satellite: 2, infra: 3 };

export class Relief {
  constructor(viewer) {
    this.viewer = viewer;
    this.primitive = null;
    this.gridKey = null;
    const ph = placeholder(viewer.scene);
    this.uniforms = { u_fieldA: ph, u_fieldB: ph, u_colA: ph, u_colB: ph, u_mix: 0, u_exag: 8, u_alpha: 0.92,
      u_threshold: 0.35, u_hasColor: 0, u_colorMode: 0 };
  }

  build(grid, stride = 4) {
    const key = JSON.stringify(grid);
    if (key === this.gridKey) return;
    this.gridKey = key;
    if (this.primitive) this.viewer.scene.primitives.remove(this.primitive);
    const { width: nx, height: ny, edges } = grid;
    const dlon = (edges.east - edges.west) / nx, dlat = (edges.north - edges.south) / ny;
    const cols = [], rows = [];
    for (let c = 0; c < nx; c += stride) cols.push(c);
    if (cols[cols.length - 1] !== nx - 1) cols.push(nx - 1);
    for (let r = 0; r < ny; r += stride) rows.push(r);
    if (rows[rows.length - 1] !== ny - 1) rows.push(ny - 1);
    const W = cols.length, H = rows.length, n = W * H;
    const pos = new Float64Array(n * 3), nor = new Float32Array(n * 3), st = new Float32Array(n * 2);
    const ell = Cesium.Ellipsoid.WGS84, carto = new Cesium.Cartographic(), cart = new Cesium.Cartesian3(), nrm = new Cesium.Cartesian3();
    let k = 0;
    for (let j = 0; j < H; j++) {
      const lat = edges.north - (rows[j] + 0.5) * dlat;
      for (let i = 0; i < W; i++, k++) {
        const lon = edges.west + (cols[i] + 0.5) * dlon;
        Cesium.Cartographic.fromDegrees(lon, lat, 0, carto);
        ell.cartographicToCartesian(carto, cart);
        ell.geodeticSurfaceNormalCartographic(carto, nrm);
        pos[k * 3] = cart.x; pos[k * 3 + 1] = cart.y; pos[k * 3 + 2] = cart.z;
        nor[k * 3] = nrm.x; nor[k * 3 + 1] = nrm.y; nor[k * 3 + 2] = nrm.z;
        st[k * 2] = (cols[i] + 0.5) / nx;
        st[k * 2 + 1] = 1 - (rows[j] + 0.5) / ny;
      }
    }
    const idx = new Uint32Array((W - 1) * (H - 1) * 6);
    let q = 0;
    for (let j = 0; j < H - 1; j++) for (let i = 0; i < W - 1; i++) {
      const a = j * W + i, b = a + 1, c = a + W, d = c + 1;
      idx[q++] = a; idx[q++] = c; idx[q++] = b; idx[q++] = b; idx[q++] = c; idx[q++] = d;
    }
    const attributes = new Cesium.GeometryAttributes();
    attributes.position = new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.DOUBLE, componentsPerAttribute: 3, values: pos });
    attributes.normal = new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.FLOAT, componentsPerAttribute: 3, values: nor });
    attributes.st = new Cesium.GeometryAttribute({ componentDatatype: Cesium.ComponentDatatype.FLOAT, componentsPerAttribute: 2, values: st });
    const bs = Cesium.BoundingSphere.fromVertices(pos);
    bs.radius += 15300 * 40;
    const geometry = new Cesium.Geometry({ attributes, indices: idx, primitiveType: Cesium.PrimitiveType.TRIANGLES, boundingSphere: bs });
    const appearance = new Cesium.Appearance({
      translucent: true, closed: false,
      renderState: Cesium.Appearance.getDefaultRenderState(true, false),
      vertexShaderSource: RELIEF_VS, fragmentShaderSource: RELIEF_FS,
    });
    appearance.uniforms = this.uniforms;
    this.primitive = new Cesium.Primitive({
      geometryInstances: new Cesium.GeometryInstance({ geometry }), appearance,
      asynchronous: false, compressVertices: false, allowPicking: false, cull: false,
    });
    this.primitive.show = this.visible ?? true;
    this.viewer.scene.primitives.add(this.primitive);
  }

  set show(v) { this.visible = v; if (this.primitive) this.primitive.show = v; }

  update({ fields, colors, exag, alpha, threshold, colorMode }) {
    const u = this.uniforms;
    u.u_fieldA = fields.texA; u.u_fieldB = fields.texB; u.u_mix = fields.current.mix;
    u.u_colA = colors.texA; u.u_colB = colors.texB;
    u.u_hasColor = colors.current.ready ? 1 : 0;
    u.u_exag = exag; u.u_alpha = alpha; u.u_threshold = threshold;
    u.u_colorMode = COLOR_MODES[colorMode] ?? 0;
  }
}
