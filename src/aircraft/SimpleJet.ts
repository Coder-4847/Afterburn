import { BoxGeometry, BufferAttribute, BufferGeometry, Color, CylinderGeometry, Float32BufferAttribute, SphereGeometry, Vector3 } from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { cutsFor, type PartId } from '../damage/parts';
import { lerp } from '../core/math';
import type { AircraftDef } from './AircraftDef';
import { fullSections, secAt, type FullSection } from './sections';

const cache = new Map<string, Map<PartId, BufferGeometry>>();

/** A few hundred triangles per airframe, one geometry per breakable part: the distant level of detail and the x-ray view. */
export function simpleParts(def: AircraftDef): Map<PartId, BufferGeometry> {
  const hit = cache.get(def.id);
  if (hit) return hit;
  const m = def.model;
  const L = m.length;
  const cut = cutsFor(def);
  const lists = new Map<PartId, BufferGeometry[]>();
  const put = (id: PartId, g: BufferGeometry): void => {
    const f = g.index ? g.toNonIndexed() : g;
    f.deleteAttribute('uv');
    let l = lists.get(id);
    if (!l) lists.set(id, (l = []));
    l.push(f);
  };
  const zAt = (f: number) => -L / 2 + f * L;

  // ---- hulls, sliced at the break lines ----
  const hull = (secs: FullSection[], cx: number, seg: number): void => {
    const at = (f: number): FullSection => {
      let i = 0;
      while (i < secs.length - 2 && f > secs[i + 1][0]) i++;
      const a = secs[i];
      const b = secs[i + 1];
      const t = Math.min(1, Math.max(0, (f - a[0]) / (b[0] - a[0] || 1)));
      return a.map((v, k) => lerp(v, b[k], t)) as FullSection;
    };
    const f0 = secs[0][0];
    const f1 = secs[secs.length - 1][0];
    const cN = (cut.zNose + L / 2) / L;
    const cA = (cut.zAft + L / 2) / L;
    for (const [id, a, b] of [['nose', 0, cN], ['mid', cN, cA], ['aft', cA, 1.2]] as [PartId, number, number][]) {
      const lo = Math.max(a, f0);
      const hi = Math.min(b, f1);
      if (hi - lo < 0.01) continue;
      const st = [lo, ...secs.map((s) => s[0]).filter((f) => f > lo + 0.01 && f < hi - 0.01), hi];
      const pos: number[] = [];
      const ring = (f: number): number[][] => {
        const s = at(f);
        const out: number[][] = [];
        for (let j = 0; j < seg; j++) {
          const th = (j / seg) * Math.PI * 2;
          const c = Math.cos(th);
          const sn = Math.sin(th);
          const e = 2 / (sn >= 0 ? s[5] : s[6]);
          const y = Math.pow(Math.abs(sn), e) * (sn >= 0 ? s[2] : -s[4]);
          out.push([cx + s[1] * Math.sign(c) * Math.pow(Math.abs(c), e), s[3] + y, zAt(f)]);
        }
        return out;
      };
      let prev = ring(st[0]);
      const cap = (r: number[][], back: boolean): void => {
        for (let j = 1; j < seg - 1; j++) pos.push(...r[0], ...(back ? r[j] : r[j + 1]), ...(back ? r[j + 1] : r[j]));
      };
      cap(prev, false);
      for (let i = 1; i < st.length; i++) {
        const r = ring(st[i]);
        for (let j = 0; j < seg; j++) {
          const k = (j + 1) % seg;
          pos.push(...prev[j], ...prev[k], ...r[j], ...prev[k], ...r[k], ...r[j]);
        }
        prev = r;
      }
      cap(prev, true);
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(pos, 3));
      g.computeVertexNormals();
      put(id, g);
    }
  };
  const dn = m.shapeN ?? 2.5;
  hull(fullSections(m.sections, dn), 0, 12);
  for (const p of m.pods ?? []) if (p.mat !== 'dark') for (const s of p.mirror ? [1, -1] : [1]) hull(fullSections(p.rings, p.n ?? dn), s * p.x, 8);
  for (const it of m.intakes) {
    for (const s of it.x === 0 ? [1] : [1, -1]) {
      const z0 = it.zFrac * L;
      const rows: FullSection[] = [0, 0.5, 1].map((t) => [(z0 + it.len * t) / L, it.w * 0.5 * lerp(1.05, 0.84, t), it.h * 0.5 * lerp(1.05, 0.9, t), it.y - (it.drop ?? 0) * t, it.h * 0.5 * lerp(1.05, 0.9, t), 3.6, 3.6, 0]);
      hull(rows, s * (it.x - (it.toe ?? 0) * 0.5), 8);
    }
  }
  const glass = new SphereGeometry(1, 10, 6).scale(m.canopyW ?? 0.5, (m.canopyH ?? 0.45) * 1.1, (m.canopyLen ?? 2.2) / 2);
  const gz = m.canopyZ + (m.canopyLen ?? 2.2) / 2 / L;
  put('nose', glass.translate(0, secAt(m, gz).top, zAt(gz)));

  // ---- plates ----
  const plate = (id: PartId, a: Vector3, b: Vector3, c: Vector3, d: Vector3, n: Vector3, th: number, th2: number): void => {
    // a,b = root leading / trailing edge; c,d = tip trailing / leading edge
    const g = new BoxGeometry(1, 1, 1);
    const p = g.attributes.position;
    const v = new Vector3();
    for (let i = 0; i < p.count; i++) {
      const tip = p.getX(i) > 0;
      const aft = p.getZ(i) > 0;
      v.copy(tip ? (aft ? c : d) : aft ? b : a).addScaledVector(n, Math.sign(p.getY(i)) * (tip ? th2 : th) * (aft ? 0.15 : 0.4));
      p.setXYZ(i, v.x, v.y, v.z);
    }
    g.computeVertexNormals();
    // mirrored plates come out inside-out: flip them so normals point outward
    const f = g.toNonIndexed();
    const q = f.attributes.position;
    const cen = a.clone().add(b).add(c).add(d).multiplyScalar(0.25);
    const e1 = new Vector3();
    const e2 = new Vector3();
    const p0 = new Vector3();
    let vol = 0;
    for (let i = 0; i < q.count; i += 3) {
      p0.fromBufferAttribute(q, i).sub(cen);
      e1.fromBufferAttribute(q, i + 1).sub(cen);
      e2.fromBufferAttribute(q, i + 2).sub(cen);
      vol += p0.dot(e1.cross(e2));
    }
    if (vol < 0) {
      const arr = q.array as Float32Array;
      for (let i = 0; i < arr.length; i += 9) for (let k = 0; k < 3; k++) [arr[i + 3 + k], arr[i + 6 + k]] = [arr[i + 6 + k], arr[i + 3 + k]];
    }
    f.computeVertexNormals();
    put(id, f);
  };
  const up = new Vector3(0, 1, 0);
  const w = m.wing;
  const z0 = zAt(w.zRoot);
  const half = w.span / 2 - cut.xRoot;
  for (const s of [-1, 1]) {
    const S = s < 0 ? 'L' : 'R';
    const P = (t: number, c: number) => new Vector3(s * (cut.xRoot * (t === 0 ? 0.85 : 1) + half * t), w.y + half * t * w.dihedral, z0 + w.sweep * t + lerp(w.rootChord, w.tipChord, t) * c);
    const T = cut.tWing;
    plate(`wing${S}i` as PartId, P(0, 0), P(0, 0.73), P(T, 0.73), P(T, 0), up, w.thickness, w.thickness * 0.7);
    plate(`flap${S}` as PartId, P(0, 0.74), P(0, 1), P(T, 1), P(T, 0.74), up, w.thickness * 0.3, w.thickness * 0.2);
    plate(`wing${S}o` as PartId, P(T, 0), P(T, 0.73), P(1, 0.73), P(1, 0), up, w.thickness * 0.7, w.thickness * 0.35);
    plate(`ail${S}` as PartId, P(T, 0.74), P(T, 1), P(1, 1), P(1, 0.74), up, w.thickness * 0.2, w.thickness * 0.12);
    if (w.lerx) {
      const a = new Vector3(s * cut.xRoot * 0.6, w.y, z0 - w.lerx.length);
      plate(`wing${S}i` as PartId, a, P(0, 0.2), P(w.lerx.reach, 0.05), P(w.lerx.reach, 0), up, 0.08, 0.05);
    }
    const flat = (t: { zRoot: number; rootChord: number; tipChord: number; span: number; sweep: number; y: number; dihedral?: number; xRoot?: number }, id: PartId): void => {
      const xr = t.xRoot ?? secAt(m, t.zRoot + 0.04).hw * 0.82;
      const hs = t.span / 2 - xr;
      const Q = (u: number, c: number) => new Vector3(s * (xr + hs * u), t.y + hs * u * (t.dihedral ?? 0), zAt(t.zRoot) + t.sweep * u + lerp(t.rootChord, t.tipChord, u) * c);
      plate(id, Q(0, 0), Q(0, 1), Q(1, 1), Q(1, 0), up, 0.16, 0.07);
    };
    if (m.hstab) flat(m.hstab, `stab${S}` as PartId);
    if (m.canard) flat(m.canard, `can${S}` as PartId);
  }
  let first = true;
  for (const f of m.fins) {
    const ventral = f.height < 0;
    const sec = secAt(m, f.zRoot + 0.05);
    const yb = f.y ?? (ventral ? sec.bot + 0.12 : sec.top - 0.14);
    for (const s of f.x === 0 ? [0] : [-1, 1]) {
      const lean = Math.sin(f.cant) * s * Math.abs(f.height);
      const Q = (u: number, c: number) => new Vector3(s * f.x + lean * u, yb + f.height * u, zAt(f.zRoot) + f.sweep * u + lerp(f.rootChord, f.tipChord, u) * c);
      const id: PartId = ventral || !first ? 'aft' : s === 0 ? 'fin' : s < 0 ? 'finL' : 'finR';
      plate(id, Q(0, 0), Q(0, 1), Q(1, 1), Q(1, 0), new Vector3(1, 0, 0), 0.2, 0.09);
    }
    if (!ventral) first = false;
  }
  for (const x of m.engines === 1 ? [0] : [-(m.engineSpacing ?? 0.7), m.engineSpacing ?? 0.7]) {
    const y = m.nozzleY ?? m.sections[m.sections.length - 1][3];
    const zp = m.nozzleZ !== undefined ? zAt(m.nozzleZ) : L / 2 - 0.7;
    put('aft', new CylinderGeometry(m.nozzleRadius * 0.78, m.nozzleRadius, 1.4, 10).rotateX(Math.PI / 2).translate(x, y, zp + 0.6));
  }

  const out = new Map<PartId, BufferGeometry>();
  for (const [id, l] of lists) {
    const g = l.length === 1 ? l[0] : mergeGeometries(l, false);
    if (g) out.set(id, g);
  }
  cache.set(def.id, out);
  return out;
}

