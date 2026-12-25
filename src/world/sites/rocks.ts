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
  // whichever way round the rings were given, the faces must look outward: check the enclosed volume
  let vol = 0;
  for (let i = 0; i < pos.length; i += 9) vol += pos[i] * (pos[i + 4] * pos[i + 8] - pos[i + 5] * pos[i + 7]) + pos[i + 1] * (pos[i + 5] * pos[i + 6] - pos[i + 3] * pos[i + 8]) + pos[i + 2] * (pos[i + 3] * pos[i + 7] - pos[i + 4] * pos[i + 6]);
  if (vol < 0) for (let i = 0; i < pos.length; i += 9) for (let k = 0; k < 3; k++) [pos[i + 3 + k], pos[i + 6 + k]] = [pos[i + 6 + k], pos[i + 3 + k]];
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
  // -1 in the first channel asks the site shader for rock grain
  g.setAttribute('aFx', new BufferAttribute(new Float32Array(pos.length).map((_, i) => (i % 3 === 0 ? -1 : 0)), 3));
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
  const N = 44;
  const M = 20;
  const R = Math.min(span, height) * 0.2;
  for (let i = 0; i <= N; i++) {
    const a = Math.PI * (i / N) * 1.12 - 0.06 * Math.PI;
    const cx = -Math.cos(a) * span * 0.5;
    const cy = Math.sin(a) * (height - R * 0.7);
    const thick = R * (1 + 0.75 * Math.abs(Math.cos(a)) ** 1.5) * (1 + 0.16 * n.n(i * 0.2, 3)) * (1 + 0.07 * n.n(i * 0.9, 11));
    const nx = -Math.cos(a), ny = Math.sin(a);
    const ring: [number, number, number][] = [];
    for (let j = 0; j < M; j++) {
      const b = (j / M) * 6.283;
      const r = thick * (1 + 0.24 * n.n(Math.cos(b) * 1.3 + i * 0.18, Math.sin(b) * 1.3 + 7) + 0.1 * n.n(Math.cos(b) * 4 + i * 0.7, Math.sin(b) * 4));
      ring.push([cx + nx * Math.cos(b) * r, cy + ny * Math.cos(b) * r, Math.sin(b) * r * 1.25]);
    }
    rings.push(ring);
    if (i % 4 === 0) boxes.push([cx, cy, 0, thick * 0.8, thick * 0.8, thick]);
  }
  return asKit(id, 'Rock arch', skin(rings, true, rock, top, height, n), boxes);
}

/** A lone pillar of rock, wider at the waist than a cone and flat on top. */
export function rockStack(id: string, r: number, height: number, rock: number, top: number | null, seed: number): KitDef {
  const n = new Simplex2(seed);
  const rings: [number, number, number][][] = [];
  const boxes: Box[] = [];
  const N = 26;
  const M = 22;
  const lean = 0.12 * n.n(seed, 2);
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    // undercut by the waves, ledges on the way up, a rounded cap
    const cap = t > 0.9 ? Math.sqrt(Math.max(0, 1 - ((t - 0.9) / 0.1) ** 2)) : 1;
    const ledge = 0.07 * Math.sign(Math.sin(t * 17 + seed)) * Math.abs(Math.sin(t * 17 + seed)) ** 0.4;
    const w = Math.max(0.02, r * (1.3 - 0.5 * t ** 0.7 + ledge) * cap);
    const y = -12 + (height + 12) * Math.min(1, t < 0.9 ? t * 1.06 : 0.954 + (t - 0.9) * 0.46);
    const ox = lean * y;
    const ring: [number, number, number][] = [];
    for (let j = 0; j < M; j++) {
      const b = -(j / M) * 6.283;
      const c = Math.cos(b), d = Math.sin(b);
      // vertical buttresses and clefts, with smaller breaks on top
      const rr = w * (1 + 0.3 * n.n(c * 1.1 + t * 0.7, d * 1.1) + 0.13 * n.n(c * 3.1, d * 3.1 + t * 1.5) + 0.06 * n.n(c * 7 + t * 9, d * 7));
      ring.push([ox + c * rr, y + (i === N ? 0 : 1.8 * n.n(j * 0.8, i * 0.6)), d * rr]);
    }
    rings.push(ring);
    if (i % 6 === 2) boxes.push([ox, y + height * 0.09, 0, w * 0.82, height * 0.14, w * 0.82]);
  }
  return asKit(id, 'Rock stack', skin(rings, true, rock, top, height, n), boxes);
}
