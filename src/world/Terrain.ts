import {
  BufferAttribute, BufferGeometry, Color, Group, Mesh, MeshStandardMaterial, Sphere, Vector3,
  type Texture, type WebGLProgramParametersWithUniforms,
} from 'three';
import type { MapDef } from '../data/maps/types';
import type { QualityPreset } from '../render/quality';
import type { CloudField } from './CloudField';
import type { Heightmap, TerrainTextures } from './Heightmap';

/** 16 x 16 chunks, each 64 cells wide at full resolution. LOD n samples every 2^n-th vertex. */
const CHUNKS = 16;
const LOD_STEPS = [1, 2, 4, 8];
const LOD_DIST = [2600, 5200, 9500]; // base switch distances (m), scaled by quality

interface Chunk {
  cx: number;
  cz: number;
  mesh: Mesh;
  center: Vector3;
  radius: number;
  geoms: (BufferGeometry | null)[];
  lod: number;
}

/** Shared index buffers: the topology is identical for every chunk at a given LOD. */
function buildIndices(n: number): Uint32Array {
  const v = n + 1;
  const tris: number[] = [];
  // top surface: (a, c, b) and (b, c, d) -- same diagonal the collision sampler uses
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * v + i;
      const b = a + 1;
      const c = a + v;
      const d = c + 1;
      tris.push(a, c, b, b, c, d);
    }
  }
  // skirts: 4 strips hanging below the border vertices; skirt vertex k sits at base + k
  const base = v * v;
  const north = (i: number) => i;
  const south = (i: number) => n * v + i;
  const west = (j: number) => j * v;
  const east = (j: number) => j * v + n;
  const edge = (fn: (k: number) => number, off: number, flip: boolean) => {
    for (let k = 0; k < n; k++) {
      const t0 = fn(k);
      const t1 = fn(k + 1);
      const s0 = base + off + k;
      const s1 = base + off + k + 1;
      if (!flip) tris.push(t0, t1, s0, t1, s1, s0);
      else tris.push(t0, s0, t1, t1, s0, s1);
    }
  };
  edge(north, 0, false);
  edge(south, v, true);
  edge(west, 2 * v, true);
  edge(east, 3 * v, false);
  return new Uint32Array(tris);
}

export class Terrain {
  readonly group = new Group();
  readonly material: MeshStandardMaterial;
  private chunks: Chunk[] = [];
  private indexSets: (BufferAttribute | null)[] = [null, null, null, null];
  private quality: QualityPreset;
  private cellsPerChunk: number;
  private chunkSize: number;
  private uniforms: Record<string, { value: unknown }>;

