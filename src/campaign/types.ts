import type { FlightInput } from '../flight/FlightModel';
import type { PresetName } from '../data/stations';
import type { AiSkillId, TimeOfDay } from '../core/Settings';
import type { Fighter } from '../weapons/Fighter';
import type { Team } from '../weapons/types';

/** A group of AI aircraft. Flights listed in a stage's `spawn` appear when that stage begins; the rest are there from the start. */
export interface FlightDef {
  id: string;
  team: Team;
  jets: string[];
  skill: AiSkillId | AiSkillId[];
  /** Radio names. A star after the name marks an ace. */
  names?: string[];
  x: number;
  z: number;
  /** Height above sea level, raised automatically over high ground. */
  alt: number;
  hdg: number;
  /** Loiter here until an enemy comes within `aggro` metres. */
  station?: { x: number; z: number; r: number };
  aggro?: number;
  /** Bombs this target set. */
  strike?: string;
  /** Flies on the player's wing and takes orders. */
  wing?: boolean;
  loadout?: PresetName;
}

/** Buildings picked out of the map: by building type within a circle. Neutral ones (a refinery) become `team`'s for the mission. */
export interface TargetSetDef {
  ids: string[];
  x: number;
  z: number;
  r: number;
  team?: Team;
  /** Only the first few (nearest the centre). */
  max?: number;
}

/** What a flight-school lesson can look at. */
export interface Probe {
  f: Fighter;
  c: FlightInput;
  /** Seconds in this stage. */
  t: number;
  airKills: number;
  groundKills: number;
  /** Air kills made with a missile. */
  missileKills: number;
  flares: number;
  bombs: number;
  moves: number;
}

export type Goal = { text: string; /** Second line: how. */ hint?: string } & (
  | { kind: 'kill'; flight: string }
  | { kind: 'destroy'; set: string; count?: number }
  | { kind: 'sink'; what: 'escorts' | 'carrier'; count?: number }
  | { kind: 'reach'; x: number; z: number; r: number; alt?: number; /** Must be below this height above the ground. */ below?: number }
  | { kind: 'land' }
  | { kind: 'hold'; seconds: number }
  | { kind: 'check'; test: (p: Probe) => number }
);

export interface StageDef {
  /** Radio calls when the stage begins: who, what. */
  say?: [string, string][];
  spawn?: string[];
  goals: Goal[];
}

export type Bonus = { text: string } & (
  | { kind: 'time'; seconds: number }
  | { kind: 'noloss' }
  | { kind: 'wing' }
  | { kind: 'destroy'; set: string; count?: number }
  | { kind: 'kills'; count: number }
);

/** Something that must survive, or the mission is lost. */
export interface KeepDef {
  text: string;
  flight?: string;
  set?: string;
  /** At least this many must be left. */
  min: number;
}

export interface MissionDef {
  id: string;
  name: string;
  /** One line for the mission list. */
  line: string;
  map: string;
  time: TimeOfDay;
  /** The briefing, a paragraph per entry. */
  brief: string[];
  aircraft: string;
  loadout: PresetName;
  start: { x: number; z: number; alt: number; hdg: number; speed?: number } | 'runway' | 'deck';
  /** Aircraft the player may use up. */
  lives: number;
  /** Carrier groups on both sides. */
  fleet?: boolean;
  /** Balloons, trucks and drones of the training range. */
  range?: boolean;
  /** How well ground and ship gunners shoot. */
  gunners: AiSkillId;
  flights: FlightDef[];
  sets?: Record<string, TargetSetDef>;
  stages: StageDef[];
  keep?: KeepDef[];
  bonus: Bonus[];
  /** Radio call on success. */
  done: [string, string];
}

export interface MissionResult {
  stars: number;
  best: number;
}
