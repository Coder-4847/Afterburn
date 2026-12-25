import {
  ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, NoColorSpace, RedFormat, RGBAFormat, RGFormat, UnsignedByteType,
} from 'three';
import type { MapDef } from '../data/maps/types';
import { clamp, yieldToMain } from '../core/math';
import { applyFeatures, erode } from './features';
import { makeHeightFn } from './generators';
import { Simplex2 } from './noise';

export interface TerrainTextures {
  /** R16F: height in metres. */
  height: DataTexture;
  /** RG8: world normal xz components, encoded 0..1. */
  normal: DataTexture;
  /** RGBA8: woodland, water-worn ground, built-up ground, distance to the nearest road. */
  cover: DataTexture;
  /** uv = (worldXZ + size/2) / size * scale + offset  (aligns texel centres with grid vertices) */
  uvScale: number;
  uvOffset: number;
}

/** Range of the road distance field in the cover map (m outside and inside the edge). */
const ROAD_REACH = 48;
const ROAD_IN = 16;

/**
 * Regular height grid. Vertex (i, j) sits at world x = -half + i*cell, z = -half + j*cell.
 * The collision sampler uses the SAME triangulation as the terrain mesh, so what you see is what you hit.
 */
export class Heightmap {
  readonly cell: number;
  readonly half: number;
  readonly data: Float32Array;
  /** Woodland density, water wear and built-up ground per vertex, 0..255 each (4 bytes, the last one spare). */
  readonly cover: Uint8Array;
  min = Infinity;
  max = -Infinity;

  constructor(readonly size: number, readonly res: number) {
    this.cell = size / (res - 1);
    this.half = size / 2;
    this.data = new Float32Array(res * res);
    this.cover = new Uint8Array(res * res * 4);
  }

  /** Generate in time-sliced batches so the loading bar can animate. */
  static async generate(map: MapDef, res: number, onProgress?: (p: number) => void): Promise<Heightmap> {
    const hm = new Heightmap(map.size, res);
    const fn = makeHeightFn(map);
    const batch = 32;
    for (let j0 = 0; j0 < res; j0 += batch) {
      const j1 = Math.min(res, j0 + batch);
      for (let j = j0; j < j1; j++) {
        const z = -hm.half + j * hm.cell;
        const row = j * res;
        for (let i = 0; i < res; i++) {
          const h = fn(-hm.half + i * hm.cell, z);
          hm.data[row + i] = h;
        }
      }
      onProgress?.((j1 / res) * 0.7);
      await yieldToMain();
    }
    let flow: Float32Array | null = null;
    if (map.erosion) {
      const strips = map.airstrips;
      const keep = (x: number, z: number): boolean => {
        for (const a of strips) if (Math.abs(x - a.x) < a.length * 0.75 + 200 && Math.abs(z - a.z) < a.length * 0.75 + 200) return false;
        return true;
      };
      flow = await erode(hm, { ...map.erosion, minH: map.seaLevel + 1 }, keep, map.seed, async (p) => {
        onProgress?.(0.7 + p * 0.22);
        await yieldToMain();
      });
    }
    if (map.features) applyFeatures(hm, map.features, map.seed);
    for (const h of hm.data) {
      if (h < hm.min) hm.min = h;
      if (h > hm.max) hm.max = h;
    }
    onProgress?.(0.95);
    await yieldToMain();
    hm.paintCover(map, flow);
    return hm;
  }

