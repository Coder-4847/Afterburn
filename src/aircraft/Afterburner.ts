import { AdditiveBlending, CanvasTexture, Color, CylinderGeometry, Group, Mesh, ShaderMaterial, Sprite, SpriteMaterial } from 'three';

let glowTex: CanvasTexture | null = null;
function glowTexture(): CanvasTexture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.65)');
  grad.addColorStop(0.5, 'rgba(255,255,255,0.14)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  glowTex = new CanvasTexture(c);
  return glowTex;
}

let tube: CylinderGeometry | null = null;
/** Unit tube along +Z, base at the origin; the shader shapes it. */
function tubeGeometry(): CylinderGeometry {
  if (tube) return tube;
  tube = new CylinderGeometry(1, 1, 1, 24, 24, true);
  tube.translate(0, 0.5, 0);
  tube.rotateX(Math.PI / 2);
  return tube;
}

const VERT = /* glsl */ `
uniform float uT, uAb, uShell;
varying float vZ; varying float vFace; varying float vA;
void main() {
  // rounding can leave z a hair outside 0..1, and pow() of a negative number is garbage on real GPUs
  float z = clamp(position.z, 0., 1.);
  vZ = z; vA = atan(position.y, position.x);
  // the jet necks in behind the nozzle, bulges at each shock cell and tapers to nothing
  float cell = .06 * uAb * cos(z * 26. - 1.) * exp(-z * 2.6);
  float w = mix(1., .22, pow(z, .8)) + cell + .05 * z * sin(z * 19. - uT * 34.);
  w *= mix(.62, 1., uShell);
  vec3 p = vec3(position.xy * w, z);
  vec4 mv = modelViewMatrix * vec4(p, 1.);
  vec3 n = normalize(normalMatrix * vec3(position.xy, .2) + 1e-6);
  vFace = abs(dot(n, normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`;

const FRAG = /* glsl */ `
uniform float uT, uAb, uShell, uPow;
varying float vZ; varying float vFace; varying float vA;
void main() {
  // seen edge-on the gas is thin, through the middle it is thick: that alone makes a surface read as a volume
  float z = clamp(vZ, 0., 1.);
  float body = pow(clamp(vFace, 0., 1.), mix(1.4, 2.2, uShell));
  float fade = pow(1. - z, 1.7) * smoothstep(0., .02, vZ);
  float flick = .88 + .12 * sin(vZ * 40. - uT * 90. + vA * 2.) ;
  float cells = pow(max(0., .5 + .5 * cos(z * 26. - 1.)), 5.) * exp(-vZ * 3.2);
  vec3 core = mix(vec3(.55, .75, 1.6), vec3(1.9, 1.5, 1.35), uAb);
  vec3 edge = mix(vec3(.12, .18, .5), vec3(1.7, .52, .16), uAb);
  vec3 tail = vec3(.95, .2, .06) * uAb + vec3(.05, .08, .22) * (1. - uAb);
  vec3 c = mix(mix(core, edge, uShell), tail, smoothstep(.05, .75, vZ));
  float a = body * fade * flick * mix(.16 * uPow, .85, uAb);
  c += vec3(2.6, 2.1, 1.9) * cells * (1. - uShell) * uAb;
  gl_FragColor = vec4(c * a * 1.25, a);
}`;

function plume(shell: number): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uT: { value: 0 }, uAb: { value: 0 }, uPow: { value: 0 }, uShell: { value: shell } },
    vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: AdditiveBlending, side: 2, toneMapped: false,
  });
}

/**
 * Engine exhaust for one nozzle: a faint blue jet at military power, and with the afterburner lit an orange plume around a bright core
 * with standing shock cells. Colours are HDR so the bloom pass makes them glow. Origin is the nozzle exit, +Z is aft.
 */
export class Afterburner {
  readonly group = new Group();
  private shells: Mesh[] = [];
  private glow: Sprite;
  private t = Math.random() * 50;

  constructor(private radius: number) {
    for (const s of [0, 1]) {
      const m = new Mesh(tubeGeometry(), plume(s));
      m.frustumCulled = false;
      m.visible = false;
      m.renderOrder = 12 + s;
      this.shells.push(m);
      this.group.add(m);
    }
    const sm = new SpriteMaterial({ map: glowTexture(), color: new Color(1.7, 0.8, 0.36), blending: AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, transparent: true });
    this.glow = new Sprite(sm);
    this.glow.visible = false;
    this.group.add(this.glow);
  }

  /** power 0..1 (military throttle), ab 0..1 (afterburner). */
  update(dt: number, power: number, ab: number): void {
    this.t += dt;
    const flick = 1 + Math.sin(this.t * 63) * 0.03 + Math.sin(this.t * 37.7) * 0.03;
    const r = this.radius;
    const on = power > 0.45 || ab > 0.02;
    const len = (1.6 * Math.max(0, power - 0.3) + r * 15 * ab) * flick;
    for (const m of this.shells) {
      m.visible = on;
      m.scale.set(r * 0.88, r * 0.88, Math.max(0.05, len));
      const u = (m.material as ShaderMaterial).uniforms;
      u.uT.value = this.t;
      u.uAb.value = ab;
      u.uPow.value = power;
    }
    this.glow.visible = ab > 0.02;
    const g = r * 4.2 * ab * flick;
    this.glow.scale.set(g, g, 1);
    this.glow.position.z = 0.4;
    (this.glow.material as SpriteMaterial).opacity = 0.4 * ab;
  }

  dispose(): void {
    for (const m of this.shells) (m.material as ShaderMaterial).dispose();
    this.glow.material.dispose();
  }
}
