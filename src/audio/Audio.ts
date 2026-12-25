import { Quaternion, Vector3 } from 'three';
import type { CombatAudio } from '../weapons/Combat';
import { Flybys, OwnEngine, makeStock, type EngineTone, type OwnState, type Passer } from './Engines';

const _l = new Vector3();
const _q = new Quaternion();

/**
 * Procedural WebAudio: every sound is synthesised from noise and oscillators, nothing is downloaded.
 * Positional sounds use distance falloff and a stereo pan taken from the camera's orientation.
 * The context is created lazily on the first user gesture (browsers refuse to start audio before that).
 */
export class GameAudio implements CombatAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private volume = 0.7;
  private musicVol = 0.5;
  private paused = false;
  /** Where the music goes (separate from the effects bus so pausing mutes effects but not the score). */
  musicBus: GainNode | null = null;
  private camPos = new Vector3();
  private camQuat: Quaternion | null = null;

  // looping voices
  private engine: OwnEngine | null = null;
  private flybys: Flybys | null = null;
  private engineTone: EngineTone | null = null;
  private motor: { osc: OscillatorNode; g: GainNode } | null = null;
  private hornT = 0;
  private lockOsc: { osc: OscillatorNode; gain: GainNode } | null = null;
  private alertT = 0;
  private lastGun = 0;
  private lastHit = 0;

  /** Call from a user gesture (the start button). Safe to call repeatedly. */
  unlock(): void {
    try {
      if (!this.ctx) {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AC) return;
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = this.volume;
        const comp = this.ctx.createDynamicsCompressor();
        comp.threshold.value = -14;
        comp.ratio.value = 6;
        this.master.connect(comp).connect(this.ctx.destination);
        this.musicBus = this.ctx.createGain();
        this.musicBus.gain.value = this.volume * this.musicVol * 0.7;
        this.musicBus.connect(this.ctx.destination);
        // one shared second of white noise
        const n = this.ctx.sampleRate * 2;
        this.noise = this.ctx.createBuffer(1, n, this.ctx.sampleRate);
        const d = this.noise.getChannelData(0);
        for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
        const stock = makeStock(this.ctx);
        this.engine = new OwnEngine(this.ctx, this.master, stock);
        if (this.engineTone) this.engine.setTone(this.engineTone);
        this.flybys = new Flybys(this.ctx, this.master, stock);
        const osc = this.ctx.createOscillator();
        osc.type = 'sawtooth';
        osc.frequency.value = 118;
        const soft = this.ctx.createBiquadFilter();
        soft.type = 'lowpass';
        soft.frequency.value = 520;
        const mg = this.ctx.createGain();
        mg.gain.value = 0;
        osc.connect(soft).connect(mg).connect(this.master);
        osc.start();
        this.motor = { osc, g: mg };
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume();
      this.applyGains();
    } catch {
      this.ctx = null;
    }
  }

  get context(): AudioContext | null {
    return this.ctx;
  }

  get noiseBuffer(): AudioBuffer | null {
    return this.noise;
  }

  private applyGains(): void {
    if (!this.ctx || !this.master || !this.musicBus) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this.paused ? 0 : this.volume, t, 0.05);
    this.musicBus.gain.setTargetAtTime(this.volume * this.musicVol * 0.7, t, 0.1);
  }

  setVolume(v: number): void {
    this.volume = v;
    this.applyGains();
  }

  setMusicVolume(v: number): void {
    this.musicVol = v;
    this.applyGains();
  }

  /** Mute the effects while the game is paused (the music keeps playing). */
  setPaused(p: boolean): void {
    this.paused = p;
    this.applyGains();
  }

  setListener(pos: Vector3, quat: Quaternion): void {
    this.camPos.copy(pos);
    this.camQuat = quat;
  }

  // ---- helpers -------------------------------------------------------------------------------

  private get t(): number {
    return this.ctx!.currentTime;
  }

  /** Gain and pan node for a world position (returns null if inaudible or audio is off). */
  private spatial(pos: Vector3 | null, ref = 400): { out: AudioNode; gain: number } | null {
    const c = this.ctx;
    if (!c || !this.master || c.state !== 'running') return null;
    if (!pos) return { out: this.master, gain: 1 };
    const d = pos.distanceTo(this.camPos);
    const g = ref / (ref + d * 1.0);
    if (g < 0.01) return null;
    const pan = c.createStereoPanner();
    if (this.camQuat) {
      _l.copy(pos).sub(this.camPos).applyQuaternion(_q.copy(this.camQuat).invert());
      pan.pan.value = Math.max(-1, Math.min(1, _l.x / (Math.hypot(_l.x, _l.z) + 30)));
    }
    // air takes the top off anything far away
    const air = c.createBiquadFilter();
    air.type = 'lowpass';
    air.frequency.value = 350 + 15000 * Math.exp(-d / 650);
    air.connect(pan).connect(this.master);
    return { out: air, gain: g };
  }

  private noiseSrc(loop = false): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noise;
    s.loop = loop;
    return s;
  }

  /** A filtered noise burst with an exponential decay. */
  private burst(pos: Vector3 | null, o: { dur: number; gain: number; f0: number; f1: number; q?: number; type?: BiquadFilterType; delay?: number; ref?: number }): void {
    const sp = this.spatial(pos, o.ref);
    if (!sp) return;
    const c = this.ctx!;
    const t0 = this.t + (o.delay ?? 0);
    const src = this.noiseSrc();
    const f = c.createBiquadFilter();
    f.type = o.type ?? 'lowpass';
    f.Q.value = o.q ?? 0.7;
    f.frequency.setValueAtTime(o.f0, t0);
    f.frequency.exponentialRampToValueAtTime(Math.max(30, o.f1), t0 + o.dur);
    const g = c.createGain();
    g.gain.setValueAtTime(o.gain * sp.gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + o.dur);
    src.connect(f).connect(g).connect(sp.out);
    src.start(t0, Math.random());
    src.stop(t0 + o.dur + 0.05);
  }

  private tone(pos: Vector3 | null, o: { f0: number; f1: number; dur: number; gain: number; type?: OscillatorType; delay?: number; ref?: number }): void {
    const sp = this.spatial(pos, o.ref);
    if (!sp) return;
    const c = this.ctx!;
    const t0 = this.t + (o.delay ?? 0);
    const osc = c.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f0, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, o.f1), t0 + o.dur);
    const g = c.createGain();
    g.gain.setValueAtTime(o.gain * sp.gain, t0);
    g.gain.exponentialRampToValueAtTime(0.0008, t0 + o.dur);
    osc.connect(g).connect(sp.out);
    osc.start(t0);
    osc.stop(t0 + o.dur + 0.05);
  }

  /** The click and hiss that opens a radio call. */
  squelch(): void {
    this.burst(null, { dur: 0.13, gain: 0.09, f0: 2600, f1: 1700, type: 'bandpass', q: 1.6 });
    this.tone(null, { f0: 1250, f1: 1250, dur: 0.05, gain: 0.05, delay: 0.1 });
  }

  /** A goal was completed. */
  chime(): void {
    this.tone(null, { f0: 660, f1: 660, dur: 0.16, gain: 0.12 });
    this.tone(null, { f0: 990, f1: 990, dur: 0.34, gain: 0.12, delay: 0.12 });
  }

  // ---- combat sounds -------------------------------------------------------------------------

  gun(pos: Vector3, caliber = 20): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this.lastGun < 0.045) return; // the cannon fires every tick: voice-limit it
    this.lastGun = now;
    const big = Math.max(0, Math.min(1, (caliber - 20) / 10));
    this.burst(pos, { dur: 0.09 + 0.05 * big, gain: 0.5 + 0.15 * big, f0: 3800 - 1500 * big, f1: 500 - 220 * big, type: 'lowpass', ref: 250 + 200 * big });
    this.tone(pos, { f0: 150 - 45 * big, f1: 55 - 15 * big, dur: 0.1 + 0.04 * big, gain: 0.55 + 0.25 * big, type: 'triangle', ref: 250 + 200 * big });
  }

  missileLaunch(pos: Vector3): void {
    this.burst(pos, { dur: 1.4, gain: 0.5, f0: 2500, f1: 300, type: 'bandpass', q: 0.8, ref: 700 });
    this.tone(pos, { f0: 120, f1: 50, dur: 0.5, gain: 0.5, type: 'sawtooth', ref: 600 });
  }

  rocket(pos: Vector3): void {
    this.burst(pos, { dur: 0.45, gain: 0.32, f0: 3200, f1: 500, type: 'bandpass', q: 0.9, ref: 400 });
  }

  explosion(pos: Vector3, size: number): void {
    const s = Math.min(1, size / 24);
    const d = pos.distanceTo(this.camPos);
    const delay = Math.min(3.2, d / 480); // the speed of sound, a little kind
    // close by: a sharp crack first; far off: a long rolling tail
    if (d < 700) this.burst(pos, { dur: 0.08, gain: 0.7, f0: 7000, f1: 2500, type: 'highpass', delay, ref: 300 });
    this.burst(pos, { dur: 1.6 + s * 2.2, gain: 0.32 + s * 0.4, f0: 320, f1: 45, delay: delay + 0.12, ref: 1500 + s * 1500 });
    this.burst(pos, { dur: 0.5 + s * 1.4, gain: 0.8 + s * 0.5, f0: 1800 + s * 800, f1: 90, delay, ref: 900 + s * 900 });
    this.tone(pos, { f0: 90, f1: 28, dur: 0.6 + s * 0.9, gain: 0.9, type: 'sine', delay, ref: 900 + s * 900 });
  }

  hit(pos: Vector3): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this.lastHit < 0.03) return;
    this.lastHit = now;
    this.burst(pos, { dur: 0.06, gain: 0.32, f0: 6000, f1: 1400, type: 'highpass', ref: 300 });
    this.tone(pos, { f0: 1500 + Math.random() * 900, f1: 600, dur: 0.05, gain: 0.12, type: 'square', ref: 300 });
  }

  flare(pos: Vector3): void {
    this.burst(pos, { dur: 0.3, gain: 0.25, f0: 5000, f1: 1500, type: 'bandpass', q: 1.5, ref: 250 });
  }

  /** Air tearing past the airframe: a signature move starting. */
  whoosh(pos: Vector3): void {
    this.burst(pos, { dur: 1.2, gain: 0.5, f0: 350, f1: 3000, type: 'bandpass', q: 0.8, ref: 500 });
    this.tone(pos, { f0: 90, f1: 40, dur: 0.7, gain: 0.35, type: 'sawtooth', ref: 500 });
  }

  rip(pos: Vector3): void {
    this.burst(pos, { dur: 0.7, gain: 0.8, f0: 900, f1: 120, type: 'lowpass', ref: 600 });
    this.tone(pos, { f0: 480, f1: 110, dur: 0.6, gain: 0.35, type: 'sawtooth', ref: 600 });
  }

  // ---- cockpit sounds (not positional) --------------------------------------------------------

  /** A short blip: lock acquired, UI click, etc. */
  beep(freq: number, dur = 0.08, gain = 0.18): void {
    if (!this.ctx) return;
    this.tone(null, { f0: freq, f1: freq, dur, gain, type: 'square' });
  }

  /** The seeker growl / lock tone, a continuous tone that rises with lock progress. */
  lockTone(state: 'off' | 'search' | 'locked', progress: number): void {
    const c = this.ctx;
    if (!c || !this.master) return;
    if (state === 'off') {
      if (this.lockOsc) {
        this.lockOsc.gain.gain.setTargetAtTime(0, c.currentTime, 0.03);
        const o = this.lockOsc;
        setTimeout(() => { try { o.osc.stop(); } catch { /* already stopped */ } }, 200);
        this.lockOsc = null;
      }
      return;
    }
    if (!this.lockOsc) {
      const osc = c.createOscillator();
      osc.type = 'sawtooth';
      const gain = c.createGain();
      gain.gain.value = 0;
      const f = c.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 1800;
      osc.connect(f).connect(gain).connect(this.master);
      osc.start();
      this.lockOsc = { osc, gain };
    }
    const o = this.lockOsc;
    if (state === 'locked') {
      o.osc.frequency.setTargetAtTime(1240, c.currentTime, 0.02);
      o.gain.gain.setTargetAtTime(0.09, c.currentTime, 0.02);
    } else {
      // a warble that climbs while the seeker acquires
      const wob = 0.5 + 0.5 * Math.sin(c.currentTime * (8 + progress * 24));
      o.osc.frequency.setTargetAtTime(420 + progress * 520, c.currentTime, 0.02);
      o.gain.gain.setTargetAtTime(0.03 + 0.05 * wob, c.currentTime, 0.02);
    }
  }

  /** Missile-inbound alarm: beeps faster as the missile gets closer. */
  missileAlert(eta: number, dt: number): void {
    if (!this.ctx) return;
    this.alertT -= dt;
    if (this.alertT > 0) return;
    this.alertT = Math.max(0.1, Math.min(0.7, eta * 0.085));
    this.tone(null, { f0: 1700, f1: 1700, dur: 0.07, gain: 0.2, type: 'square' });
  }

  /** Radar-warning chirp (someone is painting us). */
  rwr(locked: boolean): void {
    if (!this.ctx) return;
    if (locked) {
      this.tone(null, { f0: 900, f1: 900, dur: 0.05, gain: 0.12, type: 'square' });
      this.tone(null, { f0: 1300, f1: 1300, dur: 0.05, gain: 0.12, type: 'square', delay: 0.07 });
    } else {
      this.tone(null, { f0: 700, f1: 1100, dur: 0.12, gain: 0.1, type: 'triangle' });
    }
  }

  /** Which engines you are sitting in front of. */
  setEngineTone(t: EngineTone): void {
    this.engineTone = t;
    this.engine?.setTone(t);
  }

  setEngine(s: OwnState, dt: number): void {
    this.engine?.update(s, dt);
  }

  /** The other jets nearby. */
  passes(list: Passer[], earVel: Vector3): void {
    if (!this.camQuat || !this.flybys) return;
    this.flybys.update(list, this.camPos, earVel, _l.set(1, 0, 0).applyQuaternion(this.camQuat));
  }

  /** Hydraulics: the gear (or flaps) on the move. */
  hydraulics(moving: boolean): void {
    if (this.ctx && this.motor) this.motor.g.gain.setTargetAtTime(moving ? 0.05 : 0, this.ctx.currentTime, 0.06);
  }

  /** The legs locking down, or the doors closing. */
  clunk(): void {
    this.thud(95, 38, 0.16, 0.5);
    this.burst(null, { dur: 0.09, gain: 0.22, f0: 900, f1: 180 });
  }

  /** Tyres meeting concrete. */
  touchdown(hard: number): void {
    this.burst(null, { dur: 0.32, gain: 0.25 + 0.3 * hard, f0: 2400, f1: 900, type: 'bandpass', q: 2.4 });
    this.thud(70, 30, 0.22, 0.35 + 0.4 * hard);
  }

  /** Stall warning: a hurried two-tone horn. */
  stallHorn(on: boolean, dt: number): void {
    this.hornT -= dt;
    if (!on || !this.ctx || this.hornT > 0) return;
    this.hornT = 0.26;
    this.tone(null, { f0: 410, f1: 410, dur: 0.11, gain: 0.1, type: 'square' });
    this.tone(null, { f0: 520, f1: 520, dur: 0.11, gain: 0.1, type: 'square', delay: 0.13 });
  }

  private thud(f0: number, f1: number, dur: number, gain: number): void {
    this.tone(null, { f0, f1, dur, gain });
  }

  /** Leaving the cockpit: nothing outside should keep playing. */
  quiet(): void {
    this.flybys?.silence();
    this.hydraulics(false);
  }
}
