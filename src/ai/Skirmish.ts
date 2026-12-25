import { Vector3, type Scene } from 'three';
import { Aircraft } from '../aircraft/Aircraft';
import { TrailEmitter } from '../aircraft/Trails';
import type { AircraftDef } from '../aircraft/AircraftDef';
import type { FlightDef } from '../campaign/types';
import type { AiLineup, AiSkillId } from '../core/Settings';
import { AIRCRAFT_LIST, getAircraft } from '../data/aircraft';
import { DIFFICULTIES } from '../data/difficulty';
import type { AirstripDef, MapDef } from '../data/maps/types';
import { DEG } from '../core/math';
import type { Fleet } from '../naval/Fleet';
import { presetLoadout, type PresetName } from '../data/stations';
import type { SurfaceInfo } from '../flight/FlightModel';
import type { ParticleSystem } from '../render/Particles';
import type { Combat } from '../weapons/Combat';
import { Fighter } from '../weapons/Fighter';
import type { Target, Team } from '../weapons/types';
import { palette } from '../ui/palette';
import { callsign, pilotSkill } from './lineup';
import { PilotBrain, SKILLS } from './Pilot';

const _surf: SurfaceInfo = { height: 0, onRunway: false, onApron: false };

interface Slot {
  fighter: Fighter;
  brain: PilotBrain;
  trail: TrailEmitter;
  team: Team;
  index: number;
  /** Mission flight this pilot belongs to. */
  group: string;
}

/**
 * Populates a map with AI fighters on both sides: wingmen for the player's team (Blue) and opponents (Red). Each slot has
 * a fixed airframe, a PilotBrain, and respawns near one of its team's airstrips a few seconds after it dies.
 * Missions add their own flights instead (addFlight).
 */
export class Skirmish {
  private slots: Slot[] = [];
  /** A comfortable fighting altitude for this map: above the high ground, so AI is not forever dodging peaks. */
  private cruise: number;
  /** Carrier strike: the two carrier groups (AI starts beside its carrier and rearms on its deck). */
  private fleet: Fleet | null = null;

  constructor(private combat: Combat, private scene: Scene, private smoke: ParticleSystem, private map: MapDef, private lineup: AiLineup, private leader: Fighter | null = null) {
    let top = 0;
    const b = map.boundary;
    for (let i = -8; i <= 8; i++) for (let j = -8; j <= 8; j++) top = Math.max(top, combat.env.surfaceAt((i / 8) * b, (j / 8) * b, _surf).height);
    // high mountains: fight above the peaks. Low terrain: a modest altitude is plenty.
    this.cruise = Math.min(4000, Math.max(map.spawn.altitude, top > 1000 ? top + 350 : top * 0.8 + 500));
  }

  setFleet(fleet: Fleet | null): void {
    this.fleet = fleet;
  }

  build(blue: number, red: number): void {
    this.clear();
    for (let i = 0; i < blue; i++) this.add('blue', i, blue);
    for (let i = 0; i < red; i++) this.add('red', i, red);
  }

  private pool(team: Team): AircraftDef[] {
    // (an attack aircraft is no match for fighters, so it only appears where a mission wants it)
    return AIRCRAFT_LIST.filter((a) => a.id !== 'a10' && (team === 'blue' ? a.faction === 'west' : a.faction !== 'west'));
  }

  private add(team: Team, index: number, count: number): void {
    const pool = this.pool(team);
    const def = pool[Math.floor(Math.random() * pool.length)];
    // carrier strike: about a third of each side carries bombs and goes for the other carrier
    const striker = !!this.fleet && (index % 3 === 1 || count === 1);
    const skill = pilotSkill(this.lineup, team, index);
    const star = this.lineup === 'mixed' && skill === 'ace' ? ' ★' : '';
    // AI flies the dogfighter load (mostly heat-seekers): fights end up close, where the cannon matters
    const slot = this.make(team, index, def, skill, callsign(team, index) + star, striker ? 'Strike' : 'Dogfighter');
    if (striker) {
      const foe: Team = team === 'blue' ? 'red' : 'blue';
      this.setGoal(slot, () => {
        const c = this.fleet?.carriers[foe];
        return c && c.alive ? c : null;
      });
    }
    if (team === 'blue' && index < 3) this.follow(slot, index);
    this.place(slot, count);
  }

  /** The aircraft, its pilot and its weapons. The caller puts it somewhere. */
  private make(team: Team, index: number, def: AircraftDef, skill: AiSkillId, name: string, load: PresetName, group = ''): Slot {
    const ac = new Aircraft(def, DIFFICULTIES.standard, team === 'blue' ? palette.blueHex : palette.redHex);
    this.scene.add(ac.object);
    const f = new Fighter(name, team, ac, false);
    f.loadout.items = presetLoadout(f.loadout.arm, load);
    f.weapons.rearm();
    f.mountVisuals();
    const sk = SKILLS[skill];
    f.aimAssist = sk.assist;
    f.damageOut = sk.damage;
    f.aiThrust = sk.thrust;
    let homes = this.map.airstrips.filter((a) => a.team === team);
    const own = this.fleet?.carriers[team];
    if (own) {
      const deck: AirstripDef = {
        id: 'carrier-' + team, team, name: own.name, x: own.pos.x, z: own.pos.z, heading: own.heading / DEG,
        length: own.dims.length, width: 50, elevation: this.map.seaLevel + own.dims.top,
      };
      homes = [deck];
    }
    const brain = new PilotBrain(this.combat, sk, homes, { x: 0, z: 0 }, this.cruise + (index % 3) * 220, this.map.boundary);
    f.brain = brain;
    this.combat.addFighter(f);
    const slot: Slot = { fighter: f, brain, trail: new TrailEmitter(this.smoke), team, index, group };
    this.slots.push(slot);
    return slot;
  }

