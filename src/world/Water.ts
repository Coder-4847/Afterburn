import { Color, Mesh, PlaneGeometry, ShaderMaterial, UniformsLib, UniformsUtils, type Texture } from 'three';
import type { MapDef } from '../data/maps/types';
import type { CloudField } from './CloudField';
import type { TerrainTextures } from './Heightmap';
import { SKY_GLSL, type SkyUniforms } from './Sky';

/**
 * Water: one big plane that follows the camera (waves are derived from world position, so it never "swims").
 * No real reflection pass -- the sky is evaluated analytically along the reflection vector, which is
 * what you actually see from a jet. Colour and opacity come from the depth under the surface (read from the
 * terrain height texture), so shallows are clear turquoise and reefs get foam.
 */
export class Water {
  readonly mesh: Mesh;
  readonly material: ShaderMaterial;
  private time = { value: 0 };
  private detail = { value: 1 };
  private snap = 200;
  private sea = { value: 1 };
  private baseWave: number;

  constructor(map: MapDef, tex: TerrainTextures, noise: Texture, sky: SkyUniforms, clouds: CloudField, size = 140000) {
    const w = map.water;
    this.baseWave = w.waveStrength;
    this.sea.value = w.waveStrength;
    this.material = new ShaderMaterial({
      transparent: true,
      depthWrite: false,
      fog: true,
      uniforms: UniformsUtils.merge([
        UniformsLib.fog,
        {
          uTime: this.time,
          uDetail: this.detail,
          uNoise: { value: noise },
          uHeightTex: { value: tex.height },
          uMapSize: { value: map.size },
          uTexScale: { value: tex.uvScale },
          uTexOffset: { value: tex.uvOffset },
          uSea: { value: map.seaLevel },
          uShallow: { value: new Color(w.shallow) },
          uDeep: { value: new Color(w.deep) },
          uClarity: { value: w.clarity },
          uWave: { value: w.waveStrength },
          uCloudSh: { value: null }, uCloudOff: { value: null }, uCloudK: { value: clouds.shadow.scale }, uCloudS: { value: 0 },
        },
      ]),
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        #include <fog_pars_vertex>
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorld = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        varying vec3 vWorld;
        uniform float uTime, uDetail, uMapSize, uTexScale, uTexOffset, uSea, uClarity, uWave;
        uniform sampler2D uNoise, uHeightTex, uCloudSh;
        uniform float uCloudK, uCloudS; uniform vec2 uCloudOff;
        uniform vec3 uShallow, uDeep;
        ${SKY_GLSL}
        #include <fog_pars_fragment>

        vec3 waveNormal(vec2 p, float dist) {
          vec2 t = vec2(uTime);
          vec4 s = texture2D(uNoise, p * 0.00071 + t * vec2(0.0030, 0.0021));
          vec4 a = texture2D(uNoise, p * 0.0031 + t * vec2(0.010, 0.006));
          vec4 b = texture2D(uNoise, p * 0.0097 + t * vec2(-0.017, 0.011));
          vec4 c = texture2D(uNoise, p * 0.031 + t * vec2(0.028, -0.034));
          vec4 d = texture2D(uNoise, p * 0.09 + t * vec2(-0.05, -0.03));
          // fine octaves fade out with distance: they alias into sparkle otherwise
          float fc = 1.0 / (1.0 + dist * 0.0007);
          float fd = 1.0 / (1.0 + dist * 0.0030);
          vec2 g = (s.gb - 0.5) * 0.8 + (a.gb - 0.5) * 1.2 + (b.gb - 0.5) * 0.9 * (0.5 + 0.5 * fc) + (c.gb - 0.5) * 0.55 * uDetail * fc + (d.gb - 0.5) * 0.30 * uDetail * fd;
          float fade = 1.0 / (1.0 + dist * 0.00022);
          return normalize(vec3(-g.x * uWave * 1.6 * fade, 1.0, -g.y * uWave * 1.6 * fade));
        }

        void main() {
          vec3 toCam = cameraPosition - vWorld;
          float dist = length(toCam);
          vec3 V = toCam / dist;
          vec3 n = waveNormal(vWorld.xz, dist);

          vec2 tuv = (vWorld.xz + uMapSize * 0.5) / uMapSize * uTexScale + uTexOffset;
          bool inside = tuv.x > 0.0 && tuv.x < 1.0 && tuv.y > 0.0 && tuv.y < 1.0;
          float depth = inside ? max(uSea - texture2D(uHeightTex, tuv).r, 0.0) : 200.0;

          float absorb = 1.0 - exp(-depth / uClarity);
          vec3 body = mix(uShallow, uDeep, pow(absorb, 0.75));
          // under a grey sky the sea loses its colour
          body = mix(vec3(dot(body, vec3(0.3, 0.55, 0.15))), body, clamp((uHorizon.b - uHorizon.r) * 1.4 + dot(uHorizon, vec3(0.8)) , 0.35, 1.0));
          // sky light on the water body (stays bright in daylight, darker at dusk)
          float light = (0.35 + 0.65 * clamp(uSunDir.y * 1.6, 0.0, 1.0)) * mix(0.16, 1.0, clamp(dot(uHorizon, vec3(0.3, 0.5, 0.2)) * 2.4 - 0.28, 0.0, 1.0));
          body *= light;

          // the sea bed breaks up into patches of sand, weed and coral, and swells light up where the sun shines through their backs
          float bedN = texture2D(uNoise, vWorld.xz * 0.004).r * 0.6 + texture2D(uNoise, vWorld.xz * 0.021).a * 0.4;
          body *= mix(1.0, 0.72 + 0.5 * bedN, exp(-depth / (uClarity * 0.9)));
          float back = pow(max(dot(-V, normalize(vec3(uSunDir.x, 0.0, uSunDir.z))), 0.0), 3.0) * clamp((1.0 - n.y) * 14.0, 0.0, 1.0);
          body += uShallow * back * 0.22 * light;
          float cs = texture2D(uCloudSh, (vWorld.xz + uCloudOff) * uCloudK).r * uCloudS;
          body *= 1.0 - cs * 0.8;

          // facets that turn away hide behind ones that do not: ease into grazing instead of cutting to a full mirror
          float nd = dot(n, V);
          float ndv = min(1.0, 0.5 * (nd + sqrt(nd * nd + 0.055)));
          float F = 0.02 + 0.98 * pow(1.0 - ndv, 5.0);
          vec3 R = reflect(-V, n);
          R.y = abs(R.y);
          vec3 refl = skyColor(normalize(R), 0.0);

          vec3 H = normalize(V + uSunDir);
          float ndh = max(dot(n, H), 0.0);
          float spec = pow(ndh, 220.0) * 2.0 + pow(ndh, 36.0) * 0.2;
          // glints shimmer when seen from far away: widen and dim them with distance
          spec *= (1.0 - cs) / (1.0 + dist * 0.0007);
          vec3 col = body * (1.0 - F) + refl * F + uSunColor * spec;

          // shoreline and reef foam
          float fn = texture2D(uNoise, vWorld.xz * 0.045 + vec2(uTime * 0.02, -uTime * 0.015)).a;
          float fn2 = texture2D(uNoise, vWorld.xz * 0.13 - vec2(uTime * 0.03, 0.0)).a;
          float shore = 1.0 - smoothstep(0.15, 4.5, depth);
          float surge = 0.5 + 0.5 * sin(depth * 1.3 - uTime * 1.1 + fn * 6.0);
          float foam = shore * smoothstep(0.42, 0.78, fn * 0.6 + fn2 * 0.4 + surge * 0.35);
          foam *= 1.0 - smoothstep(6000.0, 20000.0, dist);
          col = mix(col, vec3(0.95, 0.98, 1.0) * (0.45 + 0.55 * light), foam * 0.85);

          // whitecaps on a rough sea: streaks where two swell trains pile up
          float cap = texture2D(uNoise, vWorld.xz * vec2(0.011, 0.024) + vec2(uTime * 0.018, uTime * 0.007)).r * 0.55 + texture2D(uNoise, vWorld.xz * 0.071 + vec2(-uTime * 0.02, uTime * 0.03)).a * 0.45;
          float rough = clamp(uWave - 0.55, 0.0, 1.6);
          float caps = smoothstep(0.74 - 0.09 * rough, 0.9 - 0.07 * rough, cap) * clamp(rough * 1.3, 0.0, 1.0) * smoothstep(4.0, 30.0, depth) / (1.0 + dist * 0.00016);
          caps *= 0.55 + 0.45 * fn2;
          col = mix(col, vec3(0.86, 0.92, 0.96) * (0.4 + 0.6 * light), caps * 0.75);
          foam = max(foam, caps * 0.6);

          float alpha = clamp(mix(0.28, 1.0, pow(absorb, 0.7)) + F * 0.7, 0.0, 1.0);
          alpha = max(alpha, foam * 0.92);
          gl_FragColor = vec4(col, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    // the sky uniforms are shared by reference so a time-of-day change updates the water too
    // UniformsUtils.merge clones its inputs, so re-point the live uniforms at the shared objects
    this.material.uniforms.uTime = this.time;
    this.material.uniforms.uDetail = this.detail;
    this.material.uniforms.uWave = this.sea;
    this.material.uniforms.uCloudSh = { value: clouds.shadow.tex };
    this.material.uniforms.uCloudOff = { value: clouds.shadow.off };
    this.material.uniforms.uCloudS = clouds.shadow.strength;
    for (const k of Object.keys(sky)) this.material.uniforms[k] = sky[k];

    const geo = new PlaneGeometry(size, size, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new Mesh(geo, this.material);
    this.mesh.position.y = map.seaLevel;
    this.mesh.renderOrder = 10;
    this.mesh.frustumCulled = false;
  }

  /** Weather: 1 = the map's normal sea. */
  setSea(k: number): void {
    this.sea.value = this.baseWave * k;
  }

  setDetail(v: number): void {
    this.detail.value = v;
  }

  update(dt: number, camX: number, camZ: number): void {
    this.time.value += dt;
    this.mesh.position.x = Math.round(camX / this.snap) * this.snap;
    this.mesh.position.z = Math.round(camZ / this.snap) * this.snap;
  }
}