  constructor(
    private hm: Heightmap,
    private map: MapDef,
    private tex: TerrainTextures,
    noise: Texture,
    quality: QualityPreset,
    clouds: CloudField,
  ) {
    this.quality = quality;
    this.cellsPerChunk = (hm.res - 1) / CHUNKS;
    this.chunkSize = this.cellsPerChunk * hm.cell;
    const p = map.palette;
    this.uniforms = {
      uHeightTex: { value: tex.height },
      uNormalTex: { value: tex.normal },
      uNoiseTex: { value: noise },
      uMapSize: { value: map.size },
      uTexScale: { value: tex.uvScale },
      uTexOffset: { value: tex.uvOffset },
      uColBase: { value: new Color(p.base) },
      uColSand: { value: new Color(p.sand) },
      uColRock: { value: new Color(p.rock) },
      uColSnow: { value: new Color(p.snow) },
      uColSeabed: { value: new Color(p.seabed) },
      uCoverTex: { value: tex.cover },
      uColSoil: { value: new Color(p.soil ?? p.sand).lerp(new Color(p.base), p.soil === undefined ? 0.55 : 0) },
      uColForest: { value: new Color(p.forest ?? p.base).multiplyScalar(p.forest === undefined ? 0.55 : 1) },
      uStrata: { value: p.strata ?? 0.25 },
      uCloudSh: { value: clouds.shadow.tex },
      uCloudOff: { value: clouds.shadow.off },
      uCloudK: { value: clouds.shadow.scale },
      uCloudS: clouds.shadow.strength,
      uSandTop: { value: p.sandTop },
      uSnowLine: { value: p.snowLine },
      uRockSlope: { value: p.rockSlope },
      uDetail: { value: p.detailStrength * (quality.terrainDetail ? 1 : 0) },
    };

    this.material = new MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0 });
    this.material.onBeforeCompile = (s) => this.patch(s);
    this.material.customProgramCacheKey = () => 'afterburn-terrain-v2';

    for (let cz = 0; cz < CHUNKS; cz++) {
      for (let cx = 0; cx < CHUNKS; cx++) {
        const x0 = -hm.half + cx * this.chunkSize;
        const z0 = -hm.half + cz * this.chunkSize;
        const mesh = new Mesh(new BufferGeometry(), this.material);
        mesh.frustumCulled = true;
        mesh.matrixAutoUpdate = false;
        mesh.receiveShadow = true;
        mesh.castShadow = quality.terrainShadows;
        const center = new Vector3(x0 + this.chunkSize / 2, 0, z0 + this.chunkSize / 2);
        const chunk: Chunk = { cx, cz, mesh, center, radius: this.chunkSize * 0.75, geoms: [null, null, null, null], lod: -1 };
        this.chunks.push(chunk);
        this.group.add(mesh);
        // start with the coarsest geometry so there is never a hole
        this.setLod(chunk, 3);
      }
    }
  }

  setQuality(q: QualityPreset): void {
    this.quality = q;
    (this.uniforms.uDetail as { value: number }).value = this.map.palette.detailStrength * (q.terrainDetail ? 1 : 0);
    for (const c of this.chunks) c.mesh.castShadow = q.terrainShadows;
  }

  private patch(shader: WebGLProgramParametersWithUniforms): void {
    Object.assign(shader.uniforms, this.uniforms);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTWorld;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;');

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `#include <common>
varying vec3 vTWorld;
uniform sampler2D uHeightTex, uNormalTex, uNoiseTex, uCoverTex, uCloudSh;
uniform float uMapSize, uTexScale, uTexOffset;
uniform vec3 uColBase, uColSand, uColRock, uColSnow, uColSeabed, uColSoil, uColForest;
uniform float uSandTop, uSnowLine, uRockSlope, uDetail, uStrata, uCloudK, uCloudS;
uniform vec2 uCloudOff;
vec3 gTerrainNormal; float gTRough;`,
      )
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = gTRough;')
      .replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
{
  vec2 tuv = (vTWorld.xz + uMapSize * 0.5) / uMapSize * uTexScale + uTexOffset;
  float th = texture2D(uHeightTex, tuv).r;
  vec2 tn = texture2D(uNormalTex, tuv).rg * 2.0 - 1.0;
  vec4 cov = texture2D(uCoverTex, tuv);
  vec3 wn = vec3(tn.x, sqrt(max(0.0, 1.0 - dot(tn, tn))), tn.y);
  float slope = 1.0 - wn.y;

  // two turned copies of each scale hide the repeat of the noise tile
  vec2 q = vTWorld.xz, q2 = mat2(0.8, -0.6, 0.6, 0.8) * q;
  vec4 nA = texture2D(uNoiseTex, q * 0.00045);
  vec4 nB = texture2D(uNoiseTex, q2 * 0.0031);
  vec4 nC = texture2D(uNoiseTex, q * 0.019);
  vec4 nD = texture2D(uNoiseTex, q2 * 0.113) * 0.55 + texture2D(uNoiseTex, q * 0.047 + 0.31) * 0.45;
  vec4 nE = texture2D(uNoiseTex, q * 0.23) * 0.5 + texture2D(uNoiseTex, q2 * 0.087 + 0.4) * 0.5;
  float dist = distance(vTWorld, cameraPosition);
  float fine = 1.0 - smoothstep(120.0, 700.0, dist);
  float mid = 1.0 - smoothstep(250.0, 1900.0, dist);

  // cliffs: noise projected from the side so faces do not smear, broken by horizontal beds of harder and softer rock
  vec3 aw = pow(abs(wn), vec3(3.0)); aw /= aw.x + aw.y + aw.z;
  vec3 p3 = vTWorld;
  
  vec2 sz = mat2(0.88, -0.47, 0.47, 0.88) * p3.zy, sx = mat2(0.88, 0.47, -0.47, 0.88) * p3.xy;
  vec4 rk = (texture2D(uNoiseTex, sz * vec2(0.0143, 0.021)) * 0.5 + texture2D(uNoiseTex, p3.zy * vec2(0.0041, 0.0062)) * 0.5) * aw.x + (nC * 0.55 + nB * 0.45) * aw.y + (texture2D(uNoiseTex, sx * vec2(0.0143, 0.021)) * 0.5 + texture2D(uNoiseTex, p3.xy * vec2(0.0041, 0.0062)) * 0.5) * aw.z;
  vec4 rk2 = (texture2D(uNoiseTex, sz * vec2(0.083, 0.12)) * 0.55 + texture2D(uNoiseTex, sz * 0.037) * 0.45) * aw.x + nD * aw.y + (texture2D(uNoiseTex, sx * vec2(0.083, 0.12)) * 0.55 + texture2D(uNoiseTex, sx * 0.037) * 0.45) * aw.z;
  float bed = vTWorld.y + (nB.r - 0.5) * 26.0 + (rk.r - 0.5) * 7.0;
  float band = texture2D(uNoiseTex, vec2(bed * 0.0085, 0.37)).r * 0.65 + texture2D(uNoiseTex, vec2(bed * 0.041, 0.71)).r * 0.35;
  vec3 rock = uColRock * (0.5 + 0.55 * rk.r + 0.42 * rk2.a);
  rock *= mix(1.0, 0.55 + 0.95 * band, uStrata);
  rock = mix(rock, rock * vec3(1.16, 1.0, 0.84), smoothstep(0.45, 0.7, band) * uStrata);
  float crack = smoothstep(0.62, 0.8, rk2.r * 0.5 + rk.a * 0.5);
  rock *= 1.0 - 0.45 * crack * mid;
  rock *= 0.82 + 0.36 * nB.a;

  // grass or scrub in clumps, drier on high and worn ground
  float clump = nC.a * 0.5 + nD.r * 0.5;
  vec3 base = uColBase * (0.66 + 0.5 * nB.r + 0.28 * (clump - 0.5));
  base = mix(base, uColBase * vec3(1.35, 1.12, 0.72), smoothstep(0.5, 0.75, nA.a * 0.6 + nB.a * 0.4) * 0.55);
  base *= 1.0 + (nE.r - 0.5) * 0.75 * fine;
  vec3 soil = uColSoil * (0.7 + 0.4 * nC.r + 0.3 * nD.a) * (1.0 + (nE.a - 0.5) * 0.7 * fine);
  vec3 woods = uColForest * (0.55 + 0.9 * nD.r * mid + 0.55 * nC.r);

  float hv = th + (nA.r - 0.5) * 3.0 + (nB.r - 0.5) * 2.0;
  float sandW = 1.0 - smoothstep(uSandTop - 1.0, uSandTop + 1.5, hv);
  float rs = slope + (nB.a - 0.5) * 0.14 + (nD.r - 0.5) * 0.08 * mid;
  float rockW = smoothstep(uRockSlope - 0.03, uRockSlope + 0.05, rs);
  float soilW = smoothstep(uRockSlope - 0.17, uRockSlope - 0.05, rs) * 0.85;
  soilW = max(soilW, smoothstep(0.42, 0.9, cov.g + (nC.a - 0.5) * 0.4) * 0.8);
  // snow lies on what faces the sky, slides off the steeps and leaves blown ribs of rock on the ridges
  float snowW = smoothstep(uSnowLine - 60.0, uSnowLine + 130.0, th + (nB.r - 0.5) * 190.0 + (nC.r - 0.5) * 60.0) * (1.0 - smoothstep(0.24, 0.42, slope + (rk.r - 0.5) * 0.22));
  float under = 1.0 - smoothstep(-2.0, 0.6, th);

  vec3 col = mix(base, soil, soilW);
  col = mix(col, woods, smoothstep(0.1, 0.5, cov.r + (nD.a - 0.5) * 0.35 * mid) * 0.92);
  // ripples in the sand, darker where the sea has just been
  float rip = sin(dot(q, vec2(0.75, 0.42)) + nC.r * 14.0) * 0.5 + 0.5;
  vec3 sand = uColSand * (0.84 + 0.2 * nC.r + 0.1 * nD.a) * (1.0 - 0.1 * rip * fine);
  sand *= mix(0.68, 1.0, smoothstep(0.3, 2.2, th + (nC.r - 0.5)));
  col = mix(col, sand, sandW);
  col = mix(col, rock, rockW);
  // yards, tracks and hard standing
  vec3 yard = mix(uColSoil, vec3(0.30, 0.295, 0.28), 0.62) * (0.72 + 0.3 * nC.r + 0.28 * nD.r);
  col = mix(col, yard, smoothstep(0.15, 0.75, cov.b + (nD.r - 0.5) * 0.3));
  // roads: the cover map holds the distance to the edge, so the edge stays sharp
  float rdE = 48.0 - cov.a * 64.0;
  float rdW = max(fwidth(rdE), 0.35);
  float rdOn = (1.0 - smoothstep(-rdW, rdW, rdE)) * step(0.02, cov.a);
  float rdSh = (1.0 - smoothstep(0.0, 3.5 + rdW, rdE)) * step(0.02, cov.a);
  col = mix(col, uColSoil * 0.9, rdSh * 0.55 * (0.6 + 0.8 * nD.a));
  col = mix(col, vec3(0.085, 0.087, 0.09) * (0.85 + 0.3 * nD.r), rdOn);
  col = mix(col, uColSnow * (0.86 + 0.16 * nC.r), snowW);
  col = mix(col, uColSeabed * (0.8 + 0.3 * nC.r), under);
  float sh = texture2D(uCloudSh, (vTWorld.xz + uCloudOff) * uCloudK).r * uCloudS;
  col *= 1.0 - sh;
  diffuseColor.rgb = col;
  gTRough = mix(0.95, 0.62, max(snowW, (1.0 - smoothstep(0.2, 1.6, th)) * step(0.0, th) * (1.0 - rockW)));

  // bumps: broad ground swell, then stones, then cliff faces with their own sideways relief
  vec2 g = (nC.gb - 0.5) * 1.8 + (nD.gb - 0.5) * 1.6 * mid + (nE.gb - 0.5) * 1.3 * fine;
  vec3 gr = vec3(rk.g - 0.5, (rk.b - 0.5) * 0.7, rk.b - 0.5) * 2.3 + vec3(rk2.g - 0.5, 0.0, rk2.b - 0.5) * 2.2 * mid;
  float amp = uDetail * (0.4 + 0.45 * mid) * (1.0 - 0.72 * snowW) * (1.0 - 0.6 * sandW);
  wn = normalize(wn + mix(vec3(g.x, 0.0, g.y) * amp, gr * uDetail * (0.5 + 0.5 * mid), rockW));
  gTerrainNormal = wn;
}`,
      )
      .replace(
        '#include <normal_fragment_begin>',
        /* glsl */ `float faceDirection = 1.0;
