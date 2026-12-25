import { Matrix4, Vector3 } from 'three';
import type { Aircraft } from '../aircraft/Aircraft';
import { DamageModel, type Box, type DamageEvent, type Module, type ModuleKind } from '../damage/DamageModel';
import { PART_IDS, type PartId } from '../damage/parts';
import { clamp } from '../core/math';
import { STORES } from '../data/weapons';
import { Loadout } from './Loadout';
import { newTargetId, segmentSphere } from './Targets';
import type { Attacker, SegHit, Target, Team } from './types';
import { WeaponSystem } from './WeaponSystem';

/** The combat layer implements this so a Fighter can report what happened to it. */
export interface FighterHooks {
  damageEvents(f: Fighter, ev: DamageEvent[], attacker: Attacker | null, weapon: string): void;
  hitEvent(attacker: Attacker | null, victim: Target, damage: number, weapon: string, point: Vector3): void;
}

/** Anything that drives a fighter's controls each tick (human input lives in Game, AI in /ai). */
export interface Brain {
  update(f: Fighter, dt: number): void;
}

export interface Stats {
  kills: number;
  assists: number;
  /** Military buildings destroyed. */
  ground?: number;
  deaths: number;
  shots: number;
  hits: number;
  damage: number;
}

const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _d = new Vector3();

/** For each kind of module a shell crosses: the share of its energy it does as damage there, and the share it carries on with. */
const PENETRATION: Record<ModuleKind, [number, number]> = {
  structure: [0.55, 0.82], wing: [0.85, 0.6], surface: [0.8, 0.65], cockpit: [0.9, 0.45], controls: [0.6, 0.85],
  avionics: [0.8, 0.6], engine: [0.9, 0.3], fuel: [0.75, 0.65], gear: [0.6, 0.6],
};

const SHELL = 3.7;

const rndIn = (a: number, b: number): number => a + Math.random() * (b - a);

/** Where the ray o + d*t (0..tMax) enters a box, or -1. */
function slab(o: Vector3, d: Vector3, bx: Box, tMax: number): number {
  let t0 = 0;
  let t1 = tMax;
  for (let ax = 0; ax < 3; ax++) {
    const oo = ax === 0 ? o.x : ax === 1 ? o.y : o.z;
    const dd = ax === 0 ? d.x : ax === 1 ? d.y : d.z;
    const lo = ax === 0 ? bx.min.x : ax === 1 ? bx.min.y : bx.min.z;
    const hi = ax === 0 ? bx.max.x : ax === 1 ? bx.max.y : bx.max.z;
    if (Math.abs(dd) < 1e-9) {
      if (oo < lo || oo > hi) return -1;
      continue;
    }
    let ta = (lo - oo) / dd;
    let tb = (hi - oo) / dd;
    if (ta > tb) [ta, tb] = [tb, ta];
    if (ta > t0) t0 = ta;
    if (tb < t1) t1 = tb;
    if (t0 > t1) return -1;
  }
  return t0;
}

/**
 * One combatant: the aircraft (flight + visuals) plus module damage, weapons, loadout, stats and team.
 * It is also a Target: weapons hit it through its module hit boxes.
 */
export class Fighter implements Target, Attacker {
  readonly id = newTargetId();
  readonly kind = 'air' as const;
  readonly damage: DamageModel;
  readonly weapons: WeaponSystem;
  loadout: Loadout;
  brain: Brain | null = null;
  hooks: FighterHooks | null = null;
  state: 'alive' | 'wreck' | 'dead' = 'alive';
  respawn = 0;
  /** When (on `clock`) a ship or ground battery last fired a missile at this aircraft. */
  samAt = -99;
  stats: Stats = { kills: 0, assists: 0, deaths: 0, shots: 0, hits: 0, damage: 0 };
  clock = 0;
  recent = new Map<number, { who: Attacker; dmg: number; t: number }>();
  /** Last attacker and weapon, for kill credit. */
  lastHit: { who: Attacker; weapon: string; t: number } | null = null;
  /** Multiplier on incoming damage (the player's difficulty setting). */
  damageScale = 1;
  /** Multiplier on the damage this fighter deals (AI skill; 1 for the player). */
  damageOut = 1;
  /** Engine thrust multiplier for AI pilots (the player always has the full engine). */
  aiThrust = 0.62;
  /** 0..1 gun aim assist and a multiplier on lock speed (set from the player's difficulty). */
  aimAssist = 0;
  lockSpeed = 1;
  /** Lives left (Infinity outside Last Stand). Spent when the aircraft is destroyed with the pilot aboard. */
  lives = Infinity;
  /** Being serviced on the runway: nothing can hurt it. */
  invulnerable = false;
  /** The last landing damaged the aircraft: servicing takes longer. */
  crashLanded = false;
  /** Seconds since the last time this fighter was hit (HUD flash, AI reactions). */
  sinceHit = 99;

