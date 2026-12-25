import { Vector3 } from 'three';
import type { AiSkillId } from '../core/Settings';
import { GRAVITY } from '../data/weapons';
import type { Combat } from './Combat';
import type { Fighter } from './Fighter';
import type { Attacker, Team } from './types';

export interface Gunnery {
  /** Rad of random error on a round (grows with range). */
  spread: number;
  /** Damage of one round against an aircraft before the difficulty scale. */
  damage: number;
  /** Seconds between bursts. */
  gunCool: number;
  /** Seconds between missiles per launcher. */
  samCool: number;
  /** Seconds one aircraft is left alone after any launcher has fired at it, so there is always time for an attack run. */
  samGap: number;
  samRange: number;
  gunRange: number;
}

/** How dangerous guns and missiles on ships and on the ground are, by AI skill. Tuned so a competent pilot can run in, bomb and leave. */
export const GUNNERY: Record<AiSkillId, Gunnery> = {
  rookie: { spread: 0.03, damage: 3.2, gunCool: 3.4, samCool: 36, samGap: 30, samRange: 4800, gunRange: 1900 },
  regular: { spread: 0.022, damage: 4, gunCool: 2.4, samCool: 26, samGap: 22, samRange: 5600, gunRange: 2200 },
  ace: { spread: 0.015, damage: 5, gunCool: 1.7, samCool: 17, samGap: 15, samRange: 6400, gunRange: 2500 },
  veteran: { spread: 0.011, damage: 5.6, gunCool: 1.35, samCool: 13, samGap: 11, samRange: 7000, gunRange: 2700 },
  elite: { spread: 0.008, damage: 6.2, gunCool: 1.05, samCool: 10, samGap: 8, samRange: 7600, gunRange: 2900 },
};

const _t = new Vector3();
const _w = new Vector3();

/** The closest aircraft of the other side within range. */
export function nearestHostile(list: Fighter[], from: Vector3, range: number, friendly: Team): Fighter | null {
  let best: Fighter | null = null;
  let bd = range * range;
  for (const f of list) {
    if (f.team === friendly) continue;
    const d = f.pos.distanceToSquared(from);
    if (d < bd) {
      bd = d;
      best = f;
    }
  }
  return best;
}

/** One round toward where the aircraft will be, with the burst's aiming error and a little scatter. */
export function aimedRound(combat: Combat, owner: Attacker, from: Vector3, tgt: Fighter, g: Gunnery, bias: Vector3): void {
  const mv = 900;
  _t.copy(tgt.pos).sub(from);
  const dist = _t.length();
  const t = dist / mv;
  _w.copy(tgt.pos).addScaledVector(tgt.aircraft.flight.vel, t);
  _w.y += 0.5 * GRAVITY * t * t;
  _w.sub(from).normalize();
  const err = g.spread * (0.6 + dist / 1800);
  _w.x += bias.x + (Math.random() - 0.5) * err;
  _w.y += bias.y + (Math.random() - 0.5) * err;
  _w.z += bias.z + (Math.random() - 0.5) * err;
  _w.normalize().multiplyScalar(mv);
  combat.fireRound(owner, from, _w, g.damage);
}
