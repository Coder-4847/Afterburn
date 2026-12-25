import { Data3DTexture, DataTexture, LinearFilter, LinearMipmapLinearFilter, RedFormat, RepeatWrapping, UnsignedByteType, Vector2, Vector3, Vector4 } from 'three';
import type { MapDef, WeatherDef } from '../data/maps/types';
import { clamp, lerp, mulberry32, smoothstep } from '../core/math';
import type { SkyUniforms } from './Sky';

const N = 64;
/** Metres covered by one repeat of the shape noise, the detail noise and the coverage map. */
const SHAPE = 3400;
const DETAIL = 760;
const COVER = 21000;
const SHADOW_N = 128;

let noise3: Uint8Array | null = null;

/** Tiling 3D noise: billows (inverted cellular noise) in three octaves over a smooth value noise. Built once per page load. */
function buildNoise(): Uint8Array {
  if (noise3) return noise3;
  const out = new Uint8Array(N * N * N);
  const rnd = mulberry32(4711);
  const acc = new Float32Array(N * N * N);
  for (const [cells, amp] of [[4, 0.56], [8, 0.29], [16, 0.15]] as [number, number][]) {
    const px = new Float32Array(cells * cells * cells * 3);
    for (let i = 0; i < px.length; i++) px[i] = rnd();
    const step = cells / N;
    for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = x * step, fy = y * step, fz = z * step;
      const cx = fx | 0, cy = fy | 0, cz = fz | 0;
      let best = 9;
      for (let k = -1; k <= 1; k++) for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const q = (((cz + k + cells) % cells) * cells + ((cy + j + cells) % cells)) * cells + ((cx + i + cells) % cells);
        const dx = cx + i + px[q * 3] - fx, dy = cy + j + px[q * 3 + 1] - fy, dz = cz + k + px[q * 3 + 2] - fz;
        const d = dx * dx + dy * dy + dz * dz;
        if (d < best) best = d;
      }
      acc[(z * N + y) * N + x] += (1 - Math.min(1, Math.sqrt(best))) * amp;
    }
  }
  let lo = 9;
  let hi = -9;
  for (const v of acc) {
    if (v < lo) lo = v;
    if (v > hi) hi = v;
  }
  for (let i = 0; i < acc.length; i++) out[i] = ((acc[i] - lo) / (hi - lo)) * 255;
  return (noise3 = out);
}

/**
 * The cloud layer of a map as a density function. The ray marcher evaluates it on the GPU; the same numbers are read here on the CPU
 * to know when the camera is in cloud and to lay cloud shadows on the ground.
 */
export class CloudField {
  readonly uniforms: Record<string, { value: unknown }>;
  /** Shadow of the layer seen from above, tiling every COVER metres. */
  readonly shadow: { tex: DataTexture; scale: number; off: Vector2; strength: { value: number } };
  readonly wind = new Vector2();
  inside = 0;
  private data: Uint8Array;
  private cover = new Uint8Array(SHADOW_N * SHADOW_N);
  private coverTex: DataTexture;
  private tex3: Data3DTexture;
  private base = 0;
  private top = 1;
  private amount = 0.3;
  private dir: Vector2;
  private timer = 0;

