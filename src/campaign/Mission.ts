import { Vector3 } from 'three';
import type { Fleet } from '../naval/Fleet';
import type { SiteTarget } from '../ground/GroundWar';
import type { Skirmish } from '../ai/Skirmish';
import type { Fighter } from '../weapons/Fighter';
import type { Target } from '../weapons/types';
import type { Goal, MissionDef, Probe, StageDef } from './types';

export interface Marker {
  pos: Vector3;
  label: string;
  /** go = fly here, hit = destroy, guard = keep alive. */
  kind: 'go' | 'hit' | 'guard';
  /** An aircraft, which has a mark of its own on the HUD. */
  air?: boolean;
}

export interface GoalView {
  text: string;
  hint: string;
  /** "2 / 4" or a percentage, or empty. */
  progress: string;
  done: boolean;
}

export interface MissionWorld {
  player: Fighter;
  skirmish: Skirmish;
  fleet: Fleet | null;
  sites: SiteTarget[];
  probe: Probe;
  groundAt(x: number, z: number): number;
  /** Stopped on a friendly runway or deck. */
  landed(): boolean;
  strips: { x: number; z: number; y: number; name: string }[];
  say(who: string, text: string): void;
  onStage(first: boolean): void;
}

/** Runs one mission: which stage is on, what counts as done, what loses it. It reads the world and never moves anything itself. */
export class Mission {
  stage = -1;
  time = 0;
  stageTime = 0;
  over = false;
  won = false;
  reason = '';
  losses = 0;
  readonly sets: Record<string, SiteTarget[]> = {};
  private latched = new Set<Goal>();
  private airborne = false;
  private wait = 0;
  private spawned = new Set<string>();
  private warned = new Set<string>();

  constructor(readonly def: MissionDef, private w: MissionWorld) {
    for (const [id, s] of Object.entries(def.sets ?? {})) {
      const d = (t: SiteTarget): number => Math.hypot(t.pos.x - s.x, t.pos.z - s.z);
      const list = w.sites.filter((t) => s.ids.includes(t.s.def.id) && d(t) <= s.r).sort((a, b) => d(a) - d(b));
      this.sets[id] = s.max ? list.slice(0, s.max) : list;
    }
    const later = new Set(def.stages.flatMap((s) => s.spawn ?? []));
    for (const f of def.flights) if (!later.has(f.id)) this.spawn(f.id);
    this.next();
  }

  get current(): StageDef | null {
    return this.def.stages[this.stage] ?? null;
  }

  private spawn(id: string): void {
    const f = this.def.flights.find((x) => x.id === id);
    if (!f || this.spawned.has(id)) return;
    this.spawned.add(id);
    const set = f.strike ? this.sets[f.strike] : null;
    this.w.skirmish.addFlight(f, this.w.player, set ? () => set.find((t) => t.alive) ?? null : null);
  }

  private next(): void {
    this.stage++;
    this.stageTime = 0;
    this.latched.clear();
    const p = this.w.probe;
    p.t = p.airKills = p.groundKills = p.missileKills = p.flares = p.bombs = p.moves = 0;
    const s = this.current;
    if (!s) {
      this.finish(true, 'All objectives complete');
      return;
    }
    for (const id of s.spawn ?? []) this.spawn(id);
    for (const [who, text] of s.say ?? []) this.w.say(who, text);
    this.w.onStage(this.stage === 0);
  }

  private finish(won: boolean, why: string): void {
    if (this.over) return;
    this.over = true;
    this.won = won;
    this.reason = why;
    if (won) this.w.say(...this.def.done);
  }

  abort(why: string): void {
    this.finish(false, why);
  }

  private flightLeft(id: string): Fighter[] {
    return this.w.skirmish.flight(id).filter((f) => f.alive);
  }

  private sunk(what: 'escorts' | 'carrier'): number {
    const ships = this.w.fleet?.ships.filter((s) => s.team === 'red' && (what === 'carrier') === (s.shipKind === 'carrier')) ?? [];
    return ships.filter((s) => !s.alive).length;
  }

  /** How far along a goal is: [done, needed]. */
  private count(g: Goal): [number, number] {
    const p = this.w.player;
    switch (g.kind) {
      case 'kill': {
        const all = this.w.skirmish.flight(g.flight);
        return [all.filter((f) => !f.alive).length, Math.max(1, all.length)];
      }
      case 'destroy': {
        const l = this.sets[g.set] ?? [];
        const need = Math.min(g.count ?? l.length, l.length);
        return [Math.min(need, l.filter((t) => !t.alive).length), need];
      }
      case 'sink': return [Math.min(g.count ?? 1, this.sunk(g.what)), g.count ?? 1];
      case 'reach': {
        const near = p.alive && Math.hypot(p.pos.x - g.x, p.pos.z - g.z) < g.r;
        const low = !g.below || p.aircraft.flight.agl < g.below;
        const high = !g.alt || Math.abs(p.pos.y - g.alt) < g.r;
        return [near && low && high ? 1 : 0, 1];
      }
      case 'land': return [this.airborne && this.w.landed() ? 1 : 0, 1];
      case 'hold': return [Math.min(g.seconds, this.stageTime), g.seconds];
      case 'check': return [Math.max(0, Math.min(1, g.test(this.w.probe))), 1];
    }
  }

