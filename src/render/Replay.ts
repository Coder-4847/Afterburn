import { CylinderGeometry, Mesh, MeshBasicMaterial, Quaternion, Vector3, type PerspectiveCamera, type Scene } from 'three';
import { Aircraft } from '../aircraft/Aircraft';
import { DIFFICULTIES } from '../data/difficulty';
import type { ParticleSystem } from './Particles';
import type { Combat } from '../weapons/Combat';
import type { Fighter } from '../weapons/Fighter';

interface Shot { f: Fighter; p: Vector3; q: Quaternion; ab: number; power: number; gun: boolean; ammo: number; on: boolean }
interface Frame { t: number; craft: Shot[]; n: number; missiles: { id: number; p: Vector3; d: Vector3 }[]; m: number }

const RATE = 1 / 30;
const KEEP = 11;
const _a = new Vector3();
const _b = new Vector3();
const _c = new Vector3();
const _up = new Vector3(0, 1, 0);
const _z = new Vector3(0, 0, -1);

/**
 * Remembers the last few seconds of every aircraft and missile, and plays a kill back from outside: first over the shoulder of
 * whoever fired, then slowed down beside the jet that is hit. The simulation stands still meanwhile.
 */
export class Replay {
  private frames: Frame[] = [];
  private head = 0;
  private acc = 0;
  private now = 0;
  private marks: { victim: Fighter; killer: Fighter; weapon: string; t: number }[] = [];
  private play: { victim: Fighter; killer: Fighter; weapon: string; hit: number; t: number; end: number; proxy: Aircraft; boom: boolean; side: number; saved: { f: Fighter; vis: boolean }[] } | null = null;
  private rods: Mesh[] = [];
  private gunAcc = 0;

  constructor(private scene: Scene, private combat: Combat, private smoke: ParticleSystem, private fire: ParticleSystem) {}

  get active(): boolean {
    return this.play !== null;
  }

  get caption(): { killer: string; jet: string; weapon: string; victim: string } | null {
    const p = this.play;
    return p ? { killer: p.killer.name, jet: p.killer.aircraft.def.name, weapon: p.weapon, victim: p.victim.name } : null;
  }

  record(dt: number): void {
    this.now += dt;
    this.acc += dt;
    if (this.acc < RATE) return;
    this.acc -= RATE;
    const cap = Math.ceil(KEEP / RATE);
    const fr = (this.frames[this.head] ??= { t: 0, craft: [], n: 0, missiles: [], m: 0 });
    const prev = this.frames[(this.head + cap - 1) % cap];
    this.head = (this.head + 1) % cap;
    fr.t = this.now;
    fr.n = 0;
    for (const f of this.combat.fighters) {
      const s = (fr.craft[fr.n] ??= { f, p: new Vector3(), q: new Quaternion(), ab: 0, power: 0, gun: false, ammo: 0, on: true });
      const fl = f.aircraft.flight;
      const was = prev?.craft[fr.n];
      s.f = f;
      s.p.copy(fl.pos);
      s.q.copy(fl.quat);
      s.ab = fl.abLevel;
      s.power = fl.power;
      s.ammo = f.weapons.gunAmmo;
      s.gun = !!was && was.f === f && was.ammo > s.ammo;
      s.on = f.state !== 'dead' && f.aircraft.object.visible;
      fr.n++;
    }
    fr.m = 0;
    for (const m of this.combat.liveMissiles) {
      const s = (fr.missiles[fr.m] ??= { id: 0, p: new Vector3(), d: new Vector3() });
      s.id = m.id;
      s.p.copy(m.pos);
      s.d.copy(m.vel).normalize();
      fr.m++;
    }
  }

  mark(victim: Fighter, killer: Fighter, weapon: string): void {
    this.marks.push({ victim, killer, weapon, t: this.now });
    if (this.marks.length > 6) this.marks.shift();
  }

