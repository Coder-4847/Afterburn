import { MeshStandardMaterial } from 'three';

export const siteUniforms = {
  uSiteTime: { value: 0 },
  /** 0 = full daylight .. 1 = lamps on. */
  uNight: { value: 0 },
  uSiteCam: { value: { x: 0, y: 0, z: 0 } },
  uSiteRange: { value: 9000 },
};

/** One material for everything built: vertex colours, windows drawn by the shader in real metres, lamps at dusk, soot on wrecks. */
export function siteMaterial(small: boolean): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: 0.86, metalness: 0.04 });
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, siteUniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec3 aFx;
uniform float uSiteTime, uSiteRange; uniform vec3 uSiteCam;
varying vec3 vSp; varying vec3 vSn; varying vec2 vSw;
vec3 siteSpin(vec3 p, float hub) {
  if (aFx.y == 0.0) return p;
  float a = uSiteTime * abs(aFx.y) + instanceMatrix[3].x * 0.7;
  float c = cos(a), s = sin(a);
  if (aFx.y > 0.0) return vec3(p.x * c + p.z * s, p.y, -p.x * s + p.z * c);
  p.y -= hub;
  return vec3(p.x, p.y * c - p.z * s + hub, p.y * s + p.z * c);
}`)
      .replace('#include <beginnormal_vertex>', '#include <beginnormal_vertex>\nobjectNormal = siteSpin(objectNormal, 0.0);\nvSn = objectNormal;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
transformed = siteSpin(transformed, aFx.z);
vSp = transformed * vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz));
vSw = vec2(aFx.x, fract(instanceMatrix[3].x * 0.137 + instanceMatrix[3].z * 0.071));
${small ? 'float sd = distance(instanceMatrix[3].xz, uSiteCam.xz);\ntransformed *= 1.0 - smoothstep(uSiteRange * 0.9, uSiteRange, sd);' : ''}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float uNight;
varying vec3 vSp; varying vec3 vSn; varying vec2 vSw;
float siteHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1130, 0.1379)); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
float siteNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(siteHash(i), siteHash(i + vec3(1, 0, 0)), f.x), mix(siteHash(i + vec3(0, 1, 0)), siteHash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(siteHash(i + vec3(0, 0, 1)), siteHash(i + vec3(1, 0, 1)), f.x), mix(siteHash(i + vec3(0, 1, 1)), siteHash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}`)
      .replace('#include <color_fragment>', `#include <color_fragment>
float sGlass = 0.0, sLit = 0.0;
if (vSw.x > 0.5 && abs(vSn.y) < 0.5) {
  bool office = vSw.x > 1.5, curtain = vSw.x > 2.5;
  float u = abs(vSn.x) > abs(vSn.z) ? vSp.z : vSp.x;
  vec2 cell = curtain ? vec2(2.4, 3.8) : office ? vec2(3.4, 3.6) : vec2(3.6, 3.3);
  vec2 g = vec2(u, vSp.y - 0.2) / cell, f = fract(g), w = fwidth(g);
  vec2 lo = curtain ? vec2(0.05, 0.1) : office ? vec2(0.14, 0.26) : vec2(0.32, 0.3), hi = curtain ? vec2(0.95, 0.98) : office ? vec2(0.86, 0.84) : vec2(0.68, 0.78);
  vec2 in2 = smoothstep(lo - w, lo + w, f) * (1.0 - smoothstep(hi - w, hi + w, f));
  float avg = (hi.x - lo.x) * (hi.y - lo.y);
  sGlass = mix(in2.x * in2.y, avg, clamp(max(w.x, w.y) * 1.6 - 0.35, 0.0, 1.0)) * step(0.0, vSp.y);
  float h = siteHash(vec3(floor(g), floor(vSw.y * 97.0) + (vSn.x + vSn.z * 2.0) * 7.0));
  float far = clamp(max(w.x, w.y) * 1.6 - 0.35, 0.0, 1.0);
  sLit = uNight * mix(step(0.56, h) * (0.45 + 0.8 * fract(h * 17.0)), 0.36, far) * sGlass;
  diffuseColor.rgb = mix(diffuseColor.rgb, curtain ? diffuseColor.rgb * 0.45 : vec3(0.045, 0.06, 0.075), sGlass * 0.9);
}
if (vSw.x < -0.5) {
  // rock: beds, grain and dark clefts, finer the closer you are
  vec3 q = vSp * vec3(0.11, 0.3, 0.11);
  float a = siteNoise(q * 0.45) * 0.45 + siteNoise(q * 1.7) * 0.33 + siteNoise(q * 6.0) * 0.22;
  float bed = siteNoise(vec3(vSp.y * 0.21 + siteNoise(q * 0.3) * 2.0, 3.0, 7.0));
  diffuseColor.rgb *= (0.62 + 0.75 * a) * (0.8 + 0.4 * bed);
  diffuseColor.rgb *= 1.0 - 0.35 * smoothstep(0.56, 0.7, siteNoise(vSp * vec3(0.16, 0.035, 0.16) + 9.0));
}
// streaks and dust so flat walls are not flat
float sGr = siteHash(floor(vec3(vSp.x * 0.45, vSp.y * 0.09, vSp.z * 0.45) + vSw.y * 40.0));
diffuseColor.rgb *= 0.93 + 0.1 * sGr;
diffuseColor.rgb *= 0.82 + 0.18 * smoothstep(-0.5, 3.5, vSp.y);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.16, sGlass);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor = mix(metalnessFactor, 0.5, sGlass);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += vec3(1.0, 0.68, 0.34) * sLit * 1.5;');
  };
  m.customProgramCacheKey = () => (small ? 'site-s' : 'site-l');
  return m;
}