  private invFrame = -1;
  private inv = new Matrix4();

  constructor(public name: string, public team: Team, readonly aircraft: Aircraft, readonly isPlayer = false) {
    this.damage = new DamageModel(aircraft.def);
    this.loadout = new Loadout(aircraft.def);
    this.weapons = new WeaponSystem(this);
    this.weapons.rearm();
    this.mountVisuals();
  }

  // ---- Target interface ---------------------------------------------------------------------

  get alive(): boolean {
    return this.state === 'alive';
  }
  get pos(): Vector3 {
    return this.aircraft.flight.pos;
  }
  get vel(): Vector3 {
    return this.aircraft.flight.vel;
  }
  get radius(): number {
    return this.aircraft.def.model.length * 0.66 + 3;
  }
  get rcs(): number {
    return this.aircraft.def.rcs;
  }

  irSignature(): number {
    const f = this.aircraft.flight;
    // afterburner is a beacon; a burning engine is too
    return 0.45 + 0.35 * f.power + 1.5 * f.abLevel + 0.6 * this.damage.fire;
  }

  health(): number {
    return this.state === 'alive' ? this.damage.health() : 0;
  }

  /** World -> local matrix for the current physics state (cached per tick). */
  private ensureFrame(tick: number): void {
    if (this.invFrame === tick) return;
    this.invFrame = tick;
    const f = this.aircraft.flight;
    this.inv.compose(f.pos, f.quat, _c.set(1, 1, 1)).invert();
  }

  tick = 0;
  readonly fxAcc = { smoke: 0, fire: 0, leak: 0, wreck: 0 };

  /** The last shot that connected, in model space: where it went in, which way, and what it went through (hit camera). */
  readonly impact = { entry: new Vector3(), dir: new Vector3(0, 0, 1), length: 0, modules: [] as string[], blast: false };
  private readonly segDir = new Vector3();

  segmentHit(a: Vector3, b: Vector3, out: SegHit): boolean {
    if (segmentSphere(a, b, this.pos, this.radius) < 0) return false;
    this.ensureFrame(this.tick);
    const la = _a.copy(a).applyMatrix4(this.inv);
    const lb = _b.copy(b).applyMatrix4(this.inv);
    this.segDir.copy(lb).sub(la);
    let bestT = Infinity;
    let bestP = 99;
    let bestId = '';
    for (const m of this.damage.modules) {
      if (m.gone) continue;
      for (const bx of m.boxes) {
        const t = slab(la, this.segDir, bx, 1);
        if (t < 0) continue;
        if (t < bestT - 1e-3 || (Math.abs(t - bestT) <= 1e-3 && m.priority < bestP)) {
          bestT = t;
          bestP = m.priority;
          bestId = m.id;
        }
      }
    }
    if (bestT === Infinity) return false;
    out.t = bestT;
    out.point.copy(a).lerp(b, bestT);
    out.moduleId = bestId;
    return true;
  }

