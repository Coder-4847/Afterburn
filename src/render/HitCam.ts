import {
  AmbientLight, BoxGeometry, BufferGeometry, Color, CylinderGeometry, DirectionalLight, DoubleSide, Float32BufferAttribute, Group, LineBasicMaterial, LineSegments,
  Mesh, MeshBasicMaterial, MeshLambertMaterial, PerspectiveCamera, Scene, SphereGeometry, Vector3, type Material, type WebGLRenderer,
} from 'three';
import { clamp, damp } from '../core/math';
import { simpleParts } from '../aircraft/SimpleJet';
import { PART_LABEL, type PartId } from '../damage/parts';
import type { Module } from '../damage/DamageModel';
import type { Fighter } from '../weapons/Fighter';

const OK = new Color(0x9fb4c4);
const HURT = new Color(0xffb02e);
const BAD = new Color(0xff3b28);
const _p = new Vector3();
const _d = new Vector3();
const _c = new Color();

const HOLD = 2.8;
const MAX_SHOTS = 10;

/**
 * The hit camera: a small x-ray of the aircraft you just hit, seen from beside your line of fire, with the path of every shell
 * through it and whatever it broke lit up. Drawn after the main view into a corner of the same canvas.
 */
export class HitCam {
  private scene = new Scene();
  private camera = new PerspectiveCamera(28, 1.5, 0.5, 400);
  private model = new Group();
  private skins = new Map<PartId, MeshLambertMaterial>();
  private organs: { m: Module; mat: MeshBasicMaterial; flash: number }[] = [];
  private shots: { line: LineSegments; ball: Mesh; age: number }[] = [];
  private victim: Fighter | null = null;
  private age = 99;
  private el: HTMLElement;
  private title: HTMLElement;
  private sub: HTMLElement;
  private notes: { text: string; age: number }[] = [];
  private view = new Vector3(0, 0.4, 1);
  private ballGeo = new SphereGeometry(0.22, 8, 6);
  enabled = true;

  constructor(parent: HTMLElement) {
    this.scene.background = new Color(0x0b1218);
    this.scene.add(new AmbientLight(0xffffff, 1.5));
    const l = new DirectionalLight(0xffffff, 2.2);
    l.position.set(0.4, 1, 0.6);
    this.scene.add(l, this.model);
    this.el = document.createElement('div');
    this.el.className = 'hitcam';
    this.title = document.createElement('div');
    this.title.className = 'hitcam-title';
    this.sub = document.createElement('div');
    this.sub.className = 'hitcam-sub';
    this.el.append(this.title, this.sub);
    parent.appendChild(this.el);
  }

  get showing(): boolean {
    return this.enabled && this.age < HOLD && !!this.victim;
  }

  private build(f: Fighter): void {
    this.clearModel();
    this.victim = f;
    const def = f.aircraft.def;
    for (const [id, g] of simpleParts(def)) {
      const mat = new MeshLambertMaterial({ color: OK, transparent: true, opacity: 0.2, depthWrite: false, side: DoubleSide });
      this.skins.set(id, mat);
      const mesh = new Mesh(g, mat);
      mesh.userData.part = id;
      mesh.renderOrder = 2;
      this.model.add(mesh);
    }
    for (const m of f.damage.modules) {
      if (m.kind === 'structure' || m.kind === 'wing' || m.kind === 'surface' || m.kind === 'gear') continue;
      const b = m.boxes[0];
      const w = b.max.x - b.min.x;
      const h = b.max.y - b.min.y;
      const l = b.max.z - b.min.z;
      const geo = m.kind === 'engine' ? new CylinderGeometry(w * 0.42, w * 0.42, l * 0.95, 14).rotateX(Math.PI / 2)
        : m.kind === 'cockpit' ? new SphereGeometry(0.42, 12, 8)
        : m.kind === 'avionics' ? new CylinderGeometry(w * 0.35, w * 0.35, l * 0.8, 10).rotateX(Math.PI / 2)
        : new BoxGeometry(w, Math.max(0.12, h), l);
      const mat = new MeshBasicMaterial({ color: 0x5d7486, transparent: true, opacity: 0.55 });
      const mesh = new Mesh(geo, mat);
      mesh.position.copy(m.center);
      mesh.renderOrder = 1;
      this.model.add(mesh);
      this.organs.push({ m, mat, flash: 0 });
    }
    const L = def.model.length;
    this.camera.far = L * 8;
  }

