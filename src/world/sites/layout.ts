import { Color, Vector3 } from 'three';
import { DEG, clamp, lerp, mulberry32 } from '../../core/math';
import type { AirstripDef, MapDef, SiteDef } from '../../data/maps/types';
import type { Heightmap } from '../Heightmap';
import { rockArch, rockStack } from './rocks';
import type { PlaceOptions, Structure, Structures } from './Structures';

type Rnd = () => number;
type P2 = [number, number];

/** Expands a map's site list into buildings, streets and defences, fitted to the ground they stand on. */
export class SiteLayout {
  private taken: { x: number; z: number; r: number }[] = [];
  private rnd: Rnd;
  private custom = 0;

  constructor(private map: MapDef, private hm: Heightmap, private st: Structures) {
    this.rnd = mulberry32(map.seed * 7 + 3);
  }

  build(): void {
    for (const a of this.map.airstrips) this.airbase(a);
    // roads first, so that buildings keep off them; then the big fixed things, then whatever fills the gaps
    const order: SiteDef['kind'][] = ['road', 'bridge', 'dam', 'port', 'refinery', 'arch', 'stack', 'lighthouse', 'defence', 'radar', 'depot', 'city', 'industry', 'oilfield', 'wind', 'village'];
    for (const kind of order) for (const s of this.map.sites ?? []) if (s.kind === kind) this.site(s);
  }

  // ---- helpers ---------------------------------------------------------------------------------

  private y(x: number, z: number): number {
    return this.hm.sample(x, z);
  }

  private onStrip(x: number, z: number, m: number): boolean {
    for (const a of this.map.airstrips) {
      const c = Math.sin(a.heading * DEG);
      const s = -Math.cos(a.heading * DEG);
      const u = (x - a.x) * c + (z - a.z) * s;
      const v = -(x - a.x) * s + (z - a.z) * c;
      if (Math.abs(u) < a.length / 2 + 500 + m && v > -140 - m && v < 340 + m) return true;
    }
    return false;
  }

  /** Dry, flat enough and not already built on? */
  private free(x: number, z: number, r: number, slope = 0.06): boolean {
    if (this.y(x, z) < this.map.seaLevel + 2 || Math.abs(x) > this.hm.half - 100 || Math.abs(z) > this.hm.half - 100) return false;
    if (this.hm.slope(x, z) > slope || this.onStrip(x, z, r) || this.hm.roadDistance(x, z) < r * 0.75 + 2) return false;
    for (const t of this.taken) if (Math.hypot(t.x - x, t.z - z) < t.r + r) return false;
    return true;
  }

  private put(id: string, x: number, z: number, yaw: number, r: number, o: PlaceOptions = {}, pave = 0.5): Structure {
    this.taken.push({ x, z, r });
    if (pave > 0) this.hm.pave(x, z, r * 1.15, pave);
    // stand on the lowest corner; foundations cover the rest
    let y = this.y(x, z);
    for (let k = 0; k < 4; k++) y = Math.min(y, this.y(x + Math.cos(k * 1.571 + yaw) * r * 0.7, z + Math.sin(k * 1.571 + yaw) * r * 0.7));
    return this.st.add(id, x, Math.max(y, this.map.seaLevel + 0.6), z, yaw, o);
  }

  private tint(hues: number[], k = 0.1): Color {
    const c = new Color(hues[Math.floor(this.rnd() * hues.length)]);
    return c.multiplyScalar(1 - k + this.rnd() * k * 2);
  }

  private pick<T>(l: T[]): T {
    return l[Math.floor(this.rnd() * l.length)];
  }

