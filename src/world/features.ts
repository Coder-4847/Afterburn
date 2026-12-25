import type { TerrainFeature } from '../data/maps/types';
import { DEG, lerp, smoothstep } from '../core/math';
import type { Heightmap } from './Heightmap';
import { Simplex2 } from './noise';

/** Nearest point of a polyline: distance, and the interpolated third value (floor or crest height) there. */
function along(pts: [number, number, number][], x: number, z: number, out: { d: number; h: number; t: number }): void {
  let best = Infinity;
  let run = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2));
    const d = Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
    if (d < best) {
      best = d;
      out.h = lerp(a[2], b[2], t);
      out.t = run + Math.sqrt(l2) * t;
    }
    run += Math.sqrt(l2);
  }
  out.d = best;
}

/**
 * Hand-placed shapes (gorges, rivers, building plots, volcanoes, ridges) worked into the finished noise terrain, in world metres.
 * Only the grid cells a shape can reach are touched.
 */
export function applyFeatures(hm: Heightmap, list: TerrainFeature[], seed: number): void {
  const n = new Simplex2(seed + 501);
  const o = { d: 0, h: 0, t: 0 };
  const each = (x0: number, z0: number, x1: number, z1: number, fn: (x: number, z: number, h: number) => number): void => {
    const c = (v: number): number => Math.max(0, Math.min(hm.res - 1, v));
    const i0 = c(Math.floor((x0 + hm.half) / hm.cell));
    const i1 = c(Math.ceil((x1 + hm.half) / hm.cell));
    const j0 = c(Math.floor((z0 + hm.half) / hm.cell));
    const j1 = c(Math.ceil((z1 + hm.half) / hm.cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const k = j * hm.res + i;
      hm.data[k] = fn(-hm.half + i * hm.cell, -hm.half + j * hm.cell, hm.data[k]);
    }
  };
  for (const f of list) {
    switch (f.kind) {
      case 'canyon':
      case 'ridge': {
        const reach = f.width / 2 + f.wall * 1.4 + 60;
        const xs = f.pts.map((p) => p[0]);
        const zs = f.pts.map((p) => p[1]);
        each(Math.min(...xs) - reach, Math.min(...zs) - reach, Math.max(...xs) + reach, Math.max(...zs) + reach, (x, z, h) => {
          const wob = f.wobble ?? 40;
          along(f.pts, x + wob * n.n(x * 0.0016, z * 0.0016), z + wob * n.n(x * 0.0016 + 40, z * 0.0016), o);
          // side walls step in ledges instead of one smooth ramp
          const u = (o.d - f.width / 2) / f.wall + 0.09 * n.n(x * 0.006, z * 0.006);
          if (u >= 1) return h;
          if (f.kind === 'canyon') {
            const s = smoothstep(0, 1, u);
            const ledge = f.ledges ? lerp(s, Math.floor(s * f.ledges + 0.5) / f.ledges, 0.6) : s;
            return Math.min(h, lerp(o.h + 2 * n.n(x * 0.008, z * 0.008), Math.max(h, o.h), ledge));
          }
          const top = o.h * (1 + 0.12 * n.fbm(x * 0.0022, z * 0.0022, 3));
          return Math.max(h, lerp(top, h, smoothstep(0, 1, u)));
        });
        break;
      }
      case 'pad': {
        const c = Math.cos((f.rot ?? 0) * DEG);
        const s = Math.sin((f.rot ?? 0) * DEG);
        const r = Math.hypot(f.rx, f.rz) + f.blend;
        each(f.x - r, f.z - r, f.x + r, f.z + r, (x, z, h) => {
          const dx = x - f.x;
          const dz = z - f.z;
          const ex = Math.max(Math.abs(dx * c + dz * s) - f.rx, 0);
          const ez = Math.max(Math.abs(-dx * s + dz * c) - f.rz, 0);
          const d = Math.hypot(ex, ez);
          return d >= f.blend ? h : lerp(f.h, h, smoothstep(0, 1, d / f.blend));
        });
        break;
      }
      case 'volcano': {
        each(f.x - f.r, f.z - f.r, f.x + f.r, f.z + f.r, (x, z, h) => {
          const dx = x - f.x;
          const dz = z - f.z;
          const a = Math.atan2(dz, dx);
          const d = Math.hypot(dx, dz) * (1 + 0.07 * n.n(Math.cos(a) * 1.7, Math.sin(a) * 1.7));
          if (d >= f.r) return h;
          const t = 1 - d / f.r;
          // concave flank, cut by radial gullies that fade out toward the rim
          const gully = Math.abs(n.n(Math.cos(a) * 5.5 + 9, Math.sin(a) * 5.5)) * 34 * smoothstep(0, 0.35, t) * (1 - smoothstep(0.6, 0.85, t));
          let v = f.height * Math.pow(t, 1.75) * 1.0 - gully;
          const rim = Math.pow(1 - f.crater / f.r, 1.75) * f.height;
          if (d < f.crater) v = lerp(rim - f.depth, rim, Math.pow(d / f.crater, 2.6)) + 6 * n.n(x * 0.01, z * 0.01);
          return lerp(h, Math.max(h * (d < f.crater * 1.6 ? 0 : 1), v), smoothstep(0, 0.12, t));
        });
        break;
      }
    }
  }
}

/** Droplet erosion: rain runs downhill, cuts gullies on the steeps and drops its load where it slows. Returns how much water passed. */
export async function erode(
  hm: Heightmap, opts: { drops: number; strength: number; minH: number }, keep: (x: number, z: number) => boolean, seed: number,
  tick: (p: number) => Promise<void>,
): Promise<Float32Array> {
  const { data, res, cell } = hm;
  const flow = new Float32Array(res * res);
  let s = (seed * 2654435761) >>> 0;
  const rnd = (): number => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const batch = Math.ceil(opts.drops / 24);
  for (let k = 0; k < opts.drops; k++) {
    if (k % batch === batch - 1) await tick(k / opts.drops);
    let x = 2 + rnd() * (res - 5);
    let z = 2 + rnd() * (res - 5);
    let dx = 0;
    let dz = 0;
    let water = 1;
    let speed = 1;
    let load = 0;
    for (let step = 0; step < 42; step++) {
      const i = x | 0;
      const j = z | 0;
      const u = x - i;
      const v = z - j;
      const q = j * res + i;
      const a = data[q], b = data[q + 1], c = data[q + res], d = data[q + res + 1];
      const h = a * (1 - u) * (1 - v) + b * u * (1 - v) + c * (1 - u) * v + d * u * v;
      if (h < opts.minH) break;
      const gx = ((b - a) * (1 - v) + (d - c) * v) / cell;
      const gz = ((c - a) * (1 - u) + (d - b) * u) / cell;
      dx = dx * 0.3 - gx;
      dz = dz * 0.3 - gz;
      const l = Math.hypot(dx, dz);
      if (l < 1e-5) break;
      dx /= l;
      dz /= l;
      const nx = x + dx;
      const nz = z + dz;
      if (nx < 2 || nz < 2 || nx > res - 3 || nz > res - 3) break;
      const i2 = nx | 0, j2 = nz | 0, u2 = nx - i2, v2 = nz - j2, q2 = j2 * res + i2;
      const h2 = data[q2] * (1 - u2) * (1 - v2) + data[q2 + 1] * u2 * (1 - v2) + data[q2 + res] * (1 - u2) * v2 + data[q2 + res + 1] * u2 * v2;
      const dh = h2 - h;
      flow[q] += water;
      const cap = Math.max(-dh / cell, 0.02) * speed * water * 9 * opts.strength;
      let ch: number;
      if (dh > 0 || load > cap) ch = dh > 0 ? Math.min(dh, load) : (load - cap) * 0.25;
      else ch = -Math.min((cap - load) * 0.3, -dh * 0.6);
      if (ch !== 0 && keep(-hm.half + x * cell, -hm.half + z * cell)) {
        data[q] += ch * (1 - u) * (1 - v);
        data[q + 1] += ch * u * (1 - v);
        data[q + res] += ch * (1 - u) * v;
        data[q + res + 1] += ch * u * v;
      }
      load -= ch;
      speed = Math.sqrt(Math.max(0.05, speed * speed - (dh / cell) * 3));
      if (speed > 4) speed = 4;
      water *= 0.975;
      x = nx;
      z = nz;
    }
  }
  return flow;
}