vec3 normal = normalize((viewMatrix * vec4(gTerrainNormal, 0.0)).xyz);
vec3 nonPerturbedNormal = normal;`,
      );
  }

  // ---- geometry --------------------------------------------------------------------

  private indexFor(lod: number): BufferAttribute {
    let a = this.indexSets[lod];
    if (!a) {
      const n = this.cellsPerChunk / LOD_STEPS[lod];
      a = new BufferAttribute(buildIndices(n), 1);
      this.indexSets[lod] = a;
    }
    return a;
  }

  private buildGeometry(c: Chunk, lod: number): BufferGeometry {
    const step = LOD_STEPS[lod];
    const n = this.cellsPerChunk / step;
    const v = n + 1;
    const hm = this.hm;
    const pos = new Float32Array((v * v + 4 * v) * 3);
    const i0 = c.cx * this.cellsPerChunk;
    const j0 = c.cz * this.cellsPerChunk;
    let o = 0;
    for (let j = 0; j <= n; j++) {
      for (let i = 0; i <= n; i++) {
        pos[o++] = -hm.half + (i0 + i * step) * hm.cell;
        pos[o++] = hm.data[(j0 + j * step) * hm.res + (i0 + i * step)];
        pos[o++] = -hm.half + (j0 + j * step) * hm.cell;
      }
    }
    // skirts hide cracks between neighbouring chunks at different LODs
    const depth = 14 * step + 8;
    const copyEdge = (fn: (k: number) => number) => {
      for (let k = 0; k <= n; k++) {
        const src = fn(k) * 3;
        pos[o++] = pos[src];
        pos[o++] = pos[src + 1] - depth;
        pos[o++] = pos[src + 2];
      }
    };
    copyEdge((k) => k); // north
    copyEdge((k) => n * v + k); // south
    copyEdge((k) => k * v); // west
    copyEdge((k) => k * v + n); // east

    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setIndex(this.indexFor(lod));
    g.boundingSphere = new Sphere(c.center.clone().setY((hm.min + hm.max) / 2), c.radius + (hm.max - hm.min) / 2);
    return g;
  }

  /** Free every level of detail that was built (not only the ones on screen) and the map textures. */
  dispose(): void {
    for (const c of this.chunks) for (const g of c.geoms) g?.dispose();
    for (const k of ['height', 'normal', 'cover'] as const) this.tex[k].dispose();
    (this.uniforms.uNoiseTex.value as Texture).dispose();
    this.material.dispose();
  }

  private setLod(c: Chunk, lod: number): void {
    let g = c.geoms[lod];
    if (!g) {
      g = this.buildGeometry(c, lod);
      c.geoms[lod] = g;
    }
    c.mesh.geometry = g;
    c.lod = lod;
  }

  /** Pick LODs from camera distance (with hysteresis) and stream in missing geometry within a per-frame budget. */
  update(camPos: Vector3, budgetOverride?: number): void {
    let budget = budgetOverride ?? this.quality.chunkBuildBudget;
    const s = this.quality.lodScale;
    const wanted: { c: Chunk; lod: number; d: number }[] = [];
    for (const c of this.chunks) {
      const dx = camPos.x - c.center.x;
      const dz = camPos.z - c.center.z;
      const d = Math.sqrt(dx * dx + dz * dz + camPos.y * camPos.y * 0.25) - this.chunkSize * 0.5;
      const hyst = c.lod >= 0 ? 1.08 : 1;
      let lod = 3;
      for (let k = 0; k < 3; k++) {
        const lim = LOD_DIST[k] * s * (c.lod > k ? 1 / hyst : hyst);
        if (d < lim) { lod = k; break; }
      }
      if (lod !== c.lod) wanted.push({ c, lod, d });
    }
    wanted.sort((a, b) => a.d - b.d);
    for (const w of wanted) {
      if (w.c.geoms[w.lod]) this.setLod(w.c, w.lod);
      else if (budget > 0) { this.setLod(w.c, w.lod); budget--; }
    }
  }

  /** Build everything near a position up front (used during loading so the first frame has no pop-in). */
  prewarm(camPos: Vector3): void {
    this.update(camPos, 100000);
  }
}