  update(dt: number): void {
    if (this.over) return;
    this.time += dt;
    this.stageTime += dt;
    this.w.probe.t = this.stageTime;
    if (this.w.player.alive && this.w.player.aircraft.flight.agl > 40) this.airborne = true;
    for (const k of this.def.keep ?? []) {
      if (k.flight && !this.spawned.has(k.flight)) continue;
      const left = k.flight ? this.flightLeft(k.flight).length : (this.sets[k.set!] ?? []).filter((t) => t.alive).length;
      if (left < k.min) {
        this.finish(false, `Lost: ${k.text}`);
        return;
      }
      if (left === k.min && !this.warned.has(k.text) && (k.flight ? this.w.skirmish.flight(k.flight).length : (this.sets[k.set!] ?? []).length) > k.min) {
        this.warned.add(k.text);
        this.w.say('AWACS', `We cannot lose another: ${k.text.toLowerCase()}.`);
      }
    }
    const s = this.current;
    if (!s) return;
    let all = true;
    for (const g of s.goals) {
      if (this.latched.has(g)) continue;
      const [a, b] = this.count(g);
      if (a >= b) this.latched.add(g);
      else all = false;
    }
    // a short pause between stages, so the last kill can be enjoyed
    if (!all) this.wait = 0;
    else if ((this.wait += dt) > 1.6) {
      this.wait = 0;
      this.next();
    }
  }

  goals(): GoalView[] {
    const s = this.current;
    if (!s) return [];
    return s.goals.map((g) => {
      const done = this.latched.has(g);
      const [a, b] = done ? [1, 1] : this.count(g);
      const left = Math.ceil(b - a);
      const progress = done ? '' : g.kind === 'hold' ? `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}` : g.kind === 'check' ? (a > 0 ? `${Math.floor(a * 100)}%` : '') : b > 1 ? `${a} / ${b}` : '';
      return { text: g.text, hint: g.hint ?? '', progress, done };
    });
  }

  /** What the current goals want hit, nearest to the player first (for automatic target selection). */
  targets(): Target[] {
    const out: Target[] = [];
    for (const g of this.current?.goals ?? []) {
      if (this.latched.has(g)) continue;
      if (g.kind === 'destroy') out.push(...(this.sets[g.set] ?? []).filter((t) => t.alive));
      else if (g.kind === 'kill') out.push(...this.flightLeft(g.flight));
      else if (g.kind === 'sink') out.push(...(this.w.fleet?.ships.filter((s) => s.alive && s.team === 'red' && (g.what === 'carrier') === (s.shipKind === 'carrier')) ?? []));
    }
    const p = this.w.player.pos;
    return out.sort((a, b) => a.pos.distanceToSquared(p) - b.pos.distanceToSquared(p));
  }

  private pool: Vector3[] = [];

  /** Places to show on the HUD and the map. */
  markers(): Marker[] {
    const out: Marker[] = [];
    for (const [i, g] of (this.current?.goals ?? []).entries()) {
      if (this.latched.has(g)) continue;
      const v = (this.pool[i] ??= new Vector3());
      if (g.kind === 'reach') out.push({ pos: v.set(g.x, g.alt ?? this.w.groundAt(g.x, g.z) + (g.below ? g.below * 0.6 : 120), g.z), label: 'WAYPOINT', kind: 'go' });
      else if (g.kind === 'land') {
        const p = this.w.player.pos;
        const s = [...this.w.strips].sort((a, b) => Math.hypot(a.x - p.x, a.z - p.z) - Math.hypot(b.x - p.x, b.z - p.z))[0];
        if (s) out.push({ pos: v.set(s.x, s.y + 20, s.z), label: s.name.toUpperCase(), kind: 'go' });
      }
    }
    for (const t of this.targets().slice(0, 6)) out.push({ pos: t.pos, label: t.name.toUpperCase(), kind: 'hit', air: t.kind === 'air' });
    for (const k of this.def.keep ?? []) {
      if (k.flight) for (const f of this.flightLeft(k.flight)) out.push({ pos: f.pos, label: f.name.toUpperCase(), kind: 'guard' });
      else {
        const t = (this.sets[k.set!] ?? []).find((x) => x.alive);
        if (t) out.push({ pos: t.pos, label: 'DEFEND', kind: 'guard' });
      }
    }
    return out;
  }

  /** The extra objectives, and whether each was met (only meaningful once the mission is over). */
  bonuses(): { text: string; done: boolean }[] {
    return this.def.bonus.map((b) => {
      let done = false;
      if (b.kind === 'time') done = this.time <= b.seconds;
      else if (b.kind === 'noloss') done = this.losses === 0;
      else if (b.kind === 'kills') done = this.w.player.stats.kills >= b.count;
      else if (b.kind === 'wing') done = this.def.flights.filter((f) => f.wing && this.spawned.has(f.id)).every((f) => this.flightLeft(f.id).length === f.jets.length);
      else {
        const l = this.sets[b.set] ?? [];
        done = l.length > 0 && l.filter((t) => !t.alive).length >= (b.count ?? l.length);
      }
      return { text: b.text, done: this.won && done };
    });
  }

  get stars(): number {
    return this.won ? 1 + this.bonuses().filter((b) => b.done).length : 0;
  }
}