  private clearModel(): void {
    for (const s of this.shots) {
      s.line.geometry.dispose();
      (s.line.material as Material).dispose();
    }
    this.shots = [];
    for (const o of [...this.model.children]) {
      const m = o as Mesh;
      if (!m.userData.part && m.geometry !== this.ballGeo) m.geometry.dispose();
      (m.material as Material).dispose();
      this.model.remove(o);
    }
    this.skins.clear();
    this.organs = [];
    this.notes = [];
  }

  /** The player's shot connected: the victim holds the details of the impact. */
  onHit(f: Fighter): void {
    if (!this.enabled) return;
    if (this.victim !== f || this.age >= HOLD) this.build(f);
    const fresh = this.age >= HOLD;
    this.age = 0;
    const im = f.impact;
    const len = f.aircraft.def.model.length;
    const pos: number[] = [];
    const seg = (a: Vector3, b: Vector3): void => { pos.push(a.x, a.y, a.z, b.x, b.y, b.z); };
    const from = _p.copy(im.entry).addScaledVector(im.dir, im.blast ? 0 : -len * 0.9).clone();
    seg(from, im.entry);
    const end = im.entry.clone().addScaledVector(im.dir, im.length);
    seg(im.entry, end);
    if (im.blast) for (const id of im.modules) seg(im.entry, f.damage.get(id).center);
    const g = new BufferGeometry();
    g.setAttribute('position', new Float32BufferAttribute(pos, 3));
    const line = new LineSegments(g, new LineBasicMaterial({ color: 0xfff0b0, transparent: true, depthTest: false }));
    line.renderOrder = 5;
    const ball = new Mesh(this.ballGeo, new MeshBasicMaterial({ color: im.blast ? 0xff7a2a : 0xffe08a, transparent: true, depthTest: false }));
    ball.position.copy(im.entry);
    ball.scale.setScalar(im.blast ? 3 : 1);
    ball.renderOrder = 5;
    this.model.add(line, ball);
    this.shots.push({ line, ball, age: 0 });
    if (this.shots.length > MAX_SHOTS) this.dropShot(0);
    for (const o of this.organs) if (im.modules.includes(o.m.id)) o.flash = 1;
    if (fresh) {
      // look across the line of fire from slightly above, on the side facing the entry point
      const side = _d.crossVectors(im.dir, _p.set(0, 1, 0));
      if (side.lengthSq() < 0.05) side.set(1, 0, 0);
      side.normalize();
      if (side.dot(im.entry) < 0) side.negate();
      this.view.copy(side).addScaledVector(im.dir, -0.75).add(_p.set(0, 0.55, 0)).normalize();
    }
  }

  /** Something broke: name it. */
  note(f: Fighter, text: string): void {
    if (f !== this.victim || this.age > HOLD) return;
    this.notes.unshift({ text, age: 0 });
    if (this.notes.length > 3) this.notes.pop();
    this.age = Math.min(this.age, 0.2);
  }

  static describe(ev: { type: string; part?: PartId; engine?: number; reason?: string }): string {
    switch (ev.type) {
      case 'rip': return `${PART_LABEL[ev.part!]} torn off`;
      case 'engine-fire': return 'Engine fire';
      case 'engine-out': return 'Engine destroyed';
      case 'controls-out': return 'Controls destroyed';
      case 'radar-out': return 'Radar destroyed';
      case 'leak': return 'Fuel leak';
      case 'fire': return 'Fire';
      case 'pilot-hit': return 'Pilot wounded';
      case 'pilot-killed': return 'Pilot knocked out';
      case 'destroyed': return ev.reason ?? 'Destroyed';
      default: return '';
    }
  }

