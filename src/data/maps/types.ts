
export interface AirstripDef {
  id: string;
  team: 'blue' | 'red';
  name: string;
  x: number;
  z: number;
  /** Direction of the primary runway number, degrees (0 = north, 90 = east). */
  heading: number;
  length: number;
  width: number;
  /** Flattened height of the strip above sea level (m). */
  elevation: number;
}

export interface IslandDef {
  x: number;
  z: number;
  /** Radii along/across the island's own axes (m), and rotation (deg). */
  rx: number;
  rz: number;
  rot: number;
  /** Highest point above sea level (m). */
  peak: number;
  /** 0..1: how rugged the peaks are. */
  rugged: number;
  reef?: boolean;
}

export interface ArchipelagoGen {
  kind: 'archipelago';
  islands: IslandDef[];
  /** Randomly scattered small islets. */
  scatter: { count: number; minR: number; maxR: number; maxPeak: number };
}

export interface MesaDef {
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot: number;
  /** Height of the flat top above the basin floor (m). */
  height: number;
}

/** Sandstorm Basin: a flat dune sea ringed by flat-topped mesas and broken highlands. */
export interface DesertGen {
  kind: 'desert';
  /** Height of the basin floor (m). Also the height the terrain fades to at the map edge. */
  floor: number;
  duneAmp: number;
  highlandAmp: number;
  /** 0..1 fraction of the map covered by highlands. */
  highlandCover: number;
  mesas: MesaDef[];
}

export interface BasinDef {
  x: number;
  z: number;
  rx: number;
  rz: number;
  rot: number;
  /** Valley floor height (m). With `lake` the floor is carved below sea level instead. */
  floor: number;
  lake?: boolean;
}

/** Frostline Alps: a mountain island of high ridges, flat glacial valleys and frozen lakes, falling away to icy sea. */
export interface AlpineGen {
  kind: 'alpine';
  peak: number;
  basins: BasinDef[];
}

/** Port Meridian: a mainland coast. Everything north of a wandering shoreline is land that climbs into hills; the south is open sea. */
export interface CoastGen {
  kind: 'coast';
  /** Average z of the shoreline (m); land lies to the north (smaller z). */
  shore: number;
  /** Height of the coastal plain and of the hills far inland. */
  plain: number;
  hills: number;
  islands: IslandDef[];
}

export type TerrainGen = ArchipelagoGen | DesertGen | AlpineGen | CoastGen;

/** Hand-placed shapes worked into the generated terrain, in world metres. */
export type TerrainFeature =
  /** Cut down to a floor along a line of [x, z, floor height]; `wall` is the horizontal run of each side. */
  | { kind: 'canyon'; pts: [number, number, number][]; width: number; wall: number; ledges?: number; wobble?: number }
  /** Raised crest along a line of [x, z, crest height]. */
  | { kind: 'ridge'; pts: [number, number, number][]; width: number; wall: number; ledges?: number; wobble?: number }
  /** Level ground for buildings. */
  | { kind: 'pad'; x: number; z: number; rx: number; rz: number; rot?: number; h: number; blend: number }
  | { kind: 'volcano'; x: number; z: number; r: number; height: number; crater: number; depth: number };

/** Trees, scrub and boulders. */
export interface FloraDef {
  kind: 'tropic' | 'desert' | 'alpine' | 'temperate';
  /** 0..1 how much of the suitable ground is wooded. */
  cover: number;
  /** No trees above this height or on slopes steeper than this (1 - normal.y). */
  treeLine: number;
  maxSlope: number;
}

/** Something built: expanded into buildings, bridges and defences by world/sites. World metres, headings in degrees. */
export type SiteDef =
  | { kind: 'village'; x: number; z: number; r: number; count: number; style: 'tropic' | 'desert' | 'alpine' | 'temperate'; church?: boolean }
  | { kind: 'port'; x: number; z: number; heading: number; size: number }
  | { kind: 'oilfield'; x: number; z: number; r: number; count: number }
  | { kind: 'refinery'; x: number; z: number; heading: number }
  | { kind: 'industry'; x: number; z: number; rx: number; rz: number; heading: number }
  | { kind: 'city'; x: number; z: number; rx: number; rz: number; heading: number; towers: number }
  | { kind: 'bridge'; a: [number, number]; b: [number, number]; deck: number; style: 'girder' | 'suspension' | 'arch'; name: string }
  | { kind: 'dam'; a: [number, number]; b: [number, number]; crest: number; foot: number; reservoir?: { x: number; z: number; r: number; h: number } }
  | { kind: 'arch'; x: number; z: number; heading: number; span: number; height: number }
  | { kind: 'stack'; x: number; z: number; r: number; height: number }
  | { kind: 'lighthouse'; x: number; z: number }
  | { kind: 'wind'; x: number; z: number; count: number; heading: number }
  | { kind: 'road'; pts: [number, number][]; width?: number }
  | { kind: 'defence'; x: number; z: number; team: 'blue' | 'red'; sam?: boolean }
  | { kind: 'radar'; x: number; z: number; team: 'blue' | 'red' }
  | { kind: 'depot'; x: number; z: number; team: 'blue' | 'red'; heading: number };

