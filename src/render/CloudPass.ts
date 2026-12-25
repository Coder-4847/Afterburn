import {
  HalfFloatType, LinearFilter, Matrix4, Vector2, Vector3, WebGLRenderTarget, type PerspectiveCamera, ShaderMaterial, type WebGLRenderer, GLSL3,
} from 'three';
import { FullScreenQuad, Pass } from 'three/examples/jsm/postprocessing/Pass.js';
import { CLOUD_GLSL, type CloudField } from '../world/CloudField';
import { SKY_GLSL } from '../world/Sky';

const VERT = /* glsl */ `out vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 1., 1.); }`;

/**
 * Real volume clouds: the layer is ray-marched at a fraction of the screen size against the scene's depth, then blended over the picture
 * with a depth-aware upscale. Lit by the sun through the cloud itself, so towers have bright rims, grey bellies and shaded sides.
 */
export class CloudPass extends Pass {
  field: CloudField | null = null;
  camera!: PerspectiveCamera;
  steps = 40;
  private low: WebGLRenderTarget;
  private march: ShaderMaterial;
  private blend: ShaderMaterial;
  private quad = new FullScreenQuad();
  private inv = new Matrix4();
  private bound: CloudField | null = null;

  constructor(private div: number) {
    super();
    this.needsSwap = true;
    this.low = new WebGLRenderTarget(4, 4, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
    this.march = new ShaderMaterial({
      glslVersion: GLSL3, depthTest: false, depthWrite: false,
      uniforms: { tDepth: { value: null }, uInv: { value: this.inv }, uCam: { value: new Vector3() }, uNF: { value: new Vector2() }, uSteps: { value: 40 }, uFwd: { value: new Vector3() } },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        in vec2 vUv; out vec4 outC;
        uniform highp sampler2D tDepth;
        uniform mat4 uInv; uniform vec3 uCam, uFwd; uniform vec2 uNF; uniform float uSteps, uLight, uFogD; uniform vec3 uFogCol; uniform vec4 uFlash;
        ${SKY_GLSL}
        ${CLOUD_GLSL}
        float hg(float c, float g) { float k = 1. + g * g - 2. * g * c; return (1. - g * g) / (k * sqrt(k)); }
        void main() {
          vec4 f = uInv * vec4(vUv * 2. - 1., 1., 1.);
          vec3 rd = normalize(f.xyz / f.w - uCam);
          float z = textureLod(tDepth, vUv, 0.).r;
          float tMax = 32000.;
          if (z < 1.) { float n = z * 2. - 1.; tMax = min(tMax, 2. * uNF.x * uNF.y / (uNF.y + uNF.x - n * (uNF.y - uNF.x)) / max(dot(rd, uFwd), .05)); }
          float a = (uLayer.x - uCam.y) / rd.y, b = (uLayer.y - uCam.y) / rd.y;
          float t0 = min(a, b), t1 = max(a, b);
          bool within = uCam.y > uLayer.x && uCam.y < uLayer.y;
          if (within) t0 = 0.;
          if (abs(rd.y) < 1e-4) { t0 = within ? 0. : 1e9; t1 = 1e9; }
          t0 = max(t0, 0.); t1 = min(t1, tMax);
          outC = vec4(0., 0., 0., 1.);
          if (t1 <= t0) return;
          float mu = dot(rd, uSunDir);
          float phase = mix(hg(mu, .62), hg(mu, -.18), .5);
          phase = mix(phase, 1., .28);
          vec3 sun = uSunColor * uLight * 2.05;
          vec3 skyTop = mix(uHorizon, uZenith, .45), skyLow = mix(uHorizon, uGroundCol, .55);
          float T = 1.; vec3 L = vec3(0.); float tSum = 0., wSum = 0.;
          float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(.06711056, .00583715))));
          // steps lengthen with distance: fine where the eye can see it, coarse near the horizon
          float g = 1. + 1.6 / uSteps;
          float near = within ? 26. : clamp((t1 - t0) / uSteps, 30., 140.);
          float st = max(near, t0 * .012), t = t0 + st * jit;
          for (int i = 0; i < 96; i++) {
            if (float(i) > uSteps * 1.5 || t > t1 || T < .02) break;
            vec3 p = uCam + rd * t;
            float d = cloudD(p, clamp(log2(st / 60.), 0., 4.));
            if (d > .004) {
              float cov, h, od = 0.;
              float s = 55.;
              for (int k = 0; k < 4; k++) { od += cloudBase(p + uSunDir * s, cov, h) * s * .85; s *= 2.05; }
              h = clamp((p.y - uLayer.x) / (uLayer.y - uLayer.x), 0., 1.);
              float beer = max(exp(-od * .0125), .24 * exp(-od * .0028));
              float powder = 1. - .55 * exp(-d * 5.);
              vec3 amb = mix(skyLow * .62, skyTop, ss(0., .75, h)) * mix(1.02, .42, uLayer.w);
              vec3 c = sun * beer * powder * phase + amb;
              c += vec3(.8, .88, 1.) * uFlash.w * exp(-distance(p, uFlash.xyz) * .0011);
              float ext = d * mix(.016, .022, uLayer.w);
              float dT = exp(-ext * st);
              L += T * (1. - dT) * c;
              tSum += t * T * (1. - dT); wSum += T * (1. - dT);
              T *= dT;
              t += st;
            } else t += st * 1.35;
            st *= g; 
            st = max(near, st);
          }
          float A = 1. - T;
          if (A > .001) {
            // air between here and the cloud
            float dist = tSum / max(wSum, 1e-4);
            float fog = 1. - exp(-pow(dist * uFogD * .62, 1.35));
            vec3 hz = mix(uFogCol, uSunsetTint, .35 * pow(max(mu, 0.), 4.));
            L = mix(L, hz * A, clamp(fog, 0., 1.));
          }
          float edge = 1. - ss(24000., 32000., t0);
          outC = vec4(L * edge, mix(1., T, edge));
        }`,
    });
    this.blend = new ShaderMaterial({
      glslVersion: GLSL3, depthTest: false, depthWrite: false,
      uniforms: { tScene: { value: null }, tCloud: { value: this.low.texture }, tDepth: { value: null }, uPx: { value: new Vector2() }, uNF: { value: new Vector2() } },
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        in vec2 vUv; out vec4 outC;
        uniform sampler2D tScene, tCloud; uniform highp sampler2D tDepth; uniform vec2 uPx, uNF;
        float lin(float z) { return 2. * uNF.x * uNF.y / (uNF.y + uNF.x - (z * 2. - 1.) * (uNF.y - uNF.x)); }
        void main() {
          vec4 s = textureLod(tScene, vUv, 0.);
          if (!(s.r + s.g + s.b < 2e5)) s = vec4(0., 0., 0., 1.);
          float z = lin(textureLod(tDepth, vUv, 0.).r);
          vec4 sum = vec4(0.); float w = 0.;
          for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
            vec2 o = vec2(float(i), float(j));
            vec2 q = vUv + o * uPx;
            float zq = lin(textureLod(tDepth, q, 0.).r);
            float k = exp(-dot(o, o) * .55) * (.0005 + exp(-abs(zq - z) / (z * .06 + 4.)));
            sum += textureLod(tCloud, q, 0.) * k; w += k;
          }
          vec4 c = sum / w;
          outC = vec4(s.rgb * c.a + c.rgb, s.a);
        }`,
    });
  }

  override setSize(w: number, h: number): void {
    this.low.setSize(Math.max(8, Math.ceil(w / this.div)), Math.max(8, Math.ceil(h / this.div)));
  }

  override render(renderer: WebGLRenderer, writeBuffer: WebGLRenderTarget, readBuffer: WebGLRenderTarget): void {
    const f = this.field!;
    const m = this.march.uniforms;
    if (this.bound !== f) {
      Object.assign(m, f.uniforms);
      this.march.needsUpdate = true;
      this.bound = f;
    }
    const cam = this.camera;
    this.inv.copy(cam.matrixWorld).multiply(cam.projectionMatrixInverse);
    m.uCam.value.setFromMatrixPosition(cam.matrixWorld);
    cam.getWorldDirection(m.uFwd.value);
    m.uNF.value.set(cam.near, cam.far);
    m.uSteps.value = this.steps;
    m.tDepth.value = readBuffer.depthTexture;
    this.quad.material = this.march;
    renderer.setRenderTarget(this.low);
    this.quad.render(renderer);
    const b = this.blend.uniforms;
    b.tScene.value = readBuffer.texture;
    b.tDepth.value = readBuffer.depthTexture;
    b.uPx.value.set(1 / this.low.width, 1 / this.low.height);
    b.uNF.value.set(cam.near, cam.far);
    this.quad.material = this.blend;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.quad.render(renderer);
  }

  override dispose(): void {
    this.low.dispose();
    this.march.dispose();
    this.blend.dispose();
    this.quad.dispose();
  }
}
