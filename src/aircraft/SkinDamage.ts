import { Color, Vector3, Vector4, type Material, type WebGLProgramParametersWithUniforms } from 'three';

export const MAX_MARKS = 28;

/** Paint scheme and battle damage of one jet: uniforms shared by all its skin materials. */
export interface SkinUniforms {
  [k: string]: { value: unknown };
  uMarks: { value: Vector4[] };
  uMarkN: { value: number };
}

export interface PaintScheme {
  base: number;
  second: number;
  third: number;
  belly: number;
  /** 0 soft clouds, 1 hard-edged splinter, 2 digital blocks, 3 plain with a darker spine. */
  pattern: number;
  /** Feature size of the pattern (metres). */
  scale: number;
  seed: number;
}

export function skinUniforms(p: PaintScheme, nozzleZ: number, wingTipX: number): SkinUniforms {
  return {
    uMarks: { value: Array.from({ length: MAX_MARKS }, () => new Vector4(0, 0, 0, 0)) },
    uMarkN: { value: 0 },
    uBase: { value: new Color(p.base) },
    uSecond: { value: new Color(p.second) },
    uThird: { value: new Color(p.third) },
    uBelly: { value: new Color(p.belly) },
    uPat: { value: new Vector4(p.pattern, 1 / p.scale, p.seed, nozzleZ) },
    uTipX: { value: wingTipX },
  };
}

const NOISE = /* glsl */ `
float jh(vec3 p){ p = fract(p * vec3(.1031,.11369,.13787)); p += dot(p, p.yxz + 19.19); return fract((p.x + p.y) * p.z); }
float jn(vec3 p){ vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(mix(jh(i),jh(i+vec3(1,0,0)),f.x), mix(jh(i+vec3(0,1,0)),jh(i+vec3(1,1,0)),f.x), f.y),
             mix(mix(jh(i+vec3(0,0,1)),jh(i+vec3(1,0,1)),f.x), mix(jh(i+vec3(0,1,1)),jh(i+vec3(1,1,1)),f.x), f.y), f.z); }`;

/**
 * Patch a standard material so it paints the jet in its own rest-pose space (attribute aRest): camouflage that flows across the whole
 * airframe instead of repeating with the texture, a lighter belly, soot by the nozzles, and up to MAX_MARKS bullet holes and burns.
 * aMat carries (painted, metalness, roughness) per vertex, so trim, rubber and bare metal share the one draw call.
 */
