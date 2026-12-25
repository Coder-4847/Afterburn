import { DepthTexture, HalfFloatType, UnsignedIntType, Vector2, WebGLRenderTarget, type PerspectiveCamera, type Scene, type ShaderMaterial, type WebGLRenderer } from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import type { CloudField } from '../world/CloudField';
import { CloudPass } from './CloudPass';
import type { QualityPreset } from './quality';

/** Replace NaN, infinite and negative colours right after a post shader has read them. */
function guard(m: ShaderMaterial, read: string, v: string): void {
  if (!m.fragmentShader.includes(read)) throw new Error('PostFX: shader changed, no place for the guard');
  const ok = ['r', 'g', 'b'].map((c) => `${v}.${c} >= 0.0 && ${v}.${c} < 65000.0`).join(' && ');
  m.fragmentShader = m.fragmentShader.replace(read, `${read}\nif (!(${ok})) ${v} = vec4(max(vec3(0.0), min(${v}.rgb, vec3(1.0))), 1.0);\nif (!(${v}.r + ${v}.g + ${v}.b < 65000.0)) ${v} = vec4(0.0, 0.0, 0.0, 1.0);`);
}

/**
 * Scene -> HDR (half-float, MSAA) target -> bloom -> tone mapping + sRGB output.
 * The scene is rendered in linear HDR, so the sun, afterburners, runway lights and sun glints can exceed 1.0
 * and bloom; ACES tone mapping happens last (in OutputPass, using the renderer's exposure).
 */
export class PostFX {
  private composer: EffectComposer;
  private renderPass: RenderPass;
  private bloom: UnrealBloomPass;
  private target: WebGLRenderTarget;
  private clouds: CloudPass | null = null;

  constructor(renderer: WebGLRenderer, width: number, height: number, pixelRatio: number, q: QualityPreset) {
    this.target = new WebGLRenderTarget(width * pixelRatio, height * pixelRatio, { type: HalfFloatType, samples: q.msaa });
    // the cloud pass needs to know how far away everything is
    if (q.cloudSteps > 0) this.target.depthTexture = new DepthTexture(this.target.width, this.target.height, UnsignedIntType);
    this.composer = new EffectComposer(renderer, this.target);
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
    // placeholder scene/camera: replaced every frame
    this.renderPass = new RenderPass(null as unknown as Scene, null as unknown as PerspectiveCamera);
    // threshold 1.0 on HDR luminance: only genuinely bright things (sun, flames, lights, glints) bloom
    this.bloom = new UnrealBloomPass(new Vector2(width, height), q.bloomStrength, 0.4, 1.0);
    this.composer.addPass(this.renderPass);
    if (q.cloudSteps > 0) {
      this.clouds = new CloudPass(q.cloudDiv);
      this.clouds.steps = q.cloudSteps;
      this.composer.addPass(this.clouds);
    }
    // one invalid pixel (NaN) would be blurred into a screen-filling black box: drop such pixels before they reach the blur
    guard(this.bloom.materialHighPassFilter, 'vec4 texel = texture2D( tDiffuse, vUv );', 'texel');
    this.composer.addPass(this.bloom);
    const out = new OutputPass();
    guard(out.material, 'gl_FragColor = texture2D( tDiffuse, vUv );', 'gl_FragColor');
    this.composer.addPass(out);
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(width, height);
  }

  setBloom(strength: number): void {
    this.bloom.strength = strength;
  }

  render(scene: Scene, camera: PerspectiveCamera, dt: number): void {
    this.renderPass.scene = scene;
    this.renderPass.camera = camera;
    if (this.clouds) {
      const f = (scene.userData.cloudField as CloudField | undefined) ?? null;
      this.clouds.enabled = !!f;
      this.clouds.field = f;
      this.clouds.camera = camera;
    }
    this.composer.render(dt);
  }

  dispose(): void {
    this.clouds?.dispose();
    this.composer.dispose();
    this.target.dispose();
  }
}
