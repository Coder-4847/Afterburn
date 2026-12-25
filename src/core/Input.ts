import type { SettingsStore } from './Settings';

export type Action =
  | 'pitchUp' | 'pitchDown' | 'rollLeft' | 'rollRight' | 'yawLeft' | 'yawRight'
  | 'throttleUp' | 'throttleDown' | 'afterburner' | 'airbrake'
  | 'fireGun' | 'fireMissile' | 'cycleTarget' | 'lockTarget' | 'flares' | 'chaff'
  | 'weapon1' | 'weapon2' | 'weapon3' | 'weapon4' | 'targetCam' | 'scoreboard' | 'eject'
  | 'nextWeapon' | 'gear' | 'camera' | 'map' | 'lookAround' | 'pause' | 'toggleFps' | 'maneuver' | 'orders';

/** Key codes are KeyboardEvent.code values; mouse buttons are 'Mouse0' (LMB), 'Mouse1' (MMB), 'Mouse2' (RMB). */
export const DEFAULT_BINDINGS: Record<Action, string[]> = {
  pitchUp: ['KeyW'],
  pitchDown: ['KeyS'],
  rollLeft: ['KeyQ'],
  rollRight: ['KeyE'],
  yawLeft: ['KeyA'],
  yawRight: ['KeyD'],
  throttleUp: ['ShiftLeft', 'ShiftRight'],
  throttleDown: ['ControlLeft', 'ControlRight'],
  afterburner: ['Space'],
  airbrake: ['KeyB'],
  fireGun: ['Mouse0'],
  fireMissile: ['Mouse2'],
  cycleTarget: ['Tab', 'KeyT'],
  lockTarget: ['KeyY'],
  flares: ['KeyF'],
  chaff: ['KeyC'],
  weapon1: ['Digit1'],
  weapon2: ['Digit2'],
  weapon3: ['Digit3'],
  weapon4: ['Digit4'],
  nextWeapon: ['KeyN'],
  targetCam: ['KeyX'],
  scoreboard: ['KeyP'],
  eject: ['KeyJ'],
  gear: ['KeyG'],
  camera: ['KeyV'],
  map: ['KeyM'],
  lookAround: ['KeyZ', 'Mouse1'],
  pause: ['Escape'],
  toggleFps: ['F3'],
  maneuver: ['KeyR'],
  orders: ['KeyH'],
};

export const ACTION_LABELS: Record<Action, string> = {
  pitchUp: 'Throttle up (W)', pitchDown: 'Throttle down (S)',
  rollLeft: 'Roll left (manual)', rollRight: 'Roll right (manual)', yawLeft: 'Rudder left', yawRight: 'Rudder right',
  throttleUp: 'Throttle up', throttleDown: 'Throttle down', afterburner: 'Afterburner (hold)', airbrake: 'Airbrake / wheel brakes',
  fireGun: 'Fire gun', fireMissile: 'Fire missile', cycleTarget: 'Cycle target', lockTarget: 'Lock at reticle',
  flares: 'Flares', chaff: 'Chaff',
  weapon1: 'Weapon 1', weapon2: 'Weapon 2', weapon3: 'Weapon 3', weapon4: 'Weapon 4', nextWeapon: 'Next weapon', targetCam: 'Target view (hold)', scoreboard: 'Scoreboard (hold)', eject: 'Eject (hold)',
  gear: 'Landing gear', camera: 'Change camera', map: 'Map', lookAround: 'Look around (hold)',
  pause: 'Pause', toggleFps: 'Show FPS', maneuver: 'Signature move', orders: 'Orders to wingmen',
};

/**
 * Gamepad layout (standard mapping, Xbox names). Fixed: the sticks steer and look, everything else is on a button.
 * 'PadEject' is both sticks pressed together, so it cannot happen by accident.
 */
export const PAD_BINDINGS: Partial<Record<Action, string[]>> = {
  fireGun: ['Pad7'], fireMissile: ['Pad6'], throttleUp: ['Pad5'], throttleDown: ['Pad4'], afterburner: ['Pad0'], flares: ['Pad1'],
  cycleTarget: ['Pad2'], nextWeapon: ['Pad3'], map: ['Pad8'], pause: ['Pad9'], maneuver: ['Pad10'], camera: ['Pad11'],
  gear: ['Pad12'], airbrake: ['Pad13'], orders: ['Pad14'], chaff: ['Pad15'], eject: ['PadEject'],
};