  /**
   * A shell goes in at `h.point` and keeps going: everything along its path takes a share, losing energy to each thing it breaks.
   * That is what makes the angle of a shot matter: from behind it meets the engine first, from above the pilot or the tanks.
   */
  hit(h: SegHit, damage: number, attacker: Attacker | null, weapon: string, incendiary: boolean): void {
    if (this.state !== 'alive' || this.invulnerable) return;
    this.ensureFrame(this.tick);
    const scaled = Math.max(0, damage * this.damageScale * ((attacker as { damageOut?: number } | null)?.damageOut ?? 1));
    const entry = _a.copy(h.point).applyMatrix4(this.inv);
    const dir = _b.copy(this.segDir);
    if (dir.lengthSq() < 1e-6) dir.copy(entry).negate();
    dir.normalize();
    entry.addScaledVector(dir, -0.05);
    const reach = this.aircraft.def.model.length;
    const path: { m: Module; t: number }[] = [];
    for (const m of this.damage.modules) {
      if (m.gone) continue;
      let t = Infinity;
      for (const bx of m.boxes) {
        const q = slab(entry, dir, bx, reach);
        if (q >= 0 && q < t) t = q;
      }
      if (t < Infinity) path.push({ m, t });
    }
    path.sort((p, q) => p.t - q.t || p.m.priority - q.m.priority);
    const im = this.impact;
    im.entry.copy(entry);
    im.dir.copy(dir);
    im.blast = false;
    im.modules.length = 0;
    const ev: DamageEvent[] = [];
    // tuned so an accurate one-second burst cripples a fighter and two destroy it
    let energy = scaled * SHELL;
    let last = 0;
    for (const { m, t } of path) {
      if (energy < scaled * SHELL * 0.12 || im.modules.length >= 6) break;
      const [share, keep] = PENETRATION[m.kind];
      ev.push(...this.damage.damage(m, energy * share, incendiary));
      energy *= keep;
      im.modules.push(m.id);
      last = t;
      if (this.damage.dead) break;
    }
    if (path.length === 0) ev.push(...this.damage.damage(this.damage.get(h.moduleId), scaled * SHELL, incendiary));
    im.length = last + 0.4;
    // holes: where it went in, and now and then where it came out
    const model = this.aircraft.model;
    const r = 0.13 + Math.sqrt(damage) * 0.05;
    model.mark?.(entry, r * (0.8 + Math.random() * 0.5), false);
    if (energy > scaled * SHELL * 0.35 && Math.random() < 0.5) model.mark?.(_c.copy(entry).addScaledVector(dir, last + 0.8), r * 1.3, false);
    this.noteAttack(attacker, weapon, scaled);
    this.hooks?.hitEvent(attacker, this, scaled, weapon, h.point);
    if (ev.length) this.hooks?.damageEvents(this, ev, attacker, weapon);
  }

  /** A warhead: a pressure wave that fades with distance, and a cone of fragments that each go through whatever is in the way. */
  blast(point: Vector3, radius: number, warhead: number, attacker: Attacker | null, weapon: string): void {
    if (this.state !== 'alive' || this.invulnerable) return;
    this.ensureFrame(this.tick);
    const local = _d.copy(point).applyMatrix4(this.inv);
    const k0 = this.damageScale * ((attacker as { damageOut?: number } | null)?.damageOut ?? 1);
    const all: DamageEvent[] = [];
    const model = this.aircraft.model;
    let total = 0;
    const near: { m: Module; w: number; p: Vector3 }[] = [];
    let sum = 0;
    for (const m of this.damage.modules) {
      if (m.gone) continue;
      // distance to the nearest of the module's boxes, not its centre: a burst at the wing tip belongs to the wing tip
      let best = Infinity;
      const p = new Vector3();
      for (const bx of m.boxes) {
        _c.copy(local).clamp(bx.min, bx.max);
        const d = _c.distanceTo(local);
        if (d < best) {
          best = d;
          p.copy(_c);
        }
      }
      if (best >= radius) continue;
      const k = Math.pow(1 - best / radius, 2);
      const w = k * k * m.blastWeight;
      near.push({ m, w, p });
      sum += w;
      let amt = warhead * 0.42 * k * m.blastWeight * (0.85 + Math.random() * 0.3) * k0;
      // the pressure alone cannot break a healthy fuselage; the fragments may finish it
      if (m.kind === 'structure') amt = Math.min(amt, m.max * 0.45);
      if (amt <= 0.2) continue;
      total += amt;
      all.push(...this.damage.damage(m, amt));
      if (this.damage.dead) break;
    }
    const im = this.impact;
    if (near.length) {
      near.sort((a, b) => b.w - a.w);
      im.entry.copy(local);
      im.dir.copy(near[0].p).sub(local).normalize();
      im.length = local.distanceTo(near[0].p) + 1;
      im.blast = true;
      im.modules = near.slice(0, 6).map((n) => n.m.id);
      model.mark?.(near[0].p, clamp(warhead / 42, 0.7, 2.6), true);
      const frags = this.damage.dead ? 0 : Math.round(10 + warhead * 0.06);
      const each = ((warhead * 0.62) / frags) * k0 * clamp(sum * 1.6, 0, 1);
      for (let i = 0; i < frags && !this.damage.dead; i++) {
        let r = Math.random() * sum;
        let n = near[0];
        for (const c of near) {
          r -= c.w;
          if (r <= 0) {
            n = c;
            break;
          }
        }
        const bx = n.m.boxes[Math.floor(Math.random() * n.m.boxes.length)];
        _c.set(rndIn(bx.min.x, bx.max.x), rndIn(bx.min.y, bx.max.y), rndIn(bx.min.z, bx.max.z)).lerp(n.p, 0.45);
        model.mark?.(_c, 0.14 + Math.random() * 0.22, false);
        total += each;
        all.push(...this.damage.damage(n.m, each * (0.5 + Math.random()), Math.random() < 0.05));
      }
    }
    if (total > 0) {
      this.noteAttack(attacker, weapon, total);
      this.hooks?.hitEvent(attacker, this, total, weapon, point);
    }
    if (all.length) this.hooks?.damageEvents(this, all, attacker, weapon);
  }

