import type { TimeOfDay } from '../../core/Settings';
import type { LightingPreset, MapDef } from './types';

const mix = (a: number, b: number, t: number): number => {
  let out = 0;
  for (const s of [16, 8, 0]) out |= Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t) << s;
  return out;
};

/** The light and weather of a map at a time of day. Dawn and storm derive from the map's own day and dusk so they keep its character. */
export function lightingFor(map: MapDef, tod: TimeOfDay): LightingPreset {
  const L = map.lighting;
  const own = L[tod];
  const cover = map.clouds?.coverage ?? 0.3;
  const calm = { coverage: cover, dark: 0, sea: 1 };
  if (own) return { ...own, weather: own.weather ?? (tod === 'sunset' ? { ...calm, coverage: Math.min(0.6, cover + 0.08) } : calm) };
  if (tod === 'dawn') {
    const s = L.sunset;
    return {
      ...s,
      sunAzimuth: (s.sunAzimuth + 188) % 360,
      sunElevation: 9,
      sunColor: mix(s.sunColor, 0xffd9b8, 0.55),
      sunIntensity: s.sunIntensity * 0.95,
      zenith: mix(s.zenith, L.day.zenith, 0.5),
      horizon: mix(s.horizon, 0xe8cfd2, 0.6),
      sunsetTint: mix(s.sunsetTint, 0xffc09a, 0.6),
      ground: mix(s.ground, L.day.ground, 0.4),
      // ground mist
      fogDensity: L.day.fogDensity * 2.1,
      envIntensity: 0.62,
      exposure: 1.08,
      weather: { coverage: cover * 0.8, dark: 0, sea: 0.6 },
    };
  }
  const d = L.day;
  const desert = map.terrain.kind === 'desert';
  const alpine = map.terrain.kind === 'alpine';
  const grey = desert ? 0x9c7a50 : alpine ? 0x8d99a6 : 0x68747f;
  return {
    ...d,
    sunIntensity: d.sunIntensity * (desert ? 0.34 : 0.26),
    sunColor: desert ? 0xffc98a : 0xdfe6ee,
    zenith: desert ? 0x7a5f42 : alpine ? 0x5c6774 : 0x35404b,
    horizon: grey,
    ground: mix(grey, 0x20262c, 0.45),
    sunsetTint: grey,
    fogDensity: d.fogDensity * (desert ? 2.6 : 3.1),
    envIntensity: 1.0,
    exposure: 1.0,
    weather: { coverage: 0.86, dark: 1, rain: desert || alpine ? 0 : 1, snow: alpine ? 1 : 0, dust: desert ? 1 : 0, lightning: !alpine, sea: 2.1 },
  };
}
