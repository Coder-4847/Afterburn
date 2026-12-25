import {
  BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, DoubleSide, Group, IcosahedronGeometry, InstancedBufferAttribute, OctahedronGeometry,
  InstancedMesh, Matrix4, MeshLambertMaterial, PerspectiveCamera, Quaternion, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { FloraDef, MapDef } from '../data/maps/types';
import { mulberry32 } from '../core/math';
import type { QualityPreset } from '../render/quality';
import type { Heightmap } from './Heightmap';

/** Side of one patch of plants (m). Patches come and go as the camera moves; what grows in each is fixed by its position. */
const TILE = 240;
let _arr = new Float32Array(0);
let _col = new Float32Array(0);
const _d = new Vector3();
const _t = new Vector3();

type Rnd = () => number;
const _m = new Matrix4();
const _q = new Quaternion();
const _p = new Vector3();
const _s = new Vector3();
const _e = new Vector3(0, 1, 0);

/** Paint a geometry one colour, darker toward its foot and where faces point down. */
function tint(g: BufferGeometry, hex: number, foot = 0.6, y0 = 0, y1 = 1): BufferGeometry {
  const q = g.index ? g.toNonIndexed() : g;
  q.deleteAttribute('uv');
  const c = new Color(hex);
  const p = q.attributes.position;
  const n = q.attributes.normal;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const k = (foot + (1 - foot) * Math.min(1, Math.max(0, (p.getY(i) - y0) / (y1 - y0)))) * (0.78 + 0.22 * n.getY(i));
    col[i * 3] = c.r * k;
    col[i * 3 + 1] = c.g * k;
    col[i * 3 + 2] = c.b * k;
  }
  q.setAttribute('color', new BufferAttribute(col, 3));
  return q;
}

function rough(g: BufferGeometry, k: number, rnd: Rnd): BufferGeometry {
  const p = g.attributes.position;
  const seen = new Map<string, number>();
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
    let f = seen.get(key);
    if (f === undefined) seen.set(key, (f = 1 + (rnd() - 0.5) * k));
    p.setXYZ(i, p.getX(i) * f, p.getY(i) * f, p.getZ(i) * f);
  }
  g.computeVertexNormals();
  return g;
}

const join = (l: BufferGeometry[]): BufferGeometry => mergeGeometries(l.map((g) => (g.index ? g.toNonIndexed() : g)), false)!;

/** A pine: skirts of branches, unit height. */
function pine(tiers: number, sides: number, hex: number, snow: boolean, rnd: Rnd): BufferGeometry {
  const l: BufferGeometry[] = [];
  if (sides > 4) l.push(tint(new CylinderGeometry(0.018, 0.03, 0.26, 4, 1, true).translate(0, 0.1, 0), 0x4a3626));
  for (let i = 0; i < tiers; i++) {
    const t = i / tiers;
    const h = 0.52 - 0.2 * t;
    const r = 0.21 * (1 - t * 0.78);
    const y = 0.12 + t * 0.62;
    const cone = new ConeGeometry(r, h, sides, 1, true).rotateY(rnd() * 3).translate(0, y + h / 2, 0);
    l.push(tint(cone, hex, 0.5, y, y + h));
    if (snow) l.push(tint(new ConeGeometry(r * 0.62, h * 0.5, sides, 1, true).rotateY(rnd() * 3).translate(0, y + h * 0.77, 0), 0xe6edf2, 0.8, y, y + h));
  }
  return join(l);
}

function broadleaf(blobs: number, detail: number, hex: number, rnd: Rnd): BufferGeometry {
  const l: BufferGeometry[] = [tint(new CylinderGeometry(0.02, 0.035, 0.4, detail ? 5 : 3, 1, true).translate(0, 0.2, 0), 0x55432f)];
  for (let i = 0; i < blobs; i++) {
    const r = blobs === 1 ? 0.36 : 0.2 + rnd() * 0.1;
    const a = (i / blobs) * 6.28 + rnd();
    const d = blobs === 1 ? 0 : 0.17;
    const g = rough(new IcosahedronGeometry(r, detail), 0.32, rnd).scale(1, 0.8, 1).translate(Math.cos(a) * d, 0.62 + (rnd() - 0.4) * 0.2, Math.sin(a) * d);
    l.push(tint(g, hex, 0.45, 0.35, 0.95));
  }
  return join(l);
}