export function patchSkin(mat: Material, u: SkinUniforms): void {
  mat.customProgramCacheKey = () => 'jet-skin';
  mat.onBeforeCompile = (s: WebGLProgramParametersWithUniforms) => {
    Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 aRest;\nattribute vec3 aMat;\nvarying vec3 vMat;\nvarying vec3 vRest;\nvarying vec3 vRestN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = aRest; vMat = aMat; vRestN = normal;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', /* glsl */ `#include <common>
varying vec3 vRest; varying vec3 vRestN; varying vec3 vMat;
uniform vec4 uMarks[${MAX_MARKS}]; uniform int uMarkN;
uniform vec3 uBase, uSecond, uThird, uBelly; uniform vec4 uPat; uniform float uTipX;
float gRough = 0.; float gMetal = 0.;
${NOISE}`)
      .replace('#include <map_fragment>', 'if (vMat.x > .5) {\n#include <map_fragment>\n}')
      .replace('#include <color_fragment>', /* glsl */ `#include <color_fragment>
{
  gMetal = vMat.y; gRough = vMat.z;
  if (vMat.x > .5) {

  vec3 q = vec3(vRest.x, vRest.y * .6, vRest.z) * uPat.y + uPat.z;
  float a, b;
  if (uPat.x < .5) { a = jn(q) * .65 + jn(q * 2.3 + 7.) * .35; b = jn(q * .9 + 31.) * .7 + jn(q * 2.7) * .3; }
  else if (uPat.x < 1.5) { vec3 k = q + (jn(q * .5) - .5); a = abs(fract((k.x * .8 + k.z * .6) * .5) * 2. - 1.) * .6 + step(.5, fract(k.z * .37 - k.x * .5)) * .3; b = abs(fract((k.x * .5 - k.z * .75) * .45 + .3) * 2. - 1.); }
  else if (uPat.x < 2.5) { vec3 k = floor(q * 5.) / 5.; a = jn(k * 1.3) * .75 + jh(k + 3.) * .25; b = jn(k * 1.1 + 23.) * .75 + jh(k + 9.) * .25; }
  else { a = .5 + .5 * smoothstep(.2, 1., vRestN.y) * (1. - smoothstep(.35, .6, abs(vRest.x) / uTipX)) - .12 + jn(q) * .12; b = 0.; }
  float edge = uPat.x < .5 ? .05 : uPat.x > 2.5 ? .1 : .008;
  vec3 paintC = mix(uBase, uSecond, smoothstep(.52 - edge, .52 + edge, a));
  paintC = mix(paintC, uThird, smoothstep(.62 - edge, .62 + edge, b) * step(uPat.x, 2.5));
  paintC = mix(paintC, uBelly, 1. - smoothstep(-.55, -.12, vRestN.y));
  // sun-faded patches, grime along the airflow, scuffed edges
  float fade = jn(vRest * vec3(.9, 1.4, .45) + 11.);
  float grime = jn(vec3(vRest.x * 5., vRest.y * 5., vRest.z * .55));
  paintC *= .9 + .2 * fade;
  paintC *= 1. - .2 * smoothstep(.55, .95, grime);
  // heat and soot around the engines
  float hot = smoothstep(uPat.w - 3.4, uPat.w + .4, vRest.z) * (1. - smoothstep(1.1, 2.6, abs(vRest.x)));
  paintC = mix(paintC, vec3(.17, .15, .14) * (.7 + .6 * grime), hot * .62);
  gMetal += hot * .35; gRough += (fade - .5) * .22 + .1 * grime;
  diffuseColor.rgb *= paintC;
  }
  if (uMarkN > 0) {
    float n = jn(vRest * 9.) * .6 + jn(vRest * 23.) * .4 - .5;
    for (int i = 0; i < ${MAX_MARKS}; i++) {
      if (i >= uMarkN) break;
      vec4 m = uMarks[i];
      float d = distance(vRest, m.xyz) / abs(m.w);
      if (d > 1.6) continue;
      if (m.w > 0.) {
        // a shell hole: black core, torn bright metal, soot dragged aft
        float t = d + n * .45;
        diffuseColor.rgb *= 1. - .55 * smoothstep(1.4, .5, t);
        float rim = smoothstep(.62, .5, t) ;
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.58, .56, .53) * (.7 + .6 * jh(floor(vRest * 60.))), rim);
        gMetal = max(gMetal, rim * .8);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.006), smoothstep(.42, .34, t));
        gRough += smoothstep(.42, .34, t) * .5;
      } else {
        float k = smoothstep(1.25, .15, d + n * .8);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.022, .02, .019) * (1. + n), k * .93);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42, .4, .37), smoothstep(.12, .3, n) * smoothstep(.1, .5, k) * (1. - k) * .8);
        gRough += k * .45; gMetal *= 1. - k;
      }
    }
  }
  if (!gl_FrontFacing) { diffuseColor.rgb = vec3(.02, .019, .018); gRough = .9; gMetal = .1; }
}`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(gRough, .12, 1.);')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = clamp(gMetal, 0., 1.);');
  };
}

const _p = new Vector3();

/** Ring buffer of marks: when it is full the oldest small hole gives way first, so big burns stay. */
export class Marks {
  private n = 0;
  constructor(private u: SkinUniforms) {}

  add(p: Vector3, radius: number, burn: boolean): void {
    const list = this.u.uMarks.value;
    // a hit on top of an existing mark of the same kind widens it instead of using another slot
    for (let i = 0; i < this.n; i++) {
      const m = list[i];
      if (m.w > 0 !== !burn) continue;
      if (_p.set(m.x, m.y, m.z).distanceTo(p) < Math.abs(m.w) * 0.45) {
        const g = Math.min(Math.abs(m.w) * 1.12, burn ? 3.2 : 0.62);
        m.w = burn ? -g : g;
        return;
      }
    }
    let slot = this.n;
    if (slot >= MAX_MARKS) {
      slot = 0;
      let small = Infinity;
      for (let i = 0; i < MAX_MARKS; i++) {
        const w = Math.abs(list[i].w);
        if (w < small) {
          small = w;
          slot = i;
        }
      }
    } else this.n++;
    list[slot].set(p.x, p.y, p.z, burn ? -radius : radius);
    this.u.uMarkN.value = this.n;
  }

  clear(): void {
    this.n = 0;
    this.u.uMarkN.value = 0;
  }

  get count(): number {
    return this.n;
  }
}
