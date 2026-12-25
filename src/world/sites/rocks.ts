import { BufferAttribute, BufferGeometry, Color } from 'three';
import { Simplex2 } from '../noise';
import type { Box, KitDef } from './kit';

/** Turn a ring-by-ring surface into flat-shaded rock with banded colours. */
function skin(rings: [number, number, number][][], close: boolean, rock: number, top: number | null, sy: number, noise: Simplex2): BufferGeometry {
  const pos: number[] = [];
  const m = rings[0].length;
  for (let i = 0; i < rings.length - 1; i++) for (let j = 0; j < (close ? m : m - 1); j++) {
    const a = rings[i][j], b = rings[i][(j + 1) % m], c = rings[i + 1][j], d = rings[i + 1][(j + 1) % m];
    pos.push(...a, ...c, ...b, ...b, ...c, ...d);
  }
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  const n = g.attributes.normal;
  const col = new Float32Array(pos.length);
  const c = new Color();
  const t = new Color(top ?? rock);
  for (let i = 0; i < n.count; i += 3) {
    const y = (pos[i * 3 + 1] + pos[i * 3 + 4] + pos[i * 3 + 7]) / 3;
    const band = 0.86 + 0.16 * Math.sin(y * 0.16 + noise.n(pos[i * 3] * 0.02, pos[i * 3 + 2] * 0.02) * 2) + 0.1 * noise.n(i * 0.37, y * 0.1);
    c.set(rock).multiplyScalar(band);
    if (top !== null && n.getY(i) > 0.55 && y > sy * 0.4) c.lerp(t, 0.85);
    for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
  }
  g.setAttribute('color', new BufferAttribute(col, 3));
  g.setAttribute('aFx', new BufferAttribute(new Float32Array(pos.length), 3));
  return g;
}

const asKit = (id: string, name: string, geo: BufferGeometry, boxes: Box[]): KitDef => ({
  id, name, hp: 1e9, gun: 0, fall: 'none', ruin: null, far: true, boxes,
  make: (k) => { (k as unknown as { list: BufferGeometry[] }).list.push(geo); },
});

/** A natural arch, open along local Z: legs at +-span/2. */
export function rockArch(id: string, span: number, height: number, rock: number, top: number | null, seed: number): KitDef {
  const n = new Simplex2(seed);
  const rings: [number, number, number][][] = [];
  const boxes: Box[] = [];
  const N = 26;
  const M = 12;
  const R = Math.min(span, height) * 0.2;
  for (let i = 0; i <= N; i++) {
    const a = Math.PI * (i / N) * 1.12 - 0.06 * Math.PI;
    const cx = -Math.cos(a) * span * 0.5;
    const cy = Math.sin(a) * (height - R * 0.7);
    const thick = R * (1 + 0.75 * Math.abs(Math.cos(a)) ** 1.5) * (1 + 0.16 * n.n(i * 0.35, 3));
    const nx = -Math.cos(a), ny = Math.sin(a);
    const ring: [number, number, number][] = [];
    for (let j = 0; j < M; j++) {
      const b = (j / M) * 6.283;
      const r = thick * (1 + 0.24 * n.n(Math.cos(b) * 1.3 + i * 0.3, Math.sin(b) * 1.3 + 7));
      ring.push([cx + nx * Math.cos(b) * r, cy + ny * Math.cos(b) * r, Math.sin(b) * r * 1.25]);
    }
    rings.push(ring);
    if (i % 2 === 0) boxes.push([cx, cy, 0, thick * 0.8, thick * 0.8, thick]);
  }
  return asKit(id, 'Rock arch', skin(rings, true, rock, top, height, n), boxes);
}

/** A lone pillar of rock, wider at the waist than a cone and flat on top. */
export function rockStack(id: string, r: number, height: number, rock: number, top: number | null, seed: number): KitDef {
  const n = new Simplex2(seed);
  const rings: [number, number, number][][] = [];
  const boxes: Box[] = [];
  const N = 11;
  const M = 12;
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const w = i === N ? 0.02 : r * (1.25 - 0.55 * t + 0.1 * Math.sin(t * 9 + seed)) * (t > 0.93 ? 0.7 : 1);
    const y = -12 + (height + 12) * Math.min(1, t * 1.06);
    const ring: [number, number, number][] = [];
    for (let j = 0; j < M; j++) {
      const b = -(j / M) * 6.283;
      const rr = w * (1 + 0.26 * n.n(Math.cos(b) * 1.1 + t * 1.2, Math.sin(b) * 1.1));
      ring.push([Math.cos(b) * rr, y + (i === N ? 2 : 3 * n.n(j, i)), Math.sin(b) * rr]);
    }
    rings.push(ring);
    if (i % 3 === 1) boxes.push([0, y + height / 9, 0, w * 0.82, height / 6, w * 0.82]);
  }
  return asKit(id, 'Rock stack', skin(rings, true, rock, top, height, n), boxes);
}