/** A coconut palm: a leaning trunk and drooping fronds. */
function palm(fronds: number, segs: number, rnd: Rnd): BufferGeometry {
  const l: BufferGeometry[] = [];
  const bend = 0.12;
  for (let i = 0; i < segs; i++) {
    const a = i / segs;
    const b = (i + 1) / segs;
    const g = new CylinderGeometry(0.016, 0.02, 0.86 / segs + 0.01, 4, 1, true).translate(bend * ((a + b) / 2) ** 2, 0.86 * (a + b) / 2, 0);
    l.push(tint(g, 0x8a7355, 0.8));
  }
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + rnd() * 0.4;
    const up = 0.05 + rnd() * 0.1;
    const w = 0.055;
    const c = Math.cos(a), s = Math.sin(a);
    const at = (r: number, y: number, o: number): number[] => [bend + c * r - s * o, 0.86 + y, s * r + c * o];
    const v = [
      ...at(0, 0, 0), ...at(0.17, up, w), ...at(0.17, up, -w), ...at(0.17, up, -w), ...at(0.17, up, w), ...at(0.36, up - 0.16, 0),
    ];
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(v), 3));
    g.computeVertexNormals();
    const n = g.attributes.normal;
    for (let k = 0; k < n.count; k++) n.setXYZ(k, c * 0.3, 0.95, s * 0.3);
    l.push(tint(g, i % 2 ? 0x4d7a2c : 0x5f8a34, 0.7, 0.7, 0.95));
  }
  return join(l);
}

function boulder(detail: number, hex: number, rnd: Rnd): BufferGeometry {
  return tint(rough(new IcosahedronGeometry(0.5, detail), 0.55, rnd).scale(1, 0.72, 1).translate(0, 0.2, 0), hex, 0.6, -0.1, 0.5);
}

function scrub(hex: number, rnd: Rnd): BufferGeometry {
  const l: BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + rnd();
    l.push(tint(rough(new IcosahedronGeometry(0.3, 0), 0.5, rnd).scale(1, 0.75, 1).translate(Math.cos(a) * 0.25, 0.2, Math.sin(a) * 0.25), hex, 0.55, 0, 0.45));
  }
  return join(l);
}

/** Several trees as one instance: woods look like woods without a matrix per trunk. */
function clump(g: BufferGeometry, n: number, spread: number, rnd: Rnd): BufferGeometry {
  const l: BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.28 + rnd() * 1.2;
    const d = i === 0 ? 0 : spread * (0.55 + rnd() * 0.6);
    const s = i === 0 ? 1 : 0.62 + rnd() * 0.42;
    l.push(g.clone().rotateY(rnd() * 6.28).scale(s, s, s).translate(Math.cos(a) * d, 0, Math.sin(a) * d));
  }
  g.dispose();
  return mergeGeometries(l, false)!;
}

/** A crown seen from afar: eight faces. */
function crown(hex: number, rnd: Rnd): BufferGeometry {
  return tint(rough(new OctahedronGeometry(0.4, 0), 0.3, rnd).rotateY(rnd()).scale(1, 0.95, 1).translate(0, 0.56, 0), hex, 0.45, 0.2, 0.9);
}

interface Species {
  near: BufferGeometry;
  far: BufferGeometry;
  /** Height range (m) and how much wider or narrower one may be than the next. */
  size: [number, number];
  /** Share of the plants in a patch, and whether it grows outside the woods. */
  share: number;
  open: number;
  hue: number;
}

