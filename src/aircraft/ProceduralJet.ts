import {
  BoxGeometry, CircleGeometry, ConeGeometry, PlaneGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, Euler, Float32BufferAttribute, Group, Matrix4, Mesh, MeshStandardMaterial,
  Shape, ShapeGeometry, SphereGeometry, TorusGeometry, Vector3,
  type Material, type Object3D,
} from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { clamp, damp, lerp, mulberry32 } from '../core/math';
import { PART_IDS, cutsFor, type Cuts, type PartId } from '../damage/parts';
import { Afterburner } from './Afterburner';
import { refineSections, fullSections, secAt, type FullSection } from './sections';
export { secAt };
import type { AircraftDef, DetailSpec, FinSpec, IntakeSpec, ModelSpec, PodSpec } from './AircraftDef';
import { SkinProbe } from './SkinProbe';
import { SKIN_TILE, makeJetMaterials, type JetMaterials } from './Materials';
import { lodGeometry } from './SimpleJet';
import { Marks } from './SkinDamage';
import { armamentFor, type Armament } from '../data/stations';
import { STORES, type StoreDef } from '../data/weapons';

/** What the model needs each frame to animate itself. Axes are -1..1. */
export interface JetState {
  gearPos: number;
  power: number;
  ab: number;
  pitch: number;
  roll: number;
  yaw: number;
  airbrake: number;
  /** 0..1 wings swept back (variable-sweep aircraft). */
  sweep?: number;
  /** 0..1 weapon bay doors open. */
  bay?: number;
}

/** Anything that can stand in for the aircraft's visual (procedural build or a loaded .glb). */
export interface ModelHandle {
  root: Group;
  update(dt: number, s: JetState): void;
  /** Local-space points for wingtip vortices and exhaust trails. */
  wingtips: Vector3[];
  nozzles: Vector3[];
  /** Breakable parts, when the model has them. */
  parts?: Record<PartId, Group>;
  /** A bullet hole or a burn at a model-space point. */
  mark?(p: Vector3, radius: number, burn: boolean): void;
  /** Show or hide a breakable part. */
  setPart?(id: PartId, on: boolean): void;
  /** Looking out from the pilot's seat: leave out the nose section around the eye. */
  setSeatView?(on: boolean): void;
  /** Pick the level of detail for a camera distance (m). */
  setLod?(dist: number): void;
  dispose(): void;
}

// ----------------------------------------------------------------------------------------------
// geometry helpers
// ----------------------------------------------------------------------------------------------

interface Ring {
  z: number;
  hw: number;
  /** Half height above the centre (cy). */
  hh: number;
  /** Half height below the centre; defaults to hh. */
  hb?: number;
  cx: number;
  cy: number;
  /** Cross-section exponent (2 ellipse, 4 rounded box) for the upper and lower halves. */
  n?: number;
  nb?: number;
  /** Height of the widest point above cy (a shoulder / chine line). */
  ys?: number;
  /** Rake: z shift per metre of height above cy (a leaned mouth plane). */
  rk?: number;
}

/**
 * Loft a closed tube through rings. Each ring is a super-ellipse whose upper and lower halves may differ in height and
 * squareness and whose widest point can sit above or below the centre (chined, flat-bottomed, shouldered sections).
 * Nose/front is the first ring.
 */
