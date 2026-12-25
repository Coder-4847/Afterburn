import { Group, Mesh, Vector3 } from 'three';
import { clamp } from '../core/math';
import { SimpleTarget } from '../weapons/Targets';
import type { Attacker, SegHit, Team } from '../weapons/types';
import { buildShip, shipWreckage, SHIP_DIMS, SHIP_MOUNTS, type ShipKind } from './ShipModel';

const _l = new Vector3();

/**
 * A warship: carrier, destroyer or surfaced submarine. Hit by an oriented box (not a sphere, so shots and bombs have to actually
 * land on the hull), tough, slow to sink. Escorts steam in a slow circle; carriers are anchored so aircraft can use the deck.
 */
export class Ship extends SimpleTarget {
  readonly kind = 'ground' as const;
  radius: number;
  rcs = 60;
  readonly dims;
  heading: number;
  /** Steaming speed (m/s) and the circle it follows (null = anchored). */
  patrol: { cx: number; cz: number; r: number; ang: number; dir: 1 | -1; speed: number } | null = null;
  /** Seconds since the ship went down (drives the sinking animation). */
  sinkT = 0;
  /** Cooldown per gun and per launcher, owned by the fleet AI. */
  gunCool: number[];
  samCool: number[];
  private baseY: number;
  /** Bow, midships, stern: each has its own strength, its own guns and its own fire. */
  readonly sections = [0, 1, 2].map(() => ({ hp: 0, max: 0, dead: false }));
  /** Called when a section is wrecked (the fleet adds the explosion and the fire). */
  onSection?: (s: Ship, i: number) => void;
  private list = 0;
  private listNow = 0;
  private halves: Group[] | null = null;

  constructor(name: string, readonly shipKind: ShipKind, team: Team, teamHex: number, x: number, z: number, heading: number, seaLevel: number) {
    const d = SHIP_DIMS[shipKind];
    super(name, d.hp, Infinity);
    this.team = team;
    this.dims = d;
    this.radius = Math.hypot(d.length / 2, d.beam / 2) * 0.9;
    this.heading = heading;
    this.baseY = seaLevel;
    this.pos.set(x, seaLevel + d.top * 0.4, z);
    this.mesh.add(buildShip(shipKind, team, teamHex));
    for (const q of this.sections) q.hp = q.max = d.hp * 0.36;
    this.gunCool = SHIP_MOUNTS[shipKind].gun.map(() => 1 + Math.random() * 2);
    this.samCool = SHIP_MOUNTS[shipKind].sam.map(() => 3 + Math.random() * 7);
    this.applyPose();
  }

  irSignature(): number {
    return this.shipKind === 'carrier' ? 0.9 : 0.5;
  }

  private applyPose(): void {
    const sink = clamp(this.sinkT / 14, 0, 1);
    this.mesh.position.set(this.pos.x, this.baseY - sink * (this.dims.draft + this.dims.top * 0.9), this.pos.z);
    // local +X forward: rotate so it points along the world heading (0 = north = -Z)
    this.mesh.rotation.set(0, Math.PI / 2 - this.heading, 0, 'YXZ');
    this.mesh.rotation.x = this.listNow * (1 + sink * 2);
    if (this.halves) {
      // broken in two: both ends rise as the middle floods
      const k = Math.min(1, sink * 1.5);
      this.halves[0].rotation.z = k * 0.5;
      this.halves[1].rotation.z = -k * 0.42;
    } else this.mesh.rotation.z = sink * 0.35 * (this.shipKind === 'carrier' ? 0.5 : 1) * (this.sections[2].dead ? 1 : -1);
  }

  /** Local (+X forward, +Y up from the waterline, +Z starboard) to world. */
  toWorld(lx: number, ly: number, lz: number, out: Vector3): Vector3 {
    const f = { x: Math.sin(this.heading), z: -Math.cos(this.heading) };
    // starboard is to the right of forward: (cos h, sin h)
    return out.set(this.pos.x + f.x * lx + Math.cos(this.heading) * lz, this.baseY + ly, this.pos.z + f.z * lx + Math.sin(this.heading) * lz);
  }

  private toLocal(p: Vector3, out: Vector3): Vector3 {
    const dx = p.x - this.pos.x;
    const dz = p.z - this.pos.z;
    const fx = Math.sin(this.heading);
    const fz = -Math.cos(this.heading);
    return out.set(dx * fx + dz * fz, p.y - this.baseY, dx * Math.cos(this.heading) + dz * Math.sin(this.heading));
  }