const lodCache = new Map<string, BufferGeometry>();

/** The whole aircraft as one small vertex-coloured mesh, for anything more than about a kilometre away. */
export function lodGeometry(def: AircraftDef, team: number): BufferGeometry {
  const key = `${def.id}|${team}`;
  const hit = lodCache.get(key);
  if (hit) return hit;
  const c = def.model.colors;
  const top = new Color(c.body).lerp(new Color(c.camo ?? c.body).multiplyScalar(c.camo === undefined ? 0.62 : 1), c.camo !== undefined ? 0.45 : 0.3).multiplyScalar(0.5);
  const dark = new Color(c.dark);
  // corner colours blend across a whole panel, so the tips only carry a hint of the team colour
  const tip = top.clone().lerp(new Color(team), 0.22);
  const glass = new Color(0x18222c);
  const L = def.model.length;
  const list: BufferGeometry[] = [];
  for (const g of simpleParts(def).values()) {
    const q = g.clone();
    const p = q.attributes.position;
    const n = q.attributes.normal;
    const col = new Float32Array(p.count * 3);
    const f0 = def.model.fins.find((f) => f.height > 0);
    const finTop = f0 ? (f0.y ?? 0.6) + f0.height * 0.8 : 99;
    for (let i = 0; i < p.count; i++) {
      const k = 0.72 + 0.28 * (n.getY(i) * 0.5 + 0.5);
      const z = p.getZ(i);
      const cz = (z + L / 2 - def.model.canopyZ * L) / (def.model.canopyLen ?? 2.6);
      const canopy = Math.abs(cz) < 0.62 && Math.abs(p.getX(i)) < (def.model.canopyW ?? 0.48) && p.getY(i) > secAt(def.model, (z + L / 2) / L).top + 0.08;
      const src = canopy ? glass : z > L / 2 - 0.4 ? dark : p.getY(i) > finTop || Math.abs(p.getX(i)) > def.model.wing.span * 0.47 ? tip : top;
      col[i * 3] = src.r * k;
      col[i * 3 + 1] = src.g * k;
      col[i * 3 + 2] = src.b * k;
    }
    q.setAttribute('color', new BufferAttribute(col, 3));
    list.push(q);
  }
  const g = mergeGeometries(list, false)!;
  lodCache.set(key, g);
  return g;
}
