import { Color, Vector3 } from 'three';
import type { AiSkillId } from '../core/Settings';
import { SAMS } from '../data/weapons';
import type { ParticleSystem } from '../render/Particles';
import type { Combat } from '../weapons/Combat';
import type { Fighter } from '../weapons/Fighter';
import { aimedRound, GUNNERY, nearestHostile } from '../weapons/gunnery';
import { SimpleTarget } from '../weapons/Targets';
import type { Attacker, SegHit, Team } from '../weapons/types';
import type { Structure } from '../world/sites/Structures';
import type { World } from '../world/World';

/** The ships' missile under a plain name: both sides have batteries. */
const SITE_SAM = { ...SAMS.radar, id: 'site-sam', name: 'SAM' };

/** A military building as something that can be designated, tracked and scored. The building itself owns the hit points. */
export class SiteTarget extends SimpleTarget {
  kind = 'ground' as const;
  radius: number;
  rcs = 8;

  constructor(readonly s: Structure, team: Team) {
    super(s.name, s.maxHp, Infinity);
    this.team = team;
    this.radius = Math.max(4, Math.min(20, s.reach * 0.7));
    this.pos.set(s.pos.x, s.pos.y + (s.top - s.pos.y) * 0.45, s.pos.z);
  }

  irSignature(): number {
    return 0.3;
  }

  /** Rounds are tested against the building's real walls (see Structures.segment), not a sphere. */
  segmentHit(_a: Vector3, _b: Vector3, _o: SegHit): boolean {
    return false;
  }

  health(): number {
    return this.s.alive ? this.s.hp / this.s.maxHp : 0;
  }

  update(dt: number): void {
    this.clock += dt;
  }
}

interface Fire { pos: Vector3; t: number; life: number; size: number; acc: number }
interface Fuse { t: number; s: Structure; who: Attacker | null }
interface Mount { s: Structure; target: SiteTarget; cool: number; burst: number; aim: Vector3; radar: Structure | null; muzzle: Vector3 }

const MAX_FIRES = 26;
/** Below this height above the ground a radar loses an aircraft in the clutter: the way in is low. */
export const SAM_FLOOR = 110;
const _v = new Vector3();
const _p = new Vector3();

/**
 * The ground side of a sortie: turns broken buildings into dust, fire and chain explosions, keeps score of military targets, and
 * works the air defences. A SAM site is blind without its radar.
 */
export class GroundWar {
  readonly targets: SiteTarget[] = [];
  private byIndex = new Map<number, SiteTarget>();
  private fires: Fire[] = [];
  private fuses: Fuse[] = [];
  private guns: Mount[] = [];
  private sams: Mount[] = [];
  private stacks: { s: Structure; kind: 'flare' | 'smoke'; acc: number }[] = [];
  private volcano: { pos: Vector3; r: number; acc: number } | null = null;
  private tick = 0;

  constructor(private combat: Combat, private world: World, private skill: AiSkillId, private active: boolean, private smoke: ParticleSystem, private flame: ParticleSystem, claim?: (s: Structure) => Team | undefined) {
    const st = world.structures;
    st.reset();
    for (const s of st.list) {
      if (s.def.id === 'flare') this.stacks.push({ s, kind: 'flare', acc: Math.random() });
      else if (s.def.id === 'chimney') this.stacks.push({ s, kind: 'smoke', acc: Math.random() });
      const team = s.team ?? claim?.(s);
      if (!team) continue;
      const t = new SiteTarget(s, team);
      this.targets.push(t);
      this.byIndex.set(s.index, t);
    }
    for (const t of this.targets) {
      const id = t.s.def.id;
      if (id !== 'aaa' && id !== 'sam') continue;
      const m: Mount = { s: t.s, target: t, cool: 1 + Math.random() * 6, burst: 0, aim: new Vector3(), radar: null, muzzle: t.s.pos.clone().add(new Vector3(0, id === 'sam' ? 8 : 5.6, 0)) };
      if (id === 'aaa') this.guns.push(m);
      else {
        let bd = 3500;
        for (const r of this.targets) if (r.s.def.id === 'radar' && r.team === t.team) {
          const d = r.pos.distanceTo(t.pos);
          if (d < bd) {
            bd = d;
            m.radar = r.s;
          }
        }
        this.sams.push(m);
      }
    }
    for (const f of world.map.features ?? []) if (f.kind === 'volcano') this.volcano = { pos: new Vector3(f.x, world.heightmap.sample(f.x, f.z) + 10, f.z), r: f.crater, acc: 0 };
    combat.sites = this.targets;
    const d = new Color(world.map.palette.soil ?? world.map.palette.sand).lerp(new Color(1, 1, 1), 0.3);
    combat.dust = [d.r, d.g, d.b];
    st.hooks = {
      hurt: (s, point, damage, who, weapon) => {
        const t = this.byIndex.get(s.index);
        if (t && who) combat.hitEvent(who, t, damage, weapon, point);
        if (weapon === 'Cannon' && Math.random() < 0.5) this.smoke.emit(point.x, point.y, point.z, (Math.random() - 0.5) * 6, 3, (Math.random() - 0.5) * 6, 1.4, 0.8, 4.5, 0.62, 0.58, 0.52, 0.5, 1.2);
      },
      down: (s, who, weapon) => this.down(s, who, weapon),
    };
  }

