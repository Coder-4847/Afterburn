import {
  Color, DirectionalLight, FogExp2, Mesh, MeshStandardMaterial, PCFShadowMap, PlaneGeometry, PMREMGenerator, PerspectiveCamera, Scene, SphereGeometry,
  Vector3, type Texture, type Vector4, type WebGLRenderer, type WebGLRenderTarget,
} from 'three';
import { lightingFor } from '../data/maps/lighting';
import type { MapDef } from '../data/maps/types';
import { yieldToMain } from '../core/math';
import type { TimeOfDay } from '../core/Settings';
import type { Attacker } from '../weapons/types';
import { smokeLight } from '../render/Particles';
import type { QualityPreset } from '../render/quality';
import type { FlightEnv, SurfaceInfo } from '../flight/FlightModel';
import { Airstrip } from './Airstrip';
import { CloudField } from './CloudField';
import { Clouds } from './Clouds';
import { Heightmap } from './Heightmap';
import { makeNoiseTexture } from './NoiseTexture';
import { Sky, fogColorFor, makeSkyUniforms } from './Sky';
import { SiteLayout } from './sites/layout';
import { siteUniforms } from './sites/material';
import { Structures, type ObstacleHit } from './sites/Structures';
import { Terrain } from './Terrain';
import { Vegetation } from './Vegetation';
import { Water } from './Water';
import { Weather } from './Weather';
import { installHaze } from './haze';

const _up = new Vector3(0, 1, 0);
const _c = new Vector3();
const _r = new Vector3();
const _u = new Vector3();
const _fwd = new Vector3();
const _loc = { u: 0, v: 0 };
const _dust = new Color(0x9a6f42);
const _dustC = new Color();

export const TERRAIN_RES = 1281;

export interface Deck {
  x: number;
  z: number;
  /** Direction cosines of the deck's long axis in world x/z. */
  dx: number;
  dz: number;
  halfLength: number;
  halfWidth: number;
  /** Surface height above the world origin. */
  height: number;
  team: 'blue' | 'red';
  /** A sunk carrier has no deck. */
  active: boolean;
}

installHaze();

export class World implements FlightEnv {
  readonly scene = new Scene();
  readonly sun = new DirectionalLight(0xffffff, 3);
  readonly airstrips: Airstrip[] = [];
  private fog = new FogExp2(0xaaccee, 0.00006);
  private envTarget: WebGLRenderTarget | null = null;
  private pmrem: PMREMGenerator;
  private envScene = new Scene();
  private lightingKey: TimeOfDay = 'day';
  private fogBase = 0.00006;
  private fogExposure = 1;
  private clouds: Clouds | null = null;
  private cloudCount = -1;
  readonly weather: Weather;
  readonly vegetation: Vegetation | null = null;
  private coverage = 0.3;
  private flashBase = 1;
  /** False when the HDR post chain is active (fog is then mixed before tone mapping). */
  fogToneMapped = true;
  /** Extra fog density from being inside a cloud. */
  private cloudFog = 0;
  /** Carrier flight decks: flat surfaces above the sea that act as runways. */
  readonly decks: Deck[] = [];
  /** Flat ground that fills the world beyond the terrain on maps with no sea. */
  private ground: Mesh | null = null;