  private noteAttack(attacker: Attacker | null, weapon: string, dmg: number): void {
    this.sinceHit = 0;
    if (!attacker || attacker.id === this.id) return;
    const e = this.recent.get(attacker.id) ?? { who: attacker, dmg: 0, t: 0 };
    e.dmg += dmg;
    e.t = this.clock;
    this.recent.set(attacker.id, e);
    this.lastHit = { who: attacker, weapon, t: this.clock };
  }

  /** Who killed us and who helped (recent damage dealers). */
  credit(): { killer: Attacker | null; weapon: string; assists: Attacker[] } {
    const killer = this.lastHit && this.clock - this.lastHit.t < 25 ? this.lastHit.who : null;
    const assists: Attacker[] = [];
    for (const e of this.recent.values()) {
      if (e.who.id !== killer?.id && this.clock - e.t < 25 && e.dmg >= 12) assists.push(e.who);
    }
    return { killer, weapon: this.lastHit?.weapon ?? '', assists };
  }

  // ---- per-tick simulation hooks --------------------------------------------------------------

  /**
   * Before the flight model steps: tick damage (fires, leaks), burn fuel and turn the damage state and the
   * weight/drag of external stores into flight multipliers.
   */
  prePhysics(dt: number): void {
    this.clock += dt;
    this.sinceHit += dt;
    this.tick++;
    const ac = this.aircraft;
    const f = ac.flight;
    if (this.state !== 'alive') return;
    ac.bayTimer = Math.max(0, ac.bayTimer - dt);
    const ev = this.damage.update(dt, f.speed, ac.controls.throttle);
    if (!this.damage.dead && !f.grounded) ev.push(...this.damage.overstress(f.gLoad, ac.def.flight.gLimit, dt));
    if (ev.length) this.hooks?.damageEvents(this, ev, null, 'fire');
    // fuel: AB burns it fast, a leak faster still
    const burn = 0.00062 * (0.25 + f.power * 0.75) + 0.0016 * f.abLevel;
    this.damage.fuel = Math.max(0, this.damage.fuel - burn * dt);
    this.damage.applyTo(f.mods, this.damage.fuel > 0);
    // external stores cost speed and thrust (internal bays are free)
    let ext = 0;
    const st = this.loadout.arm.stations;
    for (let i = 0; i < this.weapons.items.length; i++) {
      const id = this.weapons.items[i];
      if (id && !st[i].internal) ext += STORES[id].weight;
    }
    const w = ext / Math.max(1, this.loadout.arm.payload);
    f.mods.drag *= 1 + 0.12 * w;
    f.mods.thrust *= 1 - 0.04 * w;
    // AI pilots keep the older, gentler engine response: they fly the same fights, just not quite as punchy as the player
    if (!this.isPlayer) f.mods.thrust *= this.aiThrust;
  }

  /** Visuals for stores on pylons. */
  mountVisuals(): void {
    const m = this.aircraft.model as { mountStores?: (items: (string | null)[], arm: unknown) => void };
    m.mountStores?.(this.loadout.items, this.loadout.arm);
  }

