import { Matrix4, Mesh, Vector3, Triangle, type Group, type Material, type Object3D } from 'three';

const BIN = 0.5;
const _t = new Triangle();
const _c = new Vector3();
const _n = new Vector3();

/** Finds the real surface of the hull under construction, so fitted parts sit on the skin instead of floating near it. */
export class SkinProbe {
  private bins = new Map<number, number[]>();
  private tri: number[] = [];

  constructor(hull: Group, skin: Material) {
    hull.updateMatrixWorld(true);
    const inv = new Matrix4().copy(hull.matrixWorld).invert();
    const v = new Vector3();
    hull.traverse((o: Object3D) => {
      const m = o as Mesh;
      if (!m.isMesh || m.material !== skin) return;
      const p = m.geometry.attributes.position;
      const ix = m.geometry.index;
      const n = ix ? ix.count : p.count;
      const mat = new Matrix4().multiplyMatrices(inv, m.matrixWorld);
      for (let i = 0; i < n; i += 3) {
        const at = this.tri.length;
        let lo = Infinity;
        let hi = -Infinity;
        for (let k = 0; k < 3; k++) {
          v.fromBufferAttribute(p, ix ? ix.getX(i + k) : i + k).applyMatrix4(mat);
          this.tri.push(v.x, v.y, v.z);
          lo = Math.min(lo, v.z);
          hi = Math.max(hi, v.z);
        }
        for (let b = Math.floor(lo / BIN); b <= Math.floor(hi / BIN); b++) {
          let l = this.bins.get(b);
          if (!l) this.bins.set(b, (l = []));
          l.push(at);
        }
      }
    });
  }

  private load(at: number): Triangle {
    const t = this.tri;
    _t.a.set(t[at], t[at + 1], t[at + 2]);
    _t.b.set(t[at + 3], t[at + 4], t[at + 5]);
    _t.c.set(t[at + 6], t[at + 7], t[at + 8]);
    return _t;
  }

  /** Nearest visible point of the skin and its outward normal; false when there is none within `reach`. */
  nearest(p: Vector3, reach: number, out: Vector3, normal: Vector3): boolean {
    let best = reach * reach;
    let hit = false;
    for (let b = Math.floor((p.z - reach) / BIN); b <= Math.floor((p.z + reach) / BIN); b++) {
      for (const at of this.bins.get(b) ?? []) {
        this.load(at).closestPointToPoint(p, _c);
        const d = _c.distanceToSquared(p);
        if (d >= best || !this.outside(_c, p)) continue;
        this.load(at).getNormal(_n);
        if (_n.lengthSq() < 0.5) continue;
        best = d;
        hit = true;
        out.copy(_c);
        normal.copy(_n);
      }
    }
    // outward = away from the hull's centre line at that station
    if (hit && normal.x * out.x + normal.y * (out.y + 0.05) < 0) normal.negate();
    return hit;
  }

  /** Is a skin point on the outside of the body (not a face buried where two lofts overlap)? */
  private outside(q: Vector3, p: Vector3): boolean {
    if (Math.abs(q.x) > 0.3 && Math.abs(p.x) > Math.abs(p.y)) return Math.abs(q.x) >= this.side(q.y, q.z, Math.sign(q.x)) - 0.06;
    return true;
  }

  private side(y: number, z: number, s: number): number {
    let best = 0;
    for (const at of this.bins.get(Math.floor(z / BIN)) ?? []) {
      const t = this.tri;
      const yl = Math.min(t[at + 1], t[at + 4], t[at + 7]);
      const yh = Math.max(t[at + 1], t[at + 4], t[at + 7]);
      const zl = Math.min(t[at + 2], t[at + 5], t[at + 8]);
      const zh = Math.max(t[at + 2], t[at + 5], t[at + 8]);
      if (y < yl || y > yh || z < zl || z > zh) continue;
      best = Math.max(best, s * (t[at] + t[at + 3] + t[at + 6]) / 3);
    }
    return best;
  }

  /** Height of the highest skin straight above (x, z), or `miss` when nothing is there. */
  top(x: number, z: number, miss: number): number {
    let best = -Infinity;
    for (const at of this.bins.get(Math.floor(z / BIN)) ?? []) {
      const { a, b, c } = this.load(at);
      const d = (b.z - c.z) * (a.x - c.x) + (c.x - b.x) * (a.z - c.z);
      if (Math.abs(d) < 1e-9) continue;
      const u = ((b.z - c.z) * (x - c.x) + (c.x - b.x) * (z - c.z)) / d;
      const v = ((c.z - a.z) * (x - c.x) + (a.x - c.x) * (z - c.z)) / d;
      if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue;
      best = Math.max(best, u * a.y + v * b.y + (1 - u - v) * c.y);
    }
    return best === -Infinity ? miss : best;
  }
}
