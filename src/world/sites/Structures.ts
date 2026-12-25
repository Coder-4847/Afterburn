import { Color, Group, InstancedMesh, Matrix4, Quaternion, Vector3, type BufferGeometry, type MeshStandardMaterial } from 'three';
import { clamp } from '../../core/math';
import type { Attacker, Team } from '../../weapons/types';
import { KIT, Kit, type KitDef } from './kit';
import { siteMaterial, siteUniforms } from './material';

export interface ObstacleHit {
  t: number;
  index: number;
  point: Vector3;
}

export interface Structure {
  index: number;
  def: KitDef;
  pos: Vector3;
  yaw: number;
  scale: Vector3;
  cos: number;
  sin: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  /** Military property of a side; undefined = nobody's. */
  team?: Team;
  name: string;
  /** Slot in its type's instance buffers. */
  slot: number;
  /** Structures that cannot stand without this one (cables and spans on a tower). */
  holds: number[];
  /** Highest point (world y) and reach from the centre. */
  top: number;
  reach: number;
  tint: Color;
}

/** What happens around a building when it is hurt: effects, scores and chain reactions live in the sortie, not in the world. */
export interface StructureHooks {
  hurt(s: Structure, point: Vector3, damage: number, who: Attacker | null, weapon: string): void;
  down(s: Structure, who: Attacker | null, weapon: string): void;
}

export interface PlaceOptions {
  sx?: number;
  sy?: number;
  sz?: number;
  tint?: Color;
  team?: Team;
  name?: string;
  hp?: number;
}

interface TypeSet {
  def: KitDef;
  items: Structure[];
  geo: BufferGeometry | null;
  mesh: InstancedMesh | null;
  ruin: InstancedMesh | null;
}

interface Fall {
  s: Structure;
  t: number;
  dur: number;
  dir: number;
}

const CELL = 200;
const FINE = 64;
const _m = new Matrix4();
const _q = new Quaternion();
const _q2 = new Quaternion();
const _v = new Vector3();
const _ax = new Vector3();
const _up = new Vector3(0, 1, 0);
const _zero = new Matrix4().makeScale(0, 0, 0);

/**
 * Everything built on the map. One instanced mesh per building type (and one per type of ruin), oriented boxes for collision in a
 * coarse grid, and hit points per building. Fixed for the life of the world; `reset` puts it all back up for a new sortie.
 */
export class Structures {
  readonly group = new Group();
  readonly list: Structure[] = [];
  hooks: StructureHooks | null = null;
  private types = new Map<string, TypeSet>();
  private defs = new Map<string, KitDef>(KIT.map((d) => [d.id, d]));
  private n: number;
  private nf: number;
  private cells: number[][] = [];
  private cellTop: Float32Array;
  private tops: Float32Array;
  private falls: Fall[] = [];
  private small: MeshStandardMaterial;
  private large: MeshStandardMaterial;

  constructor(private size: number) {
    this.n = Math.ceil(size / CELL);
    this.nf = Math.ceil(size / FINE);
    this.cellTop = new Float32Array(this.n * this.n).fill(-1e9);
    this.tops = new Float32Array(this.nf * this.nf).fill(-1e9);
    this.small = siteMaterial(true);
    this.large = siteMaterial(false);
  }

  define(def: KitDef): void {
    this.defs.set(def.id, def);
  }

