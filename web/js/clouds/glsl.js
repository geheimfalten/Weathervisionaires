// GLSL sources (GLSL ES 3.00; Cesium adds #version, czm_* built-ins and LOG_DEPTH).

export const COMMON = /* glsl */ `
const float WV_SCALE = 15300.0;           // metres per unit of the 8-bit height channels
vec3 wvHeightRamp(float km) {             // colour by cloud-top height
  vec3 c0 = vec3(0.55, 0.85, 0.55), c1 = vec3(0.95, 0.95, 0.55), c2 = vec3(0.98, 0.65, 0.35);
  vec3 c3 = vec3(0.85, 0.40, 0.85), c4 = vec3(0.95, 0.95, 1.00);
  float x = clamp(km / 13.0, 0.0, 1.0) * 4.0;
  if (x < 1.0) return mix(c0, c1, x);
  if (x < 2.0) return mix(c1, c2, x - 1.0);
  if (x < 3.0) return mix(c2, c3, x - 2.0);
  return mix(c3, c4, x - 3.0);
}
vec3 wvInfraRamp(float km) {              // IR-enhancement look: grey low clouds, colours for cold tops
  float g = clamp(0.35 + km / 9.0, 0.0, 1.0);
  vec3 c = vec3(g);
  if (km > 7.0) c = mix(vec3(0.2, 0.6, 1.0), vec3(0.1, 0.9, 0.3), clamp((km - 7.0) / 2.0, 0.0, 1.0));
  if (km > 9.0) c = mix(vec3(0.1, 0.9, 0.3), vec3(1.0, 0.9, 0.1), clamp((km - 9.0) / 1.5, 0.0, 1.0));
  if (km > 10.5) c = mix(vec3(1.0, 0.9, 0.1), vec3(1.0, 0.15, 0.1), clamp((km - 10.5) / 1.5, 0.0, 1.0));
  if (km > 12.0) c = mix(vec3(1.0, 0.15, 0.1), vec3(1.0, 1.0, 1.0), clamp((km - 12.0) / 1.5, 0.0, 1.0));
  return c;
}
`;

export const RELIEF_VS = /* glsl */ `
in vec3 position3DHigh;
in vec3 position3DLow;
in vec3 normal;
in vec2 st;
in float batchId;
uniform sampler2D u_fieldA;
uniform sampler2D u_fieldB;
uniform float u_mix;
uniform float u_exag;
out vec2 v_st;
out vec3 v_posEC;
out float v_topKm;
out vec3 v_upEC;
void main() {
  vec4 p = czm_computePosition();
  float top = mix(texture(u_fieldA, st).r, texture(u_fieldB, st).r, u_mix) * 15300.0;
  p.xyz += normal * (top * u_exag + 40.0);
  v_st = st;
  v_topKm = top / 1000.0;
  v_upEC = czm_normal * normal;
  v_posEC = (czm_modelViewRelativeToEye * p).xyz;
  gl_Position = czm_modelViewProjectionRelativeToEye * p;
}
`;

export const RELIEF_FS = COMMON + /* glsl */ `
in vec2 v_st;
in vec3 v_posEC;
in float v_topKm;
in vec3 v_upEC;
uniform float u_exag;
uniform sampler2D u_fieldA;
uniform sampler2D u_fieldB;
uniform sampler2D u_colA;
uniform sampler2D u_colB;
uniform float u_mix;
uniform float u_alpha;
uniform float u_threshold;
uniform float u_hasColor;
uniform int u_colorMode;
void main() {
  vec3 f = mix(texture(u_fieldA, v_st).rgb, texture(u_fieldB, v_st).rgb, u_mix);
  if (f.g < u_threshold) discard;
  vec3 n = normalize(cross(dFdx(v_posEC), dFdy(v_posEC)));
  if (dot(n, v_posEC) > 0.0) n = -n;
  // brightness from the sun height, form from the slope; slopes are boosted at low exaggeration
  float mu = dot(normalize(v_upEC), czm_lightDirectionEC);
  float form = (dot(n, czm_lightDirectionEC) - mu) * clamp(8.0 / u_exag, 1.0, 8.0);
  float lam = mix(0.34, 0.92, smoothstep(-0.12, 0.22, mu)) * clamp(1.0 + form, 0.5, 1.25);
  float topKm = f.r * WV_SCALE / 1000.0;
  vec3 col = vec3(0.96);
  if (u_colorMode == 1) col = wvHeightRamp(topKm);
  else if (u_colorMode == 3) col = wvInfraRamp(topKm);
  else if (u_colorMode == 2 && u_hasColor > 0.5) {
    col = mix(texture(u_colA, v_st).rgb, texture(u_colB, v_st).rgb, u_mix);
    lam = 0.55 + 0.45 * lam;
  }
  float a = u_alpha * smoothstep(u_threshold, min(u_threshold + 0.25, 1.0), f.g);
  out_FragColor = vec4(col * lam, a);
}
`;

