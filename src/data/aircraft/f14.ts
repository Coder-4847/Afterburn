import type { AircraftDef } from '../../aircraft/AircraftDef';
import { noseKit, blades, dispensers, bayVents, windows } from './kit';

/** Fuselage length (m) and a metres -> length-fraction helper, so the numbers below are real distances from the nose. */
const L = 19.1;
const m = (x: number): number => x / L;

/** Swing-wing interceptor: the wings spread to turn and fold back to run. Fast, long-armed and big. */
export const F14: AircraftDef = {
  id: 'f14',
  name: 'F-14D',
  fullName: 'F-14D Super Tomcat',
  faction: 'west',
  role: 'Swing-wing interceptor',
  maneuver: 'splitS',
  blurb: 'The wings swing back as it gathers speed. A long reach, a great deal of thrust and a second pair of eyes, in an aircraft the size of a tennis court.',
  flight: {
    stallSpeed: 54, maxSpeed: 690, twMil: 0.6, twAb: 1.06,
    pitchRate: 0.6, rollRate: 2.7, yawRate: 0.38, gLimit: 7.5, aoaStall: 28,
    gearHeight: 2.4, bellyHeight: 1.2, energyBleed: 0.94, thrustVectoring: 0, stiffness: 0.32,
  },
  ratings: { speed: 5, agility: 3, firepower: 5, durability: 4, stealth: 1 },
  hp: 145, rcs: 6.0,
  gun: { name: 'M61A1 Vulcan', caliber: 20, rounds: 675 },
  countermeasures: { flares: 60, chaff: 40 },
  model: {
    length: L, shapeN: 2.6,
    // [z, half width, half height above, y centre, half height below, top exponent, bottom exponent, widest point above centre]
    sections: [
      [0, 0, 0, -0.18, 0, 2.2], [m(0.8), 0.27, 0.25, -0.16, 0.26, 2.2], [m(2.4), 0.55, 0.5, -0.1, 0.52, 2.3, 2.5], [m(4.2), 0.68, 0.66, -0.03, 0.68, 2.4, 2.7],
      [m(6.4), 0.74, 0.78, 0.04, 0.68, 2.4, 2.8], [m(8.6), 0.92, 0.74, 0.12, 0.42, 2.6, 3.4], [m(11.0), 1.1, 0.56, 0.16, 0.28, 3.0, 4.0],
      [m(14.0), 1.15, 0.36, 0.14, 0.24, 3.2, 4.0], [m(17.0), 1.0, 0.22, 0.1, 0.18, 3.0, 3.6], [1, 0.7, 0.08, 0.08, 0.08, 2.6, 2.8],
    ],
    pods: [
      // widely spaced engine trunks with a flat tunnel between them
      { x: 1.42, mirror: true, n: 3.2, capBack: true, rings: [[m(8.6), 0.5, 0.56, -0.12, 0.62], [m(11.5), 0.62, 0.6, -0.14, 0.62], [m(15.0), 0.66, 0.6, -0.12, 0.6], [m(17.9), 0.6, 0.56, -0.08, 0.56]] },
      // the fixed gloves the wings swing into
      { x: 1.75, mirror: true, n: 2.2, capBack: true, rings: [[m(6.0), 0.05, 0.05, 0.36, 0.05], [m(7.4), 0.42, 0.13, 0.37, 0.12], [m(9.0), 0.95, 0.2, 0.38, 0.19], [m(10.4), 1.28, 0.23, 0.38, 0.21], [m(12.4), 1.24, 0.21, 0.37, 0.2], [m(14.6), 0.86, 0.13, 0.34, 0.14]] },
    ],
    wing: {
      zRoot: m(9.2), rootChord: 3.5, tipChord: 1.3, span: 19.54, sweep: 2.75, thickness: 0.26, y: 0.38, dihedral: -0.02, xRoot: 2.2,
      flapSpan: 0.62, swing: { x: 2.72, z: 10.7, max: 0.84 },
    },
    hstab: { zRoot: m(14.7), rootChord: 3.5, tipChord: 1.3, span: 9.97, sweep: 2.7, y: 0.02, dihedral: -0.03, xRoot: 1.9 },
    fins: [
      { x: 1.55, zRoot: m(13.7), rootChord: 3.6, tipChord: 1.35, height: 2.7, sweep: 2.5, cant: 0.09, y: 0.4 },
      { x: 1.6, zRoot: m(14.9), rootChord: 2.0, tipChord: 1.2, height: -0.75, sweep: 0.7, cant: 0.2, y: -0.62, rudder: false },
    ],
    intakes: [{ x: 1.5, y: -0.12, zFrac: m(6.7), w: 1.02, h: 1.34, len: 4.2, n: 5, toe: 0.08, ramp: true, rake: 0.32, cant: 0.1 }],
    engines: 2, engineSpacing: 1.42, nozzleRadius: 0.58, nozzleY: -0.08, canopyZ: m(2.9), canopyLen: 4.4, canopyW: 0.48, canopyH: 0.58, tandem: true,
    airbrake: true, airbrakeAt: [15.4, 1.5, 0.6],
    features: { probe: 'R', gun: [-0.52, -0.3, m(2.7)], radome: 0.105, radomeTint: 0.7, hook: 0.93, sting: false },
    details: [
      ...noseKit(1.9, 0.44),
      ...blades(8.4, 0.88, 7.4, -0.62),
      ...dispensers(16.6, -0.12, 0.42),
      ...bayVents(13.4, 2.04, -0.05),
      // the twin sensor pod under the chin
      { k: 'cyl', p: [0.13, -0.72, 2.5], s: [0.12, 1.1, 0], mirror: true, mat: 'dark' },
      ...windows([[0.13, -0.72, 1.95, 0.1]]),
      // wing-fence line on the gloves and the flat beaver tail between the nozzles
      { k: 'box', p: [2.25, 0.62, 10.2], s: [0.04, 0.1, 2.6], mirror: true },
      { k: 'box', p: [0, 0.08, 18.9], s: [1.15, 0.08, 1.0], mat: 'body' },
    ],
    gear: { mainX: 2.05, mainZ: 0.585, noseZ: 0.23, mainR: 0.44, noseR: 0.25 },
    colors: { body: 0x8a939c, accent: 0x3aa0ff, dark: 0x2a2e34, camo: 0x6e7881, belly: 0xa3abb2, pattern: 3 },
  },
};