  private setGoal(s: Slot, goal: () => Target | null): void {
    const w = s.fighter.weapons;
    if (w.remaining('bomb') + w.remaining('rocket') <= 0) return;
    s.brain.strikeGoal = goal;
    s.brain.endRunInit();
  }

  private follow(s: Slot, seat: number): void {
    s.brain.leader = this.leader;
    s.brain.seat = seat;
  }

  /** Missions: one flight, in formation, where the mission says. */
  addFlight(d: FlightDef, leader: Fighter, goal: (() => Target | null) | null): void {
    this.leader = leader;
    const h = d.hdg * DEG;
    const fx = Math.sin(h);
    const fz = -Math.cos(h);
    const wings = this.wingmen.length;
    d.jets.forEach((id, i) => {
      const skill = Array.isArray(d.skill) ? d.skill[i % d.skill.length] : d.skill;
      const s = this.make(d.team, i, getAircraft(id), skill, d.names?.[i] ?? callsign(d.team, this.slots.length), d.loadout ?? 'Dogfighter', d.id);
      s.fighter.lives = 0; // no second aircraft
      if (d.station) s.brain.station = { ...d.station, alt: d.alt + i * 90 };
      if (d.aggro) s.brain.aggro = d.aggro;
      if (goal) this.setGoal(s, goal);
      if (d.wing) this.follow(s, wings + i);
      const row = Math.ceil(i / 2);
      const side = (i % 2 === 0 ? 1 : -1) * row * 110;
      this.launch(s, d.x - fx * row * 90 - fz * side, d.z - fz * row * 90 + fx * side, d.alt + i * 12, h, 200, 380);
    });
  }

  private launch(s: Slot, x: number, z: number, alt: number, heading: number, speed: number, clear: number): void {
    const f = s.fighter;
    const ground = this.combat.env.surfaceAt(x, z, _surf).height;
    f.reset();
    f.aircraft.flight.reset(new Vector3(x, Math.max(alt, ground + clear), z), heading, speed, false, 0.75);
    f.aircraft.syncVisual(1, 0);
    s.brain.reset(f);
    s.trail.reset();
  }

  /** The player changed aircraft: wingmen follow the new one. */
  setLeader(f: Fighter): void {
    this.leader = f;
    for (const s of this.slots) if (s.brain.leader) s.brain.leader = f;
  }

  flight(id: string): Fighter[] {
    return this.slots.filter((s) => s.group === id).map((s) => s.fighter);
  }

  /** AI pilots on the player's wing. */
  get wingmen(): { fighter: Fighter; brain: PilotBrain }[] {
    return this.slots.filter((s) => s.brain.leader);
  }

  /** Put a fighter in the air above one of its team's airstrips, heading for the middle of the map. */
  private place(s: Slot, count = 4): void {
    const own = this.fleet?.carriers[s.team];
    const foe = this.fleet?.carriers[s.team === 'blue' ? 'red' : 'blue'];
    if (own && foe) {
      // out ahead of the carrier group, toward the enemy, spread across the line of advance
      const dx = foe.pos.x - own.pos.x;
      const dz = foe.pos.z - own.pos.z;
      const len = Math.hypot(dx, dz) || 1;
      const ux = dx / len;
      const uz = dz / len;
      const side = (s.index % 2 === 0 ? 1 : -1) * (Math.floor(s.index / 2) + 1) * 260;
      const out = 1100 + 180 * Math.floor(s.index / 2);
      const x = own.pos.x + ux * out - uz * side;
      const z = own.pos.z + uz * out + ux * side;
      this.launch(s, x, z, this.cruise + 100 * (s.index % 4), Math.atan2(ux, -uz), 200, 450);
      return;
    }
    const strips = this.map.airstrips.filter((a) => a.team === s.team);
    const strip = strips[s.index % strips.length];
    const toCx = -strip.x;
    const toCz = -strip.z;
    const len = Math.hypot(toCx, toCz) || 1;
    const dx = toCx / len;
    const dz = toCz / len;
    // start well out from the strip toward the middle of the map, so the two teams are a few km apart, not a transatlantic flight
    // (and spread each strip's jets out sideways so they don't spawn inside each other)
    const k = Math.floor(s.index / strips.length);
    const side = (k % 2 === 0 ? 1 : -1) * Math.ceil(k / 2) * 320;
    const out = len * 0.52 + 250 * k;
    const x = strip.x + dx * out - dz * side;
    const z = strip.z + dz * out + dx * side;
    this.launch(s, x, z, this.cruise + 120 * (k % 4), Math.atan2(dx, -dz), 205, 500);
    void count;
  }

  /** Fixed-step bookkeeping: respawn the fallen. */
  update(): void {
    for (const s of this.slots) if (s.fighter.state === 'dead' && s.fighter.respawn <= 0 && s.fighter.lives > 0) this.place(s);
  }

  render(alpha: number, dt: number, trailQuality: number): void {
    for (const s of this.slots) {
      const f = s.fighter;
      if (f.state === 'dead') continue;
      f.aircraft.syncVisual(alpha, dt);
      if (dt > 0) s.trail.update(f.aircraft, trailQuality);
    }
  }

  clear(): void {
    for (const s of this.slots) {
      this.combat.removeFighter(s.fighter);
      s.fighter.aircraft.dispose();
    }
    this.slots = [];
  }

  /** Fighting altitude for this map. */
  get cruiseAlt(): number {
    return this.cruise;
  }

  get fighters(): Fighter[] {
    return this.slots.map((s) => s.fighter);
  }
}
