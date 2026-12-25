import type { AircraftDef, ModelSpec } from '../aircraft/AircraftDef';
import { secAt } from '../aircraft/sections';
import { clamp } from '../core/math';

/** Pieces of the airframe that can come off. The model has a group for each, the damage model a module for each. */
export type PartId =
  | 'nose' | 'mid' | 'aft'
  | 'wingLi' | 'wingLo' | 'wingRi' | 'wingRo'
  | 'ailL' | 'ailR' | 'flapL' | 'flapR'
  | 'stabL' | 'stabR' | 'canL' | 'canR'
  | 'fin' | 'finL' | 'finR';

export const PART_IDS: PartId[] = [
  'nose', 'mid', 'aft', 'wingLi', 'wingLo', 'wingRi', 'wingRo', 'ailL', 'ailR', 'flapL', 'flapR', 'stabL', 'stabR', 'canL', 'canR', 'fin', 'finL', 'finR',
];

/** What goes with a part when it is torn off. */
const CHILDREN: Partial<Record<PartId, PartId[]>> = {
  wingLi: ['wingLo', 'ailL', 'flapL'],
  wingRi: ['wingRo', 'ailR', 'flapR'],
  wingLo: ['ailL'],
  wingRo: ['ailR'],
  aft: ['stabL', 'stabR', 'fin', 'finL', 'finR'],
  nose: ['canL', 'canR'],
};

export function subtree(p: PartId): PartId[] {
  return [p, ...(CHILDREN[p] ?? [])];
}

export const PART_LABEL: Record<PartId, string> = {
  nose: 'Nose section', mid: 'Centre fuselage', aft: 'Tail section',
  wingLi: 'Left wing', wingLo: 'Left outer wing', wingRi: 'Right wing', wingRo: 'Right outer wing',
  ailL: 'Left aileron', ailR: 'Right aileron', flapL: 'Left flap', flapR: 'Right flap',
  stabL: 'Left tailplane', stabR: 'Right tailplane', canL: 'Left canard', canR: 'Right canard',
  fin: 'Fin', finL: 'Left fin', finR: 'Right fin',
};

export interface Cuts {
  /** z (local metres) where the nose breaks off, and where the tail section does. */
  zNose: number;
  zAft: number;
  /** |x| where the outer wing panel begins, and the wing root. */
  xWing: number;
  xRoot: number;
  /** Fraction of the half span at the wing cut. */
  tWing: number;
}

const cache = new WeakMap<ModelSpec, Cuts>();

/** Break lines of an airframe, shared by the model builder, the damage model and the x-ray view so they always agree. */
export function cutsFor(def: AircraftDef): Cuts {
  const m = def.model;
  const hit = cache.get(m);
  if (hit) return hit;
  const L = m.length;
  const w = m.wing;
  const fN = clamp(m.canopyZ + (m.canopyLen ?? 2.2) / L + 0.035, 0.24, 0.48);
  const fA = clamp(w.zRoot + (w.rootChord * 0.8) / L, fN + 0.2, 0.76);
  const xRoot = w.xRoot ?? secAt(m, w.zRoot + 0.08).hw * 0.8;
  const tWing = clamp(w.flapSpan ?? 0.42, 0.38, 0.6);
  const c = { zNose: -L / 2 + fN * L, zAft: -L / 2 + fA * L, xRoot, tWing, xWing: xRoot + (w.span / 2 - xRoot) * tWing };
  cache.set(m, c);
  return c;
}
