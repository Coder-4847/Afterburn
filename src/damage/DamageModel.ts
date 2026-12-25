import { Vector3 } from 'three';
import type { AircraftDef } from '../aircraft/AircraftDef';
import { secAt } from '../aircraft/sections';
import type { FlightMods } from '../flight/FlightModel';
import { clamp, lerp } from '../core/math';
import { PART_LABEL, cutsFor, subtree, type PartId } from './parts';

export type ModuleKind = 'structure' | 'wing' | 'surface' | 'cockpit' | 'controls' | 'avionics' | 'engine' | 'fuel' | 'gear';

export interface Box {
  min: Vector3;
  max: Vector3;
}

export interface Module {
  id: string;
  kind: ModuleKind;
  label: string;
  hp: number;
  max: number;
  boxes: Box[];
  /** Local-space centre (effects, blast distance). */
  center: Vector3;
  /** Lower number wins when a shot enters two boxes at once. */
  priority: number;
  /** How much of a blast's energy this module takes. */
  blastWeight: number;
  /** The visible piece of airframe this module is (or sits in). */
  part: PartId;
  /** Torn off. */
  gone: boolean;
}

/** Things that happened because of damage; the combat layer turns them into smoke, fire, debris and messages. */
export type DamageEvent =
  | { type: 'rip'; part: PartId; parts: PartId[] }
  | { type: 'engine-fire'; engine: number }
  | { type: 'engine-out'; engine: number }
  | { type: 'controls-out' }
  | { type: 'radar-out' }
  | { type: 'leak' }
  | { type: 'gear-lost' }
  | { type: 'fire' }
  | { type: 'extinguished' }
  | { type: 'pilot-hit' }
  | { type: 'pilot-killed' }
  | { type: 'destroyed'; reason: string; breakup?: PartId; explode?: boolean };

const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): Box => ({
  min: new Vector3(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1)),
  max: new Vector3(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1)),
});

/**
 * Module damage in the War Thunder manner: about twenty modules per jet. The structure (nose, centre, tail section, inner and outer
 * wing panels, every control surface) surrounds the internals (pilot, control runs, radar, engines, two fuel tanks), and a shell damages
 * whatever its path crosses. What breaks changes how the aircraft flies, and any structural piece can tear off.
 */
export class DamageModel {
  modules: Module[] = [];
  /** 0..1 fire intensity, and where it is burning (local space). */
  fire = 0;
  readonly fireAt = new Vector3();
  leaking = false;
  pilotAlive = true;
  dead = false;
  deathReason = '';
  /** Fuel level 0..1 (leaks drain it faster). */
  fuel = 1;
  private extinguishTimer = 0;
  private burnTime = 0;
  private byId = new Map<string, Module>();
  private firePart: PartId = 'mid';

  constructor(readonly def: AircraftDef, private rng: () => number = Math.random) {
    this.build();
  }