  /** Decide where woods grow and where water has worn the ground. Buildings add their own patches afterwards (see `pave`). */
  private paintCover(map: MapDef, flow: Float32Array | null): void {
    const { data, res, cell, cover } = this;
    const fl = map.flora;
    const n = new Simplex2(map.seed + 301);
    const inv = 1 / (2 * cell);
    const strips = map.airstrips;
    for (let j = 1; j < res - 1; j++) {
      const z = -this.half + j * cell;
      for (let i = 1; i < res - 1; i++) {
        const k = j * res + i;
        const h = data[k];
        if (flow) cover[k * 4 + 1] = Math.min(255, Math.sqrt(flow[k]) * 34);
        if (!fl || h < map.seaLevel + 3.5 || h > fl.treeLine) continue;
        const gx = (data[k + 1] - data[k - 1]) * inv;
        const gz = (data[k + res] - data[k - res]) * inv;
        const slope = 1 - 1 / Math.sqrt(1 + gx * gx + gz * gz);
        if (slope > fl.maxSlope) continue;
        const x = -this.half + i * cell;
        const patch = 0.5 + 0.5 * n.fbm(x * 0.0009, z * 0.0009, 4);
        let d = clamp((patch - (1 - fl.cover)) * 5, 0, 1) * clamp((fl.treeLine - h) / (fl.treeLine * 0.18 + 10), 0, 1) * clamp((fl.maxSlope - slope) * 14, 0, 1);
        if (d <= 0) continue;
        for (const a of strips) {
          const ax = x - a.x;
          const az = z - a.z;
          if (ax * ax + az * az > 2.6e6) continue;
          const dx = Math.sin((a.heading * Math.PI) / 180);
          const dz = -Math.cos((a.heading * Math.PI) / 180);
          if (Math.abs(ax * dx + az * dz) < a.length * 0.5 + 900 && Math.abs(-ax * dz + az * dx) < 420) d = 0;
        }
        cover[k * 4] = d * 255;
      }
    }
  }

  /** Mark built-up ground: no woods there, and the terrain shader draws yards and hard standing instead of grass. */
  pave(x: number, z: number, r: number, amount: number, clear = r + 25): void {
    const R = Math.max(r, clear) + this.cell;
    const i0 = Math.max(0, Math.floor((x - R + this.half) / this.cell));
    const i1 = Math.min(this.res - 1, Math.ceil((x + R + this.half) / this.cell));
    const j0 = Math.max(0, Math.floor((z - R + this.half) / this.cell));
    const j1 = Math.min(this.res - 1, Math.ceil((z + R + this.half) / this.cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const d = Math.hypot(-this.half + i * this.cell - x, -this.half + j * this.cell - z);
      const k = (j * this.res + i) * 4;
      if (d < clear) this.cover[k] = 0;
      const a = clamp((r + this.cell * 0.7 - d) / (this.cell * 1.4), 0, 1) * amount * 255;
      if (a > this.cover[k + 2]) this.cover[k + 2] = a;
    }
  }

  /** Lay a road: the cover map stores the distance to its edge, so it draws sharp at any range without any geometry. */
  road(pts: [number, number][], width: number): void {
    const { cell, half, res, cover } = this;
    const reach = ROAD_REACH + width / 2;
    for (let s = 0; s < pts.length - 1; s++) {
      const [ax, az] = pts[s];
      const [bx, bz] = pts[s + 1];
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz || 1;
      const c = (v: number): number => Math.max(0, Math.min(res - 1, Math.round((v + half) / cell)));
      for (let j = c(Math.min(az, bz) - reach); j <= c(Math.max(az, bz) + reach); j++) for (let i = c(Math.min(ax, bx) - reach); i <= c(Math.max(ax, bx) + reach); i++) {
        const x = -half + i * cell;
        const z = -half + j * cell;
        const t = clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1);
        const e = Math.hypot(x - ax - dx * t, z - az - dz * t) - width / 2;
        const v = clamp((ROAD_REACH - e) / (ROAD_REACH + ROAD_IN), 0, 1) * 255;
        const k = (j * res + i) * 4;
        if (v > cover[k + 3]) cover[k + 3] = v;
        if (e < 14) cover[k] = 0;
      }
    }
  }

  /** Metres to the edge of the nearest road (capped). */
  roadDistance(x: number, z: number): number {
    const i = Math.round((x + this.half) / this.cell);
    const j = Math.round((z + this.half) / this.cell);
    if (i < 0 || j < 0 || i >= this.res || j >= this.res) return ROAD_REACH;
    return ROAD_REACH - (this.cover[(j * this.res + i) * 4 + 3] / 255) * (ROAD_REACH + ROAD_IN);
  }