  /** Play back the last recorded kill (of this victim, if given). False if there is nothing fresh enough to show. */
  start(victim?: Fighter, fresh = KEEP - 5): boolean {
    const k = [...this.marks].reverse().find((m) => !victim || m.victim === victim);
    if (!k || this.now - k.t > fresh || k.killer === k.victim) return false;
    const first = this.frames.reduce((m, f) => Math.min(m, f.t), Infinity);
    const from = Math.max(first + 0.1, k.t - 4.2);
    if (k.t - from < 1.5) return false;
    // the real airframe is already in pieces: an undamaged stand-in flies its part until the hit
    const proxy = new Aircraft(k.victim.aircraft.def, DIFFICULTIES.standard, k.victim.aircraft.teamColor);
    this.scene.add(proxy.object);
    const saved = this.combat.fighters.map((f) => ({ f, vis: f.aircraft.object.visible }));
    this.play = { ...k, hit: k.t, t: from, end: Math.min(this.now, k.t + 1.3), proxy, boom: false, side: Math.random() < 0.5 ? 1 : -1, saved };
    this.combat.showProjectiles(false);
    this.smoke.clear();
    this.fire.clear();
    return true;
  }

  stop(): void {
    const p = this.play;
    if (!p) return;
    p.proxy.dispose();
    for (const s of p.saved) s.f.aircraft.object.visible = s.vis;
    for (const r of this.rods) r.visible = false;
    this.combat.showProjectiles(true);
    this.play = null;
    this.marks = [];
  }

  private pose(f: Fighter, t: number, pos: Vector3, q: Quaternion): Shot | null {
    let a: { t: number; s: Shot } | null = null;
    let b: { t: number; s: Shot } | null = null;
    for (const fr of this.frames) {
      const s = fr.craft.slice(0, fr.n).find((x) => x.f === f);
      if (!s) continue;
      if (fr.t <= t && (!a || fr.t > a.t)) a = { t: fr.t, s };
      if (fr.t > t && (!b || fr.t < b.t)) b = { t: fr.t, s };
    }
    if (!a) return null;
    const k = b ? (t - a.t) / (b.t - a.t) : 0;
    // a respawn between two frames would smear across the map
    if (b && a.s.p.distanceTo(b.s.p) < 60) {
      pos.lerpVectors(a.s.p, b.s.p, k);
      q.slerpQuaternions(a.s.q, b.s.q, k);
    } else {
      pos.copy(a.s.p);
      q.copy(a.s.q);
    }
    return a.s;
  }