  setActive(on: boolean): void {
    this.active = on;
  }

  private down(s: Structure, who: Attacker | null, weapon: string): void {
    const h = s.top - s.pos.y;
    const r = Math.min(s.reach, 45);
    _p.set(s.pos.x, s.pos.y + h * 0.35, s.pos.z);
    const c = this.combat;
    if (s.def.fuel) this.fuses.push({ t: 0.08 + Math.random() * 0.45, s, who });
    else c.detonate(_p, 0, 0, null, 'collapse', Math.min(24, 7 + r * 0.45));
    // the dust of a falling building rolls outward along the ground
    const n = Math.round(10 + r * 0.7);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 6.283;
      const v = 5 + Math.random() * (8 + r * 0.35);
      const k = 0.5 + Math.random() * 0.14;
      this.smoke.emit(
        s.pos.x + Math.cos(a) * r * 0.5 * Math.random(), s.pos.y + Math.random() * h * 0.7, s.pos.z + Math.sin(a) * r * 0.5 * Math.random(),
        Math.cos(a) * v, 1 + Math.random() * 4, Math.sin(a) * v, 6 + Math.random() * 7, 5 + r * 0.25, 16 + r * 0.8, k, k * 0.95, k * 0.87, 0.62, 0.55,
      );
    }
    if (s.def.burn) {
      if (this.fires.length >= MAX_FIRES) this.fires.shift();
      this.fires.push({ pos: new Vector3(s.pos.x, s.pos.y + 1.5, s.pos.z), t: 0, life: s.def.burn, size: Math.min(16, 3 + r * 0.32 + (s.def.fuel ?? 0) * 0.12), acc: 0 });
    }
    const t = this.byIndex.get(s.index);
    if (t) {
      t.alive = false;
      c.siteKilled(t, who, weapon);
    }
  }

  update(dt: number, cam: Vector3): void {
    this.tick++;
    this.world.structures.update(dt);
    for (const f of this.fuses) {
      f.t -= dt;
      if (f.t > 0) continue;
      const s = f.s;
      // measured from the skin of the tank, not its middle, so a full tank reaches the next one in the row
      const R = s.def.fuel! + Math.min(22, s.reach * 0.75);
      _p.set(s.pos.x, s.pos.y + Math.min(8, (s.top - s.pos.y) * 0.5), s.pos.z);
      this.combat.detonate(_p, R, 240, f.who, 'Secondary explosion', Math.min(46, 8 + R * 0.75));
    }
    this.fuses = this.fuses.filter((f) => f.t > 0);
    this.burn(dt, cam);
    this.standing(dt, cam);
    for (const t of this.targets) t.update(dt);
    if (this.active) this.defend(dt);
  }

  private burn(dt: number, cam: Vector3): void {
    const wx = 5;
    for (const f of this.fires) {
      f.t += dt;
      const k = 1 - f.t / f.life;
      const near = cam.distanceToSquared(f.pos) < 9e6;
      f.acc += dt;
      if (f.acc < (near ? 0.09 : 0.3)) continue;
      const long = near ? 1 : 1.6;
      f.acc = 0;
      const s = f.size * (0.45 + 0.55 * k);
      const jx = (Math.random() - 0.5) * s;
      const jz = (Math.random() - 0.5) * s;
      if (k > 0.12) this.flame.emit(f.pos.x + jx, f.pos.y + s * 0.2, f.pos.z + jz, wx * 0.3, 5 + s * 0.5, 0, 0.5 + Math.random() * 0.5, s * 0.75, s * 0.2, 2.8, 1.25, 0.32, 0.55, 0.3);
      if (Math.random() < 0.55) {
        const g = 0.055 + (1 - k) * 0.25;
        this.smoke.emit(f.pos.x + jx, f.pos.y + s * 0.8, f.pos.z + jz, wx, 7 + s * 0.35, 1.5, (9 + s * 0.5) * long, s * 0.7, s * 4.6 * long, g, g, g * 1.05, 0.5 * (0.5 + 0.5 * k), 0.1);
      }
    }
    this.fires = this.fires.filter((f) => f.t < f.life);
  }

  /** Things that smoke and flare all day. */
  private standing(dt: number, cam: Vector3): void {
    for (const e of this.stacks) {
      if (!e.s.alive) continue;
      const p = e.s.pos;
      const d2 = (p.x - cam.x) ** 2 + (p.z - cam.z) ** 2;
      if (d2 > 8.1e7) continue;
      e.acc += dt;
      if (e.kind === 'flare') {
        if (e.acc < 0.07) continue;
        e.acc = 0;
        this.flame.emit(p.x, p.y + 50, p.z, 4, 9, 1, 0.45 + Math.random() * 0.3, 3.4, 1.2, 3, 1.5, 0.45, 0.7);
      } else if (e.acc > 0.8) {
        e.acc = 0;
        this.smoke.emit(p.x, p.y + 73, p.z, 6, 4.5, 1.5, 11, 4, 26, 0.78, 0.78, 0.8, 0.26, 0.06);
      }
    }
    const v = this.volcano;
    if (v) {
      v.acc += dt;
      if (v.acc > 0.55) {
        v.acc = 0;
        const g = 0.42 + Math.random() * 0.14;
        this.smoke.emit(v.pos.x + (Math.random() - 0.5) * v.r, v.pos.y, v.pos.z + (Math.random() - 0.5) * v.r, 7, 17, 3, 34, 45, 300, g, g * 0.97, g * 0.95, 0.42, 0.01);
        this.flame.emit(v.pos.x + (Math.random() - 0.5) * v.r * 0.8, v.pos.y, v.pos.z + (Math.random() - 0.5) * v.r * 0.8, 0, 3, 0, 2.2, 40, 60, 0.9, 0.2, 0.04, 0.35);
      }
    }
  }

  /** Team fights are for the pilots: batteries then only guard their own base, and fire less often. */
  baseOnly = false;

  private defend(dt: number): void {
    const g = GUNNERY[this.skill];
    const list: Fighter[] = [];
    for (const f of this.combat.fighters) if (f.alive && !f.invulnerable && !f.aircraft.flight.grounded) list.push(f);
    if (!list.length) return;
    for (const m of this.guns) {
      if (!m.s.alive) continue;
      m.cool -= dt;
      if (m.burst > 0) {
        if (this.tick % 2) continue;
        const tgt = nearestHostile(list, m.muzzle, g.gunRange, m.target.team);
        m.burst = tgt ? m.burst - 1 : 0;
        if (tgt) aimedRound(this.combat, m.target, m.muzzle, tgt, g, m.aim);
      } else if (m.cool <= 0) {
        const tgt = nearestHostile(list, m.muzzle, g.gunRange, m.target.team);
        m.cool = 0.6;
        if (tgt && this.combat.los(m.muzzle, tgt.pos)) {
          m.burst = 12 + Math.floor(Math.random() * 10);
          m.aim.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(g.spread * 1.9);
          m.cool = g.gunCool * (0.9 + Math.random() * 0.7);
        }
      }
    }
    for (const m of this.sams) {
      if (!m.s.alive) continue;
      m.cool -= dt;
      if (m.cool > 0) continue;
      m.cool = 1.5;
      if (!m.radar?.alive) continue;
      const tgt = nearestHostile(list, m.muzzle, g.samRange * (this.baseOnly ? 0.5 : 0.85), m.target.team);
      if (!tgt || tgt.pos.distanceTo(m.muzzle) < 700 || tgt.aircraft.flight.agl < SAM_FLOOR) continue;
      if (tgt.clock - tgt.samAt < g.samGap || this.combat.threats(tgt).length >= 1 || !this.combat.los(m.muzzle, tgt.pos)) continue;
      _v.copy(tgt.pos).sub(m.muzzle).normalize();
      _v.y += 0.35;
      this.combat.launchSam(m.target, m.muzzle, _v, tgt, SITE_SAM);
      for (let i = 0; i < 8; i++) this.smoke.emit(m.muzzle.x, m.muzzle.y - 5, m.muzzle.z, (Math.random() - 0.5) * 22, 2, (Math.random() - 0.5) * 22, 3.5, 3, 12, 0.8, 0.76, 0.7, 0.5, 1.4);
      m.cool = g.samCool * (1.1 + Math.random() * 0.7) * (this.baseOnly ? 2 : 1);
    }
  }

  clear(): void {
    this.world.structures.hooks = null;
    this.combat.sites = [];
    this.targets.length = 0;
    this.fires = [];
    this.fuses = [];
  }
}
