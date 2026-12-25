import type { MapDef } from '../../data/maps/types';
import { DEG, lerp, smoothstep } from '../../core/math';
import { Simplex2 } from '../noise';

/** Mainland coast: a shelf, a beach line that wanders in bays and headlands, a flat plain for a city and hills behind it. */
export function makeCoastHeight(map: MapDef): (x: number, z: number) => number {
  if (map.terrain.kind !== 'coast') throw new Error('wrong generator');
  const g = map.terrain;
  const nShore = new Simplex2(map.seed + 7);
  const nHill = new Simplex2(map.seed + 19);
  const nDet = new Simplex2(map.seed + 33);
  const isl = g.islands.map((i) => ({ ...i, cos: Math.cos(i.rot * DEG), sin: Math.sin(i.rot * DEG) }));
  const strips = map.airstrips.map((a) => ({ ...a, dx: Math.sin(a.heading * DEG), dz: -Math.cos(a.heading * DEG) }));
  return (x: number, z: number): number => {
    const shoreZ = g.shore + 900 * nShore.fbm(x * 0.00016, 3.3, 3) + 160 * nShore.n(x * 0.0011, z * 0.0006) + 40 * nShore.n(x * 0.005, z * 0.005);
    const inland = shoreZ - z; // + = on land
    let h: number;
    if (inland < 0) h = -70 + 69 * Math.exp(inland / 900);
    else {
      const plain = g.plain * smoothstep(0, 260, inland) + 3.5 * nDet.fbm(x * 0.002, z * 0.002, 3) * smoothstep(100, 700, inland);
      const back = smoothstep(2600, 8200, inland + 900 * nShore.n(x * 0.0002 + 8, z * 0.0002));
      const r = nHill.ridged(x * 0.00026, z * 0.00026, 5, 2.05, 0.5);
      h = plain + back * g.hills * (0.18 + 0.82 * Math.pow(r, 1.25)) + 10 * back * nDet.fbm(x * 0.0035, z * 0.0035, 3);
    }
    for (const o of isl) {
      const dx = x - o.x;
      const dz = z - o.z;
      const m = Math.max(o.rx, o.rz) * 2.6;
      if (Math.abs(dx) > m || Math.abs(dz) > m) continue;
      const d = Math.hypot((dx * o.cos + dz * o.sin) / o.rx, (-dx * o.sin + dz * o.cos) / o.rz) + 0.16 * nShore.n(x * 0.0015, z * 0.0015) + 0.05 * nShore.n(x * 0.006, z * 0.006);
      if (d < 1) h = Math.max(h, 0) + o.peak * Math.pow(1 - d * d, 1.1) * (0.6 + 0.8 * o.rugged * nHill.ridged(x * 0.0007, z * 0.0007, 4)) + 1.5;
      else if (d < 2.4) h = Math.max(h, -1.5 - 40 * (d - 1));
    }
    for (const a of strips) {
      const ox = x - a.x;
      const oz = z - a.z;
      const ex = Math.max(Math.abs(ox * a.dx + oz * a.dz) - a.length * 0.5 - 90, 0);
      const ez = Math.max(Math.abs(-ox * a.dz + oz * a.dx) - a.width * 0.5 - 80, 0);
      const d = Math.hypot(ex, ez);
      if (d < 420) h = lerp(h, a.elevation, 1 - smoothstep(0, 420, d));
    }
    return h;
  };
}