  constructor(private map: MapDef, sky: SkyUniforms) {
    this.data = buildNoise();
    const t = (this.tex3 = new Data3DTexture(this.data as Uint8Array<ArrayBuffer>, N, N, N));
    t.format = RedFormat;
    t.type = UnsignedByteType;
    t.wrapS = t.wrapT = t.wrapR = RepeatWrapping;
    t.minFilter = LinearMipmapLinearFilter;
    t.magFilter = LinearFilter;
    t.generateMipmaps = true;
    t.needsUpdate = true;
    const flat = (data: Uint8Array): DataTexture => {
      const d = new DataTexture(data as Uint8Array<ArrayBuffer>, SHADOW_N, SHADOW_N, RedFormat, UnsignedByteType);
      d.wrapS = d.wrapT = RepeatWrapping;
      d.minFilter = d.magFilter = LinearFilter;
      d.needsUpdate = true;
      return d;
    };
    this.buildCover(map.seed);
    this.coverTex = flat(this.cover);
    this.shadow = { tex: flat(new Uint8Array(SHADOW_N * SHADOW_N)), scale: 1 / COVER, off: this.wind, strength: { value: 0 } };
    const rnd = mulberry32(map.seed + 12)() * Math.PI * 2;
    this.dir = new Vector2(Math.cos(rnd), Math.sin(rnd)).multiplyScalar(7);
    this.uniforms = {
      ...sky,
      uShape: { value: this.tex3 },
      uCover: { value: this.coverTex },
      uLayer: { value: new Vector4(1000, 2000, 0.3, 0) }, // base, top, coverage, darkness
      uWind: { value: this.wind },
      uLight: { value: 1 },
      uFogD: { value: 0.00006 },
      uFogCol: { value: new Vector3(1, 1, 1) },
      uFlash: { value: new Vector4(0, 0, 0, 0) },
    };
  }

  /** Large-scale map of where clouds gather: tiling value noise, equalised so that "coverage 0.4" really covers 40 percent. */
  private buildCover(seed: number): void {
    const rnd = mulberry32(seed + 5);
    const f = new Float32Array(SHADOW_N * SHADOW_N);
    for (const [c, amp] of [[4, 1], [9, 0.75], [19, 0.42]] as [number, number][]) {
      const g = Float32Array.from({ length: c * c }, () => rnd());
      for (let j = 0; j < SHADOW_N; j++) for (let i = 0; i < SHADOW_N; i++) {
        const x = (i / SHADOW_N) * c, y = (j / SHADOW_N) * c;
        const a = x | 0, b = y | 0;
        const u = smoothstep(0, 1, x - a), v = smoothstep(0, 1, y - b);
        const at = (p: number, q: number): number => g[(q % c) * c + (p % c)];
        f[j * SHADOW_N + i] += amp * lerp(lerp(at(a, b), at(a + 1, b), u), lerp(at(a, b + 1), at(a + 1, b + 1), u), v);
      }
    }
    const rank = Array.from(f.keys()).sort((a, b) => f[a] - f[b]);
    rank.forEach((k, r) => (this.cover[k] = (r / rank.length) * 255));
  }

  setWeather(w: WeatherDef, daylight: number): void {
    const c = this.map.clouds ?? { base: 1800, top: 2600, coverage: 0.3, scale: 1 };
    // thin authored layers get room to tower; an overcast hangs lower and thicker
    const depth = Math.max(1100, (c.top - c.base) * 1.45);
    this.base = lerp(c.base, c.base * 0.72, w.dark);
    this.top = this.base + depth * lerp(1, 1.25, w.dark);
    this.amount = clamp(w.coverage, 0, 1);
    (this.uniforms.uLayer.value as Vector4).set(this.base, this.top, this.amount, w.dark);
    this.uniforms.uLight.value = daylight;
    this.shadow.strength.value = 0.62 * (1 - w.dark);
    const s = this.shadow.tex.image.data as Uint8Array;
    const w0 = this.wind.clone();
    this.wind.set(0, 0);
    for (let j = 0; j < SHADOW_N; j++) for (let i = 0; i < SHADOW_N; i++) {
      let sum = 0;
      for (let k = 0; k < 5; k++) sum += this.density((i / SHADOW_N) * COVER, lerp(this.base, this.top, 0.08 + k * 0.16), (j / SHADOW_N) * COVER);
      s[j * SHADOW_N + i] = 255 * clamp(sum * 0.9, 0, 1);
    }
    this.wind.copy(w0);
    this.shadow.tex.needsUpdate = true;
  }