/** What the sky is doing on top of the light: wind-driven rain, snow or dust, and how overcast it is. */
export interface WeatherDef {
  coverage: number;
  /** Lowers and thickens the cloud layer. */
  dark: number;
  rain?: number;
  snow?: number;
  dust?: number;
  lightning?: boolean;
  /** Multiplies the waves. */
  sea: number;
}

export interface LightingPreset {
  sunAzimuth: number; // degrees, compass direction the sun is *in*
  sunElevation: number;
  sunColor: number;
  sunIntensity: number;
  zenith: number;
  horizon: number;
  /** Sky colour below the horizon (also tints reflections on the belly of aircraft). */
  ground: number;
  /** Warm tint blended into the horizon band on the sun's side. */
  sunsetTint: number;
  fogDensity: number;
  envIntensity: number;
  exposure: number;
  weather?: WeatherDef;
}

export interface TerrainPalette {
  base: number; // main ground cover
  sand: number; // beaches / low ground
  rock: number;
  snow: number;
  seabed: number;
  /** Height (m) up to which the "sand" colour dominates. */
  sandTop: number;
  /** Height (m) where snow starts (use a huge number for no snow). */
  snowLine: number;
  /** Slope (1 - normal.y) above which rock shows. */
  rockSlope: number;
  detailStrength: number;
  /** Bare earth, scree and dust between the main cover and rock. */
  soil?: number;
  /** Tint of woodland seen from far away. */
  forest?: number;
  /** 0..1: how strongly rock shows horizontal bands. */
  strata?: number;
}

export interface WaterDef {
  shallow: number;
  deep: number;
  /** Depth (m) at which water goes from clear to deep colour. */
  clarity: number;
  waveStrength: number;
}

export interface CloudDef {
  /** Cloud base and the highest tops (m above sea level). */
  base: number;
  top: number;
  /** 0..1: how much of the map is covered. */
  coverage: number;
  /** Puff size multiplier. */
  scale: number;
}

export interface MapDef {
  id: string;
  name: string;
  description: string;
  /** Terrain square size (m) and its seed. */
  size: number;
  seed: number;
  seaLevel: number;
  terrain: TerrainGen;
  palette: TerrainPalette;
  water: WaterDef;
  /** Dawn and storm are worked out from these two (see lighting.ts) unless a map brings its own. */
  lighting: { day: LightingPreset; sunset: LightingPreset; dawn?: LightingPreset; storm?: LightingPreset };
  features?: TerrainFeature[];
  /** Rain-cut gullies: droplets per terrain and how deep they bite. */
  erosion?: { drops: number; strength: number };
  flora?: FloraDef;
  sites?: SiteDef[];
  /** Walls of dust that cross the map. */
  dustStorms?: number;
  airstrips: AirstripDef[];
  clouds?: CloudDef;
  /** Maps with no sea: a flat plane of this colour at height y fills the world beyond the terrain (and the water is hidden). */
  groundPlane?: { color: number; y: number };
  /**
   * The terrain generator works in "design" coordinates; the world is the design scaled by this factor in x and z
   * (strips, spawn and boundary are already in world metres). Heights are not scaled.
   */
  designScale?: number;
  /** Short label for menus. */
  tagline?: string;
  /** Built for one game mode only: it is not offered in the map list of the others (and that mode always uses it). */
  exclusive?: 'carrier';
  /** Half-extent of the combat zone (m). Leaving it starts the return-to-combat countdown. */
  boundary: number;
  /** Default start for free flight: position, heading (deg), altitude. */
  spawn: { x: number; z: number; heading: number; altitude: number; speed: number };
}