  segmentHit(a: Vector3, b: Vector3, out: SegHit): boolean {
    if (!this.alive) return false;
    const la = this.toLocal(a, new Vector3());
    const lb = this.toLocal(b, _l);
    const hx = this.dims.length / 2;
    const hz = this.dims.beam / 2;
    const lo = [-hx, -this.dims.draft, -hz];
    const hi = [hx, this.dims.top + 14, hz];
    const o = [la.x, la.y, la.z];
    const dd = [lb.x - la.x, lb.y - la.y, lb.z - la.z];
    let t0 = 0;
    let t1 = 1;
    for (let k = 0; k < 3; k++) {
      if (Math.abs(dd[k]) < 1e-9) {
        if (o[k] < lo[k] || o[k] > hi[k]) return false;
      } else {
        let ta = (lo[k] - o[k]) / dd[k];
        let tb = (hi[k] - o[k]) / dd[k];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
        if (t0 > t1) return false;
      }
    }
    out.t = t0;
    out.point.copy(a).lerp(b, t0);
    out.moduleId = 'hull';
    return true;
  }

  hit(h: SegHit, damage: number, attacker: Attacker | null, weapon: string): void {
    // cannon rounds barely scratch a warship; rockets and bombs are what sink them
    const k = weapon === 'Cannon' ? 0.22 : 1;
    this.wound(this.toLocal(h.point, _l), damage * k);
    this.take(damage * k, attacker, weapon);
  }

  /** Which third of the hull a local position belongs to. */
  sectionAt(lx: number): number {
    const t = lx / this.dims.length;
    return t > 0.17 ? 0 : t > -0.17 ? 1 : 2;
  }

  private wound(l: Vector3, damage: number): void {
    if (!this.alive) return;
    const i = this.sectionAt(l.x);
    const s = this.sections[i];
    if (s.dead) return;
    s.hp -= damage;
    if (s.hp > 0) return;
    s.dead = true;
    this.list += (l.z >= 0 ? 1 : -1) * (this.shipKind === 'carrier' ? 0.025 : 0.07);
    if (i === 2 && this.patrol) this.patrol.speed *= 0.12; // screws gone: dead in the water
    this.mesh.add(shipWreckage(this.shipKind, i));
    this.onSection?.(this, i);
  }

  /** Torn apart amidships: every triangle goes with the end it is nearer to. */
  private breakApart(): void {
    const model = this.mesh.children[0];
    const halves = [new Group(), new Group()];
    model.updateMatrixWorld(true);
    const inv = this.mesh.matrixWorld.clone().invert();
    model.traverse((o) => {
      const m = o as Mesh;
      if (!m.isMesh) return;
      const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()).applyMatrix4(inv.clone().multiply(m.matrixWorld));
      const p = g.attributes.position;
      const keep: number[][] = [[], []];
      for (let i = 0; i < p.count; i += 3) {
        const cx = (p.getX(i) + p.getX(i + 1) + p.getX(i + 2)) / 3 + Math.sin(p.getY(i) * 0.7) * 4;
        keep[cx > 0 ? 0 : 1].push(i, i + 1, i + 2);
      }
      keep.forEach((k, h) => {
        if (!k.length) return;
        const piece = g.clone();
        piece.setIndex(k);
        const mm = new Mesh(piece, m.material);
        mm.castShadow = true;
        halves[h].add(mm);
      });
    });
    model.visible = false;
    this.mesh.add(...halves);
    this.halves = halves;
  }

  blast(point: Vector3, radius: number, warhead: number, attacker: Attacker | null, weapon: string): void {
    if (!this.alive) return;
    const l = this.toLocal(point, new Vector3());
    const dx = Math.max(Math.abs(l.x) - this.dims.length / 2, 0);
    const dy = Math.max(l.y - (this.dims.top + 10), -l.y - this.dims.draft, 0);
    const dz = Math.max(Math.abs(l.z) - this.dims.beam / 2, 0);
    const d = Math.hypot(dx, dy, dz);
    if (d > radius) return;
    const f = Math.pow(1 - clamp(d / radius, 0, 1), 1.2);
    this.wound(l, warhead * f * 1.1);
    this.take(warhead * f * 1.1, attacker, weapon);
  }

  update(dt: number): void {
    this.clock += dt;
    this.listNow += (this.list - this.listNow) * Math.min(1, dt * 0.35);
    if (!this.alive) {
      this.mesh.visible = true;
      if (this.sinkT === 0 && this.sections[1].dead && this.shipKind !== 'submarine') this.breakApart();
      this.sinkT += dt;
      this.applyPose();
      return;
    }
    const p = this.patrol;
    if (p) {
      // steam round the circle at constant speed
      p.ang += p.dir * (p.speed / p.r) * dt;
      this.pos.x = p.cx + Math.cos(p.ang) * p.r;
      this.pos.z = p.cz + Math.sin(p.ang) * p.r;
      // heading is the tangent
      const tx = -Math.sin(p.ang) * p.dir;
      const tz = Math.cos(p.ang) * p.dir;
      this.heading = Math.atan2(tx, -tz);
      this.vel.set(tx * p.speed, 0, tz * p.speed);
    }
    this.applyPose();
  }

  get healthFraction(): number {
    return this.alive ? clamp(this.hp / this.maxHp, 0, 1) : 0;
  }
}