  private site(s: SiteDef): void {
    switch (s.kind) {
      case 'road': this.hm.road(s.pts, s.width ?? 9); break;
      case 'bridge': this.bridge(s); break;
      case 'dam': this.dam(s); break;
      case 'port': this.port(s); break;
      case 'refinery': this.refinery(s.x, s.z, s.heading); break;
      case 'city': this.city(s); break;
      case 'industry': this.industry(s); break;
      case 'oilfield': this.oilfield(s); break;
      case 'village': this.village(s); break;
      case 'arch': {
        const id = `arch${this.custom++}`;
        this.hm.pave(s.x, s.z, 1, 0, s.span * 0.9);
        this.st.define(rockArch(id, s.span, s.height, this.map.palette.rock, this.green(), 40 + this.custom));
        this.st.add(id, s.x, this.footing(s.x, s.z), s.z, -s.heading * DEG);
        break;
      }
      case 'stack': {
        const id = `stack${this.custom++}`;
        this.st.define(rockStack(id, s.r, s.height, this.map.palette.rock, this.green(), 90 + this.custom));
        this.st.add(id, s.x, this.footing(s.x, s.z), s.z, this.rnd() * 6);
        break;
      }
      case 'lighthouse': this.put('lighthouse', s.x, s.z, this.rnd() * 6, 9); break;
      case 'wind': {
        const h = s.heading * DEG;
        for (let i = 0; i < s.count; i++) {
          const d = (i - (s.count - 1) / 2) * 260;
          const x = s.x + Math.sin(h) * d;
          const z = s.z - Math.cos(h) * d;
          if (this.y(x, z) > this.map.seaLevel - 25) this.st.add('turbine', x, Math.max(this.y(x, z), this.map.seaLevel), z, h + 0.3);
        }
        break;
      }
      case 'defence': this.battery(s.x, s.z, s.team, s.sam ?? true); break;
      case 'radar': this.put('radar', s.x, s.z, this.rnd() * 6, 9, { team: s.team, name: 'Radar site' }); break;
      case 'depot': this.depot(s.x, s.z, s.heading, s.team); break;
    }
  }

  private green(): number | null {
    return this.map.flora && this.map.flora.kind !== 'desert' ? (this.map.flora.kind === 'alpine' ? 0xe8eef2 : this.map.palette.base) : null;
  }

  private footing(x: number, z: number): number {
    return this.map.groundPlane ? this.y(x, z) - 2 : Math.max(this.y(x, z) - 2, this.map.seaLevel - 6);
  }

  // ---- military --------------------------------------------------------------------------------

  private airbase(a: AirstripDef): void {
    const c = Math.sin(a.heading * DEG);
    const s = -Math.cos(a.heading * DEG);
    const yaw = Math.PI / 2 - a.heading * DEG;
    const w = a.width / 2;
    const at = (id: string, u: number, v: number, turn = 0, name?: string, r = 12): void => {
      const x = a.x + u * c - v * s;
      const z = a.z + u * s + v * c;
      if (this.y(x, z) < this.map.seaLevel + 1.5) return;
      this.taken.push({ x, z, r });
      this.hm.pave(x, z, r * 1.3, 0.75);
      this.st.add(id, x, Math.min(a.elevation, this.y(x, z)), z, yaw + turn, { team: a.team, name: name ? `${a.name} ${name}` : a.name });
    };
    for (let i = 0; i < 3; i++) at('hangar', -290 + i * 92, w + 196, 0, 'hangar', 34);
    at('control', 70, w + 122, Math.PI / 2, 'tower');
    for (let i = 0; i < 4; i++) at('tank', 200 + (i % 2) * 27, w + 215 + Math.floor(i / 2) * 27, 0, 'fuel', 12);
    for (let i = 0; i < 6; i++) at('parked', -300 + i * 34, w + 138, -Math.PI / 2 + 0.25, 'aircraft', 6);
    for (let i = 0; i < 3; i++) at('shelter', 330 + i * 48, w + 130, -Math.PI / 2, 'shelter', 16);
    for (let i = 0; i < 3; i++) at('barracks', -20 + i * 44, w + 238, Math.PI / 2, 'barracks', 14);
    at('ammo', 400, w + 240, 0, 'ammunition', 14);
    at('radar', -430, w + 215, 0, 'radar', 9);
    at('sam', -500, w + 160, 0.4, 'SAM', 12);
    at('sam', 520, w + 205, 2.5, 'SAM', 12);
    at('aaa', -380, w + 108, 0, 'flak', 8);
    at('aaa', 300, w + 262, 0, 'flak', 8);
    at('aaa', 610, w + 110, 0, 'flak', 8);
    for (let i = 0; i < 4; i++) at('truck', 120 + i * 11, w + 165, Math.PI / 2, 'truck', 4);
  }

