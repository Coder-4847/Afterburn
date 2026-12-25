import {
  BoxGeometry, BufferAttribute, BufferGeometry, Color, ConeGeometry, CylinderGeometry, Euler, ExtrudeGeometry, IcosahedronGeometry, Matrix4, Quaternion, Shape, SphereGeometry, Vector3,
} from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../../core/math';

/** What a wall shows: nothing, small windows, office floors, or a glass curtain (see material.ts). */
export const PLAIN = 0;
export const HOUSE = 1;
export const OFFICE = 2;
export const GLASS = 3;

export type Box = [cx: number, cy: number, cz: number, hx: number, hy: number, hz: number];

const _m = new Matrix4();
const _q = new Quaternion();
const _c = new Color();

/** Collects coloured primitives into one geometry: every building type is a single mesh. */
export class Kit {
  private list: BufferGeometry[] = [];
  /** Turning parts: rate > 0 spins about the vertical through the origin, < 0 about X at height `hub`. */
  spin = 0;
  hub = 0;
  readonly rnd: () => number;

  constructor(seed: number) {
    this.rnd = mulberry32(seed);
  }

  add(g: BufferGeometry, hex: number, x = 0, y = 0, z = 0, win = PLAIN, rx = 0, ry = 0, rz = 0): this {
    const q = g.index ? g.toNonIndexed() : g;
    q.deleteAttribute('uv');
    q.applyMatrix4(_m.compose(new Vector3(x, y, z), _q.setFromEuler(new Euler(rx, ry, rz)), new Vector3(1, 1, 1)));
    const n = q.attributes.position.count;
    _c.set(hex);
    const col = new Float32Array(n * 3);
    const fx = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      col.set([_c.r, _c.g, _c.b], i * 3);
      fx.set([win, this.spin, this.hub], i * 3);
    }
    q.setAttribute('color', new BufferAttribute(col, 3));
    q.setAttribute('aFx', new BufferAttribute(fx, 3));
    this.list.push(q);
    return this;
  }

  /** Box standing on y (not centred on it). */
  box(hex: number, w: number, h: number, d: number, x = 0, y = 0, z = 0, win = PLAIN, ry = 0): this {
    return this.add(new BoxGeometry(w, h, d), hex, x, y + h / 2, z, win, 0, ry, 0);
  }

  cyl(hex: number, r0: number, r1: number, h: number, x = 0, y = 0, z = 0, seg = 12, win = PLAIN): this {
    return this.add(new CylinderGeometry(r1, r0, h, seg), hex, x, y + h / 2, z, win);
  }

  /** Straight bar between two points. */
  bar(hex: number, a: [number, number, number], b: [number, number, number], t: number): this {
    const A = new Vector3(...a);
    const B = new Vector3(...b);
    const d = B.clone().sub(A);
    const e = new Euler().setFromQuaternion(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), d.clone().normalize()));
    A.add(B).multiplyScalar(0.5);
    return this.add(new BoxGeometry(t, d.length(), t), hex, A.x, A.y, A.z, PLAIN, e.x, e.y, e.z);
  }

  /** Pitched roof with its ridge along X. */
  gable(hex: number, w: number, h: number, d: number, x = 0, y = 0, z = 0, ry = 0): this {
    const s = new Shape();
    s.moveTo(-d / 2, 0);
    s.lineTo(d / 2, 0);
    s.lineTo(0, h);
    s.lineTo(-d / 2, 0);
    return this.add(new ExtrudeGeometry(s, { depth: w, bevelEnabled: false }).translate(0, 0, -w / 2).rotateY(Math.PI / 2), hex, x, y, z, PLAIN, 0, ry, 0);
  }

  /** Lattice mast or tower. */
  lattice(hex: number, w0: number, w1: number, h: number, bays: number, x = 0, y = 0, z = 0, t = 0.5): this {
    const at = (k: number, s: number, u: number): [number, number, number] => {
      const w = w0 + ((w1 - w0) * k) / bays;
      return [x + (s * w) / 2, y + (h * k) / bays, z + (u * w) / 2];
    };
    const C: [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (const [s, u] of C) this.bar(hex, at(0, s, u), at(bays, s, u), t);
    for (let k = 0; k < bays; k++) for (let i = 0; i < 4; i++) {
      const [a, b] = C[i];
      const [c, d] = C[(i + 1) % 4];
      this.bar(hex, k % 2 ? at(k, a, b) : at(k, c, d), k % 2 ? at(k + 1, c, d) : at(k + 1, a, b), t * 0.7);
    }
    return this;
  }

  rock(hex: number, r: number, x: number, y: number, z: number, flat = 0.6): this {
    const g = new IcosahedronGeometry(r, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) * flat);
    g.computeVertexNormals();
    return this.add(g, hex, x, y, z, PLAIN, 0, this.rnd() * 6, 0);
  }

  build(): BufferGeometry {
    const g = mergeGeometries(this.list, false)!;
    this.list.forEach((l) => l.dispose());
    this.list = [];
    return g;
  }
}

/** Shattered walls and a heap of rubble inside the footprint. */
export function ruinWalls(k: Kit, w: number, h: number, d: number, hex = 0x4a4541, frac = 0.45): void {
  const r = k.rnd;
  const t = Math.min(w, d) * 0.05;
  const n = 4;
  for (const [len, z, turn] of [[w, d / 2, 0], [w, -d / 2, 0], [d, w / 2, 1], [d, -w / 2, 1]] as const) {
    for (let i = 0; i < n; i++) {
      const hh = h * frac * (0.15 + r() * r() * 1.1);
      const at = ((i + 0.5) / n - 0.5) * len;
      if (turn) k.box(hex, t, hh, (len / n) * (0.7 + r() * 0.3), z, 0, at);
      else k.box(hex, (len / n) * (0.7 + r() * 0.3), hh, t, at, 0, z);
    }
  }
  for (let i = 0; i < 7; i++) k.rock(i % 3 ? 0x2b2826 : 0x5b554e, Math.min(w, d) * (0.1 + r() * 0.14), (r() - 0.5) * w * 0.8, h * 0.02, (r() - 0.5) * d * 0.8, Math.min(0.7, (h / Math.min(w, d)) * 0.6));
}