  private dropShot(i: number): void {
    const [s] = this.shots.splice(i, 1);
    this.model.remove(s.line, s.ball);
    s.line.geometry.dispose();
    (s.line.material as Material).dispose();
    (s.ball.material as Material).dispose();
  }

  update(dt: number, visible: boolean): void {
    this.age += dt;
    const on = visible && this.showing;
    this.el.classList.toggle('on', on);
    if (!on || !this.victim) return;
    const f = this.victim;
    const d = f.damage;
    for (const o of this.model.children) {
      const id = o.userData.part as PartId | undefined;
      if (!id) continue;
      const mat = this.skins.get(id)!;
      const r = d.ratio(id);
      const gone = d.has(id) && d.get(id).gone;
      mat.color.copy(r > 0.6 ? _c.copy(HURT).lerp(OK, (r - 0.6) / 0.4) : _c.copy(BAD).lerp(HURT, r / 0.6));
      mat.opacity = damp(mat.opacity, gone ? 0.05 : 0.17 + 0.3 * (1 - r), 8, dt);
    }
    for (const o of this.organs) {
      const r = d.ratio(o.m.id);
      o.flash = Math.max(0, o.flash - dt * 1.4);
      o.mat.color.set(0x5d7486);
      if (r < 0.999) o.mat.color.copy(_c.copy(BAD).lerp(HURT, r));
      o.mat.color.lerp(_c.set(0xffffff), o.flash * 0.7);
      o.mat.opacity = 0.35 + 0.4 * (1 - r) + 0.25 * o.flash;
    }
    for (let i = this.shots.length - 1; i >= 0; i--) {
      const s = this.shots[i];
      s.age += dt;
      const k = clamp(1.6 - s.age, 0, 1);
      (s.line.material as LineBasicMaterial).opacity = k;
      (s.ball.material as MeshBasicMaterial).opacity = k;
      if (s.age > 1.6) this.dropShot(i);
    }
    const L = f.aircraft.def.model.length;
    this.view.applyAxisAngle(_p.set(0, 1, 0), dt * 0.12);
    this.camera.position.copy(this.view).multiplyScalar(L * 1.95);
    this.camera.lookAt(0, 0, 0);
    this.title.textContent = f.name + '  ·  ' + f.aircraft.def.name;
    for (const n of this.notes) n.age += dt;
    const im = f.impact;
    this.sub.textContent = this.notes.length ? this.notes.map((n) => n.text).join('  ·  ') : im.modules.slice(0, 3).map((id) => d.get(id).label).join('  ·  ');
    this.el.classList.toggle('kill', d.dead);
  }

  /** Draw into the panel's rectangle, on top of the finished frame. */
  render(gl: WebGLRenderer): void {
    if (!this.el.classList.contains('on')) return;
    const r = this.el.getBoundingClientRect();
    if (r.width < 10) return;
    const auto = gl.autoClear;
    gl.autoClear = false;
    gl.setRenderTarget(null);
    const y = window.innerHeight - r.bottom;
    gl.setViewport(r.left, y, r.width, r.height);
    gl.setScissor(r.left, y, r.width, r.height);
    gl.setScissorTest(true);
    gl.clearDepth();
    this.camera.aspect = r.width / r.height;
    this.camera.updateProjectionMatrix();
    gl.render(this.scene, this.camera);
    gl.setScissorTest(false);
    gl.setViewport(0, 0, window.innerWidth, window.innerHeight);
    gl.autoClear = auto;
  }

  reset(): void {
    this.age = 99;
    this.victim = null;
    this.clearModel();
    this.el.classList.remove('on');
  }
}