export const MARCH_FS = COMMON + /* glsl */ `
uniform sampler2D depthTexture;
uniform sampler2D u_fieldA;
uniform sampler2D u_fieldB;
uniform sampler2D u_colA;
uniform sampler2D u_colB;
uniform sampler2D u_rain;
uniform float u_mix;
uniform float u_exag;
uniform float u_density;
uniform float u_hTop;
uniform float u_threshold;
uniform float u_noise;
uniform float u_time;
uniform float u_rainOn;
uniform float u_hasColor;
uniform vec4 u_domain;      // west, south, east, north (radians, cell edges)
uniform vec4 u_rainDomain;
uniform int u_steps;
uniform int u_lightSteps;
uniform int u_colorMode;
uniform int u_debug;
uniform float u_seed;       // progressive-accumulation frame index
uniform vec2 u_jit;         // sub-pixel jitter in pixels (-0.5..0.5)
uniform sampler2D u_zone;   // event colours (white = no event)
uniform vec4 u_zoneDomain;
uniform float u_skip;       // 1 = accumulation converged: output nothing, history is reused
in vec2 v_textureCoordinates;

const float A_WGS = 6378137.0;
const float E2_WGS = 0.00669437999014;

vec2 shell(vec3 o, vec3 d, float h) {
  vec3 so = o * czm_ellipsoidInverseRadii, sd = d * czm_ellipsoidInverseRadii;
  float r = 1.0 + h / A_WGS;
  float a = dot(sd, sd), b = dot(so, sd), c = dot(so, so) - r * r;
  float disc = b * b - a * c;
  if (disc < 0.0) return vec2(1e30, -1e30);
  float s = sqrt(disc);
  return vec2(-b - s, -b + s) / a;
}
float heightOf(vec3 p) { return length(p) - 1.0 / length(normalize(p) * czm_ellipsoidInverseRadii); }
vec2 lonLat(vec3 p) { return vec2(atan(p.y, p.x), atan(p.z, (1.0 - E2_WGS) * length(p.xy))); }

float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float fbm(vec3 p) { return 0.62 * vnoise(p) + 0.38 * vnoise(p * 2.7 + 3.1); }

// field: x = top (m), y = base (m), z = cover, w = 1 inside domain
vec4 field(vec2 ll, out vec2 st) {
  st = (ll - u_domain.xy) / (u_domain.zw - u_domain.xy);
  if (any(lessThan(st, vec2(0.0))) || any(greaterThan(st, vec2(1.0)))) return vec4(0.0);
  vec3 f = mix(textureLod(u_fieldA, st, 0.0).rgb, textureLod(u_fieldB, st, 0.0).rgb, u_mix);
  return vec4(f.r * WV_SCALE, f.b * WV_SCALE, f.g, 1.0);
}
// Coarse cloud cover around st from mip level 4 (16x16 texel average, ~50 km): 0 = empty block.
float blockCover(vec2 ll) {
  vec2 st = (ll - u_domain.xy) / (u_domain.zw - u_domain.xy);
  if (any(lessThan(st, vec2(0.0))) || any(greaterThan(st, vec2(1.0)))) return 0.0;
  return max(textureLod(u_fieldA, st, 4.0).g, textureLod(u_fieldB, st, 4.0).g);
}
float rainRate(vec2 ll) {
  vec2 st = (ll - u_rainDomain.xy) / (u_rainDomain.zw - u_rainDomain.xy);
  if (any(lessThan(st, vec2(0.0))) || any(greaterThan(st, vec2(1.0)))) return 0.0;
  return exp2(texture(u_rain, st).r * 255.0 / 38.0) - 1.0;
}
vec3 zoneColor(vec2 ll) {
  vec2 st = (ll - u_zoneDomain.xy) / (u_zoneDomain.zw - u_zoneDomain.xy);
  if (any(lessThan(st, vec2(0.0))) || any(greaterThan(st, vec2(1.0)))) return vec3(1.0);
  return textureLod(u_zone, st, 0.0).rgb;
}
float hg(float c, float g) { float g2 = g * g; return (1.0 - g2) / pow(1.0 + g2 - 2.0 * g * c, 1.5); }

// Outward normal of the cloud-top surface. Slopes are shaded as if exaggerated at least 8x, so clouds
// keep visible form at 1x, where the real slopes are almost flat.
vec3 cloudNormal(vec3 up, vec2 ll, vec2 st) {
  vec2 tx = 2.0 / vec2(textureSize(u_fieldA, 0));
  vec2 span = 2.0 * tx * (u_domain.zw - u_domain.xy) * A_WGS;
  span.x *= max(cos(ll.y), 0.1);
  vec4 hA = vec4(textureLod(u_fieldA, st + vec2(tx.x, 0.0), 0.0).r, textureLod(u_fieldA, st - vec2(tx.x, 0.0), 0.0).r,
                 textureLod(u_fieldA, st + vec2(0.0, tx.y), 0.0).r, textureLod(u_fieldA, st - vec2(0.0, tx.y), 0.0).r);
  vec4 hB = vec4(textureLod(u_fieldB, st + vec2(tx.x, 0.0), 0.0).r, textureLod(u_fieldB, st - vec2(tx.x, 0.0), 0.0).r,
                 textureLod(u_fieldB, st + vec2(0.0, tx.y), 0.0).r, textureLod(u_fieldB, st - vec2(0.0, tx.y), 0.0).r);
  vec4 hh = mix(hA, hB, u_mix) * WV_SCALE;
  vec2 g = vec2(hh.x - hh.y, hh.z - hh.w) / span * max(u_exag, 8.0);
  vec3 east = normalize(vec3(-up.y, up.x, 0.0)), north = cross(up, east);
  return normalize(up - east * g.x - north * g.y);
}

float cloudSigma(vec3 p, float h, vec4 f) {
  if (f.w < 0.5 || f.z < u_threshold || h < f.y || h > f.x) return 0.0;
  // round the rim: the top sinks toward the base where cover runs out (no cookie-cutter edges)
  f.x = mix(f.y + 0.3 * (f.x - f.y), f.x, smoothstep(u_threshold, 1.0, f.z));
  if (h > f.x) return 0.0;
  float hf = (h - f.y) / max(f.x - f.y, 150.0);
  float prof = smoothstep(0.0, 0.12, hf) * (1.0 - smoothstep(0.75, 1.0, hf));
  float cov = smoothstep(u_threshold, min(u_threshold + 0.35, 1.0), f.z);
  float d = cov * prof;
  if (u_noise > 0.0) {
    float n = fbm(p * 1.6e-4);
    d = clamp(d - u_noise * (1.0 - n) * 0.85 + u_noise * 0.15, 0.0, 1.0);
  }
  // thin high cloud (cirrus) is less dense than low/mid cloud
  return d * u_density * 2.2e-3 * mix(4.0, 0.8, smoothstep(6500.0, 9000.0, f.y));
}

void main() {
  if (u_skip > 0.5) { out_FragColor = vec4(0.0); return; }
  vec2 uv = v_textureCoordinates;
  vec2 uvj = uv + u_jit / czm_viewport.zw;      // sub-pixel jitter: accumulation also anti-aliases
  vec4 nEC = czm_inverseProjection * vec4(uvj * 2.0 - 1.0, -1.0, 1.0);
  vec3 rd = normalize((czm_inverseView * vec4(normalize(nEC.xyz / nEC.w), 0.0)).xyz);
  vec3 ro = czm_viewerPositionWC;
  float raw = texture(depthTexture, uv).r;
  float tScene = 1e30;
  if (raw < 1.0) {
    vec4 ec = czm_windowToEyeCoordinates(uv * czm_viewport.zw + czm_viewport.xy, raw);
    tScene = length(ec.xyz / ec.w);
  }

  if (u_debug == 1) {
    float band = fract(tScene / 50000.0);
    out_FragColor = raw < 1.0 ? vec4(band * 0.6, 0.2, 0.6 - band * 0.6, 0.6) : vec4(0.0);
    return;
  }

  vec2 to = shell(ro, rd, u_hTop);
  vec2 ti = shell(ro, rd, -1500.0);
  float t0 = max(to.x, 0.0), t1 = min(to.y, tScene);
  if (ti.x > 0.0 && ti.x < ti.y) t1 = min(t1, ti.x);
  if (t1 <= t0) { out_FragColor = vec4(0.0); return; }

  float dt0 = (t1 - t0) / float(u_steps);
  float dt = dt0;
  // white-noise start offset per pixel, rotated by the golden ratio each accumulation frame
  float jitter = fract(fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) + u_seed * 0.61803399);
  float t = t0 + dt * jitter;
  vec3 sun = czm_lightDirectionWC;
  float cs = dot(rd, sun);
  float silver = min(0.02 * hg(cs, 0.6), 0.22);      // bright rim when looking toward the sun
  vec3 L = vec3(0.0);
  float T = 1.0;
  float invE2 = 1.0 - 1.0 / (u_exag * u_exag);
  float zoneEvent = -1.0;     // colour mode 4: 0 = plain cloud, 1 = weather event (at the first hit)
  vec3 zoneCol = vec3(1.0);
  vec3 nrm = vec3(0.0);       // cloud-top normal at the first hit

  for (int i = 0; i < 600; i++) {
    if (i >= u_steps * 2 || T < 0.01 || t > t1) break;
    vec3 p = ro + rd * t;
    vec3 up = normalize(p);
    float h = heightOf(p) / u_exag;
    vec2 ll = lonLat(p);
    // empty-space skipping: no cloud (and no rain shaft) anywhere in this ~50 km block
    if (u_rainOn < 0.5 && blockCover(ll) < 0.003) {
      t += dt0 * 3.0;
      dt = dt0 * 3.0;
      continue;
    }
    vec2 st;
    vec4 f = field(ll, st);
    float sig = cloudSigma(p, h, f);
    vec3 albedo = vec3(1.0);
    float topKm = f.x / 1000.0;
    if (u_colorMode == 1) albedo = wvHeightRamp(topKm);
    else if (u_colorMode == 3) albedo = wvInfraRamp(topKm);
    else if (u_colorMode == 2 && u_hasColor > 0.5) albedo = mix(texture(u_colA, st).rgb, texture(u_colB, st).rgb, u_mix) * 1.15;
    if (u_colorMode == 4 && sig > 0.0) {
      if (zoneEvent < 0.0) {
        zoneCol = zoneColor(ll);
        zoneEvent = smoothstep(0.1, 0.4, 1.0 - min(zoneCol.r, min(zoneCol.g, zoneCol.b)));
      }
      albedo = mix(vec3(1.0), zoneCol * 1.15, zoneEvent);
    }
    vec3 rainCol = vec3(0.0);
    if (u_rainOn > 0.5 && f.w > 0.5 && h < f.y && h > -200.0) {
      float rr = rainRate(ll);
      if (rr > 0.15) {
        float streak = 0.55 + 0.45 * vnoise(vec3(p.xy * 4e-4, h * 1e-3));
        float rs = clamp(rr / 20.0, 0.02, 1.0) * 2.5e-4 * streak * u_density;
        sig += rs;
        rainCol = vec3(0.55, 0.62, 0.72) * rs;
      }
    }
    if (sig > 0.0) {
      float vz = dot(rd, up);
      float ds = dt * sqrt(max(1.0 - vz * vz * invE2, 1e-4));    // true (unexaggerated) path length
      float mu = dot(up, sun);
      float Ts;
      if (u_lightSteps > 0) {
        float od = 0.0;
        float lstep = 600.0;
        for (int k = 1; k <= 6; k++) {
          if (k > u_lightSteps) break;
          vec3 q = p + sun * lstep * float(k) * u_exag;
          vec2 sq;
          vec4 fq = field(lonLat(q), sq);
          od += cloudSigma(q, heightOf(q) / u_exag, fq) * lstep;
        }
        Ts = exp(-od * 1.5);
      } else {
        Ts = exp(-sig * max(f.x - h, 0.0) / max(mu, 0.35));   // column shadow toward the light
      }
      if (nrm == vec3(0.0)) nrm = cloudNormal(up, ll, st);
      float day = smoothstep(-0.12, 0.22, mu);                    // low winter sun is still full daylight
      vec3 sunCol = mix(vec3(1.0, 0.74, 0.54), vec3(1.0), smoothstep(0.0, 0.3, mu));
      float form = clamp(1.0 + 1.1 * (dot(nrm, sun) - mu), 0.5, 1.3);
      float ms = 0.55 * Ts + 0.45 * pow(max(Ts, 1e-6), 0.15);     // multiple scattering keeps cloud bodies bright
      float hf = clamp((h - f.y) / max(f.x - f.y, 1.0), 0.0, 1.0);
      vec3 S = sunCol * day * (0.92 * ms * form + silver * Ts)
             + mix(vec3(0.26, 0.30, 0.38), vec3(0.22, 0.25, 0.30), day) * (0.75 + 0.25 * hf) * mix(1.0, form, 0.5);
      float Tr = exp(-sig * ds);
      vec3 col = S * albedo;
      if (rainCol.r > 0.0) col = mix(col, rainCol / max(sig, 1e-9), clamp(rainCol.r / max(sig, 1e-9), 0.0, 1.0));
      L += T * col * (1.0 - Tr);
      T *= Tr;
    }
    // adaptive step: fine inside or near the cloud layer, coarse in empty air
    bool near = f.w > 0.5 && f.z > 0.02 && h > f.y - 1500.0 && h < f.x + 1500.0;
    float next = near ? dt0 * 0.5 : dt0 * 1.6;
    t += next;
    dt = next;   // segment length represented by the next sample
  }
  // cloud shadow on the ground: detaches the clouds visually from the terrain, above all at 1x
  float muG = dot(normalize(ro + rd * min(tScene, 1e8)), sun);
  if (raw < 1.0 && T > 0.02 && muG > 0.02) {
    vec3 g = ro + rd * tScene;
    vec2 sg;
    vec4 f0 = field(lonLat(g), sg);
    if (f0.w > 0.5) {
      vec4 fs = field(lonLat(g + sun * max(f0.y, 800.0) * u_exag / max(muG, 0.45)), sg);
      T *= 1.0 - 0.26 * smoothstep(u_threshold, 1.0, fs.z) * smoothstep(0.02, 0.15, muG);
    }
  }
  // zones mode: plain clouds are a thin veil so temperatures stay readable, event clouds stay solid
  float keep = u_colorMode == 4 ? mix(0.38, 0.85, max(zoneEvent, 0.0)) : 1.0;
  out_FragColor = vec4(L * keep, (1.0 - T) * keep);
}
`;