  private build(): void {
    const m = this.def.model;
    const L = m.length;
    const hp = this.def.hp;
    const cut = cutsFor(this.def);
    const zAt = (f: number) => -L / 2 + f * L;
    const fAt = (z: number) => (z + L / 2) / L;
    const add = (id: string, kind: ModuleKind, label: string, frac: number, boxes: Box[], priority: number, blastWeight: number, part: PartId): void => {
      const c = new Vector3();
      for (const b of boxes) c.add(b.min).add(b.max);
      c.multiplyScalar(0.5 / boxes.length);
      const mod = { id, kind, label, hp: hp * frac, max: hp * frac, boxes, center: c, priority, blastWeight, part, gone: false };
      this.modules.push(mod);
      this.byId.set(id, mod);
    };
    /** Half width / top / bottom of everything at a station: the fuselage plus nacelles. */
    const body = (f: number) => {
      const s = secAt(m, f);
      let hw = s.hw;
      let top = s.top;
      let bot = s.bot;
      for (const p of m.pods ?? []) {
        const r = p.rings;
        if (f < r[0][0] || f > r[r.length - 1][0]) continue;
        let i = 0;
        while (i < r.length - 2 && f > r[i + 1][0]) i++;
        const t = clamp((f - r[i][0]) / (r[i + 1][0] - r[i][0] || 1), 0, 1);
        hw = Math.max(hw, p.x + lerp(r[i][1], r[i + 1][1], t));
        top = Math.max(top, lerp(r[i][3] + r[i][2], r[i + 1][3] + r[i + 1][2], t));
        bot = Math.min(bot, lerp(r[i][3] - (r[i][4] ?? r[i][2]), r[i + 1][3] - (r[i + 1][4] ?? r[i + 1][2]), t));
      }
      return { hw, top, bot };
    };
    const hull = (z0: number, z1: number, n: number): Box[] => {
      const out: Box[] = [];
      for (let i = 0; i < n; i++) {
        const a = z0 + ((z1 - z0) * i) / n;
        const b = z0 + ((z1 - z0) * (i + 1)) / n;
        const s = body(clamp(fAt((a + b) / 2), 0.02, 0.98));
        out.push(box(-s.hw, s.bot, a, s.hw, s.top, b));
      }
      return out;
    };

    // ---- internals (checked first: small boxes inside the structure) ----
    const cz = zAt(m.canopyZ);
    const clen = m.canopyLen ?? 2;
    const sec = secAt(m, m.canopyZ + (clen * 0.4) / L);
    add('pilot', 'cockpit', 'Pilot', 0.24, [box(-0.36, sec.top - 0.55, cz + clen * 0.28, 0.36, sec.top + 0.45, cz + clen * 0.72)], 0, 0.1, 'nose');
    add('avionics', 'avionics', 'Radar', 0.2, [box(-0.32, sec.yc - 0.3, zAt(0.045), 0.32, sec.yc + 0.3, cz - 0.3)], 1, 0.3, 'nose');
    const midS = secAt(m, fAt((cut.zNose + cut.zAft) / 2));
    add('controls', 'controls', 'Flight controls', 0.24, [box(-0.16, midS.top - 0.42, cut.zNose - 0.6, 0.16, midS.top - 0.08, zAt(0.93))], 1, 0.25, 'mid');
    const zm = (cut.zNose + cut.zAft) / 2;
    const fw = midS.hw * 0.62;
    add('fuelF', 'fuel', 'Forward tank', 0.36, [box(-fw, midS.yc - midS.hh * 0.5, cut.zNose + 0.1, fw, midS.yc + midS.hh * 0.75, zm - 0.1)], 2, 0.6, 'mid');
    add('fuelA', 'fuel', 'Main tank', 0.4, [box(-fw, midS.yc - midS.hh * 0.6, zm + 0.1, fw, midS.yc + midS.hh * 0.7, cut.zAft - 0.1)], 2, 0.6, 'mid');
    const ex = m.engines === 1 ? [0] : [-(m.engineSpacing ?? 0.7), m.engineSpacing ?? 0.7];
    const tail = m.sections[m.sections.length - 1];
    const ey = m.nozzleY ?? tail[3];
    ex.forEach((x, i) => {
      const r = m.nozzleRadius * 1.05;
      add(`engine${i}`, 'engine', m.engines === 1 ? 'Engine' : i === 0 ? 'Left engine' : 'Right engine', m.engines === 1 ? 0.5 : 0.42, [box(x - r, ey - r, cut.zAft + 0.2, x + r, ey + r, L / 2 + 0.3)], 2, 0.8, 'aft');
    });

    // ---- structure ----
    add('nose', 'structure', PART_LABEL.nose, 0.75, hull(-L / 2, cut.zNose, 4), 6, 0.7, 'nose');
    add('mid', 'structure', PART_LABEL.mid, 1.15, hull(cut.zNose, cut.zAft, 3), 6, 0.9, 'mid');
    add('aft', 'structure', PART_LABEL.aft, 0.85, hull(cut.zAft, L / 2, 3), 6, 0.8, 'aft');

    // ---- wings: slices that follow the sweep, so a shot past the leading edge is a miss ----
    const w = m.wing;
    const z0 = zAt(w.zRoot);
    const half = w.span / 2 - cut.xRoot;
    const slices = (s: number, t0: number, t1: number, c0: number, c1: number, n: number): Box[] => {
      const out: Box[] = [];
      for (let i = 0; i < n; i++) {
        const a = lerp(t0, t1, i / n);
        const b = lerp(t0, t1, (i + 1) / n);
        const t = (a + b) / 2;
        const le = z0 + w.sweep * t;
        const ch = lerp(w.rootChord, w.tipChord, t);
        const y = w.y + half * t * w.dihedral;
        const th = 0.16 + w.thickness * 0.5;
        out.push(box(s * (cut.xRoot + half * a), y - th, le + ch * c0, s * (cut.xRoot + half * b), y + th, le + ch * c1));
      }
      return out;
    };
    for (const s of [-1, 1]) {
      const S = s < 0 ? 'L' : 'R';
      const wi = `wing${S}i` as PartId;
      const wo = `wing${S}o` as PartId;
      const ail = `ail${S}` as PartId;
      const flap = `flap${S}` as PartId;
      add(ail, 'surface', PART_LABEL[ail], 0.17, slices(s, cut.tWing, 0.98, 0.73, 1.02, 3), 3, 0.35, ail);
      add(flap, 'surface', PART_LABEL[flap], 0.2, slices(s, 0, cut.tWing, 0.73, 1.02, 2), 3, 0.3, flap);
      add(wi, 'wing', PART_LABEL[wi], 0.72, slices(s, 0, cut.tWing, 0, 0.75, 3), 5, 0.55, wi);
      add(wo, 'wing', PART_LABEL[wo], 0.42, slices(s, cut.tWing, 1, -0.02, 0.75, 4), 5, 0.6, wo);
    }

    // ---- tail and canard surfaces, one module each ----
    const plane = (t: { zRoot: number; rootChord: number; tipChord: number; span: number; sweep: number; y: number; dihedral?: number; xRoot?: number }, ids: [PartId, PartId], frac: number, bw: number): void => {
      const tz = zAt(t.zRoot);
      const xr = t.xRoot ?? secAt(m, t.zRoot + 0.04).hw * 0.82;
      const hs = t.span / 2 - xr;
      [-1, 1].forEach((s, k) => {
        const bs: Box[] = [];
        for (let i = 0; i < 3; i++) {
          const u = (i + 0.5) / 3;
          const y = t.y + hs * u * (t.dihedral ?? 0);
          const le = tz + t.sweep * u;
          bs.push(box(s * (xr + (hs * i) / 3), y - 0.22, le, s * (xr + (hs * (i + 1)) / 3), y + 0.22, le + lerp(t.rootChord, t.tipChord, u)));
        }
        add(ids[k], 'surface', PART_LABEL[ids[k]], frac, bs, 4, bw, ids[k]);
      });
    };
    if (m.hstab) plane(m.hstab, ['stabL', 'stabR'], 0.3, 0.45);
    if (m.canard) plane(m.canard, ['canL', 'canR'], 0.24, 0.35);
    const upper = m.fins.filter((f) => f.height > 0);
    const f0 = upper[0];
    if (f0) {
      const fz = zAt(f0.zRoot);
      const s0 = secAt(m, f0.zRoot + 0.05);
      const yb = f0.y ?? s0.top - 0.14;
      for (const s of f0.x === 0 ? [0] : [-1, 1]) {
        const bs: Box[] = [];
        for (let i = 0; i < 3; i++) {
          const u = (i + 0.5) / 3;
          const x = s * (f0.x + Math.sin(f0.cant) * f0.height * u);
          const le = fz + f0.sweep * u;
          bs.push(box(x - 0.24, yb + (f0.height * i) / 3, le, x + 0.24, yb + (f0.height * (i + 1)) / 3, le + lerp(f0.rootChord, f0.tipChord, u)));
        }
        const id: PartId = s === 0 ? 'fin' : s < 0 ? 'finL' : 'finR';
        add(id, 'surface', PART_LABEL[id], s === 0 ? 0.4 : 0.32, bs, 4, 0.45, id);
      }
    }

    // landing gear: low under the fuselage, so shots from below and hard landings can break it
    add('gear', 'gear', 'Landing gear', 0.2, [box(-midS.hw * 0.9, midS.bot - 0.3, zAt(0.5), midS.hw * 0.9, midS.bot + 0.15, zAt(0.62))], 4, 0.3, 'mid');
  }