/** Collapsed frame: bent beams over a burnt patch. */
export function ruinFrame(k: Kit, w: number, h: number, d: number): void {
  const r = k.rnd;
  for (let i = 0; i < 9; i++) {
    const x = (r() - 0.5) * w;
    const z = (r() - 0.5) * d;
    k.bar(0x2e2926, [x, 0, z], [x + (r() - 0.5) * w * 0.5, h * (0.1 + r() * 0.35), z + (r() - 0.5) * d * 0.5], Math.min(w, d) * 0.035 + 0.2);
  }
  for (let i = 0; i < 5; i++) k.rock(0x231f1d, Math.min(w, d) * (0.1 + r() * 0.12), (r() - 0.5) * w * 0.7, 0, (r() - 0.5) * d * 0.7, 0.35);
}

export interface KitDef {
  id: string;
  /** Shown in the kill feed and on the HUD. */
  name: string;
  make: (k: Kit) => void;
  boxes: Box[];
  hp: number;
  /** Fraction of a cannon round's damage that counts (thick walls shrug them off). */
  gun: number;
  ruin: ((k: Kit) => void) | null;
  /** How it goes down: sinks into its own dust, or topples over. */
  fall: 'sink' | 'topple' | 'none';
  /** Radius (m) of the blast when it goes up (fuel, ammunition). */
  fuel?: number;
  /** Seconds the wreck burns. */
  burn?: number;
  /** Seen from any distance (towers, bridges); small things fade out at the quality setting's range. */
  far?: boolean;
}

const BASE = -5; // foundations reach below ground so nothing floats on a slope

const house = (id: string, wall: number, roof: number, o: { w: number; d: number; h: number; pitch: number; flat?: boolean; snow?: boolean; stilts?: boolean; porch?: boolean }): KitDef => ({
  id, name: 'House', hp: 34, gun: 0.35, fall: 'sink', burn: 26,
  boxes: [[0, (o.h + o.pitch * 0.6) / 2, 0, o.w / 2, (o.h + o.pitch * 0.6) / 2, o.d / 2]],
  make: (k) => {
    const y = o.stilts ? 1.4 : BASE;
    k.box(wall, o.w, o.h - y, o.d, 0, y, 0, HOUSE);
    if (o.stilts) for (const x of [-0.42, 0.42]) for (const z of [-0.42, 0.42]) k.box(0x5a4632, 0.4, 6.4, 0.4, x * o.w, BASE, z * o.d);
    if (o.flat) {
      k.box(roof, o.w + 0.5, 0.7, o.d + 0.5, 0, o.h, 0).box(wall, o.w * 0.4, 2.4, o.d * 0.4, o.w * 0.2, o.h + 0.3, -o.d * 0.15);
      k.cyl(0x8d8f90, 0.8, 0.8, 1.5, -o.w * 0.3, o.h + 0.7, o.d * 0.25, 7);
    } else {
      k.gable(roof, o.w + 1.4, o.pitch, o.d + 1.8, 0, o.h - 0.1, 0);
      if (o.snow) k.gable(0xeaf0f5, o.w + 1.1, o.pitch * 0.96, (o.d + 1.8) * 0.9, 0, o.h + 0.35, 0);
      k.box(0x6b4a3c, 1, 2.4, 1, o.w * 0.28, o.h + o.pitch * 0.45, o.d * 0.16);
    }
    if (o.porch) k.box(roof, o.w * 0.7, 0.3, 3, 0, o.h * 0.62, o.d / 2 + 1.5).box(0x6e5a44, 0.25, o.h * 0.62 + 2, 0.25, -o.w * 0.33, -2, o.d / 2 + 2.8).box(0x6e5a44, 0.25, o.h * 0.62 + 2, 0.25, o.w * 0.33, -2, o.d / 2 + 2.8);
  },
  ruin: (k) => ruinWalls(k, o.w, o.h, o.d, 0x4f463e, 0.8),
});

/** Towers are drawn in a unit box and stretched, so a handful of shapes makes a skyline. */
const tower = (id: string, hp: number, make: (k: Kit) => void): KitDef => ({
  id, name: 'Tower block', hp, gun: 0.05, fall: 'sink', burn: 60, far: true, make,
  boxes: [[0, 0.5, 0, 0.5, 0.5, 0.5]],
  ruin: (k) => {
    ruinWalls(k, 1, 1, 1, 0x4d4a48, 0.3);
    k.box(0x3a3634, 0.32, 0.22, 0.32, 0.1, 0, -0.1, OFFICE);
  },
});

const tank = (id: string, r: number, h: number, hex: number): KitDef => ({
  id, name: 'Fuel tank', hp: 45, gun: 0.6, fall: 'none', fuel: 38, burn: 75,
  boxes: [[0, h / 2, 0, r * 0.88, h / 2, r * 0.88]],
  make: (k) => {
    k.cyl(hex, r, r, h - BASE, 0, BASE, 0, 20).add(new ConeGeometry(r * 1.01, h * 0.12, 20), 0xc3c7ca, 0, h + h * 0.06, 0);
    k.cyl(0x8a4438, r * 1.005, r * 1.005, h * 0.07, 0, h * 0.8, 0, 20);
    for (let i = 0; i < 7; i++) {
      const a = i * 0.22;
      k.box(0x777d82, 1.3, 0.25, 0.8, Math.cos(a) * (r + 0.5), (h * (i + 0.5)) / 7, Math.sin(a) * (r + 0.5), PLAIN, -a);
    }
  },
  ruin: (k) => {
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * 6.283;
      const hh = h * (0.2 + k.rnd() * 0.5);
      k.add(new BoxGeometry(0.4, hh, r * 0.68), 0x2a2421, Math.cos(a) * r, hh / 2, Math.sin(a) * r, PLAIN, 0, -a, (k.rnd() - 0.3) * 0.5);
    }
    k.cyl(0x141210, r * 0.95, r * 0.95, 0.5, 0, 0, 0, 14);
  },
});

const CONC = 0xa5a39c;
const STEEL = 0x7b848c;
const RUST = 0x7d5138;
const OLIVE = 0x59624a;