function speciesFor(def: FloraDef, seed: number): Species[] {
  const r = mulberry32(seed + 77);
  switch (def.kind) {
    case 'alpine': return [
      { near: clump(pine(3, 6, 0x2b4a33, true, r), 5, 0.75, r), far: clump(pine(1, 4, 0x2c4835, false, r), 6, 0.8, r), size: [13, 25], share: 0.7, open: 0.05, hue: 0.12 },
      { near: clump(pine(3, 5, 0x3a5536, false, r), 4, 0.8, r), far: clump(pine(1, 4, 0x36502f, false, r), 5, 0.85, r), size: [9, 17], share: 0.25, open: 0.06, hue: 0.16 },
      { near: boulder(1, 0x8b8e90, r), far: boulder(0, 0x85888a, r), size: [2, 7], share: 0.05, open: 0.05, hue: 0.08 },
    ];
    case 'desert': return [
      { near: scrub(0x7c7a48, r), far: boulder(0, 0x7c7a48, r), size: [1.6, 3.6], share: 0.62, open: 0.12, hue: 0.2 },
      { near: broadleaf(3, 0, 0x6d7a3a, r).scale(1.25, 0.8, 1.25), far: broadleaf(1, 0, 0x68743a, r).scale(1.3, 0.75, 1.3), size: [5, 8], share: 0.16, open: 0.01, hue: 0.14 },
      { near: boulder(1, 0xa8734c, r), far: boulder(0, 0xa06c48, r), size: [2.5, 11], share: 0.22, open: 0.09, hue: 0.1 },
    ];
    case 'temperate': return [
      { near: clump(broadleaf(3, 0, 0x47682f, r), 4, 0.85, r), far: clump(crown(0x44632f, r), 5, 0.9, r), size: [9, 17], share: 0.66, open: 0.07, hue: 0.2 },
      { near: clump(pine(3, 5, 0x33502f, false, r), 4, 0.8, r), far: clump(pine(1, 4, 0x33502f, false, r), 5, 0.85, r), size: [12, 20], share: 0.3, open: 0.02, hue: 0.14 },
      { near: scrub(0x5c6e3a, r), far: scrub(0x5c6e3a, r), size: [1.8, 3.4], share: 0.04, open: 0.06, hue: 0.2 },
    ];
    default: return [
      { near: clump(broadleaf(3, 0, 0x35622a, r), 4, 0.85, r), far: clump(crown(0x325c28, r), 5, 0.9, r), size: [10, 21], share: 0.7, open: 0.03, hue: 0.2 },
      { near: palm(9, 3, r), far: palm(5, 1, r), size: [9, 17], share: 0.26, open: 0.14, hue: 0.12 },
      { near: boulder(1, 0x6f6a62, r), far: boulder(0, 0x6a665f, r), size: [1.5, 5], share: 0.04, open: 0.03, hue: 0.08 },
    ];
  }
}

/** What grows on one tile, ready to copy into the instance buffers. */
interface Patch { m: Float32Array; c: Float32Array; n: number; x: number; y: number; z: number }

interface Layer {
  mesh: InstancedMesh;
  /** Most plants of this kind on one tile. */
  cap: number;
  /** Room in the instance buffers. */
  room: number;
  held: Map<string, Patch>;
}

/**
 * Woods, scrub and boulders around the camera. The terrain shader paints the same woods as colour out to the horizon; within a few
 * kilometres real trees stand on that colour. One draw call per species and detail level; only patches in
 * front of the camera are copied into the instance buffers, and only the plants that exist.
 */
export class Vegetation {
  readonly group = new Group();
  private species: Species[];
  private near: Layer[] = [];
  private far: Layer[] = [];
  private uCam = { value: new Vector3() };
  private uRange = { value: 3000 };
  private lastX = 1e9;
  private lastZ = 1e9;
  private queue: { key: string; i: number; j: number; near: boolean; d: number }[] = [];
  private dens: number[] = [];
  private mats: MeshLambertMaterial[] = [];
  private dirty = true;
  private packDir = new Vector3();
  private packHalf = 0;
  private packPos = new Vector3(1e9, 0, 0);

  constructor(private map: MapDef, private hm: Heightmap, private q: QualityPreset) {
    this.species = speciesFor(map.flora!, map.seed);
    this.build();
  }

  setQuality(q: QualityPreset): void {
    if (q.level === this.q.level) return;
    this.q = q;
    this.drop();
    this.build();
  }

  private build(): void {
    const q = this.q;
    this.uRange.value = q.floraRange;
    this.lastX = 1e9;
    const tilesIn = (r: number): number => Math.ceil((Math.PI * (r + TILE) * (r + TILE)) / (TILE * TILE)) + 12;
    const mat = (isNear: boolean): MeshLambertMaterial => {
      const m = new MeshLambertMaterial({ vertexColors: true, side: DoubleSide });
      m.onBeforeCompile = (s) => {
        s.uniforms.uVCam = this.uCam;
        s.uniforms.uVRange = isNear ? { value: 1e6 } : this.uRange;
        s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nuniform vec3 uVCam; uniform float uVRange;')
          // sink into the ground at the edge of the drawn area instead of popping
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nfloat vd = distance(instanceMatrix[3].xz, uVCam.xz);\ntransformed *= 1. - smoothstep(uVRange * .82, uVRange, vd);');
      };
      m.customProgramCacheKey = () => 'flora';
      this.mats.push(m);
      return m;
    };
    const mk = (g: BufferGeometry, cap: number, n: number, m: MeshLambertMaterial, shadow: boolean): Layer => {
      const mesh = new InstancedMesh(g, m, Math.max(1, cap * n));
      mesh.count = 0;
      mesh.instanceColor = new InstancedBufferAttribute(new Float32Array(Math.max(1, cap * n) * 3).fill(1), 3);
      mesh.frustumCulled = false;
      mesh.castShadow = shadow;
      mesh.receiveShadow = shadow;
      this.group.add(mesh);
      return { mesh, cap, room: Math.max(1, cap * n), held: new Map() };
    };
    const nm = mat(true);
    const fm = mat(false);
    this.dens = this.species.map((s) => Math.ceil(q.floraDensity * s.share));
    this.species.forEach((s, i) => {
      if (q.floraNear > 0) this.near.push(mk(s.near, this.dens[i], tilesIn(q.floraNear), nm, q.shadows));
      this.far.push(mk(s.far, this.dens[i], tilesIn(q.floraRange), fm, false));
    });
  }