  get(id: string): Module {
    return this.byId.get(id)!;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  byKind(kind: ModuleKind): Module[] {
    return this.modules.filter((m) => m.kind === kind);
  }

  /** Fraction (0..1) of a module's health left. A module this airframe does not have counts as intact. */
  ratio(id: string): number {
    const m = this.byId.get(id);
    if (!m) return 1;
    return m.gone ? 0 : clamp(m.hp / m.max, 0, 1);
  }

  /** What is wrong, in words and effects, worst first (for the HUD damage list). */
  report(): { label: string; ratio: number; effect: string }[] {
    const out: { label: string; ratio: number; effect: string }[] = [];
    for (const m of this.modules) {
      const r = m.gone ? 0 : clamp(m.hp / m.max, 0, 1);
      if (r > 0.88 && !m.gone) continue;
      let effect = '';
      switch (m.kind) {
        case 'engine': effect = r <= 0 ? 'engine out' : `thrust ${Math.round(Math.pow(r, 0.7) * 100)}%`; break;
        case 'wing': effect = m.gone ? 'torn off' : r < 0.4 ? 'about to fail: ease the G' : 'less lift'; break;
        case 'surface': effect = m.gone ? 'gone' : r < 0.4 ? 'barely answering' : 'less authority'; break;
        case 'controls': effect = r <= 0 ? 'controls failing' : 'sluggish controls'; break;
        case 'avionics': effect = r <= 0 ? 'radar dead' : 'slow lock'; break;
        case 'gear': effect = m.gone ? 'belly landing only' : 'gear weakened'; break;
        case 'fuel': effect = this.leaking ? 'leaking' : 'tank damaged'; break;
        case 'cockpit': effect = 'pilot wounded'; break;
        case 'structure': effect = r < 0.35 ? 'close to breaking' : 'structure weakened'; break;
      }
      out.push({ label: m.label, ratio: r, effect });
    }
    return out.sort((a, b) => a.ratio - b.ratio);
  }

  /** Overall condition for the target box / HUD, weighting what actually keeps you flying. */
  health(): number {
    if (this.dead) return 0;
    const engines = this.byKind('engine');
    const eng = engines.reduce((s, e) => s + this.ratio(e.id), 0) / engines.length;
    const wing = (this.ratio('wingLi') + this.ratio('wingRi') + 0.5 * this.ratio('wingLo') + 0.5 * this.ratio('wingRo')) / 3;
    const hull = 0.5 * this.ratio('mid') + 0.25 * this.ratio('nose') + 0.25 * this.ratio('aft');
    return clamp(0.42 * hull + 0.18 * eng + 0.2 * wing + 0.08 * this.ratio('controls') + 0.07 * this.ratio('pilot') + 0.05 * this.ratio('fuelA'), 0, 1);
  }

  private startFire(at: Vector3, part: PartId, k: number): void {
    this.fire = Math.max(this.fire, k);
    this.fireAt.copy(at);
    this.firePart = part;
    this.burnTime = 0;
  }

  /** Tear a part off, with everything attached to it. */
  tear(part: PartId, ev: DamageEvent[]): void {
    const parts: PartId[] = [];
    for (const id of subtree(part)) {
      const m = this.byId.get(id);
      if (!m || m.gone) continue;
      m.gone = true;
      m.hp = 0;
      parts.push(id);
    }
    if (parts.length) ev.push({ type: 'rip', part, parts });
  }

  /** Apply damage to one module and return what it caused. */
  damage(m: Module, amount: number, incendiary = false): DamageEvent[] {
    const ev: DamageEvent[] = [];
    if (this.dead || amount <= 0 || m.gone) return ev;
    const before = m.hp / m.max;
    m.hp = Math.max(0, m.hp - amount);
    const after = m.hp / m.max;

    switch (m.kind) {
      case 'cockpit':
        if (m.hp <= 0) {
          this.pilotAlive = false;
          ev.push({ type: 'pilot-killed' });
          this.kill('Pilot killed', ev);
        } else if (before > 0.6 && after <= 0.6) ev.push({ type: 'pilot-hit' });
        break;
      case 'controls':
        if (m.hp <= 0 && before > 0) ev.push({ type: 'controls-out' });
        break;
      case 'avionics':
        if (m.hp <= 0 && before > 0) ev.push({ type: 'radar-out' });
        break;
      case 'surface':
        if (m.hp <= 0) this.tear(m.id as PartId, ev);
        break;
      case 'wing':
        if (m.hp <= 0) {
          this.tear(m.id as PartId, ev);
          // half a wing can be flown home; a whole one cannot
          if (m.id === 'wingLi' || m.id === 'wingRi') this.kill(m.id === 'wingLi' ? 'Left wing torn off' : 'Right wing torn off', ev);
        }
        break;
      case 'gear':
        if (m.hp <= 0) {
          m.gone = true;
          ev.push({ type: 'gear-lost' });
        }
        break;
      case 'engine': {
        const i = this.byKind('engine').indexOf(m);
        if (after <= 0 && before > 0) ev.push({ type: 'engine-out', engine: i });
        if (after < 0.38 && before >= 0.38 && this.fire < 0.5 && this.rng() < 0.7) {
          this.startFire(_c.copy(m.center), 'aft', 0.7);
          ev.push({ type: 'engine-fire', engine: i });
        }
        break;
      }
      case 'fuel':
        if (after < 0.62 && !this.leaking) {
          this.leaking = true;
          ev.push({ type: 'leak' });
        }
        if (this.fire < 0.3 && this.rng() < (incendiary ? 0.4 : this.leaking ? 0.12 : 0.03)) {
          this.startFire(m.center, 'mid', 0.6);
          ev.push({ type: 'fire' });
        }
        if (after <= 0 && before > 0 && this.fuel > 0.15 && this.rng() < 0.45) this.kill('Fuel tank explosion', ev, 'mid', true);
        break;
      case 'structure':
        if (m.hp <= 0) this.kill(m.id === 'nose' ? 'Nose section torn off' : m.id === 'aft' ? 'Tail section torn off' : 'Broke in two', ev, m.id as PartId);
        break;
    }
    return ev;
  }

  private kill(reason: string, ev: DamageEvent[], breakup?: PartId, explode = false): void {
    if (this.dead) return;
    this.dead = true;
    this.deathReason = reason;
    ev.push({ type: 'destroyed', reason, breakup, explode });
  }

  /** G load on a hurt airframe: a wing that is nearly shot through folds if it is pulled hard. */
  overstress(g: number, limit: number, dt: number): DamageEvent[] {
    if (this.dead) return [];
    const load = Math.abs(g) / Math.max(4, limit);
    for (const id of ['wingLi', 'wingRi', 'wingLo', 'wingRo', 'aft'] as const) {
      const m = this.byId.get(id)!;
      if (m.gone) continue;
      const r = m.hp / m.max;
      if (r >= 0.4) continue;
      const safe = 0.35 + 1.1 * r; // at 40% it holds about 0.8 of the limit, at 10% barely half
      if (load > safe) {
        const ev = this.damage(m, m.max * (load - safe) * 1.1 * dt);
        if (ev.length) return ev;
      }
    }
    return [];
  }

  /** Time-based effects: fire burns, fuel drains, fires may go out when you fly fast. */
  update(dt: number, speed: number, throttle: number): DamageEvent[] {
    const ev: DamageEvent[] = [];
    if (this.dead) return ev;
    if (this.leaking) {
      this.fuel = Math.max(0, this.fuel - dt * 0.012);
      // a leak near a hot engine eventually catches
      if (this.fire < 0.2 && throttle > 0.5 && Math.min(this.ratio('fuelA'), this.ratio('fuelF')) < 0.45 && this.rng() < dt * 0.07) {
        this.startFire(this.get('fuelA').center, 'mid', 0.6);
        ev.push({ type: 'fire' });
      }
    }
    if (this.fire > 0) {
      this.burnTime += dt;
      const s = this.def.hp / 110;
      const host = this.get(this.firePart);
      ev.push(...this.damage(host, 2.6 * this.fire * s * dt));
      if (this.firePart === 'aft') {
        for (const e of this.byKind('engine')) e.hp = Math.max(0, e.hp - 1.1 * this.fire * dt);
        if (!this.dead) ev.push(...this.damage(this.get('controls'), 0.5 * this.fire * dt));
      }
      // a fire that is left alone long enough finds the tanks
      if (!this.dead && this.burnTime > 14 && this.fuel > 0.1 && this.rng() < dt * 0.05) this.kill('Fuel tank explosion', ev, 'mid', true);
      this.extinguishTimer += dt;
      if (this.extinguishTimer >= 1) {
        this.extinguishTimer = 0;
        // speed blows fires out; a screaming dive is the classic fix (and once down and stopped, the fire crews put it out)
        const p = speed < 8 ? 0.7 : 0.07 + 0.5 * clamp((speed - 200) / 260, 0, 1);
        if (this.rng() < p) {
          this.fire = 0;
          ev.push({ type: 'extinguished' });
        }
      }
    }
    return ev;
  }

  /** Translate the damage state into flight-model multipliers. */
  applyTo(mods: FlightMods, hasFuel: boolean): void {
    const engines = this.byKind('engine');
    let thrust = 0;
    for (const e of engines) thrust += Math.pow(this.ratio(e.id), 0.7);
    thrust /= engines.length;
    mods.thrust = hasFuel ? thrust : 0;

    // each wing panel: holed skin loses some lift, a missing panel all of it
    const eff = (id: string): number => (this.get(id).gone ? 0 : 0.7 + 0.3 * this.ratio(id));
    // the flaps are part of the wing's lift: without one that side carries less and the hole behind the wing drags
    const flap = (id: string, wing: string): number => (this.get(wing).gone || !this.has(id) ? 0 : 0.055 * (1 - this.ratio(id)));
    const sL = 0.62 * eff('wingLi') + 0.38 * eff('wingLo') - flap('flapL', 'wingLi');
    const sR = 0.62 * eff('wingRi') + 0.38 * eff('wingRo') - flap('flapR', 'wingRi');
    const surf = (id: string): number => (this.has(id) ? (this.get(id).gone ? 0 : 0.25 + 0.75 * this.ratio(id)) : -1);
    const mean = (...ids: string[]): number => {
      let n = 0;
      let s = 0;
      for (const id of ids) {
        const v = surf(id);
        if (v < 0) continue;
        n++;
        s += v;
      }
      return n ? s / n : 1;
    };
    const ail = mean('ailL', 'ailR');
    const tailRoll = this.has('stabL') ? mean('stabL', 'stabR') : ail;
    const pitchS = this.has('stabL') ? (this.has('canL') ? 0.75 * mean('stabL', 'stabR') + 0.25 * mean('canL', 'canR') : mean('stabL', 'stabR')) : 0.6 * mean('canL', 'canR') + 0.4 * ail;
    const fins = mean('fin', 'finL', 'finR');
    const ctl = 0.3 + 0.7 * this.ratio('controls');
    const pilot = 0.65 + 0.35 * this.ratio('pilot');

    let gone = 0;
    for (const id of ['wingLo', 'wingRo', 'stabL', 'stabR', 'fin', 'finL', 'finR', 'canL', 'canR', 'flapL', 'flapR']) if (this.byId.get(id)?.gone) gone++;
    mods.lift = (sL + sR) / 2;
    mods.drag = 1 + 0.12 * gone + 0.25 * (1 - this.ratio('mid')) + 0.15 * (1 - this.ratio('nose'));
    mods.pitch = (0.18 + 0.82 * pitchS) * ctl * pilot;
    mods.yaw = (0.15 + 0.85 * fins) * ctl;
    mods.roll = (0.15 + 0.62 * ail + 0.23 * tailRoll) * ctl * pilot;
    // the side with less wing drops, and a missing aileron or tailplane leaves the jet out of trim
    const trim = (a: string, b: string, k: number): number => (this.has(a) ? ((this.get(b).gone ? 1 : 0) - (this.get(a).gone ? 1 : 0)) * k : 0);
    mods.rollDrift = (sL - sR) * 1.9 + trim('ailL', 'ailR', 0.16) + trim('stabL', 'stabR', 0.22);
    // torn stubs and holes drag the nose toward their side (+ = nose right)
    const torn = (a: string, b: string, k: number): number => (this.has(a) ? ((1 - this.ratio(a)) - (1 - this.ratio(b))) * k : 0);
    mods.yawDrift =
      (engines.length === 2 && hasFuel ? (this.ratio('engine0') - this.ratio('engine1')) * 0.1 : 0) -
      (torn('wingLo', 'wingRo', 0.035) + torn('wingLi', 'wingRi', 0.05) + torn('flapL', 'flapR', 0.02) + torn('stabL', 'stabR', 0.025));
    mods.finK = 0.12 + 0.88 * fins;
    mods.wobble = (1 - fins) * 0.12 + (1 - pitchS) * 0.1 + (1 - this.ratio('controls')) * 0.08;
    // damaged wings flex: the structure cannot take the same G, so the jet turns slower even at the stick stops
    mods.gLimit = 0.5 + 0.5 * Math.min(this.ratio('wingLi'), this.ratio('wingRi'));
    mods.gearBroken = this.get('gear').gone;
  }

  repair(): void {
    for (const m of this.modules) {
      m.hp = m.max;
      m.gone = false;
    }
    this.fire = 0;
    this.burnTime = 0;
    this.leaking = false;
    this.pilotAlive = true;
    this.dead = false;
    this.deathReason = '';
    this.fuel = 1;
  }
}

const _c = new Vector3();
