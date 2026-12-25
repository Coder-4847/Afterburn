import type { MapDef } from './types';

/**
 * Port Meridian: a mainland coast with a city on it. Towers and a street grid on the west bank of a river mouth, docks on the
 * waterfront, factories and tank farms on the east bank, a suspension bridge between them and hills behind.
 */
export const MERIDIAN: MapDef = {
  id: 'meridian',
  name: 'Port Meridian',
  tagline: 'City and docks',
  description: 'A harbour city under the hills. Towers, docks, factories and a great bridge over the river mouth.',
  size: 22000,
  seed: 3311,
  seaLevel: 0,
  terrain: {
    kind: 'coast', shore: 1500, plain: 13, hills: 880,
    islands: [
      { x: -6200, z: 6300, rx: 1900, rz: 1150, rot: 8, peak: 50, rugged: 0.2 },
      { x: 6200, z: 6300, rx: 1900, rz: 1150, rot: -8, peak: 50, rugged: 0.2 },
      { x: 0, z: 5200, rx: 750, rz: 480, rot: 20, peak: 110, rugged: 0.7 },
      { x: -2200, z: 8300, rx: 520, rz: 380, rot: 60, peak: 80, rugged: 0.6 },
      { x: 2600, z: 8000, rx: 480, rz: 360, rot: 0, peak: 80, rugged: 0.6 },
    ],
  },
  palette: {
    base: 0x4f6b35, sand: 0xcdbd93, rock: 0x77716a, snow: 0xf2f4f6, seabed: 0x8d8a6c, sandTop: 3.6, snowLine: 99999, rockSlope: 0.27,
    soil: 0x7a6647, forest: 0x2c4a22, strata: 0.3, detailStrength: 0.55,
  },
  water: { shallow: 0x4d9a94, deep: 0x123a56, clarity: 10, waveStrength: 0.8 },
  lighting: {
    day: {
      sunAzimuth: 215, sunElevation: 41, sunColor: 0xfff0d8, sunIntensity: 3.6, zenith: 0x3a6fb0, horizon: 0xbfd0de, ground: 0x7a8a90,
      sunsetTint: 0xe0dccf, fogDensity: 0.00008, envIntensity: 0.78, exposure: 1.0,
    },
    sunset: {
      sunAzimuth: 258, sunElevation: 6, sunColor: 0xff9a55, sunIntensity: 2.4, zenith: 0x232f63, horizon: 0xee9a72, ground: 0x474658,
      sunsetTint: 0xff7440, fogDensity: 0.0001, envIntensity: 0.55, exposure: 1.12,
    },
  },
  erosion: { drops: 130000, strength: 1 },
  flora: { kind: 'temperate', cover: 0.52, treeLine: 760, maxSlope: 0.3 },
  features: [
    { kind: 'pad', x: -150, z: -50, rx: 1750, rz: 1350, h: 13, blend: 420 },
    { kind: 'pad', x: 3900, z: -50, rx: 1000, rz: 1150, h: 11, blend: 380 },
    // the river: down from the hills, past the city, widening to the sea
    { kind: 'canyon', pts: [[3300, -9200, 120], [2900, -7400, 60], [2500, -5600, 12], [2700, -4200, -5], [2250, -2900, -9], [2250, -1500, -10], [2250, 0, -12]], width: 230, wall: 110, wobble: 60 },
    { kind: 'canyon', pts: [[2250, -300, -12], [2250, 900, -14], [2250, 2600, -20]], width: 560, wall: 120, wobble: 30 },
  ],
  sites: [
    { kind: 'bridge', a: [1560, 700], b: [2940, 700], deck: 46, style: 'suspension', name: 'Meridian Bridge' },
    { kind: 'bridge', a: [2010, -1700], b: [2490, -1700], deck: 21, style: 'girder', name: 'River bridge' },
    { kind: 'bridge', a: [2010, -900], b: [2490, -900], deck: 21, style: 'girder', name: 'Rail bridge' },
    { kind: 'port', x: -500, z: 700, heading: 180, size: 1280 },
    { kind: 'port', x: 3900, z: 700, heading: 180, size: 640 },
    { kind: 'city', x: -100, z: 60, rx: 1560, rz: 1040, heading: 0, towers: 46 },
    { kind: 'industry', x: 3900, z: 50, rx: 850, rz: 850, heading: 0 },
    { kind: 'refinery', x: 5600, z: -300, heading: 0 },
    { kind: 'village', x: -3300, z: -2300, r: 520, count: 80, style: 'temperate', church: true },
    { kind: 'village', x: -4300, z: 300, r: 420, count: 56, style: 'temperate', church: true },
    { kind: 'village', x: 4200, z: -3300, r: 480, count: 70, style: 'temperate', church: true },
    { kind: 'village', x: 700, z: -3300, r: 420, count: 60, style: 'temperate' },
    { kind: 'road', pts: [[-1700, -700], [-2600, -1200], [-3300, -2300]] }, { kind: 'road', pts: [[-1700, -500], [-3000, -100], [-4300, 300], [-5600, -200]] },
    { kind: 'road', pts: [[2700, -1700], [3400, -2300], [4200, -3300]] }, { kind: 'road', pts: [[0, -1700], [300, -2500], [700, -3300]] },
    { kind: 'wind', x: -1800, z: 4000, count: 7, heading: 90 },
    { kind: 'lighthouse', x: 0, z: 5200 },
    { kind: 'stack', x: 950, z: 5500, r: 30, height: 85 }, { kind: 'stack', x: -950, z: 5000, r: 26, height: 70 },
    { kind: 'depot', x: -5300, z: -1700, heading: 0, team: 'blue' }, { kind: 'depot', x: 6300, z: -2000, heading: 180, team: 'red' },
    { kind: 'defence', x: -2600, z: 300, team: 'blue' }, { kind: 'defence', x: 5000, z: 800, team: 'red' },
  ],
  airstrips: [
    { id: 'blue-alpha', team: 'blue', name: 'Blue Alpha', x: -7600, z: -500, heading: 90, length: 1700, width: 48, elevation: 14 },
    { id: 'blue-charlie', team: 'blue', name: 'Blue Charlie', x: -6200, z: 6300, heading: 98, length: 1500, width: 48, elevation: 12 },
    { id: 'red-alpha', team: 'red', name: 'Red Alpha', x: 8200, z: -500, heading: 270, length: 1700, width: 48, elevation: 14 },
    { id: 'red-charlie', team: 'red', name: 'Red Charlie', x: 6200, z: 6300, heading: 262, length: 1500, width: 48, elevation: 12 },
  ],
  clouds: { base: 1500, top: 2400, coverage: 0.34, scale: 1 },
  boundary: 10200,
  spawn: { x: -5600, z: 1800, heading: 80, altitude: 650, speed: 210 },
};
