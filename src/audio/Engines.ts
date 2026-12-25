import { Vector3 } from 'three';
import { clamp, smoothstep } from '../core/math';

/** Speed of sound used for doppler. */
const C = 340;
const _r = new Vector3();

export interface EngineTone {
  /** Fan whine pitch at full power (Hz). Big fans sing lower, small cores higher. */
  whine: number;
  whineGain: number;
  /** How deep the jet noise sits: 1 = one mid-size engine, lower = bigger and deeper. */
  pitch: number;
  /** Beat between two engines (Hz), 0 for a single. */
  beat: number;
}

/** What an airframe sounds like, from its engines. */
export function engineTone(d: { model: { engines: number; nozzleRadius: number }; flight: { dry?: boolean } }): EngineTone {
  if (d.flight.dry) return { whine: 1500, whineGain: 2.6, pitch: 1.25, beat: 3.1 };
  const r = d.model.nozzleRadius;
  return { whine: 3300 - (r - 0.45) * 2600, whineGain: 1, pitch: clamp(1.25 - (r - 0.4) * 1.3, 0.8, 1.3), beat: d.model.engines === 2 ? 1.7 : 0 };
}

export interface OwnState {
  power: number;
  ab: number;
  /** Speed against the airframe's best, and in m/s. */
  speedNorm: number;
  g: number;
  buffet: number;
  brake: number;
  alive: boolean;
  /** Seen from the seat: the canopy and helmet take the top off everything. */
  inside: boolean;
}

/** Recorded-style source material, made once. */
interface Stock {
  /** Noise with more weight low down: the body of a jet. */
  brown: AudioBuffer;
  /** Irregular sharp spikes: the tearing crackle of a lit burner. */
  crackle: AudioBuffer;
}

function makeStock(c: AudioContext): Stock {
  const n = c.sampleRate * 4;
  const brown = c.createBuffer(1, n, c.sampleRate);
  const b = brown.getChannelData(0);
  let v = 0;
  for (let i = 0; i < n; i++) {
    v = v * 0.985 + (Math.random() * 2 - 1) * 0.13;
    b[i] = v;
  }
  // cross-fade the seam so the loop does not tick
  const k = Math.floor(c.sampleRate * 0.08);
  for (let i = 0; i < k; i++) b[n - k + i] = b[n - k + i] * (1 - i / k) + b[i] * (i / k) * 0.999;
  const crackle = c.createBuffer(1, n, c.sampleRate);
  const d = crackle.getChannelData(0);
  for (let i = 0; i < n; ) {
    const len = Math.floor(c.sampleRate * (0.0008 + Math.random() * 0.004));
    const a = Math.pow(Math.random(), 3) * 1.2 + 0.08;
    // a steep rise and a slower fall, the way shock-laden jet noise looks
    for (let j = 0; j < len && i + j < n; j++) d[i + j] += a * (j < 3 ? j / 3 : Math.exp((-j / len) * 5)) - a * 0.18;
    i += len + Math.floor(c.sampleRate * Math.random() * 0.011);
  }
  return { brown, crackle };
}

function loop(c: AudioContext, buf: AudioBuffer): AudioBufferSourceNode {
  const s = c.createBufferSource();
  s.buffer = buf;
  s.loop = true;
  s.start(0, Math.random() * buf.duration);
  return s;
}

function filter(c: AudioContext, type: BiquadFilterType, f: number, q = 0.7): BiquadFilterNode {
  const n = c.createBiquadFilter();
  n.type = type;
  n.frequency.value = f;
  n.Q.value = q;
  return n;
}

function gain(c: AudioContext, v = 0): GainNode {
  const g = c.createGain();
  g.gain.value = v;
  return g;
}

/** Your own jet: fan whine, roar, burner crackle, wind over the canopy, and the shudder before a stall. */
export class OwnEngine {
  private out: GainNode;
  private shell: BiquadFilterNode;
  private roar: { src: AudioBufferSourceNode; f: BiquadFilterNode; g: GainNode };
  private low: { f: BiquadFilterNode; g: GainNode };
  private crack: { src: AudioBufferSourceNode; g: GainNode };
  private wind: { f: BiquadFilterNode; g: GainNode };
  private shake: { g: GainNode };
  private whine: { a: OscillatorNode; b: OscillatorNode; g: GainNode };
  private tone: EngineTone = { whine: 3000, whineGain: 1, pitch: 1, beat: 1.7 };
  private spool = 0.3;

