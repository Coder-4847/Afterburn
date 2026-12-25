import type { QualityLevel } from '../core/Settings';

/** Everything the renderer needs to know about a quality tier. Add fields here as systems appear. */
export interface QualityPreset {
  level: QualityLevel;
  /** Cap on devicePixelRatio. */
  pixelRatioCap: number;
  antialias: boolean;
  shadows: boolean;
  shadowMapSize: number;
  /** Half-width of the player-centred shadow box (m). */
  shadowExtent: number;
  /** Terrain meshes cast shadows too (mountain shadows). */
  terrainShadows: boolean;
  /** Scales terrain LOD switch distances. */
  lodScale: number;
  /** Chunk geometry builds allowed per frame while streaming LODs. */
  chunkBuildBudget: number;
  /** Per-pixel terrain detail normals / water detail. */
  terrainDetail: boolean;
  waterDetail: number; // 0..1
  /** Multiplier on fog density (denser fog hides more distance on weak GPUs). */
  fogScale: number;
  /** Post-processing chain (bloom + MSAA + tone mapping). Off = direct render with built-in tone mapping. */
  post: boolean;
  /** MSAA samples in the post chain. */
  msaa: number;
  bloomStrength: number;
  /** Cloud clusters generated per map (0 = no clouds). */
  clouds: number;
  /** Ray-marched volume clouds: steps per ray (0 = the billboard clouds instead) and how much smaller than the screen they are drawn. */
  cloudSteps: number;
  cloudDiv: number;
  /** How far trees and boulders are drawn (m), how many stand in a fully wooded tile, and how far the detailed models reach. */
  floraRange: number;
  floraDensity: number;
  floraNear: number;
  /** How far small buildings are drawn (m). */
  siteRange: number;
  /** Scales contrail / vortex density. */
  trails: number;
  /** Sun glare, speed lines and other screen-space flourishes. */
  screenFx: boolean;
}

export const QUALITY: Record<QualityLevel, QualityPreset> = {
  low: {
    level: 'low', pixelRatioCap: 1, antialias: false, shadows: false, shadowMapSize: 1024, shadowExtent: 300,
    terrainShadows: false, lodScale: 0.6, chunkBuildBudget: 3, terrainDetail: false, waterDetail: 0.2, fogScale: 1.35,
    post: false, msaa: 0, bloomStrength: 0, clouds: 28, cloudSteps: 0, cloudDiv: 4, floraRange: 1300, floraDensity: 26, floraNear: 0, siteRange: 4200,
    trails: 0.5, screenFx: false,
  },
  medium: {
    level: 'medium', pixelRatioCap: 1.25, antialias: true, shadows: true, shadowMapSize: 1024, shadowExtent: 420,
    terrainShadows: false, lodScale: 0.85, chunkBuildBudget: 4, terrainDetail: true, waterDetail: 0.6, fogScale: 1.1,
    post: true, msaa: 2, bloomStrength: 0.26, clouds: 60, cloudSteps: 28, cloudDiv: 4, floraRange: 2300, floraDensity: 48, floraNear: 380, siteRange: 6500,
    trails: 0.8, screenFx: true,
  },
  high: {
    level: 'high', pixelRatioCap: 1.5, antialias: true, shadows: true, shadowMapSize: 2048, shadowExtent: 520,
    terrainShadows: true, lodScale: 1.0, chunkBuildBudget: 5, terrainDetail: true, waterDetail: 1, fogScale: 1,
    post: true, msaa: 4, bloomStrength: 0.32, clouds: 100, cloudSteps: 40, cloudDiv: 3, floraRange: 3200, floraDensity: 72, floraNear: 560, siteRange: 9000,
    trails: 1, screenFx: true,
  },
  ultra: {
    level: 'ultra', pixelRatioCap: 2, antialias: true, shadows: true, shadowMapSize: 4096, shadowExtent: 700,
    terrainShadows: true, lodScale: 1.45, chunkBuildBudget: 8, terrainDetail: true, waterDetail: 1, fogScale: 0.9,
    post: true, msaa: 4, bloomStrength: 0.38, clouds: 150, cloudSteps: 60, cloudDiv: 2.5, floraRange: 4400, floraDensity: 100, floraNear: 800, siteRange: 14000,
    trails: 1.4, screenFx: true,
  },
};

/** Pick a sensible default from the GPU string and device hints. Cheap, conservative, overridable in settings. */
export function detectQuality(gl: WebGL2RenderingContext | WebGLRenderingContext): QualityLevel {
  let gpu = '';
  try {
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    if (ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
  } catch {
    /* ignore */
  }
  const ua = navigator.userAgent;
  const mobile = /Android|iPhone|iPad|Mobile/i.test(ua) || (navigator.maxTouchPoints > 1 && Math.min(screen.width, screen.height) < 900);
  const cores = navigator.hardwareConcurrency || 4;

  let level: QualityLevel;
  if (mobile) level = 'low';
  else if (/swiftshader|llvmpipe|software|basic render/i.test(gpu)) level = 'low';
  else if (/rtx\s?(30|40|50)|rx\s?(6[6-9]|7|9)\d{2}|apple m[2-9]/i.test(gpu)) level = 'high';
  else if (/nvidia|geforce|gtx|rtx|radeon rx|radeon pro|apple m|apple gpu/i.test(gpu)) level = 'high';
  else if (/intel.*(iris xe|arc|iris plus)|radeon.*graphics|amd.*graphics/i.test(gpu)) level = 'medium';
  else if (/intel/i.test(gpu)) level = 'low';
  else level = 'medium';

  if (cores < 4 && level === 'high') level = 'medium';
  return level;
}