// Progressive accumulation: running mean of jittered frames while camera and data stay unchanged.
// u_w = 1/(n+1); n = 0 restarts from the current frame, u_w = 0 keeps the converged history.
export const ACCUM_FS = /* glsl */ `
uniform sampler2D u_cur;
uniform sampler2D u_hist;
uniform float u_w;
in vec2 v_textureCoordinates;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 cur = texelFetch(u_cur, clamp(p, ivec2(0), textureSize(u_cur, 0) - 1), 0);
  vec4 hist = texelFetch(u_hist, clamp(p, ivec2(0), textureSize(u_hist, 0) - 1), 0);
  out_FragColor = u_w >= 0.999 ? cur : mix(hist, cur, u_w);
}
`;

export const COMPOSITE_FS = /* glsl */ `
uniform sampler2D colorTexture;
uniform sampler2D u_clouds;
uniform float u_sharp;      // 0 = fresh noisy frame (blur it), 1 = converged (plain bilinear)
in vec2 v_textureCoordinates;
void main() {
  vec4 scene = texture(colorTexture, v_textureCoordinates);
  ivec2 sz = textureSize(u_clouds, 0);
  vec2 p = v_textureCoordinates * vec2(sz) - 0.5;
  ivec2 i0 = ivec2(floor(p));
  vec2 f = fract(p);
  ivec2 mx = sz - 1;
  // Gaussian-weighted 4x4 upsample; its radius shrinks as accumulation converges
  float sigma2 = mix(1.1, 0.18, u_sharp);
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int y = -1; y <= 2; y++) {
    for (int x = -1; x <= 2; x++) {
      vec2 dd = vec2(float(x), float(y)) - f;
      float w = exp(-dot(dd, dd) / sigma2);
      acc += w * texelFetch(u_clouds, clamp(i0 + ivec2(x, y), ivec2(0), mx), 0);
      wsum += w;
    }
  }
  vec4 cl = acc / wsum;
  out_FragColor = vec4(cl.rgb + scene.rgb * (1.0 - cl.a), 1.0);
}
`;