  constructor(private c: AudioContext, dest: AudioNode, private stock: Stock) {
    this.shell = filter(c, 'lowpass', 9000, 0.4);
    this.out = gain(c, 1);
    this.shell.connect(this.out).connect(dest);

    const src = loop(c, stock.brown);
    const f = filter(c, 'lowpass', 500, 0.6);
    const g = gain(c);
    src.connect(f).connect(g).connect(this.shell);
    this.roar = { src, f, g };

    const lf = filter(c, 'bandpass', 62, 1.1);
    const lg = gain(c);
    src.connect(lf).connect(lg).connect(this.shell);
    this.low = { f: lf, g: lg };

    const cs = loop(c, stock.crackle);
    const cg = gain(c);
    cs.connect(filter(c, 'bandpass', 900, 0.5)).connect(cg).connect(this.shell);
    this.crack = { src: cs, g: cg };

    const ws = loop(c, stock.brown);
    ws.playbackRate.value = 2.2;
    const wf = filter(c, 'bandpass', 900, 0.5);
    const wg = gain(c);
    ws.connect(wf).connect(wg).connect(this.shell);
    this.wind = { f: wf, g: wg };

    // buffet: low noise chopped at about 9 Hz
    const sh = loop(c, stock.brown);
    const chop = gain(c, 0.5);
    const lfo = c.createOscillator();
    lfo.frequency.value = 9.3;
    lfo.connect(gain(c, 0.5)).connect(chop.gain);
    lfo.start();
    const sg = gain(c);
    sh.connect(filter(c, 'lowpass', 170)).connect(chop).connect(sg).connect(this.shell);
    this.shake = { g: sg };

    const a = c.createOscillator();
    const b = c.createOscillator();
    a.type = b.type = 'triangle';
    const hg = gain(c);
    a.connect(hg);
    b.connect(hg);
    hg.connect(this.shell);
    a.start();
    b.start();
    this.whine = { a, b, g: hg };
  }

  setTone(t: EngineTone): void {
    this.tone = t;
  }

  update(s: OwnState, dt: number): void {
    const t = this.c.currentTime;
    const set = (p: AudioParam, v: number, k = 0.08): void => { p.setTargetAtTime(v, t, k); };
    const on = s.alive ? 1 : 0;
    // the fan takes a moment to wind up and longer to run down
    const want = s.alive ? 0.32 + 0.68 * s.power : 0.02;
    this.spool += clamp(want - this.spool, -0.22 * dt, 0.45 * dt);
    const n = this.spool;
    const T = this.tone;
    const v = clamp(s.speedNorm, 0, 1.2);

    set(this.shell.frequency, s.inside ? 1500 : 9000, 0.12);
    set(this.out.gain, s.inside ? 0.4 : 0.5, 0.12);
    set(this.roar.src.playbackRate, T.pitch * (0.8 + 0.3 * n + 0.12 * s.ab));
    set(this.roar.f.frequency, 180 + 1500 * n * n + 2200 * s.ab);
    set(this.roar.g.gain, (0.05 + 0.3 * n * n + 0.3 * s.ab) * (n > 0.05 ? 1 : 0));
    set(this.low.f.frequency, (48 + 26 * n) * T.pitch);
    set(this.low.g.gain, 0.2 * n + 0.75 * s.ab);
    set(this.crack.src.playbackRate, T.pitch * 0.85);
    set(this.crack.g.gain, on * 0.42 * s.ab * s.ab);
    const w = T.whine * (0.3 + 0.7 * n);
    set(this.whine.a.frequency, w);
    set(this.whine.b.frequency, w * 1.0 + T.beat * 4 * n);
    // idle and approach power are where you hear the fan; at full power the roar covers it
    set(this.whine.g.gain, 0.011 * T.whineGain * smoothstep(0.04, 0.4, n) * (1 - 0.55 * n) * (1 - 0.8 * s.ab));
    set(this.wind.f.frequency, 380 + 1500 * v);
    set(this.wind.g.gain, 0.5 * v * v * (1 + 0.9 * s.brake) + 0.05 * clamp(Math.abs(s.g) - 3, 0, 7) * v);
    set(this.shake.g.gain, 0.9 * clamp(s.buffet, 0, 1), 0.05);
  }
}

