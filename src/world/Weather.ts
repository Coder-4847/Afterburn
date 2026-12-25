import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, InstancedBufferAttribute, InstancedBufferGeometry, LineSegments, Mesh, NormalBlending, ShaderMaterial,
  UniformsLib, UniformsUtils, Vector3, Vector4, type Scene, type Texture,
} from 'three';
import type { MapDef, WeatherDef } from '../data/maps/types';
import { clamp, mulberry32, smoothstep } from '../core/math';

const DROPS = 2600;

/** Rain, snow or blown grit: streaks in a box that travels with the camera, stretched along the way they rush past. */
class Streaks {
  readonly lines: LineSegments;
  private mat: ShaderMaterial;
  private last = new Vector3();
  private off = new Vector3();
  private rel = new Vector3();
  private has = false;

  constructor(private fall: Vector3, box: number, color: number, alpha: number, private stretch: number, n = DROPS) {
    const rnd = mulberry32(31);
    const pos = new Float32Array(n * 6);
    const end = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < 3; k++) pos[i * 6 + k] = pos[i * 6 + 3 + k] = rnd() * box;
      end[i * 2 + 1] = 1;
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(pos, 3));
    g.setAttribute('aEnd', new BufferAttribute(end, 1));
    this.mat = new ShaderMaterial({
      transparent: true, depthWrite: false, blending: NormalBlending,
      uniforms: { uOff: { value: this.off }, uRel: { value: this.rel }, uBox: { value: box }, uCol: { value: new Color(color) }, uA: { value: alpha } },
      vertexShader: /* glsl */ `attribute float aEnd; uniform vec3 uOff, uRel; uniform float uBox; varying float vA;
        void main() {
          vec3 p = mod(position + uOff, uBox) - uBox * .5;
          vA = (1. - smoothstep(uBox * .3, uBox * .5, length(p))) * smoothstep(1.5, 5., length(p)) * (1. - aEnd * .8);
          p += uRel * aEnd;
          gl_Position = projectionMatrix * viewMatrix * vec4(p + cameraPosition, 1.);
        }`,
      fragmentShader: /* glsl */ `uniform vec3 uCol; uniform float uA; varying float vA; void main() { gl_FragColor = vec4(uCol, vA * uA);
        #include <colorspace_fragment>
        }`,
    });
    this.lines = new LineSegments(g, this.mat);
    this.lines.frustumCulled = false;
    this.lines.renderOrder = 30;
  }

  update(dt: number, cam: Vector3): void {
    if (dt <= 0) return;
    if (!this.has) this.last.copy(cam);
    this.has = true;
    // the box wraps, so particles hold still in the world while the camera moves through them
    this.rel.copy(cam).sub(this.last);
    if (this.rel.length() > 60) this.rel.set(0, 0, 0);
    this.last.copy(cam);
    this.off.sub(this.rel).addScaledVector(this.fall, dt);
    this.rel.multiplyScalar(-1 / dt).add(this.fall).multiplyScalar(-this.stretch);
    const l = this.rel.length();
    if (l > 7) this.rel.multiplyScalar(7 / l);
  }

  dispose(): void {
    this.lines.geometry.dispose();
    this.mat.dispose();
  }
}

/** A wall of dust kilometres long that rolls across the map. Inside it you see a few hundred metres. */
class DustWall {
  readonly mesh: Mesh;
  readonly pos = new Vector3();
  private dir = new Vector3();
  private off: InstancedBufferAttribute;
  private seeds: { u: number; v: number; h: number; s: number; w: number }[] = [];
  private geo: InstancedBufferGeometry;
  private t = 0;

