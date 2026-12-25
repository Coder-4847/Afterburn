import {
  BoxGeometry, BufferGeometry, CanvasTexture, CatmullRomCurve3, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshBasicMaterial,
  MeshStandardMaterial, PlaneGeometry, SRGBColorSpace, TubeGeometry, Vector3, type Material,
} from 'three';
import { damp } from '../core/math';

/**
 * The inside of the jet, as real geometry around the pilot's eye: coaming, three displays, side consoles, canopy bow and sills, stick
 * and throttle. It is lit by the same sun as the world, so shadows of a turn sweep across it. Origin = the eye point, -Z forward.
 */
export class Cockpit3D {
  readonly group = new Group();
  private stick = new Group();
  private throttle = new Group();
  private tex: CanvasTexture;
  private geos: BufferGeometry[] = [];
  private mats: Material[] = [];
  private sway = new Vector3();
  private timer = 0;

  constructor(canvas: HTMLCanvasElement) {
    const dark = new MeshStandardMaterial({ color: 0x15181b, roughness: 0.92, metalness: 0.05, side: DoubleSide });
    const panel = new MeshStandardMaterial({ color: 0x23282d, roughness: 0.75, metalness: 0.15 });
    const metal = new MeshStandardMaterial({ color: 0x565d63, roughness: 0.45, metalness: 0.6 });
    const frame = new MeshStandardMaterial({ color: 0x1c2024, roughness: 0.6, metalness: 0.3 });
    const yellow = new MeshStandardMaterial({ color: 0xd8a818, roughness: 0.6 });
    const red = new MeshStandardMaterial({ color: 0x8c1c14, roughness: 0.6 });
    this.tex = new CanvasTexture(canvas);
    this.tex.colorSpace = SRGBColorSpace;
    this.tex.anisotropy = 4;
    const screen = new MeshBasicMaterial({ map: this.tex, toneMapped: true, fog: false });
    screen.color.setScalar(1.5);
    this.mats.push(dark, panel, metal, frame, yellow, red, screen);
    for (const m of [dark, panel, metal, frame, yellow, red]) m.fog = false;

    const add = (g: BufferGeometry, m: Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, to: Group = this.group): Mesh => {
      const mesh = new Mesh(g, m);
      mesh.position.set(x, y, z);
      mesh.rotation.set(rx, ry, rz);
      mesh.receiveShadow = false;
      this.geos.push(g);
      to.add(mesh);
      return mesh;
    };
    const tube = (pts: [number, number, number][], r: number, m: Material): void => {
      add(new TubeGeometry(new CatmullRomCurve3(pts.map((p) => new Vector3(...p))), 28, r, 8), m);
    };

    // glareshield: a padded hood that arches over the panel
    {
      const nx = 20;
      const pos: number[] = [];
      const idx: number[] = [];
      const prof: [number, number][] = [[-1.18, -0.225], [-0.92, -0.19], [-0.74, -0.205], [-0.7, -0.225], [-0.71, -0.245]];
      for (let i = 0; i <= nx; i++) {
        const u = (i / nx) * 2 - 1;
        const drop = 0.115 * Math.pow(Math.abs(u), 3.2);
        for (const [z, y] of prof) pos.push(u * 0.5, y - drop, z + 0.05 * u * u);
      }
      const k = prof.length;
      for (let i = 0; i < nx; i++) for (let j = 0; j < k - 1; j++) {
        const a = i * k + j;
        idx.push(a, a + 1, a + k, a + 1, a + k + 1, a + k);
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new Float32BufferAttribute(pos, 3));
      g.setIndex(idx);
      g.computeVertexNormals();
      add(g, dark);
    }
    // instrument panel with three displays (left radar, centre attitude, right systems)
    const tilt = -0.3;
    add(new BoxGeometry(1.0, 0.44, 0.03), panel, 0, -0.45, -0.77, tilt);
    for (let i = 0; i < 3; i++) {
      const x = (i - 1) * 0.243;
      const s = 0.205;
      const holder = new Group();
      holder.position.set(x, -0.385 - (i === 1 ? 0.012 : 0), -0.725);
      holder.rotation.set(tilt, -(i - 1) * 0.1, 0);
      this.group.add(holder);
      add(new BoxGeometry(s + 0.032, s + 0.032, 0.014), dark, 0, 0, 0, 0, 0, 0, holder);
      const g = new PlaneGeometry(s, s);
      const uv = g.attributes.uv;
      for (let q = 0; q < uv.count; q++) uv.setX(q, (uv.getX(q) + i) / 3);
      add(g, screen, 0, 0, 0.0085, 0, 0, 0, holder);
      // bezel keys
      for (let b = 0; b < 5; b++) for (const e of [-1, 1]) add(new BoxGeometry(0.013, 0.007, 0.006), metal, (b - 2) * 0.036, e * (s / 2 + 0.0085), 0.009, 0, 0, 0, holder);
    }
    add(new BoxGeometry(0.16, 0.036, 0.02), panel, 0, -0.262, -0.728, tilt);
    for (let i = 0; i < 6; i++) add(new BoxGeometry(0.016, 0.014, 0.012), i === 5 ? red : metal, -0.055 + i * 0.022, -0.262, -0.717, tilt);
    // centre pedestal, side consoles with rows of switches
    add(new BoxGeometry(0.2, 0.4, 0.3), panel, 0, -0.78, -0.68);
    for (const s of [-1, 1]) {
      add(new BoxGeometry(0.17, 0.1, 1.15), panel, s * 0.375, -0.56, -0.12, 0.05);
      add(new BoxGeometry(0.03, 0.06, 1.5), frame, s * 0.475, -0.27, -0.3, 0, s * 0.02);
      for (let r = 0; r < 6; r++) {
        add(new BoxGeometry(0.13, 0.006, 0.115), dark, s * 0.375, -0.505 + r * 0.007, -0.56 + r * 0.145, 0.05);
        for (let k = 0; k < 3; k++) add(new CylinderGeometry(0.007, 0.009, 0.02, 8), (r + k) % 4 === 0 ? red : metal, s * 0.375 + (k - 1) * 0.036, -0.494 + r * 0.007, -0.565 + r * 0.145);
      }
      // side wall
      add(new BoxGeometry(0.02, 0.36, 1.7), dark, s * 0.49, -0.45, -0.1);
      // canopy sill to bow
      tube([[s * 0.49, -0.27, 0.65], [s * 0.485, -0.235, 0], [s * 0.45, -0.21, -0.55], [s * 0.36, -0.2, -1.02]], 0.022, frame);
    }
    // the windscreen bow and the rear hoop
    const bow = (z: number, w: number, top: number, r: number, base: number): void => {
      const pts: [number, number, number][] = [];
      for (let i = 0; i <= 10; i++) {
        const a = Math.PI * (i / 10);
        pts.push([Math.cos(a) * w, base + Math.pow(Math.sin(a), 0.8) * (top - base), z + 0.12 * Math.sin(a)]);
      }
      tube(pts, r, frame);
    };
    bow(-0.62, 0.47, 0.42, 0.017, -0.22);
    bow(0.55, 0.5, 0.52, 0.035, -0.26);
    // mirrors on the bow
    for (const s of [-1, 1]) add(new BoxGeometry(0.1, 0.042, 0.012), metal, s * 0.24, 0.345, -0.53, 0.1, s * -0.35);
    // head-up display: projector box, side arms and the combiner glass
    add(new BoxGeometry(0.15, 0.05, 0.2), dark, 0, -0.2, -0.8);
    const glass = new MeshStandardMaterial({ color: 0x9fd8b0, transparent: true, opacity: 0.07, roughness: 0.05, metalness: 0.2, depthWrite: false, side: DoubleSide, fog: false });
    this.mats.push(glass);
    add(new PlaneGeometry(0.19, 0.2), glass, 0, -0.075, -0.86, -0.28);
    for (const s of [-1, 1]) add(new BoxGeometry(0.006, 0.19, 0.012), frame, s * 0.098, -0.09, -0.855, -0.28);
    // seat edges and ejection handle
    for (const s of [-1, 1]) add(new BoxGeometry(0.05, 0.62, 0.14), dark, s * 0.23, 0.02, 0.42);
    add(new CylinderGeometry(0.018, 0.018, 0.12, 8), yellow, 0, -0.72, -0.22, 0, 0, Math.PI / 2);
    // stick (between the knees) and throttle (left console)
    this.stick.position.set(0, -0.72, -0.42);
    add(new CylinderGeometry(0.012, 0.016, 0.2, 10), metal, 0, 0.1, 0, 0, 0, 0, this.stick);
    add(new CylinderGeometry(0.021, 0.017, 0.1, 10), dark, 0, 0.235, 0.004, 0.18, 0, 0, this.stick);
    add(new CylinderGeometry(0.006, 0.006, 0.02, 6), red, 0.01, 0.29, 0.01, 0, 0, 0, this.stick);
    this.throttle.position.set(-0.375, -0.49, -0.3);
    add(new BoxGeometry(0.018, 0.1, 0.03), metal, 0, 0.04, 0, 0, 0, 0, this.throttle);
    add(new BoxGeometry(0.07, 0.035, 0.06), dark, 0, 0.1, 0, 0, 0, 0, this.throttle);
    this.group.add(this.stick, this.throttle);
    this.group.visible = false;
    this.group.traverse((o) => { o.frustumCulled = false; });
  }

  /** `g` = load factor, `side` = sideways load: the pilot's head sinks and leans with them. */
  update(dt: number, eye: [number, number, number], pitch: number, roll: number, throttle: number, g: number, side: number): void {
    const s = this.sway;
    s.y = damp(s.y, Math.max(-0.03, Math.min(0.035, (g - 1) * 0.0048)), 5, dt);
    s.x = damp(s.x, Math.max(-0.03, Math.min(0.03, side * 0.02)), 5, dt);
    this.group.position.set(eye[0] + s.x, eye[1] + s.y, eye[2]);
    this.stick.rotation.set(pitch * 0.2, 0, -roll * 0.24);
    this.throttle.rotation.x = 0.45 - throttle * 0.9;
    this.timer += dt;
    if (this.timer > 0.045) {
      this.timer = 0;
      this.tex.needsUpdate = true;
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const g of this.geos) g.dispose();
    for (const m of this.mats) m.dispose();
    this.tex.dispose();
  }
}