/** Another aircraft going past. */
export interface Passer {
  pos: Vector3;
  vel: Vector3;
  /** Unit vector out of the nose. */
  fwd: Vector3;
  power: number;
  ab: number;
  tone: EngineTone;
  id: object;
}

/** A few voices shared by the nearest other jets: whine from ahead, roar and crackle from behind, bent by doppler. */
export class Flybys {
  private voices: {
    id: object | null; whine: OscillatorNode; wg: GainNode; roar: AudioBufferSourceNode; rf: BiquadFilterNode; rg: GainNode; crack: AudioBufferSourceNode; cg: GainNode; pan: StereoPannerNode; out: GainNode;
  }[] = [];

  constructor(private c: AudioContext, dest: AudioNode, stock: Stock, count = 4) {
    for (let i = 0; i < count; i++) {
      const pan = c.createStereoPanner();
      const out = gain(c);
      out.connect(pan).connect(dest);
      const whine = c.createOscillator();
      whine.type = 'triangle';
      whine.start();
      const wg = gain(c);
      whine.connect(wg).connect(out);
      const roar = loop(c, stock.brown);
      const rf = filter(c, 'lowpass', 800);
      const rg = gain(c);
      roar.connect(rf).connect(rg).connect(out);
      const crack = loop(c, stock.crackle);
      const cg = gain(c);
      crack.connect(cg).connect(out);
      this.voices.push({ id: null, whine, wg, roar, rf, rg, crack, cg, pan, out });
    }
  }

  update(list: Passer[], ear: Vector3, earVel: Vector3, right: Vector3): void {
    const t = this.c.currentTime;
    const near = list
      .map((p) => ({ p, d: p.pos.distanceTo(ear) }))
      .filter((q) => q.d < 2600)
      .sort((a, b) => a.d - b.d)
      .slice(0, this.voices.length);
    // a jet keeps its voice while it is near, so nothing jumps
    for (const v of this.voices) {
      if (v.id && !near.some((q) => q.p.id === v.id)) {
        v.id = null;
        v.out.gain.setTargetAtTime(0, t, 0.12);
      }
    }
    for (const { p, d } of near) {
      let v = this.voices.find((q) => q.id === p.id);
      let k = 0.05;
      if (!v) {
        v = this.voices.find((q) => q.id === null);
        if (!v) continue;
        v.id = p.id;
        k = 0.2;
      }
      _r.copy(p.pos).sub(ear).divideScalar(Math.max(d, 1));
      const closing = -(_r.dot(p.vel) - _r.dot(earVel));
      const bend = clamp(C / (C - clamp(closing, -500, 210)), 0.45, 2.4);
      // which end of it is pointing at us: +1 nose on, -1 tail on
      const face = -_r.dot(p.fwd);
      const tail = 0.35 + 0.65 * smoothstep(0.3, -0.7, face);
      const far = Math.exp(-d / 800);
      v.whine.frequency.setTargetAtTime(clamp(p.tone.whine * (0.4 + 0.6 * p.power) * bend, 80, 9000), t, 0.03);
      v.wg.gain.setTargetAtTime(0.05 * p.tone.whineGain * smoothstep(-0.3, 0.8, face) * far, t, 0.05);
      v.roar.playbackRate.setTargetAtTime(p.tone.pitch * bend, t, 0.03);
      v.crack.playbackRate.setTargetAtTime(p.tone.pitch * bend * 0.9, t, 0.03);
      v.rf.frequency.setTargetAtTime(160 + 5200 * far * (0.35 + 0.65 * tail), t, 0.05);
      v.rg.gain.setTargetAtTime((0.35 + 0.45 * p.power + 0.8 * p.ab) * tail, t, 0.05);
      v.cg.gain.setTargetAtTime(0.35 * p.ab * tail * far, t, 0.05);
      v.out.gain.setTargetAtTime(0.6 * clamp(95 / (60 + d) - 0.035, 0, 1), t, k);
      v.pan.pan.setTargetAtTime(clamp(_r.dot(right) * 0.9, -1, 1), t, 0.05);
    }
  }

  silence(): void {
    for (const v of this.voices) {
      v.id = null;
      v.out.gain.setTargetAtTime(0, this.c.currentTime, 0.05);
    }
  }
}

export { makeStock, type Stock };
