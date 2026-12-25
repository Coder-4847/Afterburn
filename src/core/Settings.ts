import { Emitter } from './Emitter';

export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';
export type QualitySetting = 'auto' | QualityLevel;
export type DifficultyId = 'arcade' | 'standard' | 'realistic';
export type SpeedUnit = 'kmh' | 'kt' | 'ms';
export type TimeOfDay = 'day' | 'dawn' | 'sunset' | 'storm';
export type TerrainAssist = 'off' | 'warn' | 'auto';
export type ControlScheme = 'mouse' | 'mouse-throttle-ws';
export type DroneMode = 'passive' | 'hostile';
/** What you are playing: the range, an empty sky, or a team deathmatch against AI. */
export type SortieMode = 'training' | 'freeflight' | 'tdm' | 'elimination' | 'carrier' | 'mission';
/** Carrier strike: where you appear (and re-appear) after each sortie. */
export type CarrierSpawn = 'deck' | 'air';
/** Who flies against (and with) you. */
export type AiLineup = 'rookie' | 'mixed' | 'ace' | 'elite';
export type AiSkillId = 'rookie' | 'regular' | 'ace' | 'veteran' | 'elite';

export interface Settings {
  version: number;
  // graphics
  quality: QualitySetting;
  resolutionScale: number;
  adaptiveResolution: boolean;
  fov: number;
  showFps: boolean;
  timeOfDay: TimeOfDay;
  // controls
  mouseSensitivity: number;
  /** Multiplier on the vertical mouse axis relative to the horizontal one. */
  mouseSensitivityY: number;
  invertY: boolean;
  controlScheme: ControlScheme;
  /** action -> key codes; only overrides are stored here */
  bindings: Record<string, string[]>;
  // gameplay
  difficulty: DifficultyId;
  terrainAssist: TerrainAssist;
  speedUnit: SpeedUnit;
  cameraShake: boolean;
  // hud
  hudPitchLadder: boolean;
  hudHeadingTape: boolean;
  hudFlightPath: boolean;
  seenIntro: boolean;
  // audio / combat
  masterVolume: number;
  damageNumbers: boolean;
  /** X-ray view of the aircraft you hit. */
  hitCam: boolean;
  /** Training-range drones: evade only, or hunt the player. */
  drones: DroneMode;
  // campaign
  /** The mission flown when sortie is 'mission' ('school' is the flight school). */
  missionId: string;
  /** Best star count and time (s) per finished mission. */
  campaign: Record<string, { stars: number; time: number }>;
  /** Fly missions with the weapons the briefing suggests instead of your saved loadout. */
  missionLoadout: boolean;
  /** Replay after you are shot down and after the deciding kill. */
  replay: boolean;
  // gamepad
  padSensitivity: number;
  padInvertY: boolean;
  // sortie setup
  mapId: string;
  sortie: SortieMode;
  carrierSpawn: CarrierSpawn;
  /** Team deathmatch: players per side (you count as one), score limit (kills), time limit (minutes, 0 = none). */
  teamSize: number;
  scoreLimit: number;
  timeLimit: number;
  aiSkill: AiLineup;
  musicVolume: number;
  // accessibility
  colorblind: boolean;
  reduceMotion: boolean;
  /** HUD text and panel size multiplier. */
  hudScale: number;
  /** Chase camera distance multiplier (smaller = the jet looks bigger). */
  cameraDistance: number;
  highContrast: boolean;
  minimap: boolean;
  /** Selected aircraft id (see data/aircraft). */
  aircraftId: string;
}

export const DEFAULT_SETTINGS: Settings = {
  version: 5,
  quality: 'auto',
  resolutionScale: 1,
  adaptiveResolution: true,
  fov: 72,
  showFps: false,
  timeOfDay: 'day',
  mouseSensitivity: 1,
  mouseSensitivityY: 1,
  invertY: false,
  controlScheme: 'mouse-throttle-ws',
  bindings: {},
  difficulty: 'arcade',
  terrainAssist: 'warn',
  speedUnit: 'kmh',
  cameraShake: true,
  hudPitchLadder: true,
  hudHeadingTape: true,
  hudFlightPath: true,
  seenIntro: false,
  masterVolume: 0.7,
  damageNumbers: true,
  hitCam: true,
  drones: 'passive',
  missionId: 'first-light',
  campaign: {},
  missionLoadout: true,
  replay: true,
  padSensitivity: 1,
  padInvertY: false,
  mapId: 'coral',
  sortie: 'training',
  carrierSpawn: 'deck',
  teamSize: 2,
  scoreLimit: 20,
  timeLimit: 10,
  aiSkill: 'mixed',
  musicVolume: 0.5,
  colorblind: false,
  reduceMotion: false,
  hudScale: 1,
  cameraDistance: 0.7,
  highContrast: false,
  minimap: true,
  aircraftId: 'f16c',
};

const KEY = 'afterburn.settings.v1';

/** Persisted settings. Anything missing from storage falls back to defaults, so adding fields is safe. */
export class SettingsStore {
  value: Settings;
  readonly changed = new Emitter<keyof Settings>();

  constructor() {
    this.value = { ...DEFAULT_SETTINGS };
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) {
        const saved = JSON.parse(raw) as Partial<Settings>;
        // v2: the automatic pull-up is no longer on by default (it surprised people during landing approaches)
        if ((saved.version ?? 1) < 2) delete saved.terrainAssist;
        // v3: new defaults for the control layout (A/D rudder, W/S throttle), team size and AI skill
        if ((saved.version ?? 1) < 3) {
          delete saved.controlScheme;
          delete saved.bindings;
          delete saved.teamSize;
          delete saved.aiSkill;
        }
        // v4: two harder AI levels were added above Ace and every level got tougher; the old default (Rookie) moves up one
        if ((saved.version ?? 1) < 4 && (saved.aiSkill as string) === 'rookie') (saved as { aiSkill: string }).aiSkill = 'regular';
        Object.assign(this.value, saved);
        // v5: the five AI levels became line-ups
        const old = this.value.aiSkill as string;
        if (old === 'regular') this.value.aiSkill = 'mixed';
        if (old === 'veteran') this.value.aiSkill = 'ace';
        this.value.version = 5;
      }
      // older saves called the AI mode "skirmish"
      if ((this.value.sortie as string) === 'skirmish') this.value.sortie = 'tdm';
    } catch {
      /* storage unavailable or corrupt: keep defaults */
    }
  }

  /** Back to defaults (keeps the aircraft choice, campaign progress and the intro flag). */
  reset(): void {
    const keep = { aircraftId: this.value.aircraftId, seenIntro: this.value.seenIntro, campaign: this.value.campaign };
    this.value = { ...DEFAULT_SETTINGS, ...keep, bindings: {} };
    this.save();
  }

  set<K extends keyof Settings>(key: K, v: Settings[K]): void {
    this.value[key] = v;
    this.save();
    this.changed.emit(key);
  }

  private save(): void {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.value));
    } catch {
      /* ignore */
    }
  }
}