  constructor(private half: number, private floor: number, seed: number, noise: Texture, light: { value: number }) {
    const rnd = mulberry32(seed);
    const a = rnd() * Math.PI * 2;
    this.dir.set(Math.cos(a), 0, Math.sin(a));
    this.pos.copy(this.dir).multiplyScalar(-half * (0.2 + rnd() * 0.6));
    this.pos.x += (rnd() - 0.5) * half;
    const n = 150;
    for (let i = 0; i < n; i++) {
      const h = Math.pow(rnd(), 1.5);
      this.seeds.push({ u: (rnd() * 2 - 1) * 3400, v: (rnd() * 2 - 1) * 700 - h * 240, h: h * 760, s: 520 + rnd() * 520, w: rnd() });
    }
    const g = (this.geo = new InstancedBufferGeometry());
    g.setAttribute('position', new BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.off = new InstancedBufferAttribute(new Float32Array(n * 4), 4);
    g.setAttribute('aOff', this.off);
    g.setAttribute('aW', new InstancedBufferAttribute(Float32Array.from(this.seeds, (s) => s.w), 1));
    g.instanceCount = n;
    const m = new ShaderMaterial({
      transparent: true, depthWrite: false, fog: true,
      uniforms: UniformsUtils.merge([UniformsLib.fog, { uT: { value: 0 }, uNoise: { value: null }, uL: { value: 1 } }]),
      vertexShader: /* glsl */ `attribute vec4 aOff; attribute float aW; varying vec2 vP; varying float vF, vW, vH;
        #include <fog_pars_vertex>
        void main() {
          vec4 mvPosition = viewMatrix * vec4(aOff.xyz, 1.);
          mvPosition.xy += position.xy * aOff.w;
          float d = -mvPosition.z;
          vF = smoothstep(aOff.w * .15, aOff.w * .9, d);
          vP = position.xy * 2.; vW = aW; vH = position.y + .5;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `uniform sampler2D uNoise; uniform float uT, uL; varying vec2 vP; varying float vF, vW, vH;
        #include <fog_pars_fragment>
        void main() {
          float n = texture2D(uNoise, vP * .16 + vec2(vW * 7., vW * 3. - uT * .012)).r * .6 + texture2D(uNoise, vP * .45 + vec2(vW * 3. + uT * .02, 0.)).r * .4;
          float a = smoothstep(1., .25, length(vP) + (n - .5) * .9) * vF * .5;
          if (a < .004) discard;
          vec3 c = mix(vec3(.30, .19, .1), vec3(.78, .56, .33), clamp(n * .7 + vH * .45, 0., 1.)) * uL;
          gl_FragColor = vec4(c, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    m.uniforms.uNoise.value = noise;
    m.uniforms.uL = light;
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
  }

  update(dt: number): void {
    this.t += dt;
    (this.mesh.material as ShaderMaterial).uniforms.uT.value = this.t;
    this.pos.addScaledVector(this.dir, 16 * dt);
    if (this.pos.dot(this.dir) > this.half * 1.05) this.pos.addScaledVector(this.dir, -this.half * 2.1);
    const o = this.off.array as Float32Array;
    this.seeds.forEach((s, i) => {
      // the front edge churns forward and up, then falls back into the wall
      const c = this.t * 0.05 + s.w * 6.28;
      const v = s.v + Math.sin(c) * 150;
      const x = this.pos.x + this.dir.x * v - this.dir.z * s.u;
      const z = this.pos.z + this.dir.z * v + this.dir.x * s.u;
      o[i * 4] = x;
      o[i * 4 + 1] = this.floor + 90 + s.h + Math.cos(c) * 60;
      o[i * 4 + 2] = z;
      o[i * 4 + 3] = s.s;
    });
    this.off.needsUpdate = true;
  }

  /** 0..1: how deep in the dust a point is. */
  at(p: Vector3): number {
    const dx = p.x - this.pos.x;
    const dz = p.z - this.pos.z;
    const v = dx * this.dir.x + dz * this.dir.z;
    const u = -dx * this.dir.z + dz * this.dir.x;
    return (1 - smoothstep(550, 1000, Math.abs(v))) * (1 - smoothstep(3000, 3600, Math.abs(u))) * (1 - smoothstep(this.floor + 650, this.floor + 1050, p.y));
  }

  dispose(): void {
    this.geo.dispose();
    (this.mesh.material as ShaderMaterial).dispose();
  }
}

/** Everything that moves in the air besides the clouds. */
export class Weather {
  /** Dust or driving rain around the camera, 0..1 (thickens the fog). */
  murk = 0;
  /** 0..1 brightness of a lightning flash right now, and where it is. */
  flash = 0;
  readonly flashAt = new Vector4();
  onThunder: ((at: Vector3) => void) | null = null;
  private streaks: Streaks | null = null;
  private walls: DustWall[] = [];
  private def: WeatherDef = { coverage: 0, dark: 0, sea: 1 };
  private next = 5;
  private seq = 0;
  private bolt: LineSegments | null = null;
  private light = { value: 1 };

  constructor(private scene: Scene, private map: MapDef, private noise: Texture) {}

  set(w: WeatherDef, daylight: number): void {
    this.clear();
    this.def = w;
    this.light.value = daylight;
    if (w.rain) this.streaks = new Streaks(new Vector3(6, -42, 4), 90, 0xb9c8d6, 0.34, 0.024);
    else if (w.snow) this.streaks = new Streaks(new Vector3(7, -4.5, 5), 70, 0xffffff, 0.75, 0.012);
    else if (w.dust) this.streaks = new Streaks(new Vector3(24, -1, 10), 80, 0xd9b484, 0.3, 0.02, 1500);
    if (this.streaks) this.scene.add(this.streaks.lines);
    const walls = (this.map.dustStorms ?? 0) + (w.dust ? 1 : 0);
    for (let i = 0; i < walls; i++) {
      const d = new DustWall(this.map.size / 2, this.map.groundPlane?.y ?? 0, this.map.seed + 60 + i * 17, this.noise, this.light);
      this.walls.push(d);
      this.scene.add(d.mesh);
      d.update(0);
    }
  }

  dustAt(p: Vector3): number {
    let m = 0;
    for (const w of this.walls) m = Math.max(m, w.at(p));
    return m;
  }

  update(dt: number, cam: Vector3, cloudBase: number): void {
    this.streaks?.update(dt, cam);
    // no rain above the clouds
    if (this.streaks) this.streaks.lines.visible = cam.y < cloudBase + 250;
    for (const w of this.walls) w.update(dt);
    this.murk = this.dustAt(cam);
    if (!this.def.lightning) return;
    this.flash = Math.max(0, this.flash - dt * 3.2);
    this.next -= dt;
    if (this.bolt) this.bolt.visible = this.flash > 0.45;
    if (this.next > 0) return;
    if (this.seq > 0) {
      this.seq--;
      this.flash = 0.6 + Math.random() * 0.4;
      this.next = this.seq > 0 ? 0.07 + Math.random() * 0.12 : 6 + Math.random() * 14;
      return;
    }
    this.seq = 2 + Math.floor(Math.random() * 2);
    this.next = 0;
    const a = Math.random() * Math.PI * 2;
    const r = 2500 + Math.random() * 6500;
    const x = cam.x + Math.cos(a) * r;
    const z = cam.z + Math.sin(a) * r;
    this.flashAt.set(x, cloudBase + 300, z, 0);
    this.strike(x, cloudBase + 150, z);
    this.onThunder?.(new Vector3(x, cloudBase * 0.5, z));
  }

  private strike(x: number, y: number, z: number): void {
    const pts: number[] = [];
    const run = (px: number, py: number, pz: number, step: number, wide: number, branch: number): void => {
      while (py > 0) {
        const nx = px + (Math.random() - 0.5) * wide;
        const ny = py - step * (0.6 + Math.random() * 0.8);
        const nz = pz + (Math.random() - 0.5) * wide;
        pts.push(px, py, pz, nx, ny, nz);
        if (branch > 0 && Math.random() < 0.16) run(nx, ny, nz, step * 0.7, wide * 1.5, 0);
        if (branch === 0 && Math.random() < 0.14) return;
        px = nx;
        py = ny;
        pz = nz;
      }
    };
    run(x, y, z, 55, 60, 1);
    if (!this.bolt) {
      this.bolt = new LineSegments(new BufferGeometry(), new ShaderMaterial({
        transparent: true, depthWrite: false, blending: AdditiveBlending,
        vertexShader: 'void main() { gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
        fragmentShader: 'void main() { gl_FragColor = vec4(7., 8., 11., 1.); }',
      }));
      this.bolt.frustumCulled = false;
      this.scene.add(this.bolt);
    }
    this.bolt.geometry.dispose();
    this.bolt.geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array(pts), 3));
  }

  clear(): void {
    if (this.streaks) this.scene.remove(this.streaks.lines);
    this.streaks?.dispose();
    this.streaks = null;
    for (const w of this.walls) {
      this.scene.remove(w.mesh);
      w.dispose();
    }
    this.walls = [];
    this.flash = clamp(0, 0, 1);
    this.murk = 0;
    if (this.bolt) this.bolt.visible = false;
  }
}