function loft(rings: Ring[], n: number, segments: number, capFront = false, capBack = false, crease = 0): BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const row = segments + 1;
  for (const r of rings) {
    const hb = r.hb ?? r.hh;
    const nt = r.n ?? n;
    const nb = r.nb ?? r.n ?? n;
    const ys = clamp(r.ys ?? 0, -hb * 0.9, r.hh * 0.9);
    const per = 2 * Math.PI * Math.sqrt((r.hw * r.hw + ((r.hh + hb) / 2) ** 2) / 2);
    const rk = r.rk ?? 0;
    for (let j = 0; j <= segments; j++) {
      const t = (j / segments) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const up = s >= 0;
      const ex = 2 / (up ? nt : nb);
      const a = Math.pow(Math.abs(s), ex);
      const y = up ? ys + (r.hh - ys) * a : ys - (hb + ys) * a;
      pos.push(r.cx + r.hw * Math.sign(c) * Math.pow(Math.abs(c), ex), r.cy + y, r.z + rk * y);
      uv.push(((j / segments) * per) / SKIN_TILE, r.z / SKIN_TILE);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < segments; j++) {
      const a = i * row + j;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  }
  if (capFront) {
    const f = rings[0];
    const centre = pos.length / 3;
    pos.push(f.cx, f.cy + (f.ys ?? 0) * 0.5, f.z);
    uv.push(0, 0);
    for (let j = 0; j < segments; j++) idx.push(centre, j + 1, j);
  }
  if (capBack) {
    const l = rings[rings.length - 1];
    const centre = pos.length / 3;
    pos.push(l.cx, l.cy + (l.ys ?? 0) * 0.5, l.z);
    uv.push(0, 0);
    const base = (rings.length - 1) * row;
    for (let j = 0; j < segments; j++) idx.push(centre, base + j, base + j + 1);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  // keep chines and shoulders crisp: normals are only smoothed across angles shallower than the crease angle
  return crease > 0 ? toCreasedNormals(g, crease) : g;
}

/**
 * A thin tapered plate from a convex-ish planform (fan triangulation from the centroid).
 * `pts` are absolute positions on the mid-surface, `origin` is subtracted so the mesh can pivot about it,
 * `n` is the thickness direction and `thick(p)` the thickness at a point. UVs are planar in metres.
 */
function polySlab(pts: Vector3[], origin: Vector3, n: Vector3, thick: (p: Vector3) => number): BufferGeometry {
  const k = pts.length;
  const cen = new Vector3();
  for (const p of pts) cen.add(p);
  cen.multiplyScalar(1 / k);
  const top: Vector3[] = [];
  const bot: Vector3[] = [];
  const mk = (p: Vector3) => {
    const t = thick(p) / 2;
    top.push(p.clone().addScaledVector(n, t).sub(origin));
    bot.push(p.clone().addScaledVector(n, -t).sub(origin));
  };
  for (const p of pts) mk(p);
  mk(cen);
  const cTop = top[k];
  const cBot = bot[k];
  const pos: number[] = [];
  const uv: number[] = [];
  const tri = (a: Vector3, b: Vector3, c: Vector3) => {
    pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
    // planar UV from the dominant axis of the face normal (absolute coordinates so panels line up across parts)
    const nx = (b.y - a.y) * (c.z - a.z) - (b.z - a.z) * (c.y - a.y);
    const ny = (b.z - a.z) * (c.x - a.x) - (b.x - a.x) * (c.z - a.z);
    const nz = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    const ax = Math.abs(nx);
    const ay = Math.abs(ny);
    const az = Math.abs(nz);
    for (const v of [a, b, c]) {
      const wx = v.x + origin.x;
      const wy = v.y + origin.y;
      const wz = v.z + origin.z;
      if (ay >= ax && ay >= az) uv.push(wx / SKIN_TILE, wz / SKIN_TILE);
      else if (ax >= az) uv.push(wz / SKIN_TILE, wy / SKIN_TILE);
      else uv.push(wx / SKIN_TILE, wy / SKIN_TILE);
    }
  };
  for (let i = 0; i < k; i++) {
    const j = (i + 1) % k;
    tri(cTop, top[i], top[j]);
    tri(cBot, bot[j], bot[i]);
    tri(top[i], bot[i], bot[j]);
    tri(top[i], bot[j], top[j]);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.setAttribute('uv', new BufferAttribute(new Float32Array(uv), 2));
  outward(g);
  g.computeVertexNormals();
  return g;
}

/** Make a closed mesh's faces point outward (mirrored left-hand surfaces come out inside-out). */
function outward(g: BufferGeometry): void {
  const p = g.attributes.position;
  const ix = g.index;
  const n = ix ? ix.count : p.count;
  const at = (i: number): number => (ix ? ix.getX(i) : i);
  const a = new Vector3();
  const b = new Vector3();
  const c = new Vector3();
  const o = new Vector3().fromBufferAttribute(p, 0);
  let vol = 0;
  for (let i = 0; i < n; i += 3) {
    a.fromBufferAttribute(p, at(i)).sub(o);
    b.fromBufferAttribute(p, at(i + 1)).sub(o);
    c.fromBufferAttribute(p, at(i + 2)).sub(o);
    vol += a.dot(b.cross(c));
  }
  if (vol >= 0) return;
  const swap = (arr: { [i: number]: number }, size: number): void => {
    for (let i = 0; i < n; i += 3) for (let k = 0; k < size; k++) {
      const u = (i + 1) * size + k;
      const v = (i + 2) * size + k;
      const t = arr[u];
      arr[u] = arr[v];
      arr[v] = t;
    }
  };
  if (ix) swap(ix.array as Uint16Array, 1);
  else {
    swap(p.array as Float32Array, 3);
    if (g.attributes.uv) swap(g.attributes.uv.array as Float32Array, 2);
  }
}

/** Half thickness of a NACA 4-digit style section as a fraction of the maximum thickness (0.5 at about 30% chord, 0 at both ends). */
function foilHalf(s: number): number {
  const q = 0.2969 * Math.sqrt(s) - 0.126 * s - 0.3516 * s * s + 0.2843 * s * s * s - 0.1015 * s * s * s * s - 0.0021 * s;
  return (Math.max(0, q) / 0.1002) * 0.5;
}

/**
 * A lifting surface with a real aerofoil section: rounded leading edge, maximum thickness a third of the way back, sharp
 * trailing edge, closed at both ends. `LE(t)` and `TE(t)` give the leading and trailing edge at span station t (0..1) in
 * absolute coordinates, `n` is the thickness direction, `thick(t)` the maximum thickness there. The patch covers span
 * t0..t1 and chord fraction s0..s1 (so a flap is the rear part of the same wing). Positions are relative to `origin` so a
 * control surface can hinge about it. Chord points are cosine-spaced near a leading edge so the nose is round.
 */
function foilPatch(
  LE: (t: number) => Vector3, TE: (t: number) => Vector3, t0: number, t1: number, s0: number, s1: number,
  n: Vector3, thick: (t: number) => number, origin: Vector3, nSpan = 3, nChord = 9,
): BufferGeometry {
  const sList: number[] = [];
  for (let i = 0; i <= nChord; i++) {
    const u = i / nChord;
    sList.push(s0 + (s1 - s0) * (s0 < 0.02 ? 1 - Math.cos((u * Math.PI) / 2) : u));
  }
  const loop = 2 * (nChord + 1);
  const pos: number[] = [];
  const uv: number[] = [];
  const a = new Vector3();
  const chord = new Vector3();
  const p = new Vector3();
  const useXZ = Math.abs(n.y) > 0.5;
  const useZY = !useXZ && Math.abs(n.x) > 0.5;
  const put = (v: Vector3): void => {
    pos.push(v.x - origin.x, v.y - origin.y, v.z - origin.z);
    if (useXZ) uv.push(v.x / SKIN_TILE, v.z / SKIN_TILE);
    else if (useZY) uv.push(v.z / SKIN_TILE, v.y / SKIN_TILE);
    else uv.push(v.x / SKIN_TILE, v.y / SKIN_TILE);
  };
  for (let j = 0; j <= nSpan; j++) {
    const t = t0 + ((t1 - t0) * j) / nSpan;
    a.copy(LE(t));
    chord.copy(TE(t)).sub(a);
    const T = thick(t);
    for (let i = 0; i <= nChord; i++) {
      const s = sList[i];
      p.copy(a).addScaledVector(chord, s).addScaledVector(n, foilHalf(s) * T);
      put(p);
    }
    for (let i = nChord; i >= 0; i--) {
      const s = sList[i];
      p.copy(a).addScaledVector(chord, s).addScaledVector(n, -foilHalf(s) * T);
      put(p);
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < nSpan; j++) {
    for (let k = 0; k < loop; k++) {
      const a0 = j * loop + k;
      const b0 = j * loop + ((k + 1) % loop);
      const c0 = a0 + loop;
      const d0 = b0 + loop;
      idx.push(a0, c0, b0, b0, c0, d0);
    }
  }
  // end caps
  for (const j of [0, nSpan]) {
    const base = j * loop;
    for (let k = 1; k < loop - 1; k++) idx.push(base, base + k + 1, base + k);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  outward(g);
  g.computeVertexNormals();
  return g;
}

/**
 * Darken faces that look down (and a little those that face aft or sideways) in the vertex colours: a cheap stand-in for
 * ambient occlusion that makes every surface read as a form instead of a flat grey. Needs normals.
 */
function shade(g: BufferGeometry, tint = 1): void {
  if (g.attributes.color) return;
  if (!g.attributes.normal) g.computeVertexNormals();
  const nrm = g.attributes.normal;
  const col = new Float32Array(nrm.count * 3);
  for (let i = 0; i < nrm.count; i++) {
    const ny = nrm.getY(i);
    const v = (0.7 + 0.3 * clamp(ny * 0.5 + 0.5, 0, 1) ** 0.8) * tint;
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = v;
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
}

type Kind = 'ail' | 'flap' | 'stab' | 'canard' | 'rudder' | 'brake' | 'bay' | 'well';
interface Mover {
  g: Group;
  axis: Vector3;
  kind: Kind;
  side: number;
}

/**
 * Procedural fighter built from an AircraftDef.model spec. Parts that move on the real aircraft are separate
 * pivoting groups: ailerons, flaps, all-moving tailplanes and canards, rudders, airbrake, thrust-vectoring nozzles
 * and the landing gear. Local axes: -Z forward, +Y up, +X right.
 */
export class JetModel implements ModelHandle {
  readonly root = new Group();
  readonly wingtips: Vector3[] = [];
  readonly nozzles: Vector3[] = [];
  /** Everything that comes off when it is shot off, plus the three fuselage sections. */
  readonly parts = Object.fromEntries(PART_IDS.map((id) => [id, new Group()])) as Record<PartId, Group>;
  /** The full-detail aircraft, and the few-hundred-triangle one used beyond about a kilometre. */
  private detail = new Group();
  private lod: Mesh;
  private fx = new Group();
  private gone = new Set<PartId>();
  /** Build groups: their contents are handed out to the parts by bake(). */
  private hull = new Group();
  private wings = { L: new Group(), R: new Group() };
  private cut: Cuts;
  private nozzleAll: Group[] = [];
  /** Visible weapon stores, indexed by station. */
  private stores: (Group | null)[] = [];
  private movers: Mover[] = [];
  private nozzleGroups: Group[] = [];
  private afterburners: Afterburner[] = [];
  private nose = new Group();
  private mainL = new Group();
  private mainR = new Group();
  private mats: JetMaterials;
  private geoms: BufferGeometry[] = [];
  private skin: Set<Material>;
  private marks = true;
  private bay = 0;
  private t = 0;
  private sp = 0;
  private sr = 0;
  private sy = 0;
  private sb = 0;
  private sf = 0;

  constructor(readonly def: AircraftDef, teamColor: number) {
    const spec = def.model;
    this.mats = makeJetMaterials(spec, teamColor, def.id.length * 17 + def.id.charCodeAt(0));
    const M = this.mats;
    this.skin = new Set<Material>([M.body, M.dark, M.accent, M.strut, M.guts, M.intake, M.tyre]);
    this.cut = cutsFor(def);
    this.root.add(this.detail, this.fx);
    for (const id of PART_IDS) this.detail.add(this.parts[id]);
    this.buildFuselage(spec);
    this.buildPods(spec);
    this.buildWings(spec);
    this.buildTail(spec);
    this.buildIntakesAndCanopy(spec);
    this.buildEngines(spec);
    this.buildDetails(spec);
    this.buildMarkings(spec);
    this.buildPylons(def);
    this.buildGear(spec);
    this.buildGuts(spec);
    this.bake();
    this.hingeWings(spec);
    this.lod = new Mesh(lodGeometry(def, teamColor), lodMaterial());
    this.lod.visible = false;
    this.root.add(this.lod);
    this.root.userData.def = def.id;
  }

  /**
   * A jet is built from ~150 pieces, which is far too many draw calls for a dozen of them (and again for every shadow pass).
   * Everything opaque becomes one mesh per breakable part, whatever its colour: paint, trim, rubber and metal differ only in vertex
   * attributes. Pieces modelled on the hull or a wing are shared out between the parts on either side of each break line, triangle by
   * triangle with a little noise, so the skin is seamless until something tears and ragged once it has.
   */
  private bake(): void {
    const cut = this.cut;
    const jag = (a: number, b: number): number => (Math.sin(a * 7.3 + b * 3.1) + Math.sin(a * 13.7 - b * 5.9)) * 0.11;
    const hullPart = (x: number, y: number, z: number): PartId => {
      const zz = z + jag(x * 2, y * 2);
      return zz < cut.zNose ? 'nose' : zz < cut.zAft ? 'mid' : 'aft';
    };
    const wingPart = (s: 'L' | 'R') => (x: number, _y: number, z: number): PartId =>
      (Math.abs(x) + jag(z, 1) < cut.xWing ? `wing${s}i` : `wing${s}o`) as PartId;
    this.share(this.hull, hullPart);
    this.share(this.wings.L, wingPart('L'));
    this.share(this.wings.R, wingPart('R'));
    for (const id of PART_IDS) this.mergeGroup(this.parts[id]);
    for (const m of this.movers) this.mergeGroup(m.g);
    for (const g of [this.nose, this.mainL, this.mainR, ...this.nozzleAll]) this.mergeGroup(g);
    // rest-pose position of every skin vertex in model space: paint and battle damage are drawn from it
    this.root.updateMatrixWorld(true);
    const v = new Vector3();
    this.root.traverse((o) => {
      const mesh = o as Mesh;
      if (!mesh.isMesh || mesh.material !== this.mats.body) return;
      const p = mesh.geometry.attributes.position;
      const rest = new Float32Array(p.count * 3);
      for (let i = 0; i < p.count; i++) {
        v.fromBufferAttribute(p, i).applyMatrix4(mesh.matrixWorld);
        rest[i * 3] = v.x;
        rest[i * 3 + 1] = v.y;
        rest[i * 3 + 2] = v.z;
      }
      mesh.geometry.setAttribute('aRest', new BufferAttribute(rest, 3));
    });
  }

  /** Variable sweep: both halves of a wing, with its flap and aileron, hang on a pivot in the glove. */
  private hingeWings(spec: ModelSpec): void {
    const sw = spec.wing.swing;
    if (!sw) return;
    for (const s of [1, -1]) {
      const S = s > 0 ? 'R' : 'L';
      const g = new Group();
      g.position.set(s * sw.x, spec.wing.y, -spec.length / 2 + sw.z);
      for (const id of [`wing${S}i`, `wing${S}o`, `flap${S}`, `ail${S}`] as PartId[]) {
        this.parts[id].position.sub(g.position);
        g.add(this.parts[id]);
      }
      this.detail.add(g);
      const tip = this.wingtips[s > 0 ? 0 : 1];
      this.swings.push({ g, side: s, tip, arm: tip.clone().sub(g.position) });
    }
  }
  private swings: { g: Group; side: number; tip: Vector3; arm: Vector3 }[] = [];
  private sweep = 0;

  /** Hand the static meshes of a build group out to the breakable parts. */
  private share(src: Group, pick: (x: number, y: number, z: number) => PartId): void {
    src.updateMatrixWorld(true);
    const meshes: Mesh[] = [];
    src.traverse((o) => { if ((o as Mesh).isMesh) meshes.push(o as Mesh); });
    for (const mesh of meshes) {
      const raw = (mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()).applyMatrix4(mesh.matrixWorld);
      raw.computeBoundingBox();
      const bb = raw.boundingBox!;
      const put = (geo: BufferGeometry, id: PartId): void => {
        const m = new Mesh(geo, mesh.material);
        m.castShadow = mesh.castShadow;
        m.userData = mesh.userData;
        this.geoms.push(geo);
        this.parts[id].add(m);
      };
      if (Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) < 1.1) {
        put(raw, pick((bb.min.x + bb.max.x) / 2, (bb.min.y + bb.max.y) / 2, (bb.min.z + bb.max.z) / 2));
      } else {
        const g = splitAcross(raw, pick);
        const p = g.attributes.position;
        const lists = new Map<PartId, number[]>();
        for (let i = 0; i < p.count; i += 3) {
          const id = pick((p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3, (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3, (p.getZ(i) + p.getZ(i + 1) + p.getZ(i + 2)) / 3);
          let l = lists.get(id);
          if (!l) lists.set(id, (l = []));
          l.push(i, i + 1, i + 2);
        }
        if (lists.size === 1) put(g, [...lists.keys()][0]);
        else {
          for (const [id, idx] of lists) {
            const q = new BufferGeometry();
            for (const name of Object.keys(g.attributes)) {
              const at = g.attributes[name] as BufferAttribute;
              const n = at.itemSize;
              const arr = new Float32Array(idx.length * n);
              for (let i = 0; i < idx.length; i++) for (let k = 0; k < n; k++) arr[i * n + k] = (at.array as Float32Array)[idx[i] * n + k];
              q.setAttribute(name, new BufferAttribute(arr, n));
            }
            put(q, id);
          }
          g.dispose();
        }
      }
      const i = this.geoms.indexOf(mesh.geometry);
      if (i >= 0) this.geoms.splice(i, 1);
      mesh.geometry.dispose();
    }
    src.clear();
  }

  /** Merge a group's own meshes (and plain sub-groups) into one per real material. Moving sub-groups are left alone. */
  private mergeGroup(holder: Group): void {
    const stop = new Set<Object3D>([...this.movers.map((m) => m.g), ...this.nozzleAll, this.nose, this.mainL, this.mainR]);
    const buckets = new Map<string, { mat: Material; shadow: boolean; geos: BufferGeometry[] }>();
    const dead: Mesh[] = [];
    const walk = (o: Object3D, parent: Matrix4): void => {
      for (const child of o.children) {
        if (stop.has(child)) continue;
        child.updateMatrix();
        const m = new Matrix4().multiplyMatrices(parent, child.matrix);
        const mesh = child as Mesh;
        if (!mesh.isMesh) {
          walk(child, m);
          continue;
        }
        const token = mesh.material as MeshStandardMaterial;
        const g = (mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone()).applyMatrix4(m);
        let mat: Material = token;
        if (this.skin.has(token)) {
          mat = this.mats.body;
          const n = g.attributes.position.count;
          const paint = token === this.mats.body;
          const at = new Float32Array(n * 3);
          const col = g.attributes.color as BufferAttribute;
          for (let i = 0; i < n; i++) {
            at[i * 3] = paint ? 1 : 0;
            at[i * 3 + 1] = token.metalness;
            at[i * 3 + 2] = token.roughness;
            if (!paint) col.setXYZ(i, col.getX(i) * token.color.r, col.getY(i) * token.color.g, col.getZ(i) * token.color.b);
          }
          g.setAttribute('aMat', new BufferAttribute(at, 3));
          if (!g.attributes.uv) g.setAttribute('uv', new BufferAttribute(new Float32Array(n * 2), 2));
        }
        const key = [mat.uuid, mat === this.mats.body || mesh.castShadow, Object.keys(g.attributes).sort().join(',')].join('|');
        let b = buckets.get(key);
        if (!b) buckets.set(key, (b = { mat, shadow: mat === this.mats.body || mesh.castShadow, geos: [] }));
        b.geos.push(g);
        dead.push(mesh);
      }
    };
    walk(holder, new Matrix4());
    for (const mesh of dead) {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      const i = this.geoms.indexOf(mesh.geometry);
      if (i >= 0) this.geoms.splice(i, 1);
    }
    for (const b of buckets.values()) {
      const merged = b.geos.length === 1 ? b.geos[0] : mergeGeometries(b.geos, false);
      if (!merged) continue;
      for (const g of b.geos) if (g !== merged) g.dispose();
      const mesh = new Mesh(merged, b.mat);
      mesh.castShadow = b.shadow;
      mesh.receiveShadow = true;
      this.geoms.push(merged);
      holder.add(mesh);
    }
  }

  /** What shows once the airframe is open: bulkheads, frames, stringers and cable runs just inside each break line. */
  private buildGuts(spec: ModelSpec): void {
    const L = spec.length;
    const cut = this.cut;
    const guts = this.mats.guts;
    const bare = this.mats.strut;
    const rnd = mulberry32(this.def.id.length * 131 + this.def.id.charCodeAt(1));
    for (const [z, fore, aft] of [[cut.zNose, 'nose', 'mid'], [cut.zAft, 'mid', 'aft']] as [number, PartId, PartId][]) {
      for (const [id, dir] of [[fore, -1], [aft, 1]] as [PartId, number][]) {
        const zz = z + dir * 0.34;
        const s = secAt(spec, (zz + L / 2) / L);
        const hw = s.hw * 0.93;
        const hh = s.hh * 0.92;
        const disc = loft([{ z: zz - 0.03, hw, hh, cx: 0, cy: s.yc }, { z: zz + 0.03, hw, hh, cx: 0, cy: s.yc }], spec.shapeN ?? 2.5, 20, true, true);
        this.mesh(disc, guts, this.parts[id], false);
        for (let k = 0; k < 11; k++) {
          const a = (k / 11) * Math.PI * 2 + rnd() * 0.3;
          const len = 0.3 + rnd() * 0.42;
          const rod = this.mesh(new BoxGeometry(0.03 + rnd() * 0.05, 0.03 + rnd() * 0.04, len), rnd() < 0.55 ? bare : guts, this.parts[id], false);
          const k2 = 0.35 + rnd() * 0.45;
          rod.position.set(Math.cos(a) * hw * k2, s.yc + Math.sin(a) * hh * k2, zz - dir * len * 0.45);
          rod.rotation.set((rnd() - 0.5) * 0.4, (rnd() - 0.5) * 0.4, rnd());
        }
      }
    }
    const w = spec.wing;
    const z0 = -L / 2 + w.zRoot * L;
    const half = w.span / 2 - cut.xRoot;
    const at = (s: number, t: number, c: number) => new Vector3(s * (cut.xRoot + half * t), w.y + half * t * w.dihedral, z0 + w.sweep * t + lerp(w.rootChord, w.tipChord, t) * c);
    for (const s of [1, -1]) {
      const S = s > 0 ? 'R' : 'L';
      for (const [tc, id, dir] of [[cut.tWing, `wing${S}i`, -1], [cut.tWing, `wing${S}o`, 1], [0.04, `wing${S}i`, 1]] as [number, PartId, number][]) {
        const t = tc + (dir * 0.3) / half;
        const th = lerp(w.thickness, w.thickness * 0.34, t);
        this.mesh(foilPatch((u) => at(s, u, 0.03), (u) => at(s, u, 0.9), t - 0.006, t + 0.006, 0, 0.8, new Vector3(0, 1, 0), () => th * 0.9, new Vector3(), 1, 8), guts, this.parts[id], false);
        for (const c of [0.18, 0.38, 0.6]) {
          const len = 0.35 + rnd() * 0.35;
          const p = at(s, t - (dir * len * 0.5) / half, c);
          const spar = this.mesh(new BoxGeometry(len, th * 0.5, 0.05), rnd() < 0.6 ? bare : guts, this.parts[id], false);
          spar.position.copy(p);
          spar.rotation.y = (rnd() - 0.5) * 0.3;
        }
      }
    }
    // stubs left where the tail surfaces were
    const stub = (x: number, y: number, z: number): void => {
      this.mesh(new BoxGeometry(0.16, 0.1, 0.5), bare, this.parts.aft, false).position.set(x, y, z);
    };
    if (spec.hstab) {
      const t = spec.hstab;
      const xr = t.xRoot ?? secAt(spec, t.zRoot + 0.04).hw * 0.82;
      for (const s of [1, -1]) stub(s * xr, t.y, -L / 2 + t.zRoot * L + t.rootChord * 0.45);
    }
  }

  // ---- small helpers ------------------------------------------------------------------------

  private mesh(g: BufferGeometry, m: Material, parent: Group = this.hull, shadow = true): Mesh {
    if (this.skin.has(m)) shade(g);
    const mesh = new Mesh(g, m);
    mesh.castShadow = shadow;
    mesh.receiveShadow = true;
    this.geoms.push(g);
    parent.add(mesh);
    return mesh;
  }

  /** A pivoting control surface: geometry is stored relative to the pivot so rotating the group hinges it. */
  private surface(pts: Vector3[], pivot: Vector3, axis: Vector3, n: Vector3, thick: (p: Vector3) => number, kind: Kind, side: number, mat: Material, parent: Group = this.hull): Group {
    const g = new Group();
    g.position.copy(pivot);
    this.mesh(polySlab(pts, pivot, n, thick), mat, g);
    parent.add(g);
    this.movers.push({ g, axis: axis.clone().normalize(), kind, side });
    return g;
  }

  /** A pivoting aerofoil surface (aileron, flap, rudder, tailplane): geometry is relative to the pivot. */
  private foilSurface(
    LE: (t: number) => Vector3, TE: (t: number) => Vector3, t0: number, t1: number, s0: number, s1: number, pivot: Vector3, axis: Vector3,
    n: Vector3, thick: (t: number) => number, kind: Kind, side: number, parent: Group,
  ): Group {
    const g = new Group();
    g.position.copy(pivot);
    this.mesh(foilPatch(LE, TE, t0, t1, s0, s1, n, thick, pivot), this.mats.body, g);
    parent.add(g);
    this.movers.push({ g, axis: axis.clone().normalize(), kind, side });
    return g;
  }

  /**
   * A dark gap line along a hinge or a panel joint: a thin box straddling the skin, from a to b, `h` tall (it must be at
   * least as tall as the local thickness so both faces show it).
   */
  private seam(a: Vector3, b: Vector3, h: number, parent: Group, w = 0.028): void {
    const len = a.distanceTo(b);
    if (len < 0.05) return;
    const g = new BoxGeometry(w, h, len);
    const m = new Matrix4().lookAt(a, b, new Vector3(0, 1, 0));
    const q = new Mesh(g);
    q.position.copy(a).lerp(b, 0.5);
    q.quaternion.setFromRotationMatrix(m);
    q.updateMatrix();
    g.applyMatrix4(q.matrix);
    this.mesh(g, this.mats.dark, parent, false);
  }

  private ringsOf(L: number, secs: FullSection[], cx = 0): Ring[] {
    return secs.map((s) => ({ z: -L / 2 + s[0] * L, hw: s[1], hh: s[2], hb: s[4], cx, cy: s[3], n: s[5], nb: s[6], ys: s[7] }));
  }

  // ---- fuselage -------------------------------------------------------------------------------

  private buildFuselage(spec: ModelSpec): void {
    const L = spec.length;
    const n = spec.shapeN ?? 2.5;
    const secs = refineSections(fullSections(spec.sections, n), 6);
    this.mesh(loft(this.ringsOf(L, secs), n, 48, false, false, 0.62), this.mats.body);
    this.fuselageDetail(spec, secs, n);
  }

  /** Extra lofted bodies from the spec: engine nacelles, tail booms, bumps and fairings. */
  private buildPods(spec: ModelSpec): void {
    const L = spec.length;
    const dn = spec.shapeN ?? 2.5;
    for (const p of spec.pods ?? ([] as PodSpec[])) {
      const secs = refineSections(fullSections(p.rings, p.n ?? dn), 3);
      const mat = p.mat === 'dark' ? this.mats.dark : p.mat === 'intake' ? this.mats.intake : p.mat === 'glass' ? this.mats.glass : this.mats.body;
      for (const sx of p.mirror ? [1, -1] : [1]) {
        const g = loft(this.ringsOf(L, secs, sx * p.x), p.n ?? dn, p.segments ?? 24, p.mouth ?? false, p.capBack ?? false, 0.62);
        this.mesh(g, mat);
      }
    }
  }

  // ---- small fitted parts ---------------------------------------------------------------------

  private buildDetails(spec: ModelSpec): void {
    const L = spec.length;
    const pick = (m?: DetailSpec['mat']): Material =>
      m === 'dark' ? this.mats.dark : m === 'strut' ? this.mats.strut : m === 'glass' ? this.mats.glass : m === 'accent' ? this.mats.accent : m === 'intake' ? this.mats.intake : this.mats.body;
    const probe = new SkinProbe(this.hull, this.mats.body);
    const at = new Vector3();
    const nrm = new Vector3();
    for (const d of spec.details ?? []) {
      for (const sx of d.mirror ? [1, -1] : [1]) {
        let g: BufferGeometry;
        const [a, b, c] = d.s;
        switch (d.k) {
          case 'blister': g = new SphereGeometry(1, 14, 10).scale(a, b, c); break;
          case 'box': g = new BoxGeometry(a, b, c); break;
          case 'cyl': g = new CylinderGeometry(a, a, b, 14).rotateX(Math.PI / 2); break;
          case 'cone': g = new CylinderGeometry(b, a, c, 16).rotateX(Math.PI / 2); break;
          case 'blade': {
            // an antenna blade: tall, thin, swept back
            g = new BoxGeometry(c, a, b);
            const p = g.attributes.position;
            for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + (p.getY(i) + a / 2) * 0.35);
            g.computeVertexNormals();
            break;
          }
          case 'vent': {
            // a louvred grille: c slats across a plate
            const parts: BufferGeometry[] = [];
            const slats = Math.max(2, Math.round(c));
            for (let i = 0; i < slats; i++) {
              const sl = new BoxGeometry(a, 0.02, (b / slats) * 0.55);
              sl.translate(0, 0, -b / 2 + (b / slats) * (i + 0.5));
              parts.push(sl);
            }
            g = mergeGeometries(parts, false)!;
            for (const p of parts) p.dispose();
            break;
          }
        }
        // everything but the free-standing shapes is seated on the skin: thinnest side along the surface normal, half sunk in
        const want = new Vector3(sx * d.p[0], d.p[1], -L / 2 + d.p[2]);
        if (d.k !== 'cyl' && d.k !== 'cone' && probe.nearest(want, 0.9, at, nrm)) {
          const aft = new Vector3(0, 0, 1).addScaledVector(nrm, -nrm.z).normalize();
          let sink = 0;
          if (d.k === 'box') {
            // lay the plate down: its thinnest axis becomes local y
            const thin = Math.min(a, b);
            const wide = Math.max(a, b);
            g.dispose();
            const t = Math.min(thin, 0.06);
            g = new BoxGeometry(wide, t, c);
            sink = t * 0.32;
          } else if (d.k === 'blade') sink = -a * 0.42;
          else if (d.k === 'vent') sink = -0.004;
          const basis = new Matrix4().makeBasis(new Vector3().crossVectors(nrm, aft), nrm, aft);
          g.applyMatrix4(basis);
          this.mesh(g, pick(d.mat)).position.copy(at).addScaledVector(nrm, -sink);
          continue;
        }
        if (d.r) {
          // the mirror image of a rotation about the centre plane flips the y and z angles
          g.applyMatrix4(new Matrix4().makeRotationFromEuler(new Euler(d.r[0], sx * d.r[1], sx * d.r[2])));
        }
        this.mesh(g, pick(d.mat)).position.set(sx * d.p[0], d.p[1], -L / 2 + d.p[2]);
      }
    }
  }

  // ---- national markings ----------------------------------------------------------------------

  /** A flat marking made of coloured polygons (vertex colours), laid on a surface facing `n` (one of +-x, +-y). */
  private decal(p: Vector3, n: 'x+' | 'x-' | 'y+' | 'y-', r: number, mark: { ring: [number, number][]; star?: [number, number]; bars?: boolean }, parent: Group = this.hull): void {
    const parts: BufferGeometry[] = [];
    const paint = (geo: BufferGeometry, hex: number, lift: number): void => {
      const c = new Color(hex);
      geo.translate(0, 0, lift);
      const cnt = geo.attributes.position.count;
      const col = new Float32Array(cnt * 3);
      for (let i = 0; i < cnt; i++) col.set([c.r, c.g, c.b], i * 3);
      geo.setAttribute('color', new BufferAttribute(col, 3));
      geo.deleteAttribute('uv');
      parts.push(geo.index ? geo.toNonIndexed() : geo);
    };
    let lift = 0;
    for (const [frac, hex] of mark.ring) {
      const d = new Shape();
      d.absarc(0, 0, r * frac, 0, Math.PI * 2, false);
      paint(new ShapeGeometry(d, 24), hex, (lift += 0.0015));
    }
    if (mark.star) {
      const [frac, hex] = mark.star;
      const st = new Shape();
      for (let i = 0; i < 10; i++) {
        const a = Math.PI / 2 + (i * Math.PI) / 5;
        const rr = r * frac * (i % 2 === 0 ? 1 : 0.4);
        if (i === 0) st.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
        else st.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      st.closePath();
      paint(new ShapeGeometry(st), hex, (lift += 0.0015));
    }
    if (mark.bars) {
      for (const sx of [-1, 1]) {
        const bar = new Shape();
        bar.moveTo(sx * r * 1.0, -r * 0.2);
        bar.lineTo(sx * r * 1.75, -r * 0.2);
        bar.lineTo(sx * r * 1.75, r * 0.2);
        bar.lineTo(sx * r * 1.0, r * 0.2);
        bar.closePath();
        paint(new ShapeGeometry(bar), 0xe8e8ea, (lift += 0.0015));
      }
    }
    const geo = mergeGeometries(parts, false);
    for (const q of parts) q.dispose();
    if (!geo) return;
    // ShapeGeometry faces +z: turn it to face the surface normal
    if (n === 'x+') geo.rotateY(Math.PI / 2);
    else if (n === 'x-') geo.rotateY(-Math.PI / 2);
    else if (n === 'y+') geo.rotateX(-Math.PI / 2);
    else geo.rotateX(Math.PI / 2);
    geo.computeVertexNormals();
    const m = new Mesh(geo, this.mats.decal);
    m.position.copy(p);
    m.receiveShadow = true;
    this.geoms.push(geo);
    parent.add(m);
  }

  private markFor(): { ring: [number, number][]; star?: [number, number]; bars?: boolean } {
    const id = this.def.id;
    if (id === 'rafale') return { ring: [[1, 0xc4262e], [0.68, 0xeceeee], [0.36, 0x1c3a8a]] };
    if (id === 'typhoon') return { ring: [[1, 0x1c3a8a], [0.68, 0xeceeee], [0.36, 0xc4262e]] };
    if (this.def.faction === 'west') return { ring: [[1, 0x1c3a78]], star: [0.8, 0xeef0f2], bars: true };
    if (this.def.faction === 'russia') return { ring: [[0.95, 0x1d3f8a]], star: [0.92, 0xc8202a] };
    return { ring: [[1, 0x1d3f8a], [0.84, 0xeceeee]], star: [0.7, 0xc8202a] };
  }

  private buildMarkings(spec: ModelSpec): void {
    if (!this.marks) return;
    const L = spec.length;
    const w = spec.wing;
    const mark = this.markFor();
    const xr = w.xRoot ?? secAt(spec, w.zRoot + 0.08).hw * 0.8;
    const half = w.span / 2 - xr;
    const r = clamp(w.span * 0.034, 0.26, 0.5);
    // wings: top and bottom, outboard of mid span
    const t = 0.55;
    const x = xr + half * t;
    const zc = -L / 2 + w.zRoot * L + w.sweep * t + lerp(w.rootChord, w.tipChord, t) * 0.5;
    const yw = w.y + (x - xr) * w.dihedral;
    const th = lerp(w.thickness, w.thickness * 0.34, t) * 0.5;
    const side = (this.def.faction === 'west' && this.def.id !== 'rafale' && this.def.id !== 'typhoon') ? 0.82 : 1;
    for (const sx of [1, -1]) {
      const pg = sx > 0 ? this.wings.R : this.wings.L;
      this.decal(new Vector3(sx * x, yw + th * 0.9 + 0.004, zc), 'y+', r * side, { ...mark, bars: false }, pg);
      this.decal(new Vector3(sx * x, yw - th * 0.9 - 0.004, zc), 'y-', r * side, { ...mark, bars: false }, pg);
    }
    // fuselage sides where nothing stands in the way (single nacelle bodies)
    if (!(spec.pods && spec.pods.length) || spec.engines === 1) {
      const f = clamp(w.zRoot + w.rootChord / L * 0.55 + 0.03, 0.45, 0.7);
      const sec = secAt(spec, f);
      const rr = clamp(sec.hh * 0.42, 0.22, 0.4);
      for (const sx of [1, -1]) this.decal(new Vector3(sx * (sec.hw * 1.0 + 0.002), sec.ys - 0.02, -L / 2 + f * L), sx > 0 ? 'x+' : 'x-', rr, mark);
    }
  }

  // ---- wings, lerx, flaps, ailerons ----------------------------------------------------------

  private buildWings(spec: ModelSpec): void {
    const L = spec.length;
    const w = spec.wing;
    const z0 = -L / 2 + w.zRoot * L;
    const xr = w.xRoot ?? secAt(spec, w.zRoot + 0.08).hw * 0.8;
    const half = w.span / 2 - xr;
    const fs = w.flapSpan ?? 0.42;
    const hingeC = 0.27;
    const up = new Vector3(0, 1, 0);
    // half width of the central body or of the nacelle or intake beside it, whichever is there
    const bodyHalf = (z: number): number => secAt(spec, (z + L / 2) / L).hw;

    for (const s of [1, -1]) {
      const P = (x: number, z: number, y = w.y + (x - xr) * w.dihedral) => new Vector3(s * x, y, z);
      const rootLE = P(xr, z0);
      const rootTE = P(xr, z0 + w.rootChord);
      const tipLE = P(xr + half, z0 + w.sweep);
      const tipTE = P(xr + half, z0 + w.sweep + w.tipChord);
      const LE = (t: number) => rootLE.clone().lerp(tipLE, t);
      const TE = (t: number) => rootTE.clone().lerp(tipTE, t);
      const hinge = (t: number) => TE(t).lerp(LE(t), hingeC);
      const thickT = (t: number) => lerp(w.thickness, w.thickness * 0.34, t);
      const origin = new Vector3();
      const S = s > 0 ? 'R' : 'L';
      const pg = this.wings[S];
      const sH = 1 - hingeC; // chord fraction of the hinge line

      // the fixed wing is an aerofoil from the leading edge to the hinge line; flap and aileron are the rear of the same section
      this.mesh(foilPatch(LE, TE, 0, 1, 0, sH, up, thickT, origin, 14, 12), this.mats.body, pg);
      const axis = hinge(1).sub(hinge(0));
      this.foilSurface(LE, TE, 0, fs, sH, 1, hinge(fs * 0.5), axis, up, thickT, 'flap', s, this.parts[`flap${S}`]);
      this.foilSurface(LE, TE, fs, 1, sH, 1, hinge((fs + 1) / 2), axis, up, thickT, 'ail', s, this.parts[`ail${S}`]);

      // panel gaps: the hinge line (flap | aileron), the flap-aileron break, a leading-edge flap line and the fence line
      const sp = (t: number, c: number) => LE(t).lerp(TE(t), c);
      this.seam(sp(0.03, sH), sp(1, sH), w.thickness * 0.5, pg);
      this.seam(sp(fs, sH), sp(fs, 1), w.thickness * 0.18, pg);
      this.seam(sp(0.06, 0.1), sp(0.94, 0.1), w.thickness * 0.34, pg, 0.022);
      this.seam(sp(0.45, 0.1), sp(0.45, sH), w.thickness * 0.3, pg, 0.02);

      if (w.lerx) {
        // a leading-edge root extension: a thin triangular strake that runs from well ahead of the wing, along the fuselage
        // side, out to the wing's leading edge
        const B = LE(w.lerx.reach);
        const xB = Math.abs(B.x);
        const zA = z0 - w.lerx.length;
        const tk = w.thickness * (w.lerx.thick ?? 0.5);
        // the inner edge stays buried in the body whatever its width there; the outer edge sweeps out in a soft S to the wing
        const xIn = (z: number): number => Math.min(xr, bodyHalf(z) * 0.86);
        const xA = xIn(zA);
        const rings: Ring[] = [];
        const NR = 18;
        for (let i = 0; i <= NR; i++) {
          const t = i / NR;
          const z = lerp(zA, B.z + w.rootChord * 0.12, t);
          const u = clamp((z - zA) / (B.z - zA), 0, 1);
          const outer = lerp(xA + 0.02, xB, 0.55 * Math.pow(u, 1.7) + 0.45 * u);
          const inner = Math.min(xIn(z) * 0.9, outer - 0.03);
          const y = lerp(w.y + 0.02, B.y, u);
          rings.push({ z, hw: (outer - inner) / 2, hh: Math.max(0.012, tk * 0.5 * Math.min(1, 0.25 + u) * (u >= 1 ? 0.8 : 1)), cx: (s * (outer + inner)) / 2, cy: y, n: 1.5 });
        }
        const strake = loft(rings, 1.5, 20, true, true, 0.7);
        this.mesh(strake, this.mats.body, pg);
      }
      if (w.pods) {
        const pod = this.mesh(new CylinderGeometry(0.17, 0.17, 2.6, 14).rotateX(Math.PI / 2), this.mats.dark, pg);
        pod.position.copy(tipLE).add(new Vector3(0, 0, w.tipChord * 0.45));
        const nose = this.mesh(new SphereGeometry(0.17, 12, 8), this.mats.dark, pg);
        nose.position.copy(pod.position).add(new Vector3(0, 0, -1.3));
        const tailc = this.mesh(new ConeGeometry(0.17, 0.5, 12).rotateX(-Math.PI / 2), this.mats.dark, pg);
        tailc.position.copy(pod.position).add(new Vector3(0, 0, 1.55));
      } else {
        // team-colour band on the outer wing: a skin over the same aerofoil
        this.mesh(foilPatch(LE, TE, 1 - Math.min(0.7, half * 0.22) / half, 1, 0.06, 0.94, up, (t) => thickT(t) * 1.04 + 0.012, origin, 2, 10), this.mats.accent, pg);
        if (w.tipRail) {
          // launch rail on the wing tip for a short-range missile: rail, end stops and a rear fairing
          const rl = Math.min(2.4, w.tipChord * 1.6 + 0.8);
          const rail = this.mesh(new BoxGeometry(0.1, 0.14, rl), this.mats.dark, pg);
          rail.position.copy(tipLE).add(new Vector3(s * 0.08, 0, w.tipChord * 0.5 + 0.1));
          const fwd = this.mesh(new SphereGeometry(0.075, 10, 8).scale(1, 1, 2.2), this.mats.strut, pg);
          fwd.position.copy(rail.position).add(new Vector3(0, 0, -rl / 2));
        }
      }
      this.wingtips.push(tipTE.clone().add(new Vector3(0, 0, -w.tipChord * 0.2)));

      // flap-track fairings and a navigation light on the tip
      const chord = (t: number) => lerp(w.rootChord, w.tipChord, t);
      for (const t of [0.14, 0.34, 0.62, 0.84]) {
        const fairing = this.mesh(new SphereGeometry(1, 10, 8), this.mats.dark, pg);
        fairing.scale.set(0.07, 0.06 * (1 - t * 0.5), chord(t) * 0.16 + 0.2);
        fairing.position.copy(TE(t)).add(new Vector3(0, -0.07, chord(t) * 0.02));
      }
      this.light(tipLE.clone().add(new Vector3(s * 0.03, 0.0, w.tipChord * 0.3)), s > 0 ? [0.2, 2.6, 0.5] : [2.8, 0.2, 0.2], pg);
    }
  }

  /** Navigation / anti-collision lights: tiny, unlit and bright, merged into one mesh per holder with vertex colours. */
  private light(p: Vector3, _rgb: [number, number, number], parent: Group, r = 0.065): void {
    // (team-coloured: it merges into the accent mesh, so a light costs no extra draw call)
    this.mesh(new SphereGeometry(r, 8, 6), this.mats.accent, parent, false).position.copy(p);
  }

  /** Radome, pitot, dorsal spine, wing-root fillets, chines, sensor balls, probe, hook: everything that is not the skin itself. */
  private fuselageDetail(spec: ModelSpec, secs: FullSection[], n: number): void {
    const L = spec.length;
    const ft = spec.features ?? {};
    const ring = (s: FullSection, k: number): Ring => ({ z: -L / 2 + s[0] * L, hw: s[1] * k, hh: s[2] * k, hb: s[4] * k, cx: 0, cy: s[3], n: s[5], nb: s[6], ys: s[7] * k });
    // dark radome over the nose
    const rEnd = ft.radome ?? 0.07;
    const nose = secs.filter((s) => s[0] <= rEnd);
    if (nose.length >= 3) {
      const cone = loft(nose.map((s) => ring(s, 1.006)), n, 48);
      shade(cone, ft.radomeTint ?? 0.75);
      this.mesh(cone, this.mats.body);
      const joint = nose[nose.length - 1];
      this.mesh(loft([ring(joint, 1.004), { ...ring(joint, 1.004), z: -L / 2 + joint[0] * L + 0.03 }], n, 48), this.mats.dark);
    }
    // pitot boom
    const tip = secs[0];
    const pitot = this.mesh(new CylinderGeometry(0.014, 0.026, L * 0.05, 6).rotateX(Math.PI / 2), this.mats.strut);
    pitot.position.set(0, tip[3], -L / 2 - L * 0.018);
    // dorsal spine from behind the canopy toward the fin
    const glass = (spec.canopyLen ?? 2.2) / L;
    const sp = ft.spine;
    const f0 = sp ? sp[0] : spec.canopyZ + glass * 0.85;
    const f1 = sp ? sp[1] : Math.min(0.8, f0 + 0.3);
    const sw = sp ? sp[2] : 0.45;
    const sh = sp ? sp[3] : 0.17;
    const spine: Ring[] = [];
    for (let i = 0; i <= 10; i++) {
      const t = i / 10;
      const f = f0 + (f1 - f0) * t;
      const sec = secAt(spec, f);
      const k = Math.pow(Math.sin(Math.PI * Math.min(1, t * 0.92 + 0.04)), 0.7);
      const hw = Math.min(sec.hw * 0.5, sw) * k + 0.01;
      const hh = sh * k + 0.01;
      spine.push({ z: -L / 2 + f * L, hw, hh, cx: 0, cy: sec.top - 0.04 + hh * 0.5 });
    }
    this.mesh(loft(spine, 2.4, 16), this.mats.body);
    // wing-root fillets: a smooth fairing where each wing meets the body
    {
      const w = spec.wing;
      const z0 = -L / 2 + w.zRoot * L;
      const xr = w.xRoot ?? secAt(spec, w.zRoot + 0.08).hw * 0.8;
      for (const s of [1, -1]) {
        const rings: Ring[] = [];
        for (let i = 0; i <= 7; i++) {
          const t = i / 7;
          const k = Math.pow(Math.sin(Math.PI * (0.06 + t * 0.88)), 0.8);
          const z = z0 - 0.4 + (w.rootChord * 0.95 + 0.4) * t;
          const sec = secAt(spec, (z + L / 2) / L);
          rings.push({ z, hw: 0.34 * k + 0.02, hh: 0.2 * k + 0.02, cx: s * Math.min(xr * 1.04, sec.hw * 0.95), cy: w.y + 0.03 });
        }
        this.mesh(loft(rings, 2.2, 12), this.mats.body);
      }
    }
    // forebody chines: a thin sharp-edged shelf along each side of the nose
    if (ft.chines) {
      const c0 = 0.05;
      const c1 = Math.min(0.36, spec.wing.zRoot);
      const mid = secAt(spec, (c0 + c1) / 2);
      for (const s of [1, -1]) {
        const xin = mid.hw * 0.7;
        const ext = 0.42 + mid.hw * 0.28;
        const zA = -L / 2 + c0 * L;
        const zB = -L / 2 + c1 * L;
        const y = mid.yc - mid.hh * 0.15;
        const LEf = (t: number) => new Vector3(s * (xin + t * ext), y, zA + t * (zB - zA) * 0.62);
        const TEf = (t: number) => new Vector3(s * (xin + t * ext), y, zB);
        this.mesh(foilPatch(LEf, TEf, 0, 1, 0, 1, new Vector3(0, 1, 0), (t) => 0.1 - t * 0.07, new Vector3(), 4, 10), this.mats.body);
      }
    }
    // infra-red search and track ball ahead of the windscreen
    if (ft.irst) {
      const fz = spec.canopyZ - 0.03;
      const sec = secAt(spec, fz);
      const ball = this.mesh(new SphereGeometry(0.19, 14, 10), this.mats.glass);
      ball.position.set(0, sec.top + 0.04, -L / 2 + fz * L);
      const mount = this.mesh(new CylinderGeometry(0.2, 0.24, 0.1, 14), this.mats.dark);
      mount.position.set(0, sec.top - 0.02, -L / 2 + fz * L);
    }
    // refuelling probe
    if (ft.probe) {
      const s = ft.probe === 'R' ? 1 : -1;
      const fz = Math.max(0.12, spec.canopyZ - 0.04);
      const sec = secAt(spec, fz);
      const probe = this.mesh(new CylinderGeometry(0.035, 0.035, 1.5, 8).rotateX(Math.PI / 2), this.mats.strut);
      probe.position.set(s * sec.hw * 0.55, sec.top + 0.12, -L / 2 + fz * L - 0.75);
      probe.rotation.x = 0.12;
      const strut = this.mesh(new BoxGeometry(0.05, 0.28, 0.05), this.mats.strut);
      strut.position.set(s * sec.hw * 0.55, sec.top + 0.02, -L / 2 + fz * L - 0.1);
      const drogue = this.mesh(new SphereGeometry(0.06, 8, 6), this.mats.dark);
      drogue.position.set(s * sec.hw * 0.55, sec.top + 0.12, -L / 2 + fz * L - 1.5);
    }
    // cannon muzzle
    if (ft.gun) {
      const [gx, gy, gz] = ft.gun;
      const muzzle = this.mesh(new CylinderGeometry(0.075, 0.09, 0.5, 10).rotateX(Math.PI / 2), this.mats.dark);
      muzzle.position.set(gx, gy, -L / 2 + gz * L);
    }
    // weapons bay: a dark well under two hinged doors that swing down when an internal weapon is released
    if (ft.bay) {
      const [b0, b1, bw] = ft.bay;
      const sec = secAt(spec, (b0 + b1) / 2);
      const z0 = -L / 2 + b0 * L;
      const len = (b1 - b0) * L;
      const y = Math.min(secAt(spec, b0).bot, sec.bot, secAt(spec, b1).bot) - 0.012;
      this.mesh(new BoxGeometry(bw * 1.96, 0.02, len * 0.98), this.mats.intake, this.parts.mid).position.set(0, y, z0 + len / 2);
      for (const s of [1, -1]) {
        const pts = [new Vector3(s * bw, y, z0), new Vector3(s * 0.02, y, z0 + 0.12), new Vector3(s * 0.02, y, z0 + len - 0.12), new Vector3(s * bw, y, z0 + len)];
        this.surface(pts.map((p) => p.setY(y - 0.03)), new Vector3(s * bw, y - 0.03, z0), new Vector3(0, 0, 1), new Vector3(0, 1, 0), () => 0.03, 'bay', s, this.mats.body, this.parts.mid);
      }
      for (const zz of [z0, z0 + len]) this.mesh(new BoxGeometry(bw * 2, 0.05, 0.05), this.mats.dark, this.parts.mid).position.set(0, y - 0.02, zz);
    }
    // arrestor hook stub under the tail
    const tail = secAt(spec, 0.97);
    const hook = this.mesh(new BoxGeometry(0.07, 0.07, 1.5), this.mats.dark);
    hook.position.set(0, tail.bot + 0.15, -L / 2 + (ft.hook ?? 0.9) * L);
    hook.rotation.x = 0.16;
  }

  // ---- tailplanes, canards, fins -------------------------------------------------------------

  private buildTail(spec: ModelSpec): void {
    const L = spec.length;
    const up = new Vector3(0, 1, 0);

    const allMoving = (t: { zRoot: number; rootChord: number; tipChord: number; span: number; sweep: number; y: number; dihedral?: number; xRoot?: number; thickness?: number }, kind: 'stab' | 'canard', pivotFrac: number, thickR: number, holder: 'stab' | 'can') => {
      const z0 = -L / 2 + t.zRoot * L;
      const xr = t.xRoot ?? secAt(spec, t.zRoot + 0.04).hw * 0.82;
      const half = t.span / 2 - xr;
      const dih = t.dihedral ?? 0;
      const thk = t.thickness ?? thickR;
      for (const s of [1, -1]) {
        const parent = this.parts[`${holder}${s > 0 ? 'R' : 'L'}` as PartId];
        const P = (x: number, z: number) => new Vector3(s * x, t.y + (x - xr) * dih, z);
        const rootLE = P(xr, z0);
        const rootTE = P(xr, z0 + t.rootChord);
        const tipLE = P(xr + half, z0 + t.sweep);
        const tipTE = P(xr + half, z0 + t.sweep + t.tipChord);
        const pr = rootLE.clone().lerp(rootTE, pivotFrac);
        const pt = tipLE.clone().lerp(tipTE, pivotFrac);
        const axis = pt.clone().sub(pr);
        const LEf = (u: number) => rootLE.clone().lerp(tipLE, u);
        const TEf = (u: number) => rootTE.clone().lerp(tipTE, u);
        this.foilSurface(LEf, TEf, 0, 1, 0, 1, pr, axis, up, (u) => lerp(thk, thk * 0.4, u), kind, s, parent);
        // a pivot boss where the surface meets the fuselage / boom
        const boss = this.mesh(new CylinderGeometry(thk * 0.55 + 0.04, thk * 0.55 + 0.04, 0.22, 12).rotateZ(Math.PI / 2), this.mats.dark, parent);
        boss.position.set(s * (xr - 0.02), pr.y, pr.z);
      }
    };
    if (spec.hstab) allMoving(spec.hstab, 'stab', 0.45, 0.2, 'stab');
    if (spec.canard) allMoving({ ...spec.canard, dihedral: 0 }, 'canard', 0.4, 0.16, 'can');

    const main = spec.fins.find((f) => f.height > 0);
    for (const f of spec.fins) this.buildFin(spec, f, f === main);

    if (spec.airbrake) {
      const [bz, bl, bw] = spec.airbrakeAt ?? [0.6 * L, 2.2, 0.7];
      const z = -L / 2 + bz;
      const probe = new SkinProbe(this.hull, this.mats.body);
      const base = secAt(spec, (bz + bl * 0.5) / L).top;
      const pivot = new Vector3(0, probe.top(0, z, base), z);
      // a panel of the back itself, cut out along a dark gap: it follows the skin it closes against
      const sheet = (grow: number, lift: number, rim = false): BufferGeometry => {
        const nx = 12;
        const nz = 8;
        const pos: number[] = [];
        const uv: number[] = [];
        const idx: number[] = [];
        for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
          // the rim follows the very same sample lines as the panel, only its outermost ones step out by `grow`
          const v = j / nz;
          const u = (i / nx) * 2 - 1;
          const x = bw * (1 - 0.14 * v) * u + (rim && Math.abs(u) === 1 ? u * grow : 0);
          const zz = z + bl * v + (rim ? (j === 0 ? -grow : j === nz ? grow : 0) : 0);
          pos.push(x, probe.top(x, zz, base) + lift - pivot.y, zz - z);
          uv.push(x / SKIN_TILE, zz / SKIN_TILE);
        }
        for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
          if (rim && i > 0 && i < nx - 1 && j > 0 && j < nz - 1) continue;
          const q = j * (nx + 1) + i;
          idx.push(q, q + nx + 1, q + 1, q + 1, q + nx + 1, q + nx + 2);
        }
        const g = new BufferGeometry();
        g.setAttribute('position', new Float32BufferAttribute(pos, 3));
        g.setAttribute('uv', new Float32BufferAttribute(uv, 2));
        g.setIndex(idx);
        const flat = g.toNonIndexed();
        g.dispose();
        flat.computeVertexNormals();
        return flat;
      };
      const home = this.parts[z + bl / 2 < this.cut.zAft ? 'mid' : 'aft'];
      this.mesh(sheet(0.022, 0.01, true), this.mats.dark).position.copy(pivot);
      // the open bay under the panel is only drawn while the brake is out
      const well = new Group();
      well.position.copy(pivot);
      this.mesh(sheet(0, 0.012), this.mats.dark, well);
      home.add(well);
      this.movers.push({ g: well, axis: new Vector3(1, 0, 0), kind: 'well', side: 1 });
      const g = new Group();
      g.position.copy(pivot);
      this.mesh(sheet(0, 0.022), this.mats.body, g);
      const ram = this.mesh(new CylinderGeometry(0.05, 0.05, bl * 0.5, 8), this.mats.strut, g);
      ram.position.set(0, -bl * 0.24, bl * 0.42);
      ram.rotation.x = 0.5;
      home.add(g);
      this.movers.push({ g, axis: new Vector3(1, 0, 0), kind: 'brake', side: 1 });
    }
  }

  private buildFin(spec: ModelSpec, f: FinSpec, own: boolean): void {
    const L = spec.length;
    const ventral = f.height < 0;
    const z0 = -L / 2 + f.zRoot * L;
    const sec = secAt(spec, f.zRoot + 0.05);
    const xFin = f.x;
    const yb = f.y ?? (ventral ? sec.bot + 0.12 : sec.top - 0.14);
    const h = f.height;
    const sides = f.x === 0 ? [0] : [1, -1];
    const xAxis = new Vector3(1, 0, 0);
    const hingeC = 0.3;
    const s0 = 0.12; // rudder starts a little above the root

    for (const s of sides) {
      const grp = new Group();
      grp.position.x = s * xFin;
      grp.rotation.z = -f.cant * s * (ventral ? -1 : 1);
      // the main fins break off by themselves; ventral strakes and extra fins stay with the tail section
      this.parts[!own ? 'aft' : s === 0 ? 'fin' : s > 0 ? 'finR' : 'finL'].add(grp);
      const rootLE = new Vector3(0, yb, z0);
      const rootTE = new Vector3(0, yb, z0 + f.rootChord);
      const tipLE = new Vector3(0, yb + h, z0 + f.sweep);
      const tipTE = new Vector3(0, yb + h, z0 + f.sweep + f.tipChord);
      const LE = (t: number) => rootLE.clone().lerp(tipLE, t);
      const TE = (t: number) => rootTE.clone().lerp(tipTE, t);
      const hinge = (t: number) => TE(t).lerp(LE(t), hingeC);
      const tk = f.thickness ?? Math.max(0.12, f.rootChord * 0.055);
      const thickT = (t: number) => lerp(tk, tk * 0.42, t);
      const hasRudder = (f.rudder ?? true) && !ventral;
      const origin = new Vector3();
      const sH = 1 - hingeC;
      if (hasRudder) {
        this.mesh(foilPatch(LE, TE, 0, 1, 0, sH, xAxis, thickT, origin, 5, 12), this.mats.body, grp);
        this.mesh(foilPatch(LE, TE, 0, s0, sH, 1, xAxis, thickT, origin, 1, 6), this.mats.body, grp);
        const g = new Group();
        g.position.copy(hinge(s0));
        this.mesh(foilPatch(LE, TE, s0, 1, sH, 1, xAxis, thickT, hinge(s0), 4, 6), this.mats.body, g);
        grp.add(g);
        this.movers.push({ g, axis: hinge(1).sub(hinge(s0)).normalize(), kind: 'rudder', side: 1 });
        // the rudder hinge gap and a tip antenna fairing
        const sp = (t: number, c: number) => LE(t).lerp(TE(t), c);
        this.seam(sp(s0, sH), sp(1, sH), tk * 0.7, grp);
        this.seam(sp(s0, sH), sp(s0, 1), tk * 0.35, grp, 0.02);
        // team stripe near the top
        this.mesh(foilPatch(LE, TE, 0.8, 1, 0.05, 0.95, xAxis, (t) => thickT(t) * 1.04 + 0.014, origin, 2, 8), this.mats.accent, grp);
        // national marking on both faces of the fin
        {
          const tt = 0.38;
          const pc = LE(tt).lerp(TE(tt), 0.42);
          const rr = clamp(Math.min(h * 0.17, f.rootChord * 0.11), 0.18, 0.42);
          const hf = thickT(tt) * 0.5 * 0.97;
          this.decal(new Vector3(hf + 0.004, pc.y, pc.z), 'x+', rr, this.markFor(), grp);
          this.decal(new Vector3(-hf - 0.004, pc.y, pc.z), 'x-', rr, this.markFor(), grp);
        }
      } else {
        this.mesh(foilPatch(LE, TE, 0, 1, 0, 1, xAxis, thickT, origin, 4, 10), this.mats.body, grp);
      }
      if (!ventral) {
        // tip antenna cap, a white tail light and a small RWR blade on the leading edge
        this.mesh(foilPatch(LE, TE, 0.955, 1.006, 0.01, 0.985, xAxis, (t) => thickT(t) * 1.1 + 0.02, origin, 1, 10), this.mats.dark, grp);
        this.light(new Vector3(0, yb + h * 0.82, z0 + f.sweep * 0.82 + f.tipChord + 0.05), [2.4, 2.4, 2.4], grp, 0.05);
        const rwr = this.mesh(new SphereGeometry(1, 8, 6), this.mats.dark, grp);
        rwr.scale.set(tk * 0.5, 0.09, 0.16);
        rwr.position.copy(LE(0.62)).add(new Vector3(0, 0, 0.1));
      }
    }
  }

  // ---- intakes, canopy -----------------------------------------------------------------------

  private buildIntakesAndCanopy(spec: ModelSpec): void {
    const L = spec.length;
    const intake = (it: IntakeSpec, s: number) => {
      const z0 = -L / 2 + it.zFrac * L;
      const n = it.n ?? 3.6;
      const toe = it.toe ?? 0;
      const drop = it.drop ?? 0;
      const rk = it.rake ?? 0;
      const rings: Ring[] = [];
      for (const t of [0, 0.03, 0.2, 0.42, 0.7, 1]) {
        rings.push({
          z: z0 + t * it.len, hw: it.w * 0.5 * lerp(1, 0.84, t), hh: it.h * 0.5 * lerp(1, 0.9, t), cx: s * (it.x - toe * t), cy: it.y - drop * t, n, rk,
        });
      }
      this.mesh(loft(rings, n, 24, true), this.mats.intake);
      // body skin covers everything but the lip, so only the dark front disc shows
      const shell = loft(rings.slice(1).map((r) => ({ ...r, hw: r.hw * 1.012, hh: r.hh * 1.012 })), n, 24);
      this.mesh(shell, this.mats.body);
      // rolled lip: a thick collar of skin around the mouth, with a rounded front edge
      const lip = loft([
        { z: z0 - 0.02, hw: it.w * 0.5 * 1.02, hh: it.h * 0.5 * 1.02, cx: s * it.x, cy: it.y, n, rk },
        { z: z0 + 0.03, hw: it.w * 0.5 * 1.07, hh: it.h * 0.5 * 1.07, cx: s * it.x, cy: it.y, n, rk },
        { z: z0 + 0.16, hw: it.w * 0.5 * 1.05, hh: it.h * 0.5 * 1.05, cx: s * (it.x - toe * 0.04), cy: it.y - drop * 0.04, n, rk },
      ], n, 24);
      this.mesh(lip, this.mats.body);
      // the compressor face at the end of the duct: a hub, a ring of blades and a dark outer casing
      {
        const fz = z0 + it.len * 0.62;
        const rr = rings[4];
        const fr = Math.min(rr.hw, rr.hh) * 0.72;
        const blades: BufferGeometry[] = [];
        for (let k = 0; k < 14; k++) {
          const a = (k / 14) * Math.PI * 2;
          const bg = new BoxGeometry(0.03, fr * 0.78, 0.015);
          bg.translate(0, fr * 0.56, 0);
          bg.rotateZ(a);
          blades.push(bg);
        }
        const hub = new CylinderGeometry(fr * 0.22, fr * 0.26, 0.12, 12).rotateX(Math.PI / 2);
        blades.push(hub);
        const merged = mergeGeometries(blades, false);
        for (const bg of blades) bg.dispose();
        if (merged) this.mesh(merged, this.mats.nozzle).position.set(rr.cx, rr.cy, fz);
      }
      // a wedge ramp seen inside the mouth
      if (it.ramp) {
        const hx = it.w * 0.46;
        const pts = [
          new Vector3(s * it.x - hx, it.y + it.h * 0.46, z0 + 0.05), new Vector3(s * it.x + hx, it.y + it.h * 0.46, z0 + 0.05),
          new Vector3(s * it.x + hx, it.y + it.h * 0.05, z0 + it.len * 0.3), new Vector3(s * it.x - hx, it.y + it.h * 0.05, z0 + it.len * 0.3),
        ];
        this.mesh(polySlab(pts, new Vector3(), new Vector3(0, 0.7, 0.7).normalize(), () => 0.05), this.mats.body);
      }
      if (it.splitter ?? true) {
        if (it.x !== 0) {
          // boundary-layer splitter on the fuselage side of a cheek intake, and a bleed slot behind the mouth
          const plate = this.mesh(new BoxGeometry(0.045, it.h * 0.84, it.len * 0.34), this.mats.body);
          plate.position.set(s * (it.x - it.w * 0.5 - 0.03), it.y, z0 + it.len * 0.1);
        } else {
          // the diverter gap between a chin intake and the belly
          const plate = this.mesh(new BoxGeometry(it.w * 0.98, 0.05, it.len * 0.5), this.mats.dark);
          plate.position.set(0, it.y + it.h * 0.5 + 0.03, z0 + it.len * 0.2);
        }
      }
    };
    for (const it of spec.intakes) {
      if (it.x === 0) intake(it, 1);
      else {
        intake(it, 1);
        intake(it, -1);
      }
    }

    this.buildCanopy(spec);
  }

  /**
   * The canopy: a raked windscreen rising to its highest point just behind the pilot's eye, then a long tail fairing into the spine.
   * Under the glass there is a real cockpit: tub, coaming, displays, ejection seat and pilot.
   */
  private buildCanopy(spec: ModelSpec): void {
    const L = spec.length;
    const gl = spec.canopyLen ?? 2.2;
    const mid = secAt(spec, spec.canopyZ + (gl * 0.4) / L);
    const hwMax = spec.canopyW ?? clamp(mid.hw * 0.62, 0.3, 0.64);
    const hhMax = (spec.canopyH ?? clamp(mid.hh * 0.5, 0.34, 0.46)) * 1.24;
    const len = gl * (spec.tandem ? 1.16 : 1.28);
    const z0 = -L / 2 + spec.canopyZ * L - gl * 0.12;
    const peak = spec.tandem ? 0.4 : 0.36;
    const top = (z: number): number => secAt(spec, (z + L / 2) / L).top;
    const height = (t: number): number => (t < peak ? Math.pow(Math.sin((Math.PI / 2) * (t / peak)), 0.95) : Math.pow(Math.cos((Math.PI / 2) * ((t - peak) / (1 - peak))), spec.tandem ? 0.8 : 1.05));
    const width = (t: number): number => (t < 0.4 ? Math.pow(Math.sin((Math.PI / 2) * (t / 0.4)), 0.62) : Math.pow(Math.cos((Math.PI / 2) * ((t - 0.4) / 0.6)), 0.58));
    const ringAt = (t: number, k = 1, hb = 0.16): Ring => {
      const z = z0 + t * len;
      return { z, hw: Math.max(0.015, hwMax * width(t)) * k, hh: Math.max(0.012, hhMax * height(t) + 0.05) * k, hb, cx: 0, cy: top(z) - 0.05, n: 2.15, nb: 2.4 };
    };
    const N = 28;
    const glass: Ring[] = [];
    for (let i = 0; i <= N; i++) glass.push(ringAt(i / N));
    this.mesh(loft(glass, 2.15, 36), this.mats.glass, this.hull, false);
    // rail: a slim frame where the glass meets the skin
    const rail: Ring[] = [];
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const z = z0 + t * len;
      rail.push({ z, hw: Math.max(0.02, hwMax * width(t)) + 0.028, hh: 0.075, hb: 0.12, cx: 0, cy: top(z) - 0.05, n: 3 });
    }
    this.mesh(loft(rail, 3, 28), this.mats.body);
    // frames: the windscreen arch, a bow behind the seat, and one more between two crew
    const bow = (t: number, thick: number): void => {
      const d = thick / len / 2;
      this.mesh(loft([ringAt(t - d, 1.004), ringAt(t - d * 0.7, 1.028), ringAt(t + d * 0.7, 1.028), ringAt(t + d, 1.004)], 2.15, 36), this.mats.dark);
    };
    bow(0.2, 0.1);
    if (spec.tandem) bow(0.47, 0.08);
    bow(spec.tandem ? 0.8 : 0.66, 0.08);
    // cockpit well: dark floor over the skin, coaming and displays, consoles
    const well: Ring[] = [];
    for (let i = 3; i <= Math.round(N * 0.72); i++) {
      const t = i / N;
      const z = z0 + t * len;
      well.push({ z, hw: Math.max(0.02, hwMax * width(t) - 0.03), hh: 0.085, hb: 0.05, cx: 0, cy: top(z) - 0.05, n: 5 });
    }
    this.mesh(loft(well, 5, 20, true, true), this.mats.intake);
    const zAt = (t: number): number => z0 + t * len;
    const seats = spec.tandem ? [0.33, 0.6] : [0.4];
    seats.forEach((t, i) => {
      const z = zAt(t);
      const y = top(z);
      const w = hwMax * width(t);
      const ahead = z - 0.62;
      // the coaming follows the glass: low and narrow in front of the pilot
      this.mesh(loft([
        { z: ahead - 0.3, hw: w * 0.5, hh: 0.06, hb: 0.1, cx: 0, cy: y + 0.08 }, { z: ahead, hw: w * 0.68, hh: 0.13, hb: 0.12, cx: 0, cy: y + 0.08 },
        { z: ahead + 0.16, hw: w * 0.7, hh: 0.12, hb: 0.12, cx: 0, cy: y + 0.08 },
      ], 3, 16, true, true), this.mats.dark);
      if (i === 0) {
        const hud = this.mesh(new BoxGeometry(0.2, 0.17, 0.01), this.mats.glass, this.hull, false);
        hud.position.set(0, y + 0.27, ahead - 0.05);
        hud.rotation.x = -0.5;
      }
      const box = (g: BufferGeometry, m: Material, x: number, dy: number, dz: number, rx = 0): void => {
        const q = this.mesh(g, m);
        q.position.set(x, y + dy, z + dz);
        q.rotation.x = rx;
      };
      for (const sx of [-1, 1]) box(new BoxGeometry(0.1, 0.1, 0.8), this.mats.dark, sx * w * 0.7, 0.05, -0.1);
      // ejection seat: back, side rails, headbox with its pull handles
      box(new BoxGeometry(0.4, 0.42, 0.12), this.mats.dark, 0, 0.16, 0.2, -0.25);
      box(new BoxGeometry(0.26, 0.17, 0.13), this.mats.dark, 0, 0.37, 0.26, -0.25);
      for (const sx of [-1, 1]) box(new BoxGeometry(0.03, 0.5, 0.05), this.mats.strut, sx * 0.19, 0.2, 0.29, -0.25);
      // pilot: shoulders, helmet with a dark visor, oxygen mask
      box(new SphereGeometry(1, 14, 10).scale(0.22, 0.13, 0.13), this.mats.guts, 0, 0.13, 0.05);
      box(new SphereGeometry(0.118, 16, 12).scale(1, 1.06, 1.12), this.mats.accent, 0, 0.32, 0.03);
      box(new SphereGeometry(0.12, 14, 8, 0, Math.PI, 0.9, 0.85).rotateY(Math.PI).scale(1.02, 1.08, 1.14), this.mats.dark, 0, 0.32, 0.026);
      box(new SphereGeometry(0.055, 10, 8), this.mats.dark, 0, 0.245, -0.07);
    });
  }

  // ---- engines -------------------------------------------------------------------------------

  private buildEngines(spec: ModelSpec): void {
    const L = spec.length;
    const tail = secAt(spec, 1);
    const ft = spec.features ?? {};
    const xs = spec.engines === 1 ? [0] : [-(spec.engineSpacing ?? 0.7), spec.engineSpacing ?? 0.7];
    const r = spec.nozzleRadius;
    const y = spec.nozzleY ?? tail.yc;
    const zp = spec.nozzleZ !== undefined ? -L / 2 + spec.nozzleZ * L : L / 2 - 0.7;
    const asp = spec.nozzleAspect ?? 1;
    const flat = spec.nozzleStyle === 'flat';
    for (const x of xs) {
      const pivot = new Vector3(x, y, zp);
      const grp = new Group();
      grp.position.copy(pivot);
      if (!flat) grp.scale.set(asp, 1 / Math.sqrt(asp), 1);
      this.parts.aft.add(grp);
      this.nozzleAll.push(grp);
      // every static nozzle part goes into one geometry per material, so a vectoring nozzle is only two or three draw calls
      const metal: BufferGeometry[] = [];
      const dark: BufferGeometry[] = [];
      const put = (list: BufferGeometry[], geo: BufferGeometry, x: number, y: number, z: number, rx = 0): void => {
        if (rx) geo.rotateX(rx);
        geo.translate(x, y, z);
        list.push(geo);
      };
      if (flat) {
        // a two-dimensional nozzle: top and bottom plates with bevelled trailing edges, side walls, ten turkey feathers
        const w = r * 2 * asp;
        const hgt = r * 1.5;
        put(metal, new BoxGeometry(w, 0.07, 1.5), 0, hgt * 0.5, 0.55, 0.09);
        put(metal, new BoxGeometry(w, 0.07, 1.5), 0, -hgt * 0.5, 0.55, -0.09);
        for (const sx of [-1, 1]) put(metal, new BoxGeometry(0.07, hgt, 1.3), sx * w * 0.5, 0, 0.5);
        put(dark, new BoxGeometry(w * 0.98, 0.05, 0.3), 0, hgt * 0.5 + 0.02, -0.15);
        put(dark, new BoxGeometry(w * 0.98, 0.05, 0.3), 0, -hgt * 0.5 - 0.02, -0.15);
        for (let k = 0; k < 8; k++) {
          const fx = -w / 2 + (w / 8) * (k + 0.5);
          put(metal, new BoxGeometry((w / 8) * 0.9, 0.025, 0.42), fx, hgt * 0.5 - 0.03, 1.4, 0.16);
          put(metal, new BoxGeometry((w / 8) * 0.9, 0.025, 0.42), fx, -hgt * 0.5 + 0.03, 1.4, -0.16);
        }
        this.mesh(new PlaneGeometry(w * 0.94, hgt * 0.92), this.mats.heat, grp, false).position.z = -0.1;
      } else {
        // outer shroud, a collar, two overlapping rings of tapered petals and a hot liner
        put(metal, new CylinderGeometry(r * 0.9, r * 1.02, 1.1, 28, 1, true).rotateX(Math.PI / 2), 0, 0, 0.15);
        const collar = new TorusGeometry(r * 1.02, 0.045, 8, 28);
        put(dark, collar, 0, 0, -0.4);
        for (const [count, len, rad, off, tilt] of [[20, 0.85, 0.92, 0.7, -0.12], [20, 0.7, 0.8, 0.82, -0.2]] as [number, number, number, number, number][]) {
          for (let k = 0; k < count; k++) {
            const ang = ((k + (rad < 0.85 ? 0.5 : 0)) / count) * Math.PI * 2;
            const pw = ((Math.PI * 2 * r * rad) / count) * 1.02;
            const pg = new BoxGeometry(pw, 0.016, len);
            pg.applyMatrix4(
              new Matrix4().makeRotationZ(ang + Math.PI / 2).multiply(new Matrix4().makeRotationX(tilt)).setPosition(Math.cos(ang) * r * rad, Math.sin(ang) * r * rad, off),
            );
            metal.push(pg);
          }
        }
        put(metal, new CylinderGeometry(r * 0.74, r * 0.84, 1.3, 24, 1, true).rotateX(Math.PI / 2), 0, 0, 0.1);
        // the flame holder deep inside: rings and spokes that glow with the throttle
        this.mesh(new CircleGeometry(r * 0.82, 28), this.mats.heat, grp, false).position.z = -0.3;
      }
      for (const [list, mat] of [[metal, this.mats.nozzle], [dark, this.mats.dark]] as [BufferGeometry[], Material][]) {
        const merged = list.length ? mergeGeometries(list.map((g) => (g.index ? g.toNonIndexed() : g)), false) : null;
        for (const g of list) g.dispose();
        if (merged) this.mesh(merged, mat, grp);
      }
      const burner = new Afterburner(r);
      burner.group.position.set(x, y, zp + (flat ? 1.5 : 1.28));
      if (flat) burner.group.scale.set(asp * 1.1, 0.75, 1);
      this.fx.add(burner.group);
      this.afterburners.push(burner);
      if (spec.vectoringNozzles) this.nozzleGroups.push(grp);
      this.nozzles.push(new Vector3(x, y, zp + 1.3));
    }
    if (spec.engines === 2 && (ft.sting ?? true)) {
      // tail sting between the engines
      const sting = this.mesh(new CylinderGeometry(0.07, 0.2, 2.2, 12).rotateX(Math.PI / 2), this.mats.body);
      sting.position.set(0, y + 0.05, L / 2 + 0.1);
      this.light(new Vector3(0, y + 0.05, L / 2 + 1.2), [2.4, 2.4, 2.4], this.hull, 0.05);
    }
  }

  /** Bare pylons on the hardpoints (they stay when the stores are gone, so the wing is never smooth). */
  private buildPylons(def: AircraftDef): void {
    const arm = armamentFor(def);
    for (const st of arm.stations) {
      if (st.internal) continue;
      const len = st.kind === 'tip' ? 0 : 0.8;
      if (len === 0) continue;
      const g = new BoxGeometry(0.1, 0.3, len);
      // rounded leading edge: shear the front vertices aft
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++) if (pos.getZ(i) < 0) pos.setZ(i, pos.getZ(i) * 0.7 + (pos.getY(i) < 0 ? 0.12 : 0));
      g.computeVertexNormals();
      const holder = st.kind === 'wing' ? (st.x < 0 ? this.wings.L : this.wings.R) : this.hull;
      this.mesh(g, this.mats.dark, holder).position.set(st.x, st.y + 0.07, st.z);
    }
  }

  // ---- landing gear --------------------------------------------------------------------------

  private buildGear(spec: ModelSpec): void {
    const L = spec.length;
    const def = this.def;
    const g = spec.gear ?? {};
    const mainX = g.mainX ?? Math.max(1.25, secAt(spec, 0.58).hw * 0.75 + 0.35);
    const mainR = g.mainR ?? 0.34;
    const noseR = g.noseR ?? 0.22;
    // each leg is built from a handful of pieces merged into one mesh per material (strut metal, rubber, dark hardware)
    const makeLeg = (grp: Group, x: number, z: number, y0: number, wheelR: number, wide: number, kind: 'nose' | 'mainL' | 'mainR'): void => {
      const wy = -(def.flight.gearHeight - wheelR) - y0;
      const drop = -wy;
      const metal: BufferGeometry[] = [];
      const rubber: BufferGeometry[] = [];
      const hard: BufferGeometry[] = [];
      const at = (geo: BufferGeometry, px: number, py: number, pz: number): BufferGeometry => geo.translate(px, py, pz);
      metal.push(at(new CylinderGeometry(0.09, 0.105, drop * 0.55, 12), 0, wy * 0.275, 0));
      metal.push(at(new CylinderGeometry(0.05, 0.055, drop * 0.5, 10), 0, wy * 0.77, 0));
      const twin = kind === 'nose';
      const offs = twin ? [-0.12, 0.12] : [0];
      for (const ox of offs) {
        rubber.push(at(new CylinderGeometry(wheelR, wheelR, wide, 20).rotateZ(Math.PI / 2), ox, wy, 0));
        metal.push(at(new CylinderGeometry(wheelR * 0.55, wheelR * 0.55, wide + 0.05, 12).rotateZ(Math.PI / 2), ox, wy, 0));
      }
      hard.push(at(new BoxGeometry(0.035, 0.035, 0.34), 0, wy * 0.6, -0.14));
      hard.push(at(new BoxGeometry(0.035, 0.035, 0.34), 0, wy * 0.6, 0.14));
      // brake line and a landing / taxi light
      hard.push(at(new CylinderGeometry(0.012, 0.012, drop * 0.5, 5), 0.07, wy * 0.45, 0.05));
      if (kind === 'nose') {
        // catapult launch bar and a pair of small doors
        hard.push(at(new BoxGeometry(0.05, 0.05, 0.7).rotateX(0.5), 0, wy + 0.12, -0.38));
        for (const sx of [-1, 1]) hard.push(at(new BoxGeometry(0.02, 0.45, 0.6), sx * 0.24, wy * 0.2, 0));
        hard.push(at(new BoxGeometry(0.1, 0.1, 0.08), 0, wy * 0.35, -0.18));
      } else {
        const sx = kind === 'mainL' ? -1 : 1;
        hard.push(at(new BoxGeometry(0.02, 0.62, 0.9), sx * 0.34, wy * 0.22, 0));
        hard.push(at(new BoxGeometry(0.02, 0.5, 0.5), -sx * 0.2, wy * 0.2, 0.1));
        // drag brace
        hard.push(at(new BoxGeometry(0.04, 0.04, 0.6).rotateX(0.5), 0, wy * 0.45, 0.2));
      }
      const add = (list: BufferGeometry[], mat: Material): void => {
        const m = mergeGeometries(list, false);
        for (const geo of list) geo.dispose();
        if (m) this.mesh(m, mat, grp);
      };
      add(metal, this.mats.strut);
      add(rubber, this.mats.tyre);
      add(hard, this.mats.dark);
      grp.position.set(x, y0, z);
      this.parts[kind === 'nose' ? 'nose' : 'mid'].add(grp);
    };
    makeLeg(this.nose, 0, -L / 2 + (g.noseZ ?? 0.2) * L, -0.4, noseR, 0.14, 'nose');
    makeLeg(this.mainL, -mainX, -L / 2 + (g.mainZ ?? 0.58) * L, -0.4, mainR, 0.22, 'mainL');
    makeLeg(this.mainR, mainX, -L / 2 + (g.mainZ ?? 0.58) * L, -0.4, mainR, 0.22, 'mainR');
  }

  // ---- weapon stores -------------------------------------------------------------------------

  /** Hang the chosen weapons on their pylons (internal bay stores are not visible). */
  mountStores(items: (string | null)[], arm: Armament): void {
    for (const g of this.stores) g?.removeFromParent();
    this.stores = items.map((id, i) => {
      const st = arm.stations[i];
      if (!id || !st || st.internal) return null;
      const def = STORES[id];
      const g = new Group();
      const w = weaponMesh(def, this.mats, true);
      w.position.y = -def.radius - 0.12;
      g.add(w);
      g.position.set(st.x, st.y + (st.kind === 'tip' ? 0 : 0.1), st.z);
      g.traverse((o) => { o.castShadow = true; });
      // hang it on whatever it is bolted to, so it leaves with that piece of wing
      const S = st.x < 0 ? 'L' : 'R';
      const pid: PartId = st.kind === 'belly' || this.swings.length > 0 || Math.abs(st.x) < this.cut.xRoot ? 'mid' : ((Math.abs(st.x) < this.cut.xWing ? `wing${S}i` : `wing${S}o`) as PartId);
      this.parts[pid].add(g);
      return g;
    });
  }

  setStoreVisible(i: number, visible: boolean): void {
    const g = this.stores[i];
    if (g) g.visible = visible;
  }

  showAllStores(): void {
    for (const g of this.stores) if (g) g.visible = true;
  }

  setPart(id: PartId, on: boolean): void {
    if (this.gone.has(id) === !on) return;
    if (on) this.gone.delete(id);
    else this.gone.add(id);
    this.parts[id].visible = on;
    if (id === 'aft') this.fx.visible = on;
  }

  /** Whole again (after a repair or a respawn), without a mark on the paint. */
  restoreParts(): void {
    for (const id of PART_IDS) this.setPart(id, true);
    this.mats.marks.clear();
  }

  mark(p: Vector3, radius: number, burn: boolean): void {
    this.mats.marks.add(p, radius, burn);
  }

  private seat = false;
  setSeatView(on: boolean): void {
    this.seat = on;
    if (this.gone.has('nose')) return;
    this.parts.nose.visible = !on;
  }

  setLod(dist: number): void {
    if (this.seat) dist = 0;
    // a visibly broken jet keeps its real shape for longer
    const limit = this.gone.size > 0 ? 4500 : this.lod.visible ? 850 : 950;
    const far = dist > limit;
    this.lod.visible = far;
    this.detail.visible = !far;
  }

  // ---- animation -----------------------------------------------------------------------------

  update(dt: number, s: JetState): void {
    this.t += dt;
    this.sp = damp(this.sp, s.pitch, 12, dt);
    this.sr = damp(this.sr, s.roll, 14, dt);
    this.sy = damp(this.sy, s.yaw, 8, dt);
    this.sb = damp(this.sb, s.airbrake, 4, dt);
    this.sf = damp(this.sf, s.gearPos, 3, dt); // landing flaps follow the gear
    this.bay = damp(this.bay, s.bay ?? 0, 9, dt);

    for (const m of this.movers) {
      // Hinge axes point outward (so they mirror left/right): a given angle is trailing-edge-down on the right
      // wing and trailing-edge-up on the left. Symmetric motion therefore needs the side factor, roll does not.
      let a = 0;
      switch (m.kind) {
        case 'ail': a = -this.sr * 0.5; break;
        case 'flap': a = m.side * this.sf * 0.55 - this.sr * 0.18; break;
        case 'stab': a = -m.side * this.sp * 0.45 - this.sr * 0.24; break;
        case 'canard': a = m.side * this.sp * 0.42; break;
        case 'rudder': a = this.sy * 0.55; break;
        case 'brake': a = -this.sb * 0.95; break;
        case 'bay': a = m.side * this.bay * 1.75; break;
        case 'well': m.g.visible = this.sb > 0.03; continue;
      }
      m.g.quaternion.setFromAxisAngle(m.axis, a);
    }
    if (this.swings.length) {
      this.sweep = damp(this.sweep, s.sweep ?? 0, 1.6, dt);
      const a = this.sweep * this.def.model.wing.swing!.max;
      for (const w of this.swings) {
        w.g.rotation.y = -w.side * a;
        w.tip.copy(w.arm).applyQuaternion(w.g.quaternion).add(w.g.position);
      }
    }
    for (const g of this.nozzleGroups) g.rotation.set(this.sp * 0.32, -this.sy * 0.32, 0);
    if (this.nozzleGroups.length) for (const b of this.afterburners) b.group.rotation.set(this.sp * 0.32, -this.sy * 0.32, 0);

    // gear
    const gp = s.gearPos;
    const fold = (1 - gp) * (Math.PI / 2);
    this.nose.rotation.x = -fold;
    this.mainL.rotation.z = fold;
    this.mainR.rotation.z = -fold;
    this.nose.visible = this.mainL.visible = this.mainR.visible = gp > 0.02;

    // exhaust
    const ab = this.def.flight.dry ? 0 : s.ab;
    const heat = 0.08 + 0.9 * s.power * s.power + 1.7 * ab;
    this.mats.heat.color.setRGB(1.7 * heat, 0.62 * heat * (0.7 + 0.5 * ab), 0.2 * heat * (0.4 + ab));
    for (const b of this.afterburners) b.update(dt, s.power, ab);
  }

  dispose(): void {
    for (const g of this.geoms) g.dispose();
    for (const b of this.afterburners) b.dispose();
    const m = this.mats;
    for (const k of Object.values(m)) if (k instanceof Marks) continue; else (k as Material).dispose();
  }
}


/**
 * Cut the long triangles that straddle a break line into short ones. Without this a hinge line modelled as one long box would stay
 * behind as a metre-long needle when the panel next to it is torn off.
 */
function splitAcross(g: BufferGeometry, pick: (x: number, y: number, z: number) => PartId): BufferGeometry {
  const names = Object.keys(g.attributes);
  const src = names.map((n) => g.attributes[n] as BufferAttribute);
  const size = src.map((a) => a.itemSize);
  const stride = size.reduce((a, b) => a + b, 0);
  const pAt = size.slice(0, names.indexOf('position')).reduce((a, b) => a + b, 0);
  const out: number[] = [];
  let cuts = 0;
  const emit = (t: number[][], depth: number): void => {
    const id = t.map((v) => pick(v[pAt], v[pAt + 1], v[pAt + 2]));
    if (depth < 7 && (id[0] !== id[1] || id[1] !== id[2])) {
      let k = 0;
      let best = 0;
      for (let i = 0; i < 3; i++) {
        const a = t[i];
        const b = t[(i + 1) % 3];
        const d = Math.hypot(a[pAt] - b[pAt], a[pAt + 1] - b[pAt + 1], a[pAt + 2] - b[pAt + 2]);
        if (d > best) {
          best = d;
          k = i;
        }
      }
      if (best > 0.34) {
        const a = t[k];
        const b = t[(k + 1) % 3];
        const c = t[(k + 2) % 3];
        const m = a.map((v, i) => (v + b[i]) / 2);
        cuts++;
        emit([a, m, c], depth + 1);
        emit([m, b, c], depth + 1);
        return;
      }
    }
    for (const v of t) for (const x of v) out.push(x);
  };
  const n = src[0].count;
  for (let i = 0; i < n; i += 3) {
    const t: number[][] = [];
    for (let k = 0; k < 3; k++) {
      const v: number[] = [];
      src.forEach((a, j) => { for (let c = 0; c < size[j]; c++) v.push((a.array as Float32Array)[(i + k) * size[j] + c]); });
      t.push(v);
    }
    emit(t, 0);
  }
  if (cuts === 0) return g;
  const r = new BufferGeometry();
  const count = out.length / stride;
  let off = 0;
  names.forEach((name, j) => {
    const arr = new Float32Array(count * size[j]);
    for (let i = 0; i < count; i++) for (let c = 0; c < size[j]; c++) arr[i * size[j] + c] = out[i * stride + off + c];
    r.setAttribute(name, new BufferAttribute(arr, size[j]));
    off += size[j];
  });
  g.dispose();
  return r;
}

let lodMat: MeshStandardMaterial | null = null;
function lodMaterial(): MeshStandardMaterial {
  return (lodMat ??= new MeshStandardMaterial({ vertexColors: true, metalness: 0.15, roughness: 0.7 }));
}

/** Merged weapon geometry, built once per store type and shared by every copy (two draw calls per store). */
const weaponGeoms = new Map<string, { geo: BufferGeometry; pylon: BufferGeometry }>();
let storeMaterial: MeshStandardMaterial | null = null;
const WHITE = new Color(0xc4c9ce);
const DARK = new Color(0x2c323a);

function weaponGeometry(def: StoreDef): { geo: BufferGeometry; pylon: BufferGeometry } {
  const hit = weaponGeoms.get(def.id);
  if (hit) return hit;
  const L = def.length;
  const r = def.radius;
  const white: BufferGeometry[] = [];
  const dark: BufferGeometry[] = [];
  const add = (to: BufferGeometry[], geo: BufferGeometry, x = 0, y = 0, z = 0, rotZ = 0): void => {
    geo.applyMatrix4(new Matrix4().makeRotationZ(rotZ).setPosition(x, y, z));
    to.push(geo);
  };
  if (def.kind === 'ir' || def.kind === 'radar') {
    add(white, new CylinderGeometry(r, r, L * 0.62, 12).rotateX(Math.PI / 2), 0, 0, L * 0.1);
    add(white, new CylinderGeometry(r * 0.82, r, L * 0.1, 12).rotateX(Math.PI / 2), 0, 0, L * 0.46);
    add(def.kind === 'ir' ? dark : white, new ConeGeometry(r, L * 0.26, 12).rotateX(-Math.PI / 2), 0, 0, -L * 0.34);
    if (def.kind === 'ir') add(white, new SphereGeometry(r * 0.42, 8, 6), 0, 0, -L * 0.47);
    // colour bands, mid-body wings (small) and tail fins (large)
    add(dark, new CylinderGeometry(r * 1.03, r * 1.03, L * 0.035, 12).rotateX(Math.PI / 2), 0, 0, -L * 0.18);
    add(dark, new CylinderGeometry(r * 1.03, r * 1.03, L * 0.035, 12).rotateX(Math.PI / 2), 0, 0, L * 0.2);
    for (let i = 0; i < 4; i++) add(dark, new BoxGeometry(r * 2.6, 0.012, L * 0.12), 0, 0, -L * 0.05, (i * Math.PI) / 2 + Math.PI / 4);
    for (let i = 0; i < 4; i++) add(dark, new BoxGeometry(r * 3.8, 0.015, L * 0.17), 0, 0, L * 0.4, (i * Math.PI) / 2 + Math.PI / 4);
  } else if (def.kind === 'rocket') {
    add(dark, new CylinderGeometry(r, r, L, 14).rotateX(Math.PI / 2));
    add(white, new ConeGeometry(r * 0.96, L * 0.16, 14).rotateX(-Math.PI / 2), 0, 0, -L * 0.58);
    add(dark, new CylinderGeometry(r * 1.04, r * 1.04, L * 0.04, 14).rotateX(Math.PI / 2), 0, 0, -L * 0.2);
    add(dark, new CylinderGeometry(r * 1.04, r * 1.04, L * 0.04, 14).rotateX(Math.PI / 2), 0, 0, L * 0.2);
    // tube mouths at the rear: a ring of small white discs
    for (let i = 0; i < 7; i++) {
      const a = i === 0 ? 0 : ((i - 1) / 6) * Math.PI * 2;
      const rr = i === 0 ? 0 : r * 0.55;
      add(white, new CylinderGeometry(r * 0.2, r * 0.2, 0.05, 8).rotateX(Math.PI / 2), Math.cos(a) * rr, Math.sin(a) * rr, L / 2 + 0.01);
    }
  } else {
    // bomb: teardrop body, nose fuze, tail cone, cruciform fins; guided bombs add canards
    add(dark, new CylinderGeometry(r, r, L * 0.5, 14).rotateX(Math.PI / 2), 0, 0, 0);
    add(dark, new ConeGeometry(r, L * 0.22, 14).rotateX(-Math.PI / 2), 0, 0, -L * 0.36);
    add(white, new CylinderGeometry(r * 0.2, r * 0.2, L * 0.07, 8).rotateX(Math.PI / 2), 0, 0, -L * 0.5);
    add(dark, new CylinderGeometry(r * 0.55, r, L * 0.2, 14).rotateX(Math.PI / 2), 0, 0, L * 0.35);
    add(white, new CylinderGeometry(r * 1.02, r * 1.02, L * 0.04, 14).rotateX(Math.PI / 2), 0, 0, -L * 0.1);
    add(white, new CylinderGeometry(r * 1.02, r * 1.02, L * 0.04, 14).rotateX(Math.PI / 2), 0, 0, L * 0.1);
    for (let i = 0; i < 4; i++) add(dark, new BoxGeometry(r * 3.6, 0.014, L * 0.16), 0, 0, L * 0.44, (i * Math.PI) / 2);
    if ((def as { guided?: boolean }).guided) for (let i = 0; i < 4; i++) add(white, new BoxGeometry(r * 2.4, 0.012, L * 0.1), 0, 0, -L * 0.3, (i * Math.PI) / 2 + Math.PI / 4);
  }
  // one geometry, two colours (vertex colours): a store is a single draw call
  const paint = (lists: [BufferGeometry[], Color][]): BufferGeometry => {
    const painted: BufferGeometry[] = [];
    for (const [list, colour] of lists) {
      for (const g of list) {
        const ng = g.index ? g.toNonIndexed() : g.clone();
        const n = ng.attributes.position.count;
        const col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) col.set([colour.r, colour.g, colour.b], i * 3);
        ng.setAttribute('color', new BufferAttribute(col, 3));
        ng.deleteAttribute('uv');
        painted.push(ng);
      }
    }
    const m = mergeGeometries(painted, false)!;
    for (const g of painted) g.dispose();
    return m;
  };
  const geo = paint([[white, WHITE], [dark, DARK]]);
  // the pylon hangs above the store (the store sits r + 0.12 below the hardpoint)
  const pylonBox = new BoxGeometry(0.12, 0.3, Math.min(1.4, def.length * 0.45));
  pylonBox.translate(0, r + 0.1, 0);
  const pylon = paint([[white, WHITE], [dark, DARK], [[pylonBox], DARK]]);
  const out = { geo, pylon };
  weaponGeoms.set(def.id, out);
  return out;
}

/** A simple visual for a store: missiles are slim with fins, pods are fat tubes, bombs are teardrops. Nose toward -Z. */
export function weaponMesh(def: StoreDef, _mats?: JetMaterials, onPylon = false): Group {
  const g = new Group();
  const wg = weaponGeometry(def);
  const geo = onPylon ? wg.pylon : wg.geo;
  if (!storeMaterial) storeMaterial = new MeshStandardMaterial({ vertexColors: true, metalness: 0.7, roughness: 0.42 });
  g.add(new Mesh(geo, storeMaterial));
  return g;
}

/** The shared pylon box for a store type. */
export function pylonGeometry(def: StoreDef): BufferGeometry {
  return weaponGeometry(def).pylon;
}