  private constructor(
    readonly map: MapDef,
    readonly heightmap: Heightmap,
    readonly terrain: Terrain,
    readonly water: Water,
    readonly sky: Sky,
    private renderer: WebGLRenderer,
    private quality: QualityPreset,
    private noise: Texture,
    readonly field: CloudField,
    readonly structures: Structures,
  ) {
    this.weather = new Weather(this.scene, map, noise);
    const scene = this.scene;
    scene.fog = this.fog;
    scene.add(terrain.group, water.mesh, sky.mesh, structures.group);
    if (map.groundPlane) {
      water.mesh.visible = false;
      const g = new Mesh(
        new PlaneGeometry(140000, 140000, 1, 1).rotateX(-Math.PI / 2),
        new MeshStandardMaterial({ color: map.groundPlane.color, roughness: 1, metalness: 0 }),
      );
      g.position.y = map.groundPlane.y - 0.35;
      // only outside the terrain: canyon floors and hollows lie lower than this
      const half = heightmap.half - 4;
      (g.material as MeshStandardMaterial).onBeforeCompile = (sh) => {
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vGp;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGp = (modelMatrix * vec4(position, 1.0)).xz;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vGp;').replace('void main() {', `void main() {\nif (max(abs(vGp.x), abs(vGp.y)) < ${half.toFixed(1)}) discard;`);
      };
      g.frustumCulled = false;
      this.ground = g;
      scene.add(g);
    }
    for (const a of map.airstrips) {
      const s = new Airstrip(a, (x, z) => heightmap.sample(x, z), map.seaLevel);
      this.airstrips.push(s);
      scene.add(s.group);
    }
    if (map.flora) {
      this.vegetation = new Vegetation(map, heightmap, quality);
      scene.add(this.vegetation.group);
    }
    this.sun.castShadow = quality.shadows;
    scene.add(this.sun, this.sun.target);
    this.pmrem = new PMREMGenerator(renderer);
    this.buildClouds(quality.clouds);
    const envSky = new Mesh(new SphereGeometry(50, 32, 16), sky.material);
    envSky.frustumCulled = false;
    this.envScene.add(envSky);
  }

  static async create(
    map: MapDef,
    renderer: WebGLRenderer,
    quality: QualityPreset,
    tod: TimeOfDay,
    onProgress: (p: number, label: string) => void,
  ): Promise<World> {
    onProgress(0, 'Generating terrain');
    const hm = await Heightmap.generate(map, TERRAIN_RES, (p) => onProgress(p * 0.7, 'Generating terrain'));
    onProgress(0.72, 'Baking textures');
    await yieldToMain();
    const structures = new Structures(map.size);
    new SiteLayout(map, hm, structures).build();
    structures.finish(quality.shadows);
    await yieldToMain();
    const tex = hm.buildTextures();
    const noise = makeNoiseTexture(256, map.seed);
    const sky = new Sky(makeSkyUniforms());
    const field = new CloudField(map, sky.uniforms);
    const water = new Water(map, tex, noise, sky.uniforms, field);
    const terrain = new Terrain(hm, map, tex, noise, quality, field);
    onProgress(0.9, 'Building scene');
    await yieldToMain();
    const w = new World(map, hm, terrain, water, sky, renderer, quality, noise, field, structures);
    w.setQuality(quality);
    w.setTimeOfDay(tod);
    onProgress(1, 'Ready');
    return w;
  }

  /** Switch between the map's lighting presets and re-bake the sky reflection. */
  setTimeOfDay(tod: TimeOfDay): void {
    this.lightingKey = tod;
    const p = lightingFor(this.map, tod);
    const w = p.weather!;
    const daylight = p.sunIntensity / 3.8;
    this.coverage = w.coverage;
    this.field.setWeather(w, daylight);
    this.field.uniforms.uFogD.value = p.fogDensity;
    this.weather.set(w, Math.min(1, daylight * 1.1 + 0.12));
    this.water.setSea(w.sea);
    this.cloudCount = -1;
    this.buildClouds(this.quality.clouds);
    siteUniforms.uNight.value = { day: 0, dawn: 0.7, sunset: 0.85, storm: 0.55 }[tod];
    this.sky.apply(p);
    // smoke, dust and spray take the light of the day: warm at dusk, dull under a storm
    const sc = _dustC.set(p.sunColor);
    const k = Math.min(1, p.sunIntensity / 3.8);
    smokeLight.uSunC.value.set(sc.r, sc.g, sc.b).multiplyScalar(0.78 * k);
    sc.set(p.horizon);
    smokeLight.uShade.value.set(sc.r, sc.g, sc.b).multiplyScalar(0.62);
    smokeLight.uSunD.value.copy(this.sky.sunDir);
    this.sun.color.set(p.sunColor);
    this.sun.intensity = p.sunIntensity;
    this.scene.environmentIntensity = this.flashBase = p.envIntensity;
    this.renderer.toneMappingExposure = p.exposure;
    this.fogBase = p.fogDensity;
    this.fogExposure = p.exposure;
    this.fog.density = p.fogDensity * this.quality.fogScale;

    this.sky.setDisc(false);
    this.envTarget?.dispose();
    this.envTarget = this.pmrem.fromScene(this.envScene, 0.02, 0.1, 200);
    this.sky.setDisc(true);
    this.scene.environment = this.envTarget.texture;
  }

  private buildClouds(count: number): void {
    const volume = this.quality.cloudSteps > 0 && this.quality.post;
    this.scene.userData.cloudField = volume ? this.field : null;
    if (volume) count = 0;
    if (count === this.cloudCount) return;
    this.cloudCount = count;
    if (this.clouds) {
      this.scene.remove(this.clouds.mesh);
      this.clouds.dispose();
    }
    this.clouds = new Clouds(this.map, this.sky.uniforms, Math.round(count * (0.6 + this.coverage)), this.coverage);
    this.scene.add(this.clouds.mesh);
  }

  /** 0..1 how deep inside cloud the camera is. */
  get cloudInside(): number {
    return this.scene.userData.cloudField ? this.field.inside : this.clouds?.inside ?? 0;
  }

  setQuality(q: QualityPreset): void {
    const shadowsChanged = q.shadows !== this.quality.shadows;
    this.quality = q;
    this.buildClouds(q.clouds);
    this.terrain.setQuality(q);
    this.vegetation?.setQuality(q);
    this.structures.setQuality(q.shadows, q.siteRange);
    this.water.setDetail(q.waterDetail);
    this.fog.density = this.fogBase * q.fogScale + this.cloudFog;

    const r = this.renderer;
    r.shadowMap.enabled = q.shadows;
    r.shadowMap.type = PCFShadowMap;
    this.sun.castShadow = q.shadows;
    const sh = this.sun.shadow;
    if (sh.mapSize.x !== q.shadowMapSize) {
      sh.mapSize.set(q.shadowMapSize, q.shadowMapSize);
      sh.map?.dispose();
      sh.map = null;
    }
    const e = q.shadowExtent;
    sh.camera.left = -e;
    sh.camera.right = e;
    sh.camera.top = e;
    sh.camera.bottom = -e;
    sh.camera.near = 50;
    sh.camera.far = 3600;
    sh.camera.updateProjectionMatrix();
    sh.bias = -0.0003;
    sh.normalBias = 1.2;
    if (shadowsChanged) this.scene.traverse((o) => {
      const m = (o as Mesh).material;
      if (m) (Array.isArray(m) ? m : [m]).forEach((mm) => (mm.needsUpdate = true));
    });
  }

  get lighting(): TimeOfDay { return this.lightingKey; }

  /** Collision surface: terrain or sea level, whichever is higher, plus runway flags. */
  surfaceAt(x: number, z: number, out: SurfaceInfo): SurfaceInfo {
    const h = this.heightmap.sample(x, z);
    out.height = h > this.map.seaLevel ? h : this.map.seaLevel;
    out.onRunway = false;
    out.onApron = false;
    out.onDeck = false;
    out.deckTeam = undefined;
    for (let i = 0; i < this.airstrips.length; i++) {
      const a = this.airstrips[i];
      a.local(x, z, _loc);
      if (a.isOnRunway(_loc.u, _loc.v)) { out.onRunway = true; out.onApron = true; break; }
      if (a.isOnApron(_loc.u, _loc.v)) out.onApron = true;
    }
    for (let i = 0; i < this.decks.length; i++) {
      const d = this.decks[i];
      if (!d.active) continue;
      const ox = x - d.x;
      const oz = z - d.z;
      const u = ox * d.dx + oz * d.dz;
      const v = -ox * d.dz + oz * d.dx;
      if (Math.abs(u) <= d.halfLength && Math.abs(v) <= d.halfWidth) {
        out.height = d.height;
        out.onRunway = true;
        out.onApron = true;
        out.onDeck = true;
        out.deckTeam = d.team;
        break;
      }
    }
    return out;
  }

  get seaLevel(): number { return this.map.seaLevel; }

  obstacle(a: Vector3, b: Vector3, out: ObstacleHit): boolean {
    return this.structures.segment(a, b, out);
  }

  ceiling(x: number, z: number): number {
    return this.structures.ceiling(x, z);
  }

  strike(index: number, damage: number, point: Vector3, who: Attacker | null, weapon: string): void {
    this.structures.strike(index, damage, point, who, weapon);
  }

  blastSites(point: Vector3, radius: number, warhead: number, who: Attacker | null, weapon: string): void {
    this.structures.blast(point, radius, warhead, who, weapon);
  }

  /** Nearest airstrip to a point (any team), for HUD hints and spawning. */
  nearestAirstrip(x: number, z: number): Airstrip {
    let best = this.airstrips[0];
    let bd = Infinity;
    for (const a of this.airstrips) {
      const d = Math.hypot(a.def.x - x, a.def.z - z);
      if (d < bd) { bd = d; best = a; }
    }
    return best;
  }

  update(dt: number, camera: PerspectiveCamera, focus: Vector3): void {
    const cp = camera.position;
    this.sky.mesh.position.copy(cp);
    this.water.update(dt, cp.x, cp.z);
    if (this.ground) {
      this.ground.position.x = Math.round(cp.x / 200) * 200;
      this.ground.position.z = Math.round(cp.z / 200) * 200;
    }
    this.terrain.update(cp);
    this.vegetation?.update(camera);
    siteUniforms.uSiteCam.value = cp;

    // fog follows the sky in the direction we're looking
    camera.getWorldDirection(_fwd);
    _fwd.y = 0;
    if (_fwd.lengthSq() > 1e-6) _fwd.normalize();
    fogColorFor(this.sky.uniforms, _fwd, this.fogExposure, this.fog.color, this.fogToneMapped);
    this.clouds?.update(dt, cp);
    this.field.update(dt, cp);
    this.weather.update(dt, cp, (this.field.uniforms.uLayer.value as { x: number }).x);
    const fl = this.weather.flash;
    this.scene.environmentIntensity = this.flashBase * (1 + fl * 1.6);
    const fa = this.weather.flashAt;
    (this.field.uniforms.uFlash.value as Vector4).set(fa.x, fa.y, fa.z, fl * 9);
    // inside a dust wall the air itself turns brown
    if (this.weather.murk > 0.01) this.fog.color.lerp(_dust, Math.min(1, this.weather.murk * 1.3));
    (this.field.uniforms.uFogCol.value as Vector3).set(this.fog.color.r, this.fog.color.g, this.fog.color.b);
    // the volume clouds already hide what is behind them; the billboards need help from the fog
    const cloudK = this.scene.userData.cloudField ? 0.0016 : 0.0042;
    this.cloudFog += (this.cloudInside * cloudK + this.weather.murk * 0.0034 - this.cloudFog) * Math.min(1, dt * 4);
    this.fog.density = this.fogBase * this.quality.fogScale + this.cloudFog;

    if (this.quality.shadows) this.updateShadow(focus);
  }

  /** Keep the shadow box around the player, snapped to shadow-map texels so shadows don't shimmer. */
  private updateShadow(focus: Vector3): void {
    const L = this.sky.sunDir;
    _r.crossVectors(_up, L);
    if (_r.lengthSq() < 1e-6) _r.set(1, 0, 0);
    _r.normalize();
    _u.crossVectors(L, _r).normalize();
    const texel = (2 * this.quality.shadowExtent) / this.quality.shadowMapSize;
    _c.copy(focus);
    const cx = _c.dot(_r);
    const cy = _c.dot(_u);
    _c.addScaledVector(_r, Math.round(cx / texel) * texel - cx);
    _c.addScaledVector(_u, Math.round(cy / texel) * texel - cy);
    this.sun.target.position.copy(_c);
    this.sun.position.copy(_c).addScaledVector(L, 1800);
    this.sun.target.updateMatrixWorld();
  }

  /** Free everything on the GPU (used when switching maps). */
  dispose(): void {
    this.weather.clear();
    this.vegetation?.dispose();
    this.structures.dispose();
    this.field.dispose();
    this.terrain.dispose();
    this.envScene.traverse((o) => (o as Mesh).geometry?.dispose());
    this.scene.traverse((o) => {
      const m = o as Mesh;
      m.geometry?.dispose();
      const mats = m.material ? (Array.isArray(m.material) ? m.material : [m.material]) : [];
      for (const mat of mats) {
        for (const v of Object.values(mat)) if (v && (v as { isTexture?: boolean }).isTexture) (v as Texture).dispose();
        const u = (mat as { uniforms?: Record<string, { value: unknown }> }).uniforms;
        if (u) for (const k of Object.keys(u)) if ((u[k].value as { isTexture?: boolean } | null)?.isTexture) (u[k].value as Texture).dispose();
        mat.dispose();
      }
    });
    this.sun.shadow.map?.dispose();
    this.envTarget?.dispose();
    this.pmrem.dispose();
  }
}