  hideStore(i: number): void {
    (this.aircraft.model as { setStoreVisible?: (i: number, v: boolean) => void }).setStoreVisible?.(i, false);
  }

  /** Hide a ripped-off part on the model. Returns false if the model has no separable parts. */
  ripPart(part: PartId): boolean {
    const model = this.aircraft.model;
    if (!model.parts?.[part].visible) return false;
    model.setPart?.(part, false);
    return true;
  }

  /** Parts still on the aircraft. */
  attached(): PartId[] {
    return PART_IDS.filter((id) => this.damage.has(id) && !this.damage.get(id).gone);
  }

  /** Is there structural damage (as opposed to just empty weapons and tanks)? */
  needsRepair(): boolean {
    return this.crashLanded || this.damage.fire > 0 || this.damage.leaking || this.damage.modules.some((m) => m.gone || m.hp < m.max - 0.01);
  }

  /**
   * A hard landing, belly landing or off-runway touchdown that did not destroy the aircraft: it breaks things in proportion
   * to how far past the landing limits it was. Severity 1 is exactly at the limit of a clean landing.
   */
  landingDamage(severity: number, belly: boolean, rough: boolean): void {
    if (this.state !== 'alive') return;
    const over = Math.max(0, severity - 1);
    const amount = Math.min(0.8, 0.04 + over * 0.32 + (belly ? 0.1 : 0) + (rough ? 0.04 : 0));
    const hit = (id: string, k: number): DamageEvent[] => {
      const m = this.damage.get(id);
      return m.gone ? [] : this.damage.damage(m, m.max * amount * k);
    };
    const ev: DamageEvent[] = [];
    // the gear takes the impact, but only a belly landing or a truly savage touchdown tears it off: anything short of that
    // weakens it (and a service puts it right), so an ordinary hard landing no longer leaves you without wheels
    const gear = this.damage.get('gear');
    if (!gear.gone) {
      if (belly || severity > 1.9) ev.push(...this.damage.damage(gear, gear.max * 2));
      else ev.push(...this.damage.damage(gear, gear.max * Math.min(0.6, 0.12 + over * 0.45)));
    }
    ev.push(...hit('mid', 0.55), ...hit('nose', 0.3));
    for (const e of this.damage.byKind('engine')) ev.push(...hit(e.id, belly ? 0.55 : 0.3));
    ev.push(...hit('wingLi', 0.3), ...hit('wingRi', 0.3), ...hit('fuelA', 0.35));
    this.crashLanded = true;
    this.sinceHit = 0;
    if (ev.length) this.hooks?.damageEvents(this, ev, null, 'Crash landing');
  }

  /** Does anything need repairing, refuelling or reloading? */
  needsService(): boolean {
    const w = this.weapons;
    const def = this.aircraft.def;
    const st = this.loadout.arm.stations;
    for (let i = 0; i < this.loadout.items.length; i++) if (this.loadout.items[i] !== w.items[i]) return true;
    void st;
    for (let i = 0; i < w.items.length; i++) {
      const id = w.items[i];
      if (id && STORES[id].kind === 'rocket' && w.podLeft[i] < (STORES[id] as { count: number }).count) return true;
    }
    return this.damage.health() < 0.999 || this.damage.fuel < 0.99 || w.gunAmmo < def.gun.rounds || w.flares < def.countermeasures.flares || w.chaff < def.countermeasures.chaff
      || this.damage.modules.some((m) => m.hp < m.max - 0.01) || this.damage.fire > 0 || this.damage.leaking;
  }

  /** Repair, refuel and rearm without touching position or life state (landing on a friendly runway). */
  service(): void {
    this.crashLanded = false;
    this.invulnerable = false;
    this.damage.repair();
    this.weapons.rearm();
    (this.aircraft.model as { restoreParts?: () => void }).restoreParts?.();
    (this.aircraft.model as { showAllStores?: () => void }).showAllStores?.();
  }

  /** Full repair and rearm, used on respawn. */
  reset(): void {
    this.service();
    this.state = 'alive';
    this.crashLanded = false;
    this.recent.clear();
    this.lastHit = null;
    this.aircraft.flight.wreck = false;
    this.aircraft.flight.crashed = null;
    this.aircraft.object.visible = true;
  }
}