  /** Advance and place everything, camera included. Returns false when it is over. */
  update(dt: number, cam: PerspectiveCamera, ground: (x: number, z: number) => number): boolean {
    const p = this.play;
    if (!p) return false;
    const toHit = p.hit - p.t;
    const slow = toHit < 1.1 ? 0.32 : 1;
    p.t += dt * slow;
    if (p.t >= p.end) {
      this.stop();
      return false;
    }
    for (const f of this.combat.fighters) {
      const isV = f === p.victim;
      const o = isV && !p.boom ? p.proxy.object : f.aircraft.object;
      const s = this.pose(f, p.t, _a, o.quaternion);
      f.aircraft.object.visible = !!s?.on && (!isV || p.boom);
      if (isV) p.proxy.object.visible = !p.boom;
      if (!s) continue;
      o.position.copy(_a);
      const model = isV && !p.boom ? p.proxy.model : f.aircraft.model;
      model.setLod?.(o.position.distanceTo(cam.position));
      model.update(dt, { gearPos: 0, power: s.power, ab: s.ab, sweep: 0.5, pitch: 0, roll: 0, yaw: 0, airbrake: 0, bay: 0 });
      if (s.gun && s.on) {
        this.gunAcc += dt;
        if (this.gunAcc > 0.02) {
          this.gunAcc = 0;
          _b.set(0, 0, -900).applyQuaternion(o.quaternion);
          for (let i = 1; i < 4; i++) this.fire.emit(_a.x + _b.x * 0.012 * i, _a.y + _b.y * 0.012 * i, _a.z + _b.z * 0.012 * i, _b.x * 0.9, _b.y * 0.9, _b.z * 0.9, 0.5, 0.9, 0.5, 3, 2.2, 0.9, 1);
        }
      }
    }
    // missiles
    let fr = this.frames[0];
    for (const x of this.frames) if (x.t <= p.t && x.t > (fr.t <= p.t ? fr.t : -1)) fr = x;
    for (let i = 0; i < Math.max(fr.m, this.rods.length); i++) {
      if (i >= fr.m) {
        this.rods[i].visible = false;
        continue;
      }
      let r = this.rods[i];
      if (!r) {
        r = new Mesh(new CylinderGeometry(0.1, 0.1, 3.2, 8).rotateX(Math.PI / 2), new MeshBasicMaterial({ color: 0xe8e8e8 }));
        this.rods.push(r);
        this.scene.add(r);
      }
      const m = fr.missiles[i];
      r.visible = true;
      r.position.copy(m.p).addScaledVector(m.d, (p.t - fr.t) * 700);
      r.quaternion.setFromUnitVectors(_z, m.d);
      this.smoke.emit(r.position.x, r.position.y, r.position.z, 0, 0, 0, 2.2, 0.8, 3.4, 0.88, 0.88, 0.9, 0.55, 0.2);
      this.fire.emit(r.position.x - m.d.x * 2, r.position.y - m.d.y * 2, r.position.z - m.d.z * 2, m.d.x * 200, m.d.y * 200, m.d.z * 200, 0.06, 1.6, 0.6, 3, 2, 1, 1);
    }
    const vp = (p.boom ? p.victim.aircraft : p.proxy).object.position;
    if (!p.boom && p.t >= p.hit) {
      p.boom = true;
      for (let i = 0; i < 46; i++) {
        const th = Math.random() * 6.283;
        const u = Math.random() * 2 - 1;
        const sp = 8 + Math.random() * 45;
        const h = Math.sqrt(1 - u * u);
        this.fire.emit(vp.x, vp.y, vp.z, Math.cos(th) * h * sp, u * sp, Math.sin(th) * h * sp, 0.5 + Math.random() * 0.8, 4, 13, 2.8, 1.3, 0.35, 0.85, 1.8);
        if (i % 2) this.smoke.emit(vp.x, vp.y, vp.z, Math.cos(th) * h * sp * 0.6, u * sp * 0.6, Math.sin(th) * h * sp * 0.6, 3 + Math.random() * 2, 5, 22, 0.1, 0.1, 0.11, 0.7, 1);
      }
    }
    // the shot: behind the killer until the last second, then alongside the victim
    const kp = p.killer.aircraft.object.position;
    _b.copy(vp).sub(kp);
    const dist = _b.length() || 1;
    _b.multiplyScalar(1 / dist);
    if (toHit > 1.1) {
      _c.crossVectors(_b, _up).normalize();
      _a.copy(kp).addScaledVector(_b, -34).addScaledVector(_c, 8 * p.side).addScaledVector(_up, 7);
    } else {
      _c.crossVectors(_b, _up).normalize();
      const drift = 1.1 - toHit;
      _a.copy(vp).addScaledVector(_c, p.side * (30 + drift * 5)).addScaledVector(_b, 20 - drift * 6).addScaledVector(_up, 7 + drift * 2);
    }
    _a.y = Math.max(_a.y, ground(_a.x, _a.z) + 4);
    cam.position.copy(_a);
    cam.up.copy(_up);
    cam.lookAt(vp);
    const fov = toHit > 1.1 ? Math.max(36, Math.min(58, 3200 / dist + 30)) : 46;
    if (Math.abs(cam.fov - fov) > 0.1) {
      cam.fov += (fov - cam.fov) * Math.min(1, dt * 6);
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
    return true;
  }

  dispose(): void {
    this.stop();
    for (const r of this.rods) r.removeFromParent();
  }
}
