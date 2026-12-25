import { ShaderChunk } from 'three';

/**
 * Air is thicker in the valleys than up high. Three's fog is the same at every height, so its shader pieces are replaced once, at start-up,
 * with a version that adds up the air along the line of sight between two heights. Every material with fog on gets it.
 */
export function installHaze(): void {
  if (ShaderChunk.fog_pars_vertex.includes('vFogV')) return;
  ShaderChunk.fog_pars_vertex = `#ifdef USE_FOG
  varying vec3 vFogV; varying float vFogDy;
#endif`;
  ShaderChunk.fog_vertex = `#ifdef USE_FOG
  vFogV = mvPosition.xyz;
  vFogDy = dot(viewMatrix[1].xyz, mvPosition.xyz);
#endif`;
  ShaderChunk.fog_pars_fragment = `#ifdef USE_FOG
  uniform vec3 fogColor;
  varying vec3 vFogV; varying float vFogDy;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear; uniform float fogFar;
  #endif
#endif`;
  ShaderChunk.fog_fragment = `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float vFogDepth = length(vFogV);
    float fgA = max(cameraPosition.y, 0.0) / 1100.0, fgB = max(cameraPosition.y + vFogDy, 0.0) / 1100.0;
    float fgAir = abs(fgA - fgB) < 0.002 ? exp(-fgA) : (exp(-min(fgA, fgB)) - exp(-max(fgA, fgB))) / abs(fgA - fgB);
    float fgD = fogDensity * (0.42 + 0.98 * fgAir);
    float fogFactor = 1.0 - exp(-pow(fgD * vFogDepth, 1.5));
  #else
    float vFogDepth = length(vFogV);
    float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
  #endif
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
#endif`;
}