export const KIT: KitDef[] = [
  house('hut', 0xb99f77, 0x8b7142, { w: 9, d: 7, h: 4.4, pitch: 3.8, stilts: true }),
  house('villa', 0xe6ded0, 0xa4563a, { w: 13, d: 10, h: 6, pitch: 3, porch: true }),
  house('adobe', 0xc79f73, 0xb58a60, { w: 12, d: 11, h: 5.4, pitch: 1, flat: true }),
  house('adobe2', 0xd4b48a, 0xbd9468, { w: 16, d: 12, h: 9, pitch: 1, flat: true }),
  house('chalet', 0x8a6242, 0x4b3a30, { w: 13, d: 11, h: 6.6, pitch: 6, snow: true, porch: true }),
  house('lodge', 0xcfc4b2, 0x59463a, { w: 20, d: 13, h: 9.6, pitch: 7, snow: true }),
  house('home', 0xd8d2c4, 0x7d4334, { w: 12, d: 9, h: 6, pitch: 3.8 }),
  house('shop', 0xc9b69a, 0x5d6166, { w: 18, d: 13, h: 9, pitch: 1, flat: true }),
  {
    id: 'church', name: 'Church', hp: 110, gun: 0.15, fall: 'sink', burn: 40, boxes: [[2, 6, 0, 12, 6, 6], [-12, 15, 0, 4, 15, 4]],
    make: (k) => {
      k.box(0xe0dacd, 24, 9 - BASE, 12, 2, BASE, 0, HOUSE).gable(0x4d4641, 25, 7, 14, 2, 9, 0).box(0xe0dacd, 7.5, 22 - BASE, 7.5, -12, BASE, 0);
      k.add(new ConeGeometry(5.6, 15, 4, 1), 0x3f5a58, -12, 29.5, 0, PLAIN, 0, Math.PI / 4).box(0xd8b64a, 0.3, 3, 0.3, -12, 37, 0).box(0xd8b64a, 0.3, 0.3, 1.6, -12, 38.6, 0);
      for (const z of [-3.8, 3.8]) k.box(0x23282c, 2, 4, 0.2, -12, 15, z);
    },
    ruin: (k) => ruinWalls(k, 28, 14, 12, 0x6a645a, 0.8),
  },
  tower('tw_slab', 420, (k) => {
    k.box(0xb9bcbd, 1, 0.97, 1, 0, 0, 0, OFFICE).box(0x8d9092, 1.03, 0.015, 1.03, 0, 0.965, 0).box(0x75797c, 0.45, 0.05, 0.4, 0.1, 0.97, 0.1).box(0x9da0a2, 1.02, 0.04, 1.02, 0, 0, 0);
  }),
  tower('tw_step', 480, (k) => {
    k.box(0xc3b7a3, 1, 0.45, 1, 0, 0, 0, OFFICE).box(0xc3b7a3, 0.76, 0.28, 0.76, 0, 0.45, 0, OFFICE).box(0xc3b7a3, 0.52, 0.19, 0.52, 0, 0.73, 0, OFFICE).box(0x8e8577, 0.3, 0.05, 0.3, 0, 0.92, 0).box(0x9a9fa3, 0.02, 0.14, 0.02, 0, 0.97, 0);
  }),
  tower('tw_glass', 420, (k) => {
    k.box(0x8fb0c4, 0.94, 0.92, 0.94, 0, 0, 0, GLASS);
    for (const x of [-0.48, 0.48]) for (const z of [-0.48, 0.48]) k.box(0xc9cfd3, 0.07, 1, 0.07, x, 0, z);
    k.box(0xaeb6bb, 0.9, 0.04, 0.9, 0, 0.92, 0);
  }),
  tower('tw_oct', 440, (k) => {
    k.cyl(0x9fb4bd, 0.52, 0.52, 0.86, 0, 0, 0, 8, GLASS).cyl(0xb6bfc3, 0.4, 0.34, 0.1, 0, 0.86, 0, 8).cyl(0x8a9094, 0.012, 0.004, 0.2, 0, 0.95, 0, 5);
  }),
  tower('apartment', 240, (k) => {
    k.box(0xd0c4b2, 1, 1, 1, 0, 0, 0, HOUSE).box(0x9b9489, 1.03, 0.025, 1.03, 0, 0.99, 0).box(0x867f76, 0.2, 0.09, 0.25, -0.2, 1, 0.1);
  }),
  {
    id: 'warehouse', name: 'Warehouse', hp: 90, gun: 0.2, fall: 'sink', burn: 45, boxes: [[0, 6, 0, 28, 6, 14]],
    make: (k) => {
      k.box(0x9aa3a8, 56, 9 - BASE, 28, 0, BASE, 0).gable(0x6b757c, 57, 4, 29, 0, 9, 0);
      for (const x of [-18, 0, 18]) k.box(0x3d464c, 8, 6.4, 0.4, x, 0, 14.1).box(0x3d464c, 8, 6.4, 0.4, x, 0, -14.1);
    },
    ruin: (k) => { ruinFrame(k, 54, 12, 26); ruinWalls(k, 56, 9, 28, 0x51575b, 0.5); },
  },
  {
    id: 'factory', name: 'Factory', hp: 190, gun: 0.12, fall: 'sink', burn: 70, boxes: [[0, 7, 0, 40, 7, 24]],
    make: (k) => {
      k.box(0x9b6f58, 80, 10 - BASE, 48, 0, BASE, 0, HOUSE);
      for (let i = 0; i < 6; i++) k.add(new ExtrudeGeometry((() => { const s = new Shape(); s.moveTo(0, 0); s.lineTo(13, 0); s.lineTo(13, 5.5); s.lineTo(0, 0); return s; })(), { depth: 48, bevelEnabled: false }), 0x5f686e, -39 + i * 13, 10, -24);
      k.box(0x70777c, 10, 16 - BASE, 10, 43, BASE, -12, OFFICE);
    },
    ruin: (k) => { ruinFrame(k, 76, 16, 44); ruinWalls(k, 80, 12, 48, 0x5d463a, 0.6); },
  },
  {
    id: 'chimney', name: 'Chimney', hp: 70, gun: 0.15, fall: 'topple', far: true, boxes: [[0, 36, 0, 2.6, 36, 2.6]],
    make: (k) => { k.cyl(0xb5a79a, 4, 2.6, 72 - BASE, 0, BASE, 0, 14).cyl(0xa3392e, 2.95, 2.8, 6, 0, 58, 0, 14).cyl(0xa3392e, 2.75, 2.65, 5, 0, 68, 0, 14); },
    ruin: (k) => { k.cyl(0x8d8278, 4, 3.8, 9 - BASE, 0, BASE, 0, 10); for (let i = 0; i < 6; i++) k.rock(0x6b625a, 2 + k.rnd() * 2, (k.rnd() - 0.5) * 14, 0, (k.rnd() - 0.5) * 14); },
  },
  tank('tank', 10, 12, 0xd9dcdd),
  tank('tank_big', 21, 16, 0xcfd4d6),
  {
    id: 'sphere', name: 'Gas sphere', hp: 45, gun: 0.6, fall: 'none', fuel: 46, burn: 60, boxes: [[0, 9, 0, 7, 9, 7]],
    make: (k) => {
      k.add(new SphereGeometry(8, 18, 12), 0xe3e5e4, 0, 11, 0);
      for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283; k.bar(0x8c9297, [Math.cos(a) * 8.6, BASE, Math.sin(a) * 8.6], [Math.cos(a) * 7.4, 11, Math.sin(a) * 7.4], 0.7); }
    },
    ruin: (k) => ruinFrame(k, 16, 14, 16),
  },
  {
    id: 'cracker', name: 'Refinery unit', hp: 120, gun: 0.3, fall: 'sink', fuel: 34, burn: 90, far: true, boxes: [[0, 17, 0, 15, 17, 9]],
    make: (k) => {
      k.lattice(0x6d757b, 20, 20, 26, 5, 0, 0, 0, 0.8);
      k.cyl(0xc7cbcc, 2.8, 2.8, 40 - BASE, -9, BASE, 0, 12).cyl(0xb7bcbe, 2, 2, 32 - BASE, -3, BASE, 5, 12).cyl(0xd1d4d4, 3.4, 3.4, 26 - BASE, 5, BASE, -4, 12).cyl(0xa9afb2, 1.4, 1.4, 48 - BASE, 11, BASE, 5, 10);
      for (const y of [6, 13, 20]) k.box(0x5b6369, 24, 0.5, 14, 0, y, 0);
      for (const z of [-5, -3, 3, 5]) k.bar(RUST, [-16, 4, z], [16, 4, z], 0.8);
    },
    ruin: (k) => { ruinFrame(k, 28, 30, 18); k.cyl(0x5a5450, 2.8, 2.8, 12, -9, 0, 0, 10); },
  },
  {
    id: 'pipes', name: 'Pipeline', hp: 24, gun: 0.5, fall: 'none', fuel: 16, burn: 40, boxes: [[0, 2, 0, 20, 1.4, 1.6]],
    make: (k) => { for (const z of [-1, 0.6]) k.bar(0xa99f90, [-20, 2.4, z], [20, 2.4, z], 1.1); for (const x of [-15, 0, 15]) k.box(0x6b6f72, 0.6, 2.6 - BASE, 3.4, x, BASE, 0); },
    ruin: (k) => ruinFrame(k, 38, 4, 4),
  },
  {
    id: 'pumpjack', name: 'Oil pump', hp: 26, gun: 0.6, fall: 'none', fuel: 14, burn: 55, boxes: [[0, 4, 0, 6, 4, 2]],
    make: (k) => {
      k.box(CONC, 14, 0.8 - BASE, 5, 0, BASE, 0).bar(0x3a4650, [-1.4, 0, -1.4], [0, 8.5, 0], 0.6).bar(0x3a4650, [-1.4, 0, 1.4], [0, 8.5, 0], 0.6).bar(0x3a4650, [1.6, 0, 0], [0, 8.5, 0], 0.6);
      k.bar(0xb8452e, [-6, 7.4, 0], [6, 9.6, 0], 0.9).box(0xb8452e, 1.6, 4.2, 1.3, 6.4, 6.6, 0).box(0x46525b, 3, 3, 2.4, -5.4, 1, 0).bar(0xc9ced1, [6.8, 0, 0], [6.8, 7, 0], 0.2);
    },
    ruin: (k) => ruinFrame(k, 12, 9, 5),
  },
  {
    id: 'derrick', name: 'Drilling rig', hp: 60, gun: 0.35, fall: 'topple', fuel: 24, burn: 120, far: true, boxes: [[0, 21, 0, 3.5, 21, 3.5], [0, 3, 0, 11, 3, 8]],
    make: (k) => { k.box(0x5d666c, 22, 5 - BASE, 16, 0, BASE, 0).lattice(0xc7b13c, 9, 2.6, 38, 7, 0, 5, 0, 0.6).box(0xb7bdc0, 8, 4, 5, -9, 5, 4, HOUSE).box(0x9a3a2e, 3, 2, 3, 0, 42, 0); },
    ruin: (k) => ruinFrame(k, 24, 16, 18),
  },
  {
    id: 'flare', name: 'Flare stack', hp: 40, gun: 0.4, fall: 'topple', fuel: 14, burn: 60, far: true, boxes: [[0, 24, 0, 1.6, 24, 1.6]],
    make: (k) => { k.lattice(0x8d959a, 5, 1.4, 46, 8, 0, 0, 0, 0.35).cyl(0x9fa6aa, 0.6, 0.6, 49, 0, 0, 0, 8); },
    ruin: (k) => ruinFrame(k, 7, 8, 7),
  },
  {
    id: 'containers', name: 'Containers', hp: 40, gun: 0.25, fall: 'sink', burn: 20, boxes: [[0, 4, 0, 13, 4, 8]],
    make: (k) => {
      const C = [0x9c3b2e, 0x2f5f86, 0x3f7a55, 0xc48a2c, 0x7a7f83, 0x8a4a72];
      for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) for (let l = 0; l < 3; l++) if (l === 0 || k.rnd() < 0.68) k.box(C[Math.floor(k.rnd() * 6)], 12.2, 2.6, 2.45, j * 13 - 6.5, l * 2.6, i * 2.6 - 6.5);
      k.box(CONC, 27, 0.2 - BASE, 17, 0, BASE - 0.05, 0);
    },
    ruin: (k) => { for (let i = 0; i < 9; i++) k.box(i % 2 ? 0x4b332b : 0x34393c, 11, 2.2, 2.4, (k.rnd() - 0.5) * 16, -0.6 + k.rnd(), (k.rnd() - 0.5) * 12, PLAIN, k.rnd() * 3); },
  },
  {
    id: 'crane', name: 'Harbour crane', hp: 80, gun: 0.3, fall: 'topple', burn: 15, far: true, boxes: [[0, 20, 0, 9, 20, 9], [16, 42, 0, 36, 2, 2.5]],
    make: (k) => {
      const c = 0x2f6f9e;
      for (const x of [-9, 9]) for (const z of [-8, 8]) k.bar(c, [x, BASE, z], [x * 0.85, 40, z * 0.7], 1.5);
      for (const z of [-8, 8]) k.bar(c, [-9, 14, z * 0.9], [9, 14, z * 0.9], 1.1);
      k.box(c, 74, 2.4, 3, 16, 41, 0).box(0xd8dcde, 9, 5, 6, -13, 36, 0).bar(c, [-3, 42, 0], [0, 60, 0], 1.4).bar(0x9aa2a8, [0, 60, 0], [50, 43, 0], 0.5).bar(0x9aa2a8, [0, 60, 0], [-20, 43, 0], 0.5);
      k.bar(0x30363b, [30, 41, 0], [30, 22, 0], 0.25).box(0xc48a2c, 6, 1, 2.6, 30, 21, 0);
    },
    ruin: (k) => ruinFrame(k, 28, 18, 18),
  },
  {
    id: 'freighter', name: 'Cargo ship', hp: 260, gun: 0.1, fall: 'sink', fuel: 30, burn: 90, far: true, boxes: [[0, 5, 0, 70, 7, 11], [-52, 17, 0, 9, 9, 10]],
    make: (k) => {
      const s = new Shape();
      s.moveTo(-70, -10); s.lineTo(48, -11); s.quadraticCurveTo(64, -9, 72, 0); s.quadraticCurveTo(64, 9, 48, 11); s.lineTo(-70, 10); s.lineTo(-70, -10);
      k.add(new ExtrudeGeometry(s, { depth: 6, bevelEnabled: false }).rotateX(-Math.PI / 2), 0x7c2f28, 0, -4, 0).add(new ExtrudeGeometry(s, { depth: 7, bevelEnabled: false }).rotateX(-Math.PI / 2), 0x2f4456, 0, 2, 0);
      const C = [0x9c3b2e, 0x2f5f86, 0x3f7a55, 0xc48a2c, 0xb9bcbd];
      for (let i = 0; i < 7; i++) for (let j = 0; j < 6; j++) k.box(C[Math.floor(k.rnd() * 5)], 12.4, 2.7 * (1 + Math.floor(k.rnd() * 4)), 2.6, -32 + i * 13, 9, -7 + j * 2.8);
      k.box(0xe4e4df, 12, 16, 18, -54, 9, 0, OFFICE).box(0x24303a, 12.4, 2.4, 20, -53, 22, 0).cyl(0xb8452e, 2.4, 2, 8, -62, 20, 0, 10).box(0xb9bcbd, 0.5, 9, 0.5, -52, 25, 0);
    },
    ruin: (k) => { k.add(new BoxGeometry(60, 9, 18), 0x3b2620, 20, -1, 0, PLAIN, 0.2, 0, 0.13).box(0x5a5450, 11, 12, 14, -54, -2, 0); },
  },
  {
    id: 'quay', name: 'Quay', hp: 1e9, gun: 0, fall: 'none', far: true, boxes: [[0, -3, 0, 40, 6.6, 22]], ruin: null,
    make: (k) => { k.box(0x98968e, 80, 14, 44, 0, -10.6, 0).box(0x6b6a64, 80.4, 1, 1.2, 0, 3, 22); for (let i = -3; i <= 3; i++) k.box(0x2b2d2f, 1.4, 2.6, 0.8, i * 12, 0.2, 22.6).cyl(0x3a3d40, 0.5, 0.6, 1.2, i * 12 + 5, 3.4, 20.6, 7); },
  },
  {
    id: 'pier', name: 'Jetty', hp: 40, gun: 0.2, fall: 'sink', boxes: [[0, 1.4, 0, 30, 0.6, 2.4]],
    make: (k) => { k.box(0x8a7355, 60, 0.5, 4.6, 0, 1.6, 0); for (let i = 0; i < 7; i++) for (const z of [-1.8, 1.8]) k.box(0x5f4d39, 0.5, 9, 0.5, -28 + i * 9, -7, z); for (const [x, z, c] of [[20, 5.4, 0xe2e0d6], [2, -5.4, 0x2f6f9e], [-10, 5.6, 0xb8452e]] as const) k.box(c, 9, 1.6, 3, x, -0.2, z).box(0xe9e6dc, 3, 1.8, 2.2, x - 1, 1.3, z); },
    ruin: (k) => ruinFrame(k, 56, 4, 5),
  },
  {
    id: 'lighthouse', name: 'Lighthouse', hp: 90, gun: 0.15, fall: 'topple', burn: 15, far: true, boxes: [[0, 18, 0, 3.4, 18, 3.4]],
    make: (k) => { k.cyl(0xf0eee8, 5, 4.4, 9 - BASE, 0, BASE, 0, 14).cyl(0xb8322a, 4.4, 4, 8, 0, 9, 0, 14).cyl(0xf0eee8, 4, 3.5, 8, 0, 17, 0, 14).cyl(0xb8322a, 3.5, 3.1, 6, 0, 25, 0, 14).cyl(0x3a3f44, 4.6, 4.6, 0.7, 0, 31, 0, 14).cyl(0xffe9a8, 2.2, 2.2, 3.4, 0, 31.7, 0, 10, GLASS).add(new ConeGeometry(3, 2.8, 12), 0xb8322a, 0, 36.5, 0).box(0xe6e2d8, 12, 5 - BASE, 8, 9, BASE, 3, HOUSE).gable(0xa4563a, 13, 3, 9, 9, 5, 3); },
    ruin: (k) => { k.cyl(0xc9c5bc, 5, 4.8, 7 - BASE, 0, BASE, 0, 9); for (let i = 0; i < 7; i++) k.rock(0xa9a49a, 1.5 + k.rnd() * 2, (k.rnd() - 0.5) * 16, 0, (k.rnd() - 0.5) * 16); },
  },
  {
    id: 'turbine', name: 'Wind turbine', hp: 45, gun: 0.3, fall: 'topple', burn: 25, far: true, boxes: [[0, 38, 0, 2, 38, 2], [3, 78, 0, 1, 26, 3]],
    make: (k) => {
      k.cyl(0xe8eaea, 2.4, 1.4, 78 - BASE, 0, BASE, 0, 12).box(0xdfe2e3, 10, 3.6, 3.6, -0.5, 76.5, 0);
      k.spin = -0.9; k.hub = 78.3;
      k.add(new SphereGeometry(1.9, 10, 8), 0xdfe2e3, 5, 78.3, 0);
      for (let i = 0; i < 3; i++) { const g = new BoxGeometry(0.4, 34, 2.6); const p = g.attributes.position; for (let v = 0; v < p.count; v++) if (p.getY(v) > 0) p.setZ(v, p.getZ(v) * 0.25); g.translate(0, 18, 0).rotateX((i * Math.PI * 2) / 3); k.add(g, 0xf0f2f2, 5.4, 78.3, 0); }
      k.spin = 0;
    },
    ruin: (k) => { k.cyl(0xb9bcbd, 2.4, 2.2, 11 - BASE, 0, BASE, 0, 9); ruinFrame(k, 12, 5, 12); },
  },
  {
    id: 'watertower', name: 'Water tower', hp: 34, gun: 0.4, fall: 'topple', boxes: [[0, 11, 0, 4, 11, 4]],
    make: (k) => { k.lattice(0x7b7469, 7, 5, 15, 3, 0, 0, 0, 0.5).cyl(0xb2a58d, 4.4, 4.4, 7, 0, 15, 0, 12).add(new ConeGeometry(4.8, 2.6, 12), 0x8a6a4c, 0, 23.3, 0); },
    ruin: (k) => ruinFrame(k, 9, 7, 9),
  },
  {
    id: 'minaret', name: 'Tower', hp: 60, gun: 0.2, fall: 'topple', boxes: [[0, 14, 0, 2.6, 14, 2.6], [11, 5, 0, 8, 5, 8]],
    make: (k) => { k.cyl(0xe0cba5, 3, 2.4, 24 - BASE, 0, BASE, 0, 10).cyl(0xcbb187, 3.6, 3.6, 1.2, 0, 21, 0, 10).add(new SphereGeometry(2.4, 10, 8), 0x3f8a86, 0, 25, 0).box(0xdcc49c, 17, 8 - BASE, 17, 11, BASE, 0, HOUSE).add(new SphereGeometry(6.4, 16, 10, 0, 7, 0, 1.6), 0x3f8a86, 11, 8, 0); },
    ruin: (k) => ruinWalls(k, 18, 10, 17, 0x8d7a5c, 0.7),
  },

  // ---- military ----
  {
    id: 'hangar', name: 'Hangar', hp: 130, gun: 0.15, fall: 'sink', burn: 60, fuel: 18, boxes: [[0, 8, 0, 30, 8, 18]],
    make: (k) => {
      k.box(0xa8adb0, 60, 7 - BASE, 36, 0, BASE, 0);
      const g = new CylinderGeometry(18, 18, 60, 18, 1, false, 0, Math.PI).rotateZ(Math.PI / 2);
      g.scale(1, 0.56, 1);
      k.add(g, 0x67727a, 0, 7, 0);
      k.box(0x343c42, 46, 11, 0.8, 0, 0, 18).box(0x343c42, 46, 11, 0.8, 0, 0, -18);
      for (let i = -2; i <= 2; i++) k.box(0x8b9398, 0.6, 11, 1.2, i * 11.5, 0, 18.1).box(0x8b9398, 0.6, 11, 1.2, i * 11.5, 0, -18.1);
    },
    ruin: (k) => { ruinWalls(k, 60, 10, 36, 0x565b5e, 0.6); ruinFrame(k, 56, 18, 34); },
  },
  {
    id: 'shelter', name: 'Aircraft shelter', hp: 200, gun: 0.03, fall: 'sink', burn: 45, fuel: 14, boxes: [[0, 5, 0, 14, 5, 10]],
    make: (k) => { const g = new CylinderGeometry(11, 13, 28, 12, 1, false, 0, Math.PI).rotateZ(Math.PI / 2); g.scale(1, 0.86, 1); k.add(g, 0x84857c, 0, -1, 0).box(0x2d3235, 0.8, 7.4, 14, 14, 0, 0); },
    ruin: (k) => ruinWalls(k, 28, 9, 22, 0x5b5a54, 0.6),
  },
  {
    id: 'control', name: 'Control tower', hp: 85, gun: 0.25, fall: 'topple', burn: 30, boxes: [[0, 13, 0, 5, 13, 5]],
    make: (k) => { k.box(0xc3c5c4, 7, 22 - BASE, 7, 0, BASE, 0, HOUSE).box(0x9aa0a3, 11, 0.8, 11, 0, 21.6, 0).cyl(0x9fc0d0, 5, 6, 4, 0, 22.4, 0, 8, GLASS).cyl(0x8b9296, 6.3, 6, 0.8, 0, 26.4, 0, 8).box(0xd0d3d3, 0.3, 8, 0.3, 1, 27, 1).box(0xc3c5c4, 18, 7 - BASE, 12, 8, BASE, 0, HOUSE); },
    ruin: (k) => ruinWalls(k, 16, 14, 12, 0x68676a, 0.7),
  },
  {
    id: 'barracks', name: 'Barracks', hp: 70, gun: 0.25, fall: 'sink', burn: 35, boxes: [[0, 4, 0, 18, 4, 5.5]],
    make: (k) => { k.box(0xa7a48f, 36, 5.4 - BASE, 11, 0, BASE, 0, HOUSE).gable(0x5d6455, 37, 3, 12.4, 0, 5.4, 0); },
    ruin: (k) => ruinWalls(k, 36, 7, 11, 0x5e5a4d, 0.7),
  },
  {
    id: 'ammo', name: 'Ammunition dump', hp: 90, gun: 0.1, fall: 'sink', fuel: 48, burn: 80, boxes: [[0, 3, 0, 9, 3, 7]],
    make: (k) => { const g = new CylinderGeometry(6, 10, 18, 10, 1, false, 0, Math.PI).rotateZ(Math.PI / 2); g.scale(1, 0.7, 1); k.add(g, 0x5f6b48, 0, 0, 0).box(0x75766d, 1.4, 5.4, 9, 9, 0, 0).box(0x2c3032, 0.4, 3.6, 4, 9.8, 0, 0); for (let i = 0; i < 4; i++) k.box(0x6b5b3b, 2.2, 1.6, 1.8, 13 + (i % 2) * 2.6, 0, -4 + i * 2.4); },
    ruin: (k) => { for (let i = 0; i < 9; i++) k.rock(0x26211d, 1.5 + k.rnd() * 2.5, (k.rnd() - 0.5) * 18, -0.4, (k.rnd() - 0.5) * 14, 0.4); },
  },
  {
    id: 'radar', name: 'Radar', hp: 60, gun: 0.7, fall: 'topple', burn: 30, boxes: [[0, 8, 0, 6, 8, 5]],
    make: (k) => {
      k.box(OLIVE, 9, 4 - BASE, 6, 0, BASE, 0).cyl(STEEL, 0.9, 0.7, 7, 0, 4, 0, 8);
      k.spin = 0.9;
      const g = new BoxGeometry(12, 5, 0.5, 8, 1, 1); const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) + p.getX(i) ** 2 * 0.05);
      g.computeVertexNormals();
      k.add(g, 0xa9b0a4, 0, 13, 0.6).bar(STEEL, [0, 11, 0], [0, 12, 3.4], 0.35).box(0x3a4238, 1, 1, 1, 0, 11.7, 3.6);
      k.spin = 0;
    },
    ruin: (k) => ruinFrame(k, 10, 9, 8),
  },
  {
    id: 'sam', name: 'SAM launcher', hp: 44, gun: 0.8, fall: 'none', fuel: 15, burn: 35, boxes: [[0, 3, 0, 5, 3, 3]],
    make: (k) => {
      k.box(OLIVE, 9.5, 1.6, 3.4, 0, 1.2, 0).box(0x4b543f, 2.6, 2.4, 3.2, 5, 1.6, 0);
      for (const x of [-3.4, -1, 2, 4.6]) for (const z of [-1.6, 1.6]) k.add(new CylinderGeometry(0.8, 0.8, 0.6, 10), 0x24282a, x, 0.8, z, PLAIN, Math.PI / 2);
      for (const z of [-1.1, 0, 1.1]) for (const y of [0, 1]) k.add(new BoxGeometry(6.6, 0.8, 0.9), y ? 0x6c775a : 0x5f6a4f, -1.6, 4.4 + y * 0.9, z, PLAIN, 0, 0, -0.62);
      for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283; k.box(0x9a8a68, 3.4, 1.7 + 2, 1.6, Math.cos(a) * 11, -2, Math.sin(a) * 11, PLAIN, -a + Math.PI / 2); }
    },
    ruin: (k) => ruinFrame(k, 9, 5, 5),
  },
  {
    id: 'aaa', name: 'AA gun', hp: 34, gun: 0.9, fall: 'none', burn: 18, boxes: [[0, 2, 0, 3, 2, 3]],
    make: (k) => {
      k.cyl(OLIVE, 2.4, 1.7, 1.6, 0, 0, 0, 10).box(0x4b543f, 2.6, 1.8, 2.6, 0, 1.4, 0);
      for (const z of [-0.8, 0.8]) k.bar(0x2a2e30, [0.4, 2.4, z], [5.4, 5.2, z], 0.28);
      for (let i = 0; i < 10; i++) { const a = (i / 10) * 6.283; k.box(0x9a8a68, 2.8, 1.4 + 2, 1.3, Math.cos(a) * 6, -2, Math.sin(a) * 6, PLAIN, -a + Math.PI / 2); }
    },
    ruin: (k) => ruinFrame(k, 6, 4, 6),
  },
  {
    id: 'truck', name: 'Truck', hp: 16, gun: 1, fall: 'none', fuel: 9, burn: 20, boxes: [[0, 1.7, 0, 3.8, 1.7, 1.4]],
    make: (k) => { k.box(OLIVE, 4.8, 2.4, 2.6, -1.2, 1, 0).box(0x4b543f, 2.1, 2.1, 2.4, 2.6, 0.8, 0).box(0x1e2a32, 0.3, 0.9, 2, 3.6, 1.9, 0); for (const x of [-2.6, -0.8, 2.6]) for (const z of [-1.2, 1.2]) k.add(new CylinderGeometry(0.55, 0.55, 0.5, 8), 0x202426, x, 0.55, z, PLAIN, Math.PI / 2); },
    ruin: (k) => k.box(0x201c1a, 5, 1.4, 2.4, -0.4, 0, 0, PLAIN, 0.1).box(0x2c2522, 1.8, 1.7, 2.2, 2.4, 0, 0.2),
  },
  {
    id: 'parked', name: 'Parked aircraft', hp: 20, gun: 1, fall: 'none', fuel: 13, burn: 35, boxes: [[0, 2.2, 0, 8, 1.4, 2], [-2, 2.2, 0, 2.5, 0.8, 5]],
    make: (k) => {
      const c = 0x8c959c;
      k.add(new CylinderGeometry(0.45, 1.15, 9, 10), c, 4, 2.2, 0, PLAIN, 0, 0, -Math.PI / 2).add(new CylinderGeometry(1.15, 0.95, 6.5, 10), c, -3.6, 2.2, 0, PLAIN, 0, 0, -Math.PI / 2);
      const w = new Shape(); w.moveTo(2.5, 0.8); w.lineTo(-2, 5.4); w.lineTo(-3.6, 5.4); w.lineTo(-3.8, 0.8); w.lineTo(-3.8, -0.8); w.lineTo(-3.6, -5.4); w.lineTo(-2, -5.4); w.lineTo(2.5, -0.8);
      k.add(new ExtrudeGeometry(w, { depth: 0.22, bevelEnabled: false }).rotateX(-Math.PI / 2), 0x7f888f, 0, 2.1, 0);
      for (const z of [-1, 1]) k.add(new BoxGeometry(2.4, 2.8, 0.18), 0x757e85, -5.6, 4, z * 1.2, PLAIN, z * 0.3).add(new BoxGeometry(1.8, 0.15, 2.6), 0x7f888f, -6.2, 2.2, z * 2.2);
      k.add(new SphereGeometry(0.75, 10, 8), 0x18242c, 3.6, 2.9, 0).box(0x55595c, 0.25, 1.6, 0.25, 4.6, 0, 0).box(0x55595c, 0.25, 1.6, 0.25, -2, 0, 1.4).box(0x55595c, 0.25, 1.6, 0.25, -2, 0, -1.4);
    },
    ruin: (k) => { k.box(0x1d1a18, 9, 1, 1.8, 0, 0, 0, PLAIN, 0.2).box(0x24201e, 3, 0.4, 9, -1, 0.2, 0, PLAIN, -0.2); },
  },

  // ---- crossings ----
  {
    id: 'span', name: 'Bridge', hp: 150, gun: 0.05, fall: 'sink', far: true, boxes: [[0, -1.6, 0, 30, 1.8, 7]],
    make: (k) => {
      k.box(0x5b5d5f, 60, 1.4, 13, 0, -1.4, 0).box(0x8b9094, 60, 1, 0.4, 0, 0, 6.3).box(0x8b9094, 60, 1, 0.4, 0, 0, -6.3);
      for (const z of [-5, 5]) { k.bar(0x8a4a38, [-30, -5, z], [30, -5, z], 0.9); for (let i = 0; i < 6; i++) k.bar(0x8a4a38, [-30 + i * 10, i % 2 ? -5 : -1.4, z], [-20 + i * 10, i % 2 ? -1.4 : -5, z], 0.6); }
    },
    ruin: (k) => { k.add(new BoxGeometry(17, 1.4, 12), 0x4b4c4d, -23, -4, 0, PLAIN, 0, 0, -0.5).add(new BoxGeometry(14, 1.4, 12), 0x4b4c4d, 24.5, -3.4, 0, PLAIN, 0, 0, 0.45); for (let i = 0; i < 6; i++) k.bar(0x3b2a24, [-16 + i, -7 - i, i * 2 - 5], [-10 + i * 2, -10, i * 2 - 6], 0.4); },
  },
  {
    id: 'column', name: 'Bridge pier', hp: 260, gun: 0.02, fall: 'none', far: true, ruin: null, boxes: [[0, -0.5, 0, 0.5, 0.5, 0.5]],
    make: (k) => { k.box(CONC, 0.8, 1, 0.9, 0, -1, 0).box(0x8d8b84, 1, 0.05, 1, 0, -0.05, 0); },
  },
  {
    id: 'viaduct', name: 'Viaduct', hp: 170, gun: 0.03, fall: 'sink', far: true, boxes: [[0, -2, 0, 20, 2.4, 5], [-19, -12, 0, 2, 12, 4.4], [19, -12, 0, 2, 12, 4.4]],
    make: (k) => {
      const s = new Shape(); s.moveTo(-20, 0); s.lineTo(20, 0); s.lineTo(20, -22); s.lineTo(17, -22); s.absarc(0, -19, 17, 0, Math.PI, false); s.lineTo(-17, -22); s.lineTo(-20, -22); s.lineTo(-20, 0);
      k.add(new ExtrudeGeometry(s, { depth: 9, bevelEnabled: false, curveSegments: 10 }).translate(0, 0, -4.5), 0xa09684, 0, 0, 0).box(0x7f776a, 40, 1.2, 0.8, 0, 0, 4.6).box(0x7f776a, 40, 1.2, 0.8, 0, 0, -4.6).box(0x565453, 40, 0.3, 8.4, 0, 0, 0);
    },
    ruin: (k) => { for (const x of [-18.5, 18.5]) k.box(0x7d7567, 3, 14 + k.rnd() * 5, 9, x, -22, 0); for (let i = 0; i < 5; i++) k.rock(0x6d665a, 2 + k.rnd() * 2, (k.rnd() - 0.5) * 26, -22, (k.rnd() - 0.5) * 10); },
  },
  {
    id: 'dam', name: 'Dam', hp: 620, gun: 0, fall: 'none', far: true, boxes: [[0, -0.5, 4, 20.5, 0.5, 9]],
    // drawn for a crest at y = 0 and a foot at y = -1, stretched to the height of the gorge
    make: (k) => {
      const s = new Shape(); s.moveTo(-6, 0); s.lineTo(5, 0); s.lineTo(6, -0.12); s.lineTo(26, -1.1); s.lineTo(-6, -1.1); s.lineTo(-6, 0);
      k.add(new ExtrudeGeometry(s, { depth: 41, bevelEnabled: false }).translate(0, 0, -20.5).rotateY(-Math.PI / 2), 0xb0ada4, 0, 0, 0);
      for (const x of [-16, 0, 16]) k.add(new BoxGeometry(2, 0.95, 1.6), 0x99968d, x, -0.55, 16, PLAIN);
      k.box(0x8b8880, 41, 0.016, 0.8, 0, 0, -5.6).box(0x8b8880, 41, 0.016, 0.8, 0, 0, 4.6);
    },
    ruin: (k) => {
      const s = new Shape(); s.moveTo(-6, -0.5); s.lineTo(15, -0.55); s.lineTo(26, -1.1); s.lineTo(-6, -1.1); s.lineTo(-6, -0.5);
      k.add(new ExtrudeGeometry(s, { depth: 41, bevelEnabled: false }).translate(0, 0, -20.5).rotateY(-Math.PI / 2), 0x8d8a82, 0, 0, 0);
      const w = new Shape(); w.moveTo(-16, -0.12); w.lineTo(2, -0.16); w.quadraticCurveTo(22, -0.3, 34, -1.1); w.lineTo(26, -1.1); w.lineTo(15, -0.56); w.lineTo(-16, -0.5); w.lineTo(-16, -0.12);
      k.add(new ExtrudeGeometry(w, { depth: 39, bevelEnabled: false }).translate(0, 0, -19.5).rotateY(-Math.PI / 2), 0xdfeaf0, 0, 0, 0);
    },
  },
];