const PAD_NAMES: Record<string, string> = {
  Pad0: 'A', Pad1: 'B', Pad2: 'X', Pad3: 'Y', Pad4: 'LB', Pad5: 'RB', Pad6: 'LT', Pad7: 'RT', Pad8: 'VIEW', Pad9: 'MENU',
  Pad10: 'L-STICK', Pad11: 'R-STICK', Pad12: 'D-UP', Pad13: 'D-DOWN', Pad14: 'D-LEFT', Pad15: 'D-RIGHT', PadEject: 'BOTH STICKS',
};

/** Pretty-print a key code for the UI. */
export function codeLabel(code: string): string {
  if (PAD_NAMES[code]) return PAD_NAMES[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code === 'Mouse0') return 'LMB';
  if (code === 'Mouse1') return 'MMB';
  if (code === 'Mouse2') return 'RMB';
  return code.replace('Left', 'L ').replace('Right', 'R ').replace('Control', 'Ctrl').trim();
}

const PREVENT = new Set(['Tab', 'Space', 'F3', 'ControlLeft', 'AltLeft', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);

/**
 * Keyboard + mouse state. Everything is action-based so rebinding is just data.
 * Mouse movement is accumulated and consumed once per rendered frame.
 */
export class Input {
  private down = new Set<string>();
  private pressedThisFrame = new Set<string>();
  private mdx = 0;
  private mdy = 0;
  private wheelAcc = 0;
  /** True while the pointer is captured by the canvas. */
  locked = false;
  /** If pointer lock is refused (embedded browsers etc.) we still accept raw mouse movement. */
  lockless = false;
  /** Stick positions, dead zone removed: left x/y, right x/y (-1..1, y down). */
  readonly stick = { lx: 0, ly: 0, rx: 0, ry: 0 };
  /** The gamepad was the last thing touched: prompts name its buttons. */
  padActive = false;
  private padDown = new Set<string>();
  /** Set by the game so we only swallow keys during play. */
  captureKeys = false;

  constructor(private canvas: HTMLElement, private settings: SettingsStore) {
    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', () => this.clear());
    window.addEventListener('mousedown', this.onMouseDown);
    window.addEventListener('mouseup', this.onMouseUp);
    window.addEventListener('mousemove', this.onMouseMove);
    window.addEventListener('wheel', this.onWheel, { passive: false });
    window.addEventListener('contextmenu', (e) => { if (this.captureKeys) e.preventDefault(); });
    document.addEventListener('pointerlockchange', () => {
      this.locked = document.pointerLockElement === this.canvas;
      if (!this.locked) this.clear();
    });
  }

  private codesFor(a: Action): string[] {
    return this.settings.value.bindings[a] ?? DEFAULT_BINDINGS[a];
  }

  codes(a: Action): string[] { return this.codesFor(a); }

  /** The names of the keys (or gamepad buttons, if that is what the player is holding) for an action. */
  label(a: Action): string {
    const pad = this.padActive ? PAD_BINDINGS[a] : undefined;
    const c = [...new Set((pad ?? this.codesFor(a)).map(codeLabel))];
    return c.length ? c.join('/') : 'unbound';
  }

  /** Replace {action} in a text with the key for it. */
  fill(text: string): string {
    return text.replace(/\{(\w+)\}/g, (all, a: string) => (a in DEFAULT_BINDINGS ? this.label(a as Action) : all));
  }

  /** Read the gamepad: once per frame, before anything asks about actions. */
  pollPad(): void {
    const pads = navigator.getGamepads?.() ?? [];
    let gp: Gamepad | null = null;
    for (const p of pads) if (p?.connected && p.axes.length >= 4 && (p.mapping === 'standard' || !gp)) gp = p;
    if (!gp) {
      if (this.padDown.size) this.releasePad();
      this.stick.lx = this.stick.ly = this.stick.rx = this.stick.ry = 0;
      this.padActive = false;
      return;
    }
    const now = new Set<string>();
    gp.buttons.forEach((b, i) => { if (b.pressed || b.value > 0.4) now.add('Pad' + i); });
    if (now.has('Pad10') && now.has('Pad11')) now.add('PadEject');
    const dz = (x: number, y: number): [number, number] => {
      const m = Math.hypot(x, y);
      if (m < 0.14) return [0, 0];
      const k = (Math.min(1, (m - 0.14) / 0.84) ** 1.5) / m;
      return [x * k, y * k];
    };
    [this.stick.lx, this.stick.ly] = dz(gp.axes[0], gp.axes[1]);
    [this.stick.rx, this.stick.ry] = dz(gp.axes[2], gp.axes[3]);
    if (now.size || this.stick.lx || this.stick.ly || this.stick.rx || this.stick.ry) this.padActive = true;
    for (const c of now) if (!this.padDown.has(c)) this.pressedThisFrame.add(c);
    this.padDown = now;
  }

  private releasePad(): void {
    this.padDown.clear();
  }

  /** A gamepad button went down this frame (menus). */
  padPressed(i: number): boolean {
    return this.pressedThisFrame.has('Pad' + i);
  }

  /** Has somebody pressed anything this frame? (skips a replay) */
  get anyPressed(): boolean {
    return this.pressedThisFrame.size > 0;
  }

  /** Swallow this frame's presses, so one press does one thing. */
  consumePresses(): void {
    this.pressedThisFrame.clear();
  }

  private onKeyDown = (e: KeyboardEvent) => {
    if (this.captureKeys && (PREVENT.has(e.code) || e.ctrlKey)) e.preventDefault();
    if (e.repeat) return;
    this.padActive = false;
    this.down.add(e.code);
    this.pressedThisFrame.add(e.code);
  };
  private onKeyUp = (e: KeyboardEvent) => {
    this.down.delete(e.code);
  };
  private onMouseDown = (e: MouseEvent) => {
    if (!this.captureKeys) return;
    const c = 'Mouse' + e.button;
    this.down.add(c);
    this.pressedThisFrame.add(c);
    if (e.button === 1) e.preventDefault();
  };
  private onMouseUp = (e: MouseEvent) => {
    this.down.delete('Mouse' + e.button);
  };
  private onMouseMove = (e: MouseEvent) => {
    if (!this.captureKeys) return;
    if (this.locked || this.lockless) {
      if (Math.abs(e.movementX) + Math.abs(e.movementY) > 6) this.padActive = false;
      this.mdx += e.movementX;
      this.mdy += e.movementY;
    }
  };
  private onWheel = (e: WheelEvent) => {
    if (!this.captureKeys) return;
    e.preventDefault();
    this.wheelAcc += Math.sign(e.deltaY);
  };

  isDown(a: Action): boolean {
    for (const c of this.codesFor(a)) if (this.down.has(c)) return true;
    for (const c of PAD_BINDINGS[a] ?? []) if (this.padDown.has(c)) return true;
    return false;
  }

  /** True once on the frame the action was pressed. */
  pressed(a: Action): boolean {
    for (const c of this.codesFor(a)) if (this.pressedThisFrame.has(c)) return true;
    for (const c of PAD_BINDINGS[a] ?? []) if (this.pressedThisFrame.has(c)) return true;
    return false;
  }

  axis(neg: Action, pos: Action): number {
    return (this.isDown(pos) ? 1 : 0) - (this.isDown(neg) ? 1 : 0);
  }

  consumeMouse(out: { x: number; y: number }): void {
    out.x = this.mdx;
    out.y = this.mdy;
    this.mdx = 0;
    this.mdy = 0;
  }

  consumeWheel(): number {
    const w = this.wheelAcc;
    this.wheelAcc = 0;
    return w;
  }

  /** Test hook: pretend the mouse moved. */
  injectMouse(dx: number, dy: number): void {
    this.mdx += dx;
    this.mdy += dy;
  }

  endFrame(): void {
    this.pressedThisFrame.clear();
  }

  clear(): void {
    this.down.clear();
    this.pressedThisFrame.clear();
    this.mdx = this.mdy = 0;
  }

  /** Try raw (unaccelerated) pointer lock first, then a normal lock. The caller decides what to do on failure. */
  async requestLock(): Promise<boolean> {
    const c = this.canvas as HTMLCanvasElement;
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (c.requestPointerLock as any)({ unadjustedMovement: true });
    } catch {
      try {
        await (c.requestPointerLock() as unknown as Promise<void> | undefined);
      } catch {
        /* handled below */
      }
    }
    await new Promise((r) => setTimeout(r, 30));
    this.locked = document.pointerLockElement === c;
    return this.locked;
  }

  exitLock(): void {
    if (document.pointerLockElement) document.exitPointerLock();
  }
}
