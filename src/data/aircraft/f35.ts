import type { AircraftDef } from '../../aircraft/AircraftDef';
import { noseKit, blades, dispensers, receptacle, windows } from './kit';

/** Fuselage length (m) and a metres -> length-fraction helper, so the numbers below are real distances from the nose. */
const L = 15.7;
const m = (x: number): number => x / L;

/** Stealth striker: nearly invisible to radar and full of bombs, but it is heavy for one engine and hates a turning fight. */
export const F35: AircraftDef = {
  id: 'f35',
  name: 'F-35A',
  fullName: 'F-35A Lightning II',
  faction: 'west',
  role: 'Stealth strike fighter',
  maneuver: 'jTurn',
  blurb: 'Radar barely sees it and its bays hold real weight. One engine moves a lot of aircraft, so strike first and do not stay to turn.',
  flight: {
    stallSpeed: 60, maxSpeed: 570, twMil: 0.6, twAb: 0.98,
    pitchRate: 0.64, rollRate: 3.3, yawRate: 0.4, gLimit: 9, aoaStall: 32,
    gearHeight: 2.15, bellyHeight: 1.1, energyBleed: 1.16, thrustVectoring: 0, stiffness: 0.22,
  },
  ratings: { speed: 3, agility: 3, firepower: 4, durability: 3, stealth: 5 },
  hp: 115, rcs: 0.02,
  gun: { name: 'GAU-22/A', caliber: 25, rounds: 180 },
  countermeasures: { flares: 48, chaff: 24 },
  model: {
    length: L, shapeN: 2.6,
    // [z, half width, half height above, y centre, half height below, top exponent, bottom exponent, widest point above centre]
    sections: [
      [0, 0, 0, -0.2, 0, 1.8], [m(0.6), 0.27, 0.19, -0.185, 0.21, 1.7, 2.1, -0.04], [m(1.9), 0.66, 0.4, -0.13, 0.42, 1.6, 2.0, -0.06], [m(3.4), 0.98, 0.56, -0.07, 0.58, 1.7, 2.2, -0.07],
      [m(5.2), 1.3, 0.7, 0, 0.68, 1.9, 2.8, -0.05], [m(7.4), 1.56, 0.74, 0, 0.72, 2.3, 3.4], [m(10.0), 1.52, 0.7, 0, 0.7, 2.6, 3.4],
      [m(12.4), 1.2, 0.64, 0, 0.62, 2.5, 2.9], [m(14.0), 0.86, 0.6, 0.02, 0.56, 2.2, 2.4], [1, 0.66, 0.58, 0.02, 0.54, 2.0, 2.0],
    ],
    pods: [
      // the bump that takes the place of a splitter plate, and the shelves either side of the engine that carry the tails
      { x: 1.02, mirror: true, n: 2.3, capBack: true, rings: [[m(3.6), 0.06, 0.08, 0, 0.08], [m(4.5), 0.27, 0.36, 0.02, 0.32], [m(5.6), 0.3, 0.42, 0.04, 0.36], [m(6.8), 0.12, 0.16, 0.04, 0.16]] },
      { x: 1.3, mirror: true, n: 2.8, capBack: true, rings: [[m(9.4), 0.2, 0.18, 0.06, 0.2], [m(11.4), 0.42, 0.34, 0.08, 0.34], [m(13.6), 0.4, 0.3, 0.08, 0.3], [m(15.3), 0.2, 0.12, 0.06, 0.12]] },
    ],
    wing: {
      zRoot: m(6.5), rootChord: 5.7, tipChord: 1.3, span: 10.7, sweep: 2.95, thickness: 0.28, y: 0.08, dihedral: -0.02, xRoot: 1.4,
      flapSpan: 0.52, lerx: { length: 1.7, reach: 0.12, thick: 0.45 },
    },
    hstab: { zRoot: m(12.3), rootChord: 3.0, tipChord: 1.05, span: 6.9, sweep: 2.0, y: 0.06, dihedral: 0, xRoot: 1.45 },
    fins: [{ x: 1.3, zRoot: m(10.4), rootChord: 3.5, tipChord: 1.35, height: 2.05, sweep: 1.7, cant: 0.42, y: 0.36 }],
    intakes: [{ x: 1.12, y: -0.02, zFrac: m(4.9), w: 0.86, h: 1.14, len: 3.4, n: 3.0, toe: 0.22, rake: -0.35, splitter: false }],
    engines: 1, nozzleRadius: 0.62, canopyZ: m(2.7), canopyLen: 2.9, canopyW: 0.52, canopyH: 0.52,
    features: { chines: true, radome: 0.12, radomeTint: 0.86, bay: [m(5.6), m(9.8), 0.55], spine: [m(5.4), m(11.5), 0.6, 0.2], hook: 0.86, gun: [-0.95, 0.62, m(5.7)] },
    details: [
      ...noseKit(1.5, 0.44),
      ...blades(8.2, 0.84, 9.8, -0.72),
      ...dispensers(12.6, -0.5, 0.7),
      ...receptacle(6.4, 0.88),
      // the faceted targeting window under the nose and the six cameras that see through the floor
      ...windows([[0, -0.5, 2.0, 0.2], [0.34, 0.2, 2.1, 0.07], [0.5, -0.34, 3.6, 0.07]]),
      { k: 'blister', p: [-0.95, 0.52, 6.6], s: [0.22, 0.2, 1.1] },
      { k: 'box', p: [0, 0.96, 9.6], s: [0.5, 0.02, 0.9], mat: 'dark' },
    ],
    gear: { mainX: 1.55, mainZ: 0.58, noseZ: 0.17, mainR: 0.38, noseR: 0.23 },
    colors: { body: 0x6a727b, accent: 0x3aa0ff, dark: 0x24292f, camo: 0x5e666f, belly: 0x747d86, pattern: 0, scale: 7 },
  },
};