  add(id: string, x: number, y: number, z: number, yaw = 0, o: PlaceOptions = {}): Structure {
    const def = this.defs.get(id);
    if (!def) throw new Error(`unknown building ${id}`);
    let set = this.types.get(id);
    if (!set) this.types.set(id, (set = { def, items: [], geo: null, mesh: null, ruin: null }));
    const scale = new Vector3(o.sx ?? 1, o.sy ?? 1, o.sz ?? 1);
    let top = -1e9;
    let reach = 0;
    for (const b of def.boxes) {
      top = Math.max(top, (b[1] + b[4]) * scale.y);
      reach = Math.max(reach, Math.hypot((Math.abs(b[0]) + b[3]) * scale.x, (Math.abs(b[2]) + b[5]) * scale.z));
    }
    const hp = o.hp ?? def.hp;
    const s: Structure = {
      index: this.list.length, def, pos: new Vector3(x, y, z), yaw, scale, cos: Math.cos(yaw), sin: Math.sin(yaw), hp, maxHp: hp, alive: true,
      team: o.team, name: o.name ?? def.name, slot: set.items.length, holds: [], top: y + top, reach, tint: o.tint ?? new Color(1, 1, 1),
    };
    set.items.push(s);
    this.list.push(s);
    if (def.boxes.length) this.insert(s);
    return s;
  }

  private insert(s: Structure): void {
    const half = this.size / 2;
    const mark = (cell: number, n: number, fn: (k: number) => void): void => {
      const c = (v: number): number => clamp(Math.floor((v + half) / cell), 0, n - 1);
      for (let j = c(s.pos.z - s.reach); j <= c(s.pos.z + s.reach); j++) for (let i = c(s.pos.x - s.reach); i <= c(s.pos.x + s.reach); i++) fn(j * n + i);
    };
    mark(CELL, this.n, (k) => {
      (this.cells[k] ??= []).push(s.index);
      this.cellTop[k] = Math.max(this.cellTop[k], s.top);
    });
    mark(FINE, this.nf, (k) => (this.tops[k] = Math.max(this.tops[k], s.top)));
  }

  /** Upload everything: call once when the map is laid out. */
  finish(shadows: boolean): void {
    for (const set of this.types.values()) {
      const k = new Kit(set.def.id.length * 131 + set.items.length);
      set.def.make(k);
      set.geo = k.build();
      const mesh = new InstancedMesh(set.geo, set.def.far ? this.large : this.small, set.items.length);
      set.items.forEach((s, i) => {
        mesh.setMatrixAt(i, this.matrix(s, _m));
        mesh.setColorAt(i, s.tint);
      });
      mesh.castShadow = shadows;
      mesh.receiveShadow = true;
      mesh.frustumCulled = set.items.length < 40;
      if (mesh.frustumCulled) mesh.computeBoundingSphere();
      set.mesh = mesh;
      this.group.add(mesh);
    }
  }

  setQuality(shadows: boolean, range: number): void {
    siteUniforms.uSiteRange.value = range;
    for (const t of this.types.values()) for (const m of [t.mesh, t.ruin]) if (m) m.castShadow = shadows;
  }

  private matrix(s: Structure, out: Matrix4): Matrix4 {
    return out.compose(s.pos, _q.setFromAxisAngle(_up, s.yaw), s.scale);
  }

  // ---- collision -------------------------------------------------------------------------------

  /** Highest rooftop near a point (-1e9 = none): what an autopilot has to clear. */
  ceiling(x: number, z: number): number {
    const h = this.size / 2;
    const i = Math.floor((x + h) / FINE);
    const j = Math.floor((z + h) / FINE);
    return i < 0 || j < 0 || i >= this.nf || j >= this.nf ? -1e9 : this.tops[j * this.nf + i];
  }

