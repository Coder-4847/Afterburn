import type { AircraftDef } from '../../aircraft/AircraftDef';
import { noseKit, blades, dispensers, receptacle } from './kit';

/** Fuselage length (m) and a metres -> length-fraction helper, so the numbers below are real distances from the nose. */
const L = 16.26;
const m = (x: number): number => x / L;

/** A cannon with wings. Slow, very hard to kill, turns on a coin, and nothing on the ground likes it. */
export const A10: AircraftDef = {
  id: 'a10',
  name: 'A-10C',
  fullName: 'A-10C Thunderbolt II',
  faction: 'west',
  role: 'Close air support',
  maneuver: 'barrelRoll',
  blurb: 'A 30 mm cannon that somebody built an aircraft around. It cannot run from anything, but it turns tightly, carries everything and shrugs off hits.',
  flight: {
    stallSpeed: 45, maxSpeed: 235, twMil: 0.44, twAb: 0.47, dry: true,
    pitchRate: 0.72, rollRate: 2.3, yawRate: 0.42, gLimit: 7.3, aoaStall: 24,
    gearHeight: 2.35, bellyHeight: 1.15, energyBleed: 0.9, thrustVectoring: 0, stiffness: 0.16,
  },
  ratings: { speed: 1, agility: 3, firepower: 5, durability: 5, stealth: 1 },
  hp: 260, rcs: 6.0,
  gun: { name: 'GAU-8/A Avenger', caliber: 30, rate: 56, rounds: 1174 },
  countermeasures: { flares: 120, chaff: 60 },
  model: {
    length: L, shapeN: 2.8,
    // [z, half width, half height above, y centre, half height below, top exponent, bottom exponent, widest point above centre]
    sections: [
      [0, 0, 0, -0.16, 0, 2.2], [m(0.35), 0.3, 0.27, -0.15, 0.28, 2.2], [m(1.3), 0.54, 0.5, -0.1, 0.52, 2.4, 2.6], [m(2.8), 0.64, 0.64, -0.03, 0.66, 2.6, 3.0],
      [m(4.6), 0.68, 0.72, 0, 0.72, 2.8, 3.4], [m(7.5), 0.7, 0.7, 0, 0.72, 2.8, 3.4], [m(10.0), 0.66, 0.62, 0.04, 0.6, 2.7, 3.2],
      [m(12.6), 0.48, 0.44, 0.14, 0.42, 2.5, 2.8], [m(14.8), 0.32, 0.28, 0.24, 0.28, 2.3, 2.4], [1, 0.14, 0.12, 0.28, 0.12, 2.2, 2.2],
    ],
    pods: [
      // fan housings on the shoulders, and the fairings the main wheels fold into
      { x: 1.4, mirror: true, n: 2.0, capBack: true, segments: 32, rings: [[m(9.1), 0.72, 0.72, 1.12, 0.72], [m(10.2), 0.74, 0.74, 1.14, 0.74], [m(11.4), 0.62, 0.62, 1.16, 0.62], [m(12.3), 0.5, 0.5, 1.18, 0.5]] },
      { x: 2.55, mirror: true, n: 2.3, capBack: true, rings: [[m(5.7), 0.05, 0.05, -0.62, 0.05], [m(6.3), 0.26, 0.24, -0.62, 0.28], [m(7.6), 0.32, 0.3, -0.62, 0.34], [m(9.0), 0.26, 0.24, -0.6, 0.24], [m(10.0), 0.05, 0.05, -0.58, 0.05]] },
    ],
    wing: {
      zRoot: m(6.5), rootChord: 3.05, tipChord: 1.95, span: 17.5, sweep: 0.55, thickness: 0.44, y: -0.46, dihedral: 0.06, xRoot: 0.6,
      flapSpan: 0.55,
    },
    hstab: { zRoot: m(13.5), rootChord: 1.85, tipChord: 1.75, span: 5.8, sweep: 0.12, y: 0.3, dihedral: 0, xRoot: 0.25, thickness: 0.18 },
    fins: [
      { x: 2.9, zRoot: m(13.2), rootChord: 2.25, tipChord: 1.4, height: 1.65, sweep: 0.65, cant: 0, y: 0.26 },
      { x: 2.9, zRoot: m(13.35), rootChord: 2.0, tipChord: 1.5, height: -0.62, sweep: 0.2, cant: 0, y: 0.34, rudder: false },
    ],
    intakes: [{ x: 1.4, y: 1.12, zFrac: m(8.75), w: 1.5, h: 1.5, len: 2.0, n: 2.0, splitter: false }],
    engines: 2, engineSpacing: 1.4, nozzleRadius: 0.44, nozzleY: 1.18, nozzleZ: m(12.0), canopyZ: m(2.35), canopyLen: 2.7, canopyW: 0.5, canopyH: 0.62,
    features: { radome: 0.022, radomeTint: 0.8, sting: false },
    details: [
      ...noseKit(1.7, 0.56, 0.1),
      ...blades(8.4, 0.72, 8.8, -0.72),
      ...dispensers(13.2, 0.0, 0.3),
      ...receptacle(1.3, 0.42),
      // the seven-barrel cannon under the nose
      { k: 'cyl', p: [-0.06, -0.42, 0.45], s: [0.17, 1.5, 0], mat: 'dark' },
      { k: 'cyl', p: [-0.06, -0.42, -0.35], s: [0.11, 0.5, 0], mat: 'strut' },
      { k: 'cyl', p: [-0.06, -0.42, -0.58], s: [0.14, 0.09, 0], mat: 'dark' },
      // fan spinners
      { k: 'cone', p: [1.4, 1.12, 8.7], s: [0.05, 0.42, 0.24], mirror: true, mat: 'strut' },
      // arms that hold the engines
      { k: 'box', p: [0.72, 0.84, 10.4], s: [0.8, 0.16, 2.0], r: [0, 0, 0.42], mirror: true },
      // targeting pod
      { k: 'cyl', p: [1.7, -0.98, 6.9], s: [0.13, 1.9, 0], mat: 'dark' },
    ],
    gear: { mainX: 2.55, mainZ: 0.505, noseZ: 0.2, mainR: 0.42, noseR: 0.3 },
    colors: { body: 0x79838b, accent: 0x3aa0ff, dark: 0x2a2e33, camo: 0x68727a, belly: 0x8b959c, pattern: 3 },
  },
};