  private drop(): void {
    for (const l of [...this.near, ...this.far]) {
      this.group.remove(l.mesh);
      l.mesh.dispose();
    }
    this.mats.forEach((m) => m.dispose());
    this.mats = [];
    this.near = [];
    this.far = [];
    this.queue = [];
    this.dirty = true;
  }

  private fill(layers: Layer[], key: string, i: number, j: number): void {
    const hm = this.hm;
    const fl = this.map.flora!;
    const x0 = i * TILE;
    const z0 = j * TILE;
    this.species.forEach((sp, k) => {
      const l = layers[k];
      const rnd = mulberry32(((i * 73856093) ^ (j * 19349663) ^ (k * 83492791)) >>> 0);
      const arr = _arr.length >= l.cap * 16 ? _arr : (_arr = new Float32Array(l.cap * 16));
      const col = _col.length >= l.cap * 3 ? _col : (_col = new Float32Array(l.cap * 3));
      let n = 0;
      for (let t = 0; t < l.cap; t++) {
        const x = x0 + rnd() * TILE;
        const z = z0 + rnd() * TILE;
        const luck = rnd();
        const size = sp.size[0] + rnd() * rnd() * (sp.size[1] - sp.size[0]) * 1.4;
        const turn = rnd() * 6.28;
        const c1 = 1 + (rnd() - 0.5) * 2 * sp.hue;
        const c2 = 1 + (rnd() - 0.5) * 2 * sp.hue;
        const w = hm.woods(x, z);
        if (luck > Math.max(w, sp.open)) continue;
        const y = hm.sample(x, z);
        if (y < this.map.seaLevel + 2.2 || y > fl.treeLine * 1.15) continue;
        if (w < 0.05 && (hm.built(x, z) > 0.05 || hm.roadDistance(x, z) < 6 || hm.slope(x, z) > fl.maxSlope + 0.1)) continue;
        const gx = (hm.sample(x + 9, z) - hm.sample(x - 9, z)) / 18;
        const gz = (hm.sample(x, z + 9) - hm.sample(x, z - 9)) / 18;
        const steep = Math.hypot(gx, gz);
        // nothing clings to a cliff, and a whole clump sheared down one looks like nothing on earth
        if (steep > 0.8 || (steep > 0.55 && size > 7 && rnd() < (steep - 0.55) * 4)) continue;
        _m.compose(_p.set(x, y - 0.25, z), _q.setFromAxisAngle(_e, turn), _s.set(size * (0.85 + 0.3 * c1 * 0.5), size, size * (0.85 + 0.3 * c2 * 0.5)));
        _m.toArray(arr, n * 16);
        // lean the footprint, not the trunks: every tree of a clump stands on the slope
        arr[n * 16 + 1] += gx * arr[n * 16] + gz * arr[n * 16 + 2];
        arr[n * 16 + 9] += gx * arr[n * 16 + 8] + gz * arr[n * 16 + 10];
        col[n * 3] = c1 * (0.9 + 0.1 * c2);
        col[n * 3 + 1] = c1;
        col[n * 3 + 2] = c1 * c2 * 0.95;
        n++;
      }
      l.held.set(key, { m: arr.slice(0, n * 16), c: col.slice(0, n * 3), n, x: x0 + TILE / 2, y: hm.sample(x0 + TILE / 2, z0 + TILE / 2), z: z0 + TILE / 2 });
    });
    this.dirty = true;
  }

  private release(layers: Layer[], key: string): void {
    for (const l of layers) if (l.held.delete(key)) this.dirty = true;
  }

