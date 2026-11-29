// The only place that touches Cesium's private Texture/Sampler API (pinned to cesium@1.147.0).
import * as Cesium from "cesium";

function sampler(linear) {
  const f = linear ? Cesium.TextureMinificationFilter.LINEAR : Cesium.TextureMinificationFilter.NEAREST;
  const m = linear ? Cesium.TextureMagnificationFilter.LINEAR : Cesium.TextureMagnificationFilter.NEAREST;
  return new Cesium.Sampler({
    wrapS: Cesium.TextureWrap.CLAMP_TO_EDGE, wrapT: Cesium.TextureWrap.CLAMP_TO_EDGE,
    minificationFilter: f, magnificationFilter: m,
  });
}

// PNG rows are north-up; flipY puts the south edge at v = 0.
export function textureFromImage(scene, img, { linear = true } = {}) {
  return new Cesium.Texture({
    context: scene.context, source: img, flipY: true, skipColorSpaceConversion: true,
    preMultiplyAlpha: false, sampler: sampler(linear),
  });
}

let _placeholder = null;
export function placeholder(scene) {
  if (!_placeholder || _placeholder.isDestroyed()) {
    _placeholder = new Cesium.Texture({
      context: scene.context, pixelFormat: Cesium.PixelFormat.RGBA, pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
      source: { width: 1, height: 1, arrayBufferView: new Uint8Array([0, 0, 0, 0]) }, sampler: sampler(false),
    });
  }
  return _placeholder;
}

export function destroy(tex) {
  if (tex && tex !== _placeholder && !tex.isDestroyed()) tex.destroy();
}
