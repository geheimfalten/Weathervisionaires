// The only place that touches Cesium's private Texture/Sampler API and raw WebGL (pinned to cesium@1.147.0).
import * as Cesium from "cesium";

function sampler(linear, mipmap = false) {
  const f = mipmap ? Cesium.TextureMinificationFilter.LINEAR_MIPMAP_LINEAR
    : linear ? Cesium.TextureMinificationFilter.LINEAR : Cesium.TextureMinificationFilter.NEAREST;
  const m = linear ? Cesium.TextureMagnificationFilter.LINEAR : Cesium.TextureMagnificationFilter.NEAREST;
  return new Cesium.Sampler({
    wrapS: Cesium.TextureWrap.CLAMP_TO_EDGE, wrapT: Cesium.TextureWrap.CLAMP_TO_EDGE,
    minificationFilter: f, magnificationFilter: m,
  });
}

let nextId = 1;

// PNG rows are north-up; flipY puts the south edge at v = 0. Mipmaps let shaders read coarse
// "is there any cloud in this block" values with textureLod (empty-space skipping).
export function textureFromImage(scene, img, { linear = true, mipmap = false } = {}) {
  const tex = new Cesium.Texture({
    context: scene.context, source: img, flipY: true, skipColorSpaceConversion: true,
    preMultiplyAlpha: false, sampler: sampler(linear, mipmap),
  });
  if (mipmap) tex.generateMipmap(Cesium.MipmapHint.NICEST);
  tex.wvId = nextId++;
  return tex;
}

let _placeholder = null;
export function placeholder(scene) {
  if (!_placeholder || _placeholder.isDestroyed()) {
    _placeholder = new Cesium.Texture({
      context: scene.context, pixelFormat: Cesium.PixelFormat.RGBA, pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE,
      source: { width: 1, height: 1, arrayBufferView: new Uint8Array([0, 0, 0, 0]) }, sampler: sampler(false),
    });
    _placeholder.wvId = 0;
  }
  return _placeholder;
}

export function destroy(tex) {
  if (tex && tex !== _placeholder && !tex.isDestroyed()) tex.destroy();
}

// Empty RGBA8 render-target texture (history buffer for progressive accumulation).
export function renderTexture(scene, width, height) {
  const tex = new Cesium.Texture({
    context: scene.context, width, height, pixelFormat: Cesium.PixelFormat.RGBA,
    pixelDatatype: Cesium.PixelDatatype.UNSIGNED_BYTE, sampler: sampler(false),
  });
  tex.wvId = nextId++;
  return tex;
}

const fbos = new WeakMap();
function fboFor(gl, webglTexture) {
  let f = fbos.get(webglTexture);
  if (!f) {
    f = gl.createFramebuffer();
    const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.FRAMEBUFFER, f);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, webglTexture, 0);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prev);
    fbos.set(webglTexture, f);
  }
  return f;
}

// GPU copy src -> dst (same size, RGBA8) with blitFramebuffer; restores the GL state Cesium caches.
export function copyTexture(scene, src, dst) {
  const gl = scene.context._gl;
  const prevR = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  const prevD = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
  const scissor = gl.isEnabled(gl.SCISSOR_TEST);
  const sf = fboFor(gl, src._texture), df = fboFor(gl, dst._texture);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, sf);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, df);
  if (scissor) gl.disable(gl.SCISSOR_TEST);
  gl.blitFramebuffer(0, 0, src.width, src.height, 0, 0, dst.width, dst.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  if (scissor) gl.enable(gl.SCISSOR_TEST);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prevR);
  gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, prevD);
}