  /** Woodland density 0..1 at a world point (nearest vertex). */
  woods(x: number, z: number): number {
    const i = Math.round((x + this.half) / this.cell);
    const j = Math.round((z + this.half) / this.cell);
    if (i < 0 || j < 0 || i >= this.res || j >= this.res) return 0;
    return this.cover[(j * this.res + i) * 4] / 255;
  }

  /** How built-up the ground is, 0..1. */
  built(x: number, z: number): number {
    const i = Math.round((x + this.half) / this.cell);
    const j = Math.round((z + this.half) / this.cell);
    if (i < 0 || j < 0 || i >= this.res || j >= this.res) return 0;
    return this.cover[(j * this.res + i) * 4 + 2] / 255;
  }

  /** 1 - normal.y at a world point. */
  slope(x: number, z: number): number {
    const c = this.cell;
    const gx = (this.sample(x + c, z) - this.sample(x - c, z)) / (2 * c);
    const gz = (this.sample(x, z + c) - this.sample(x, z - c)) / (2 * c);
    return 1 - 1 / Math.sqrt(1 + gx * gx + gz * gz);
  }

  at(i: number, j: number): number {
    const r = this.res - 1;
    return this.data[(j < 0 ? 0 : j > r ? r : j) * this.res + (i < 0 ? 0 : i > r ? r : i)];
  }

  /** Height at world (x, z), consistent with the mesh triangulation (diagonal b-c). */
  sample(x: number, z: number): number {
    let fx = (x + this.half) / this.cell;
    let fz = (z + this.half) / this.cell;
    const r = this.res - 1;
    fx = clamp(fx, 0, r - 1e-6);
    fz = clamp(fz, 0, r - 1e-6);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const ha = this.data[j * this.res + i];
    const hb = this.data[j * this.res + i + 1];
    const hc = this.data[(j + 1) * this.res + i];
    const hd = this.data[(j + 1) * this.res + i + 1];
    if (tx + tz <= 1) return ha + tx * (hb - ha) + tz * (hc - ha);
    return hd + (1 - tx) * (hc - hd) + (1 - tz) * (hb - hd);
  }

  buildTextures(): TerrainTextures {
    const n = this.res;
    const hData = new Uint16Array(n * n);
    const nData = new Uint8Array(n * n * 2);
    const inv2c = 1 / (2 * this.cell);
    for (let j = 0; j < n; j++) {
      for (let i = 0; i < n; i++) {
        const k = j * n + i;
        hData[k] = DataUtils.toHalfFloat(this.data[k]);
        const dhdx = (this.at(i + 1, j) - this.at(i - 1, j)) * inv2c;
        const dhdz = (this.at(i, j + 1) - this.at(i, j - 1)) * inv2c;
        const l = Math.hypot(dhdx, 1, dhdz);
        nData[k * 2] = Math.round((-dhdx / l * 0.5 + 0.5) * 255);
        nData[k * 2 + 1] = Math.round((-dhdz / l * 0.5 + 0.5) * 255);
      }
    }
    const height = new DataTexture(hData, n, n, RedFormat, HalfFloatType);
    const normal = new DataTexture(nData, n, n, RGFormat, UnsignedByteType);
    const cover = new DataTexture(this.cover, n, n, RGBAFormat, UnsignedByteType);
    for (const t of [height, normal, cover]) {
      t.minFilter = LinearFilter;
      t.magFilter = LinearFilter;
      t.wrapS = t.wrapT = ClampToEdgeWrapping;
      t.generateMipmaps = false;
      t.colorSpace = NoColorSpace;
      t.needsUpdate = true;
    }
    return { height, normal, cover, uvScale: (n - 1) / n, uvOffset: 0.5 / n };
  }
}