  private battery(x: number, z: number, team: 'blue' | 'red', sam: boolean): void {
    const n = sam ? 5 : 2;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + 0.6;
      const id = !sam ? 'aaa' : i === 0 ? 'radar' : i < 3 ? 'sam' : 'aaa';
      const px = x + Math.cos(a) * 52;
      const pz = z + Math.sin(a) * 52;
      if (this.y(px, pz) > this.map.seaLevel + 1) this.put(id, px, pz, -a, 13, { team, name: id === 'sam' ? 'SAM battery' : id === 'radar' ? 'Battery radar' : 'AA gun' }, 0.6);
    }
  }

  private depot(x: number, z: number, heading: number, team: 'blue' | 'red'): void {
    const yaw = -heading * DEG;
    const at = (id: string, u: number, v: number, name: string, r: number): void => {
      const px = x + u * Math.cos(yaw) + v * Math.sin(yaw);
      const pz = z - u * Math.sin(yaw) + v * Math.cos(yaw);
      if (this.y(px, pz) > this.map.seaLevel + 1.5) this.put(id, px, pz, yaw, r, { team, name }, 0.75);
    };
    for (let i = 0; i < 4; i++) at('ammo', -42 + i * 32, -34, 'Ammunition dump', 14);
    at('barracks', -30, 14, 'Depot barracks', 18);
    at('barracks', 20, 14, 'Depot barracks', 18);
    for (let i = 0; i < 5; i++) at('truck', -40 + i * 9, 34, 'Supply truck', 4);
    at('tank', 62, 16, 'Depot fuel', 12);
    at('aaa', -72, 30, 'AA gun', 8);
    at('aaa', 88, -20, 'AA gun', 8);
  }

  // ---- crossings -------------------------------------------------------------------------------

  private bridge(s: Extract<SiteDef, { kind: 'bridge' }>): void {
    const [ax, az] = s.a;
    const [bx, bz] = s.b;
    const L = Math.hypot(bx - ax, bz - az);
    const via = s.style === 'arch';
    const unit = via ? 40 : 60;
    const n = Math.max(2, Math.round(L / unit));
    const sx = L / n / unit;
    const yaw = -Math.atan2(bz - az, bx - ax);
    const at = (t: number): P2 => [lerp(ax, bx, t), lerp(az, bz, t)];
    const spans: Structure[] = [];
    const susp = s.style === 'suspension';
    for (let i = 0; i < n; i++) {
      const [x, z] = at((i + 0.5) / n);
      spans.push(this.st.add(via ? 'viaduct' : 'span', x, s.deck, z, yaw, { sx, name: s.name }));
      if (i === 0) continue;
      const t = i / n;
      const [px, pz] = at(t);
      const foot = Math.min(this.y(px, pz), s.deck - 6);
      const top = s.deck - (via ? 21 : 5);
      // a suspension bridge hangs free between its towers
      if (susp && t > 0.21 && t < 0.79) continue;
      if (top - foot > 2) this.st.add('column', px, top, pz, yaw, { sx: via ? 6.4 : 5, sy: top - foot + 6, sz: via ? 9.5 : 12, name: s.name });
    }
    if (susp) this.cables(s, L, yaw, at, spans);
    // roads run onto the deck at both ends
    const ux = (bx - ax) / L;
    const uz = (bz - az) / L;
    this.hm.road([[ax, az], [ax - ux * 160, az - uz * 160]], 11);
    this.hm.road([[bx, bz], [bx + ux * 160, bz + uz * 160]], 11);
  }

  private cables(s: Extract<SiteDef, { kind: 'bridge' }>, L: number, yaw: number, at: (t: number) => P2, spans: Structure[]): void {
    const H = clamp(L * 0.11, 60, 150);
    const [t0, t1] = [0.2, 0.8];
    const id = `cable${this.custom++}`;
    const y = (t: number): number => {
      if (t < t0) return lerp(2, H, (t / t0) ** 1.5);
      if (t > t1) return lerp(2, H, ((1 - t) / (1 - t1)) ** 1.5);
      const k = (t - 0.5) / (t1 - 0.5);
      return 5 + (H - 5) * k * k;
    };
    this.st.define({
      id, name: s.name, hp: 1e9, gun: 0, fall: 'sink', far: true, boxes: [], ruin: () => undefined,
      make: (k) => {
        const N = 40;
        for (const z of [-6.8, 6.8]) for (let i = 0; i < N; i++) {
          const a = i / N;
          const b = (i + 1) / N;
          k.bar(0xb3432f, [(a - 0.5) * L, y(a), z], [(b - 0.5) * L, y(b), z], 0.9);
          if (i > 0 && y(a) > 7) k.bar(0xa8493a, [(a - 0.5) * L, 0, z], [(a - 0.5) * L, y(a), z], 0.28);
        }
      },
    });
    const [mx, mz] = at(0.5);
    const cable = this.st.add(id, mx, s.deck, mz, yaw);
    cable.def = { ...cable.def, ruin: (k) => void k.box(0x3a2420, 0.01, 0.01, 0.01) };
    this.st.define({
      id: 'pylon', name: 'Bridge tower', hp: 520, gun: 0.03, fall: 'topple', far: true, boxes: [[0, 0.5, 0.42, 0.5, 0.5, 0.08], [0, 0.5, -0.42, 0.5, 0.5, 0.08], [0, 0.97, 0, 0.4, 0.03, 0.4]],
      make: (k) => {
        for (const z of [-0.42, 0.42]) k.box(0xb3432f, 1, 1, 0.16, 0, 0, z).box(CONC, 1.7, 0.16, 0.3, 0, -0.05, z);
        for (const f of [0.3, 0.55, 0.78, 0.965]) k.box(0xb3432f, 0.7, 0.03, 0.8, 0, f, 0);
      },
      ruin: (k) => { for (const z of [-0.42, 0.42]) k.box(0x5a3a32, 1, 0.24, 0.16, 0, 0, z).box(CONC, 1.7, 0.16, 0.3, 0, -0.05, z); },
    });
    for (const t of [t0, t1]) {
      const [x, z] = at(t);
      const foot = Math.max(this.y(x, z), this.map.seaLevel - 20);
      const p = this.st.add('pylon', x, foot, z, yaw, { sx: 9, sy: s.deck + H + 1 - foot, sz: 18, name: `${s.name} tower` });
      p.holds.push(cable.index, ...spans.filter((_, i) => { const k = (i + 0.5) / spans.length; return k > t0 && k < t1; }).map((q) => q.index));
    }
  }

  private dam(s: Extract<SiteDef, { kind: 'dam' }>): void {
    const [ax, az] = s.a;
    const [bx, bz] = s.b;
    const L = Math.hypot(bx - ax, bz - az);
    const n = Math.max(3, Math.round(L / 40));
    const yaw = -Math.atan2(bz - az, bx - ax);
    if (s.reservoir) {
      const q = s.reservoir;
      const id = `ice${this.custom++}`;
      this.st.define({
        id, name: 'Reservoir', hp: 1e9, gun: 0, fall: 'none', ruin: null, far: true, boxes: [],
        make: (k) => { k.cyl(0xbcd3df, q.r, q.r, 1.2, 0, -1.2, 0, 40); for (let i = 0; i < 26; i++) { const a = this.rnd() * 6.28; const d = this.rnd() * q.r * 0.8; const x = Math.cos(a) * d; const z = Math.sin(a) * d; k.bar(0xe9f2f6, [x, 0, z], [x + (this.rnd() - 0.5) * 260, 0, z + (this.rnd() - 0.5) * 260], 0.9); } },
      });
      this.st.add(id, q.x, q.h, q.z);
    }
    // downstream is local +Z; the wall bows gently upstream
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) / n;
      const bow = -Math.sin(t * Math.PI) * L * 0.06;
      const x = lerp(ax, bx, t) + Math.sin(yaw) * bow;
      const z = lerp(az, bz, t) + Math.cos(yaw) * bow;
      const turn = Math.cos(t * Math.PI) * 0.06 * Math.PI;
      this.st.add('dam', x, s.crest, z, yaw + turn, { sx: (L / n / 40) * 1.03, sy: s.crest - s.foot + 8, sz: clamp((s.crest - s.foot) / 70, 0.7, 1.6), name: 'Dam' });
    }
  }

  // ---- civil -----------------------------------------------------------------------------------

  private village(s: Extract<SiteDef, { kind: 'village' }>): void {
    const kinds = { tropic: ['hut', 'villa', 'villa', 'hut'], desert: ['adobe', 'adobe', 'adobe2'], alpine: ['chalet', 'chalet', 'lodge'], temperate: ['home', 'home', 'shop'] }[s.style];
    const hues = { tropic: [0xffffff, 0xffe0c0, 0xd6ecef, 0xffd9d0, 0xe9f0cf], desert: [0xffffff, 0xf3dcc0, 0xe6cfae], alpine: [0xffffff, 0xe7d5c4, 0xcdbda9], temperate: [0xffffff, 0xf1e2cc, 0xdfe6ea, 0xf3d9cc] }[s.style];
    const dry = (x: number, z: number): boolean => this.y(x, z) > this.map.seaLevel + 1.6 && this.hm.slope(x, z) < 0.12 && !this.onStrip(x, z, 0);
    // a main street and two lanes that bend with the ground and stop where it gets steep or wet
    const streets: P2[][] = [];
    const a0 = this.rnd() * 6.28;
    for (let k = 0; k < 3; k++) for (const dir of [1, -1]) {
      let a = a0 + (k ? 1.57 : 0) + (dir < 0 ? Math.PI : 0);
      const off = k === 0 ? 0 : (k === 1 ? 0.4 : -0.4) * s.r;
      let x = s.x + Math.cos(a0) * off;
      let z = s.z + Math.sin(a0) * off;
      const pts: P2[] = [[x, z]];
      for (let d = 0; d < s.r * (k ? 0.75 : 1); d += 40) {
        a += (this.rnd() - 0.5) * 0.3;
        x += Math.cos(a) * 40;
        z += Math.sin(a) * 40;
        if (!dry(x, z)) break;
        pts.push([x, z]);
      }
      if (pts.length > 1) {
        this.hm.road(pts, k ? 5.5 : 8);
        streets.push(pts);
      }
    }
    if (s.church && this.free(s.x + 28, s.z + 24, 17, 0.12)) this.put(s.style === 'desert' ? 'minaret' : 'church', s.x + 28, s.z + 24, a0, 17, { hp: undefined });
    let left = s.count;
    for (let tries = 0; tries < s.count * 14 && left > 0; tries++) {
      let x: number;
      let z: number;
      let yaw: number;
      if (streets.length && this.rnd() < 0.8) {
        const st = this.pick(streets);
        const i = Math.floor(this.rnd() * (st.length - 1));
        const t = this.rnd();
        const dx = st[i + 1][0] - st[i][0];
        const dz = st[i + 1][1] - st[i][1];
        const l = Math.hypot(dx, dz) || 1;
        const side = this.rnd() < 0.5 ? 1 : -1;
        const off = side * (15 + this.rnd() * 5 + (this.rnd() < 0.3 ? 24 : 0));
        x = st[i][0] + dx * t - (dz / l) * off;
        z = st[i][1] + dz * t + (dx / l) * off;
        yaw = -Math.atan2(dz, dx) + (side > 0 ? Math.PI : 0) + (this.rnd() - 0.5) * 0.16;
      } else {
        const a = this.rnd() * 6.28;
        const d = Math.sqrt(this.rnd()) * s.r;
        x = s.x + Math.cos(a) * d;
        z = s.z + Math.sin(a) * d;
        yaw = this.rnd() * 6.28;
      }
      const id = this.pick(kinds);
      const r = id === 'lodge' || id === 'shop' || id === 'adobe2' ? 11.5 : 9;
      if (!this.free(x, z, r, 0.13)) continue;
      this.put(id, x, z, yaw, r, { tint: this.tint(hues) }, 0.42);
      left--;
    }
    if (s.count > 24 && this.free(s.x - 60, s.z + 50, 7, 0.1)) this.put('watertower', s.x - 60, s.z + 50, 0, 7);
  }

  private city(s: Extract<SiteDef, { kind: 'city' }>): void {
    const c = Math.cos(s.heading * DEG);
    const n = Math.sin(s.heading * DEG);
    const at = (u: number, v: number): P2 => [s.x + u * c - v * n, s.z + u * n + v * c];
    const yaw = -s.heading * DEG;
    const B = 104;
    const nu = Math.floor(s.rx / B);
    const nv = Math.floor(s.rz / B);
    const ok = (x: number, z: number): boolean => this.y(x, z) > this.map.seaLevel + 2 && this.hm.slope(x, z) < 0.05 && !this.onStrip(x, z, 20);
    // the street grid, cut where the ground gives out
    const street = (p: (t: number) => P2, len: number, w: number): void => {
      let run: P2[] = [];
      for (let t = -len; t <= len + 1; t += 52) {
        const q = p(t);
        if (ok(q[0], q[1])) run.push(q);
        else {
          if (run.length > 1) this.hm.road(run, w);
          run = [];
        }
      }
      if (run.length > 1) this.hm.road(run, w);
    };
    for (let i = -nu; i <= nu; i++) street((t) => at(i * B, t), nv * B, i % 4 === 0 ? 20 : 11);
    for (let j = -nv; j <= nv; j++) street((t) => at(t, j * B), nu * B, j % 4 === 0 ? 20 : 11);
    const walls = [0xffffff, 0xf0e4d4, 0xdde4ea, 0xe9d8c6, 0xd5cfc7];
    let towers = s.towers;
    const blocks: { i: number; j: number; d: number }[] = [];
    for (let i = -nu; i < nu; i++) for (let j = -nv; j < nv; j++) {
      const d = Math.hypot((i + 0.5) / nu, (j + 0.5) / nv);
      if (d < 1.02) blocks.push({ i, j, d: d + (this.rnd() - 0.5) * 0.2 });
    }
    blocks.sort((a, b) => a.d - b.d);
    for (const b of blocks) {
      const [x, z] = at((b.i + 0.5) * B, (b.j + 0.5) * B);
      if (!ok(x, z) || this.taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + 38)) continue;
      
      if (this.rnd() < 0.07) continue; // a park: whatever grows there stays
      this.hm.pave(x, z, 48, 0.8, 62);
      const cell = (u: number, v: number): P2 => at((b.i + 0.5) * B + u, (b.j + 0.5) * B + v);
      if (towers > 0 && b.d < 0.62) {
        towers--;
        const tall = lerp(205, 62, clamp(b.d / 0.6, 0, 1)) * (0.7 + this.rnd() * 0.5);
        const w = 34 + this.rnd() * 16;
        const id = this.pick(['tw_slab', 'tw_glass', 'tw_step', 'tw_glass', 'tw_oct', 'tw_slab']);
        this.put(id, x, z, yaw, 34, { sx: w, sy: tall, sz: w * (0.8 + this.rnd() * 0.3), tint: this.tint(id === 'tw_glass' || id === 'tw_oct' ? [0xffffff, 0xcfe6f2, 0xd9ecd8, 0xf2dcc0] : walls), name: 'Tower' }, 0);
        // a podium of shops round its foot
        for (const [u, v] of [[-34, -34], [34, 34]] as const) { const [px, pz] = cell(u, v); this.put('shop', px, pz, yaw, 8, { tint: this.tint(walls) }, 0); }
      } else if (b.d < 0.8) {
        for (const [u, v] of [[-24, -24], [24, -24], [-24, 24], [24, 24]] as const) {
          if (this.rnd() < 0.1) continue;
          const [px, pz] = cell(u, v);
          if (!ok(px, pz)) continue;
          const tall = lerp(34, 13, b.d) * (0.7 + this.rnd() * 0.7);
          this.put('apartment', px, pz, yaw, 15, { sx: 30 + this.rnd() * 9, sy: tall, sz: 22 + this.rnd() * 10, hp: 60 + tall * 3, tint: this.tint(walls), name: 'Apartments' }, 0);
        }
      } else {
        for (let u = -1; u <= 1; u++) for (const v of [-24, 24]) {
          if (this.rnd() < 0.12) continue;
          const [px, pz] = cell(u * 28, v);
          if (ok(px, pz)) this.put(this.rnd() < 0.2 ? 'shop' : 'home', px, pz, yaw + (v > 0 ? 0 : Math.PI), 9, { tint: this.tint(walls) }, 0);
        }
      }
    }
  }

  private industry(s: Extract<SiteDef, { kind: 'industry' }>): void {
    const c = Math.cos(s.heading * DEG);
    const n = Math.sin(s.heading * DEG);
    const yaw = -s.heading * DEG;
    const B = 170;
    const nu = Math.floor(s.rx / B);
    const nv = Math.floor(s.rz / B);
    const at = (u: number, v: number): P2 => [s.x + u * c - v * n, s.z + u * n + v * c];
    for (let i = -nu; i <= nu; i++) this.hm.road([at(i * B, -nv * B), at(i * B, nv * B)], 11);
    for (let j = -nv; j <= nv; j++) this.hm.road([at(-nu * B, j * B), at(nu * B, j * B)], 11);
    let q = 0;
    for (let i = -nu; i < nu; i++) for (let j = -nv; j < nv; j++) {
      const u = (i + 0.5) * B;
      const v = (j + 0.5) * B;
      const [x, z] = at(u, v);
      if (this.y(x, z) < this.map.seaLevel + 2 || this.taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + 60)) continue;
      this.hm.pave(x, z, 82, 0.9, 95);
      const put = (id: string, du: number, dv: number, r: number, turn = 0, tint?: Color): void => {
        const [px, pz] = at(u + du, v + dv);
        this.put(id, px, pz, yaw + turn, r, { tint }, 0);
      };
      switch (q++ % 5) {
        case 0: put('factory', -8, -22, 40); put('chimney', 58, -40, 6); put('chimney', 58, -8, 6); put('warehouse', 0, 46, 28); break;
        case 1: for (const v2 of [-46, 0, 46]) put('warehouse', 0, v2, 26, 0, this.tint([0xffffff, 0xd8e4ee, 0xeadfd0])); break;
        case 2: for (let k = 0; k < 4; k++) put('tank_big', -36 + (k % 2) * 62, -34 + Math.floor(k / 2) * 62, 24); break;
        case 3: put('cracker', -30, -30, 18); put('cracker', 30, -26, 18, Math.PI / 2); put('sphere', -40, 38, 10); put('sphere', -14, 38, 10); put('flare', 56, 50, 5); put('pipes', 18, 12, 14); break;
        default: put('factory', 0, 20, 40, 0, this.tint([0xffffff, 0xd6cfc6])); put('containers', -34, -44, 14); put('containers', 4, -44, 14); put('tank', 50, -44, 12); break;
      }
    }
  }

  private refinery(x: number, z: number, heading: number): void {
    const yaw = -heading * DEG;
    const at = (id: string, u: number, v: number, r: number, turn = 0): void => {
      const px = x + u * Math.cos(yaw) + v * Math.sin(yaw);
      const pz = z - u * Math.sin(yaw) + v * Math.cos(yaw);
      if (this.y(px, pz) > this.map.seaLevel + 1) this.put(id, px, pz, yaw + turn, r, {}, 0.9);
    };
    for (let i = 0; i < 3; i++) at('cracker', -70 + i * 60, -30, 18, i % 2 ? Math.PI / 2 : 0);
    for (let i = 0; i < 6; i++) at('tank_big', -150 + (i % 3) * 56, 60 + Math.floor(i / 3) * 56, 24);
    for (let i = 0; i < 3; i++) at('sphere', 40 + i * 26, 56, 10);
    for (let i = 0; i < 4; i++) at('pipes', -120 + i * 44, 14, 12);
    at('flare', 150, -60, 5);
    at('flare', 170, -20, 5);
    at('chimney', 110, -40, 6);
    at('warehouse', 90, 110, 28);
    at('barracks', 30, 110, 16);
  }

  private oilfield(s: Extract<SiteDef, { kind: 'oilfield' }>): void {
    let left = s.count;
    for (let i = 0; i < s.count * 9 && left > 0; i++) {
      const a = this.rnd() * 6.28;
      const d = Math.sqrt(this.rnd()) * s.r;
      const x = s.x + Math.cos(a) * d;
      const z = s.z + Math.sin(a) * d;
      const id = left % 9 === 0 ? 'derrick' : left % 13 === 0 ? 'flare' : 'pumpjack';
      if (!this.free(x, z, id === 'pumpjack' ? 34 : 26, 0.05)) continue;
      this.put(id, x, z, this.rnd() * 6.28, id === 'pumpjack' ? 9 : 14, {}, 0.55);
      this.taken[this.taken.length - 1].r = 34;
      left--;
    }
    for (let i = 0; i < 4; i++) if (this.free(s.x + (i % 2) * 50 - 25, s.z + Math.floor(i / 2) * 50 - 25, 22, 0.1)) this.put('tank_big', s.x + (i % 2) * 50 - 25, s.z + Math.floor(i / 2) * 50 - 25, 0, 23, {}, 0.8);
    this.hm.road([[s.x - s.r, s.z], [s.x - 60, s.z + 20], [s.x + 70, s.z + 60], [s.x + s.r, s.z + 80]], 8);
  }

  private port(s: Extract<SiteDef, { kind: 'port' }>): void {
    // walk seaward (along the heading) to the waterline: the quay straddles it
    const dx = Math.sin(s.heading * DEG);
    const dz = -Math.cos(s.heading * DEG);
    const yaw = Math.atan2(dx, dz); // local +Z looks out to sea
    let d = -400;
    while (d < 900 && this.y(s.x + dx * d, s.z + dz * d) > this.map.seaLevel + 1.2) d += 10;
    const cx = s.x + dx * (d + 6);
    const cz = s.z + dz * (d + 6);
    const sea = this.map.seaLevel;
    const at = (u: number, v: number): Vector3 => new Vector3(cx + u * dz * 1 + v * dx, 0, cz - u * dx + v * dz);
    const n = Math.max(2, Math.round(s.size / 80));
    const top = sea + 3.6;
    const on = (id: string, u: number, v: number, y: number, turn = 0, r = 12): void => {
      const p = at(u, v);
      this.taken.push({ x: p.x, z: p.z, r });
      this.st.add(id, p.x, y, p.z, yaw + turn);
    };
    for (let i = 0; i < n; i++) {
      const u = (i - (n - 1) / 2) * 80;
      on('quay', u, 6, top, 0, 44);
      if (i % 2 === 0) on('crane', u, 12, top, -Math.PI / 2);
      else on('containers', u - 12, -2, top);
      if (i % 3 === 1) on('freighter', u, 44, sea, i % 2 ? 0 : Math.PI, 30);
      const w = at(u, -52);
      if (this.y(w.x, w.z) > sea + 1.5) { this.hm.pave(w.x, w.z, 52, 0.95, 70); on(i % 3 === 2 ? 'containers' : 'warehouse', u, -46, Math.max(this.y(w.x, w.z) - 0.4, sea + 1.4), 0, 24); }
      const b = at(u, -112);
      if (i % 2 === 0 && this.y(b.x, b.z) > sea + 2) { this.hm.pave(b.x, b.z, 40, 0.9, 50); on(i % 4 === 0 ? 'tank_big' : 'containers', u, -112, this.y(b.x, b.z) - 0.5, 0, 24); }
    }
    on('pier', -(n / 2) * 80 - 60, 24, sea + 0.4, Math.PI / 2, 20);
    on('pier', (n / 2) * 80 + 60, 24, sea + 0.4, Math.PI / 2, 20);
    const r0 = at(-(n / 2) * 80, -80);
    const r1 = at((n / 2) * 80, -80);
    this.hm.road([[r0.x, r0.z], [r1.x, r1.z]], 10);
  }
}

const CONC = 0xa5a39c;