  /** First building a straight line from a to b runs into. */
  segment(a: Vector3, b: Vector3, out: ObstacleHit): boolean {
    const half = this.size / 2;
    const n = this.n;
    const lowest = Math.min(a.y, b.y);
    const i0 = Math.max(0, Math.floor((Math.min(a.x, b.x) + half) / CELL));
    const i1 = Math.min(n - 1, Math.floor((Math.max(a.x, b.x) + half) / CELL));
    const j0 = Math.max(0, Math.floor((Math.min(a.z, b.z) + half) / CELL));
    const j1 = Math.min(n - 1, Math.floor((Math.max(a.z, b.z) + half) / CELL));
    let best = 2;
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * n + i;
      if (lowest > this.cellTop[k]) continue;
      const c = this.cells[k];
      for (let q = 0; q < c.length; q++) {
        const s = this.list[c[q]];
        if (!s.alive || lowest > s.top) continue;
        const t = this.hitBoxes(s, a, b);
        if (t >= 0 && t < best) {
          best = t;
          out.index = s.index;
        }
      }
    }
    if (best > 1) return false;
    out.t = best;
    out.point.copy(a).lerp(b, best);
    return true;
  }

  private hitBoxes(s: Structure, a: Vector3, b: Vector3): number {
    const ax = a.x - s.pos.x, az = a.z - s.pos.z, bx = b.x - s.pos.x, bz = b.z - s.pos.z;
    const ox = ax * s.cos - az * s.sin, oz = ax * s.sin + az * s.cos, oy = a.y - s.pos.y;
    const dx = bx * s.cos - bz * s.sin - ox, dz = bx * s.sin + bz * s.cos - oz, dy = b.y - a.y;
    let best = 2;
    for (const c of s.def.boxes) {
      let t0 = 0;
      let t1 = 1;
      for (let k = 0; k < 3 && t0 <= t1; k++) {
        const sc = k === 0 ? s.scale.x : k === 1 ? s.scale.y : s.scale.z;
        const o = k === 0 ? ox : k === 1 ? oy : oz;
        const d = k === 0 ? dx : k === 1 ? dy : dz;
        const lo = (c[k] - c[k + 3]) * sc;
        const hi = (c[k] + c[k + 3]) * sc;
        if (Math.abs(d) < 1e-9) {
          if (o < lo || o > hi) t0 = 2;
        } else {
          const u = (lo - o) / d;
          const v = (hi - o) / d;
          t0 = Math.max(t0, Math.min(u, v));
          t1 = Math.min(t1, Math.max(u, v));
        }
      }
      if (t0 <= t1 && t0 < best) best = t0;
    }
    return best > 1 ? -1 : best;
  }

  /** Distance from a point to the nearest wall. */
  private distance(s: Structure, p: Vector3): number {
    const ax = p.x - s.pos.x, az = p.z - s.pos.z;
    const x = ax * s.cos - az * s.sin, z = ax * s.sin + az * s.cos, y = p.y - s.pos.y;
    let best = Infinity;
    for (const c of s.def.boxes) {
      const ex = Math.max(Math.abs(x - c[0] * s.scale.x) - c[3] * s.scale.x, 0);
      const ey = Math.max(Math.abs(y - c[1] * s.scale.y) - c[4] * s.scale.y, 0);
      const ez = Math.max(Math.abs(z - c[2] * s.scale.z) - c[5] * s.scale.z, 0);
      best = Math.min(best, Math.hypot(ex, ey, ez));
    }
    return best;
  }

  // ---- damage ----------------------------------------------------------------------------------

  /** A cannon round (or anything else that hits one wall). */
  strike(index: number, damage: number, point: Vector3, who: Attacker | null, weapon: string): void {
    const s = this.list[index];
    this.take(s, damage * s.def.gun, point, who, weapon);
  }

  blast(point: Vector3, radius: number, warhead: number, who: Attacker | null, weapon: string): void {
    if (radius <= 0 || warhead <= 0) return;
    const half = this.size / 2;
    const c = (v: number): number => clamp(Math.floor((v + half) / CELL), 0, this.n - 1);
    const seen = new Set<number>();
    for (let j = c(point.z - radius); j <= c(point.z + radius); j++) for (let i = c(point.x - radius); i <= c(point.x + radius); i++) {
      for (const k of this.cells[j * this.n + i] ?? []) {
        if (seen.has(k)) continue;
        seen.add(k);
        const s = this.list[k];
        if (!s.alive) continue;
        const d = this.distance(s, point);
        if (d < radius) this.take(s, warhead * Math.pow(1 - d / radius, 1.2) * 1.15, point, who, weapon);
      }
    }
  }

  private take(s: Structure, damage: number, point: Vector3, who: Attacker | null, weapon: string): void {
    if (!s.alive || damage <= 0) return;
    if (who && s.team === who.team) return; // no friendly fire on your own base
    s.hp -= damage;
    this.hooks?.hurt(s, point, damage, who, weapon);
    if (s.hp <= 0) this.destroy(s, who, weapon);
  }

  destroy(s: Structure, who: Attacker | null, weapon: string): void {
    if (!s.alive || !s.def.ruin) return;
    s.alive = false;
    s.hp = 0;
    this.hooks?.down(s, who, weapon);
    const dur = s.def.fall === 'none' ? 0 : s.def.fall === 'topple' ? 2.6 + s.reach * 0.02 : 1.3 + (s.top - s.pos.y) * 0.012;
    this.falls.push({ s, t: 0, dur, dir: Math.random() * 6.28 });
    for (const h of s.holds) this.destroy(this.list[h], who, weapon);
  }

  private showRuin(s: Structure): void {
    const set = this.types.get(s.def.id)!;
    if (!set.ruin) {
      const k = new Kit(s.def.id.length * 77 + 5);
      s.def.ruin!(k);
      set.ruin = new InstancedMesh(k.build(), s.def.far ? this.large : this.small, set.items.length);
      set.ruin.count = 0;
      set.ruin.frustumCulled = false;
      set.ruin.castShadow = set.mesh!.castShadow;
      set.ruin.receiveShadow = true;
      this.group.add(set.ruin);
    }
    set.ruin.setMatrixAt(set.ruin.count++, this.matrix(s, _m));
    set.ruin.instanceMatrix.needsUpdate = true;
  }

  update(dt: number): void {
    siteUniforms.uSiteTime.value += dt;
    if (!this.falls.length) return;
    for (const f of this.falls) {
      const s = f.s;
      const mesh = this.types.get(s.def.id)!.mesh!;
      f.t += dt;
      const k = f.dur > 0 ? clamp(f.t / f.dur, 0, 1) : 1;
      if (k >= 1) {
        mesh.setMatrixAt(s.slot, _zero);
        if (s.def.fall === 'topple' || s.def.fall === 'none') this.showRuin(s);
      } else {
        if (s.def.fall === 'sink' && f.t - dt <= 0) this.showRuin(s);
        _q.setFromAxisAngle(_up, s.yaw);
        const h = s.top - s.pos.y;
        if (s.def.fall === 'topple') {
          _ax.set(Math.cos(f.dir), 0, Math.sin(f.dir));
          _q.premultiply(_q2.setFromAxisAngle(_ax, k * k * k * 1.5));
          _v.copy(s.pos);
        } else {
          // the floors give way one after another: it drops into its own dust, leaning a little
          _ax.set(Math.cos(f.dir), 0, Math.sin(f.dir));
          _q.premultiply(_q2.setFromAxisAngle(_ax, k * k * 0.16));
          _v.copy(s.pos);
          _v.y -= k * k * (h + 3);
        }
        mesh.setMatrixAt(s.slot, _m.compose(_v, _q, s.scale));
      }
      mesh.instanceMatrix.needsUpdate = true;
      if (k >= 1) f.t = Infinity;
    }
    this.falls = this.falls.filter((f) => f.t !== Infinity);
  }

  /** Rebuild every wreck (a new sortie). */
  reset(): void {
    this.falls = [];
    for (const set of this.types.values()) {
      if (set.ruin) set.ruin.count = 0;
      for (const s of set.items) {
        if (!s.alive) set.mesh?.setMatrixAt(s.slot, this.matrix(s, _m));
        s.alive = true;
        s.hp = s.maxHp;
      }
      if (set.mesh) set.mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    for (const t of this.types.values()) for (const m of [t.mesh, t.ruin]) m?.dispose();
    this.hooks = null;
  }
}