  private tri(x: number, y: number, z: number): number {
    const w = (v: number): number => (v - Math.floor(v)) * N;
    const X = w(x), Y = w(y), Z = w(z);
    const a = X | 0, b = Y | 0, c = Z | 0;
    const u = X - a, v = Y - b, t = Z - c;
    const at = (i: number, j: number, k: number): number => this.data[(((c + k) & 63) * N + ((b + j) & 63)) * N + ((a + i) & 63)];
    return lerp(
      lerp(lerp(at(0, 0, 0), at(1, 0, 0), u), lerp(at(0, 1, 0), at(1, 1, 0), u), v),
      lerp(lerp(at(0, 0, 1), at(1, 0, 1), u), lerp(at(0, 1, 1), at(1, 1, 1), u), v), t) / 255;
  }

  /** Cloud density 0..1 at a world point: must stay in step with cloudD() in CloudPass. */
  density(x: number, y: number, z: number): number {
    const h = (y - this.base) / (this.top - this.base);
    if (h <= 0 || h >= 1) return 0;
    x += this.wind.x;
    z += this.wind.y;
    const ci = (x / COVER - Math.floor(x / COVER)) * SHADOW_N | 0;
    const cj = (z / COVER - Math.floor(z / COVER)) * SHADOW_N | 0;
    const cov = clamp((this.cover[cj * SHADOW_N + ci] / 255 - (1 - this.amount)) * 3.2, 0, 1);
    if (cov <= 0) return 0;
    const prof = smoothstep(0, 0.1, h) * (1 - smoothstep(0.25 + 0.35 * cov, 0.55 + 0.45 * cov, h));
    return clamp((this.tri(x / SHAPE, y / SHAPE, z / SHAPE) * prof - (1 - cov * 0.68)) * 3.2 + 0.0, 0, 1);
  }

  update(dt: number, cam: Vector3): void {
    this.wind.addScaledVector(this.dir, -dt);
    this.timer += dt;
    if (this.timer < 0.1 && dt > 0) return;
    this.timer = 0;
    let d = 0;
    for (const [a, b, c] of [[0, 0, 0], [40, 0, 25], [-35, 20, -30], [0, -30, 35]]) d += this.density(cam.x + a, cam.y + b, cam.z + c);
    this.inside = clamp(d * 0.9, 0, 1);
  }

  dispose(): void {
    this.tex3.dispose();
    this.coverTex.dispose();
    this.shadow.tex.dispose();
  }
}

export const CLOUD_GLSL = /* glsl */ `
precision highp sampler3D;
uniform sampler3D uShape;
uniform sampler2D uCover;
uniform vec4 uLayer;
uniform vec2 uWind;
float ss(float a, float b, float x) { float t = clamp((x - a) / (b - a), 0., 1.); return t * t * (3. - 2. * t); }
float cloudBase(vec3 p, out float cov, out float h) {
  h = (p.y - uLayer.x) / (uLayer.y - uLayer.x);
  p.xz += uWind;
  cov = clamp((textureLod(uCover, p.xz / ${COVER.toFixed(1)}, 0.).r - (1. - uLayer.z)) * 3.2, 0., 1.);
  if (cov <= 0. || h <= 0. || h >= 1.) return 0.;
  float prof = ss(0., .1, h) * (1. - ss(.25 + .35 * cov, .55 + .45 * cov, h));
  return clamp((textureLod(uShape, p / ${SHAPE.toFixed(1)}, 0.).r * prof - (1. - cov * .68)) * 3.2, 0., 1.);
}
float cloudD(vec3 p, float lod) {
  float cov, h;
  float d = cloudBase(p, cov, h);
  if (d <= 0.) return 0.;
  // the small billows eat into the edges: wisps below, cauliflower above
  vec3 q = p; q.xz += uWind * 1.3;
  float e = textureLod(uShape, q / ${DETAIL.toFixed(1)}, lod).r;
  e = mix(1. - e, e, ss(.1, .4, h));
  return clamp(d - (1. - d) * (1. - e) * .85, 0., 1.);
}
`;