  /** Copy the patches the camera can see into the buffers. Near ones go in whatever the direction: their shadows may be in view. */
  private pack(cam: PerspectiveCamera): void {
    cam.getWorldDirection(_d);
    const t = Math.tan((cam.fov * Math.PI) / 360);
    // half the screen's diagonal, so rolling never uncovers a gap, and room to turn before the next copy
    const half = Math.atan(Math.hypot(t, t * cam.aspect)) + 0.2;
    if (!this.dirty && _d.dot(this.packDir) > 0.993 && cam.position.distanceToSquared(this.packPos) < 3600 && half <= this.packHalf + 0.03) return;
    this.dirty = false;
    this.packDir.copy(_d);
    this.packPos.copy(cam.position);
    this.packHalf = half;
    const R = TILE * 0.8 + 60;
    const put = (l: Layer, all: boolean): void => {
      const im = l.mesh.instanceMatrix;
      const ic = l.mesh.instanceColor!;
      let n = 0;
      for (const q of l.held.values()) {
        if (!q.n) continue;
        if (!all) {
          _t.set(q.x, q.y, q.z).sub(cam.position);
          const d = _t.length();
          if (d > R && Math.acos(Math.max(-1, Math.min(1, _t.dot(_d) / d))) > half + Math.asin(R / d)) continue;
        }
        if (n + q.n > l.room) break;
        (im.array as Float32Array).set(q.m, n * 16);
        (ic.array as Float32Array).set(q.c, n * 3);
        n += q.n;
      }
      l.mesh.count = n;
      l.mesh.visible = n > 0;
      if (!n) return;
      im.clearUpdateRanges();
      im.addUpdateRange(0, n * 16);
      im.needsUpdate = true;
      ic.clearUpdateRanges();
      ic.addUpdateRange(0, n * 3);
      ic.needsUpdate = true;
    };
    for (const l of this.near) put(l, true);
    for (const l of this.far) put(l, false);
  }

  update(camera: PerspectiveCamera, budget = 5): void {
    const cam = camera.position;
    this.uCam.value.copy(cam);
    this.group.visible = cam.y < 6000;
    if (Math.hypot(cam.x - this.lastX, cam.z - this.lastZ) > 40) {
      this.lastX = cam.x;
      this.lastZ = cam.z;
      const R = this.q.floraRange;
      const Rn = this.near.length ? this.q.floraNear : -1;
      const wantNear = new Set<string>();
      const wantFar = new Set<string>();
      this.queue = [];
      const n = Math.ceil(R / TILE) + 1;
      const ci = Math.floor(cam.x / TILE);
      const cj = Math.floor(cam.z / TILE);
      const lim = this.hm.half;
      for (let j = cj - n; j <= cj + n; j++) for (let i = ci - n; i <= ci + n; i++) {
        const x = (i + 0.5) * TILE;
        const z = (j + 0.5) * TILE;
        if (Math.abs(x) > lim || Math.abs(z) > lim) continue;
        const d = Math.hypot(x - cam.x, z - cam.z);
        const key = `${i},${j}`;
        if (d < Rn) {
          wantNear.add(key);
          if (!this.near[0].held.has(key)) this.queue.push({ key, i, j, near: true, d });
        } else if (d < R + TILE * 0.5) {
          wantFar.add(key);
          if (!this.far[0].held.has(key)) this.queue.push({ key, i, j, near: false, d: d + 1 });
        }
      }
      // a patch keeps its old detail level until the new one is there, so nothing blinks
      if (this.near.length) for (const key of [...this.near[0].held.keys()]) if (!wantNear.has(key) && (!wantFar.has(key) || this.far[0].held.has(key))) this.release(this.near, key);
      for (const key of [...this.far[0].held.keys()]) if (!wantFar.has(key) && (!wantNear.has(key) || this.near[0].held.has(key))) this.release(this.far, key);
      this.queue.sort((a, b) => b.d - a.d);
    }
    while (budget-- > 0 && this.queue.length) {
      const t = this.queue.pop()!;
      const a = t.near ? this.near : this.far;
      if (a[0].held.has(t.key)) continue;
      this.fill(a, t.key, t.i, t.j);
      this.release(t.near ? this.far : this.near, t.key);
    }
    if (this.group.visible) this.pack(camera);
  }

  /** Plant everything around a point at once (while loading). */
  prewarm(cam: PerspectiveCamera): void {
    this.lastX = 1e9;
    this.update(cam, 1e6);
  }

  dispose(): void {
    this.drop();
    for (const s of this.species) {
      s.near.dispose();
      s.far.dispose();
    }
  }
}
