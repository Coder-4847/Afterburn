import { ACTION_LABELS, DEFAULT_BINDINGS, PAD_BINDINGS, codeLabel, type Action, type Input } from '../core/Input';
import type { AiLineup, DifficultyId, QualitySetting, Settings, SettingsStore } from '../core/Settings';
import { DIFFICULTIES } from '../data/difficulty';
import { AIRCRAFT_LIST, getAircraft } from '../data/aircraft';
import { FREE_MAPS, MAPS, MAP_LIST, mapIdFor } from '../data/maps';
import { LINEUPS } from '../ai/lineup';
import { CAMPAIGN, SCHOOL, missionById } from '../campaign/missions';
import type { MissionDef } from '../campaign/types';
import { formatClock } from '../modes/Match';
import { renderScoreboard, type ScoreData } from './Scoreboard';

export interface MenuCallbacks {
  start(): void;
  resume(): void;
  respawnAir(): void;
  respawnRunway(): void;
  respawnCarrier(): void;
  hangar(): void;
  /** Back to the mission setup screen from the pause menu. */
  setup(): void;
  /** Leave whatever is running and go to the main menu. */
  mainMenu(): void;
  aircraftName(): string;
  /** Called after any setting changes that needs a world rebuild (time of day). */
  changed(key: keyof Settings): void;
  /** Results screen: play the same match or mission again. */
  rematch(): void;
  /** Choose a campaign mission (or 'school'). */
  mission(id: string): void;
}

export interface Debrief {
  def: MissionDef;
  won: boolean;
  reason: string;
  stars: number;
  bonuses: { text: string; done: boolean }[];
  time: number;
  record: boolean;
  stats: [string, string][];
  next: MissionDef | null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, parent?: HTMLElement, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  parent?.appendChild(e);
  return e;
}

/** Keys the player can rebind, grouped. Pause (Esc) is fixed so a bad binding can never lock you out of the menu. */
const BIND_GROUPS: { title: string; rows: Action[] }[] = [
  { title: 'Weapons', rows: ['fireGun', 'fireMissile', 'weapon1', 'weapon2', 'weapon3', 'weapon4', 'nextWeapon', 'cycleTarget', 'lockTarget', 'flares', 'chaff', 'targetCam', 'orders'] },
  { title: 'Flight', rows: ['throttleUp', 'throttleDown', 'afterburner', 'airbrake', 'gear', 'maneuver', 'pitchUp', 'pitchDown', 'rollLeft', 'rollRight', 'yawLeft', 'yawRight'] },
  { title: 'View and interface', rows: ['camera', 'lookAround', 'map', 'scoreboard', 'eject', 'toggleFps'] },
];

const MODES: { id: Settings['sortie']; name: string; desc: string }[] = [
  { id: 'tdm', name: 'Team deathmatch', desc: 'Two teams, unlimited aircraft. First to the kill limit wins.' },
  { id: 'elimination', name: 'Last stand', desc: 'Three lives each. Ejecting in time can save one.' },
  { id: 'carrier', name: 'Carrier strike', desc: 'Launch by catapult and sink the enemy carrier through its escorts.' },
  { id: 'training', name: 'Training range', desc: 'Balloons, trucks and three drones. No score.' },
  { id: 'freeflight', name: 'Free flight', desc: 'An empty sky and every runway.' },
];

const TIMES: [Settings['timeOfDay'], string][] = [['dawn', 'Dawn'], ['day', 'Day'], ['sunset', 'Dusk'], ['storm', 'Storm']];

type SettingsTab = 'controls' | 'graphics' | 'flight' | 'hud' | 'audio' | 'access';
const TABS: [SettingsTab, string][] = [['controls', 'Mouse and gamepad'], ['graphics', 'Graphics'], ['flight', 'Flight and combat'], ['hud', 'HUD'], ['audio', 'Audio'], ['access', 'Accessibility and data']];

export class Menus {
  readonly root: HTMLElement;
  private layer: HTMLElement;
  private crash: HTMLElement;
  private crashTitle: HTMLElement;
  private crashSub: HTMLElement;
  private crashReason = '';
  private bar?: HTMLElement;
  private barLabel?: HTMLElement;
  private tab: SettingsTab = 'controls';
  visible = false;

  constructor(parent: HTMLElement, private settings: SettingsStore, private input: Input, private cb: MenuCallbacks) {
    this.root = el('div', 'menus', parent);
    this.crash = el('div', 'crash', this.root);
    this.crashTitle = el('b', '', this.crash, 'CRASHED');
    this.crashSub = el('span', '', this.crash, '');
    this.layer = el('div', 'layer', this.root);
    this.layer.setAttribute('role', 'dialog');
    this.layer.setAttribute('aria-live', 'polite');
  }

  private clear(): HTMLElement {
    this.layer.innerHTML = '';
    this.layer.style.pointerEvents = 'auto';
    this.visible = true;
    return this.layer;
  }

  hide(): void {
    this.layer.innerHTML = '';
    this.layer.style.pointerEvents = 'none';
    this.visible = false;
  }

  /** Where the Back button of the settings and controls screens returns to. */
  private backTo: () => void = () => this.showPause();

  // ---- building blocks -------------------------------------------------------------------------

  /** A full screen with a heading, a Back button and a scrolling body. `over` = drawn on top of the paused game. */
  private screen(title: string, back: (() => void) | null, cls = '', over = false): HTMLElement {
    const o = el('div', 'scr ' + cls + (over ? ' over' : ''), this.clear());
    const h = el('header', 'scr-head', o);
    if (back) {
      const b = el('button', 'back', h, 'Back');
      b.dataset.back = '1';
      b.addEventListener('click', back);
    }
    el('h1', '', h, title);
    const body = el('div', 'scr-body', o);
    body.dataset.scroll = '1';
    return body;
  }

  private button(parent: HTMLElement, label: string, fn: () => void, cls = 'btn', sub = ''): HTMLButtonElement {
    const b = el('button', cls, parent);
    el('b', '', b, label);
    if (sub) el('small', '', b, sub);
    b.addEventListener('click', fn);
    return b;
  }

  private stars(parent: HTMLElement, n: number, of = 3): void {
    const s = el('span', 'stars', parent);
    s.setAttribute('aria-label', `${n} of ${of} stars`);
    for (let i = 0; i < of; i++) el('i', i < n ? 'on' : '', s, '★');
  }

  private mapArt(parent: HTMLElement, id: string): HTMLElement {
    const d = el('div', 'art', parent);
    d.style.backgroundImage = `url("${import.meta.env.BASE_URL}maps/${id}.webp")`;
    return d;
  }

  /** Unrecoverable problem (lost graphics context, repeated errors): explain and offer a reload. */
  showError(title: string, message: string): void {
    const b = this.screen(title, null, 'narrow');
    el('p', 'lead', b, message);
    this.button(b, 'Reload', () => window.location.reload(), 'btn primary').focus();
  }

  // ---- loading ---------------------------------------------------------------------------------

  showLoading(): (p: number, label: string) => void {
    const o = el('div', 'load', this.clear());
    const s = this.settings.value;
    const m = s.sortie === 'mission' ? missionById(s.missionId) : null;
    const map = MAPS[m?.map ?? mapIdFor(s.sortie, s.mapId)] ?? MAP_LIST[0];
    this.mapArt(o, map.id);
    const p = el('div', 'load-in', o);
    el('h1', '', p, m ? m.name : map.name);
    el('p', 'lead', p, m ? m.brief[0] : map.description);
    const bar = el('div', 'bar', p);
    this.bar = el('i', '', bar);
    this.barLabel = el('div', 'barlbl', p, 'Starting');
    return (v, label) => {
      if (this.bar) this.bar.style.width = Math.round(v * 100) + '%';
      if (this.barLabel) this.barLabel.textContent = label;
    };
  }

  // ---- main menu -------------------------------------------------------------------------------

  private doneCount(): number {
    return CAMPAIGN.filter((m) => this.settings.value.campaign[m.id]).length;
  }

  private nextMission(): MissionDef {
    return CAMPAIGN.find((m) => !this.settings.value.campaign[m.id]) ?? CAMPAIGN[CAMPAIGN.length - 1];
  }

  /** The jet stands in the open; everything you can do is a list down the left. */
  showMain(): void {
    this.backTo = () => this.showMain();
    const s = this.settings.value;
    const o = el('div', 'main', this.clear());
    const left = el('div', 'main-l', o);
    const logo = el('h1', 'logo', left);
    el('span', '', logo, 'After');
    el('span', 'burn', logo, 'burn');
    const nav = el('nav', '', left);
    const done = this.doneCount();
    const next = this.nextMission();
    const item = (label: string, sub: string, fn: () => void, cls = ''): HTMLButtonElement => this.button(nav, label, fn, 'nav ' + cls, sub);
    const first = item('Campaign', done === 0 ? `Mission 1: ${next.name}` : done < CAMPAIGN.length ? `Mission ${CAMPAIGN.indexOf(next) + 1} of ${CAMPAIGN.length}: ${next.name}` : 'All missions complete', () => this.showCampaign(next.id), 'primary');
    const mode = MODES.find((m) => m.id === s.sortie) ?? MODES[0];
    item('Quick battle', `${mode.name}, ${(MAPS[mapIdFor(mode.id, s.mapId)] ?? MAP_LIST[0]).name}`, () => this.showReady());
    item('Flight school', s.campaign.school ? 'Passed. Refresh any time' : 'New here? Start with this', () => this.showBrief(SCHOOL));
    item('Hangar', `${AIRCRAFT_LIST.length} aircraft and their weapons`, () => this.cb.hangar());
    item('Settings', '', () => this.showSettings(), 'minor');
    item('Controls', '', () => this.showControls(), 'minor');
    const plate = el('div', 'plate', o);
    const a = getAircraft(s.aircraftId);
    el('b', '', plate, a.fullName);
    el('span', '', plate, a.role);
    first.focus({ preventScroll: true });
  }

  // ---- campaign --------------------------------------------------------------------------------

  private unlocked(i: number): boolean {
    // one ahead of what is finished, so a mission that will not go down does not block the rest
    return i <= this.doneCount() + 1;
  }

  showCampaign(pick = this.nextMission().id): void {
    this.backTo = () => this.showCampaign(pick);
    const b = this.screen('Campaign', () => this.showMain(), 'split');
    const list = el('div', 'mlist', b);
    CAMPAIGN.forEach((m, i) => {
      const open = this.unlocked(i);
      const r = el('button', 'mrow' + (m.id === pick ? ' on' : ''), list);
      r.disabled = !open;
      el('i', 'num', r, String(i + 1));
      const t = el('span', 'mt', r);
      el('b', '', t, m.name);
      el('small', '', t, open ? m.line : 'Finish an earlier mission first');
      this.stars(r, this.settings.value.campaign[m.id]?.stars ?? 0);
      r.addEventListener('click', () => {
        this.showCampaign(m.id);
        this.layer.querySelector<HTMLElement>('.mrow.on')?.focus();
      });
    });
    this.brief(el('div', 'brief', b), missionById(pick));
  }

  private showBrief(m: MissionDef): void {
    this.backTo = () => this.showBrief(m);
    const b = this.screen(m.name, () => this.showMain(), 'one');
    this.brief(el('div', 'brief', b), m);
  }

  private brief(p: HTMLElement, m: MissionDef): void {
    const s = this.settings.value;
    const map = MAPS[m.map];
    const art = this.mapArt(p, m.map);
    // the plan on the map: where you start and what matters
    const pin = (x: number, z: number, cls: string, label: string): void => {
      const i = el('i', 'pin ' + cls, art, '');
      i.style.left = ((x / map.size) * 100 + 50).toFixed(1) + '%';
      i.style.top = ((z / map.size) * 100 + 50).toFixed(1) + '%';
      if (label) el('em', '', i, label);
    };
    const st = m.start;
    if (typeof st === 'object') pin(st.x, st.z, 'start', 'You');
    else {
      const strip = map.airstrips.find((a) => a.team === 'blue')!;
      pin(st === 'deck' ? -map.boundary * 0.42 : strip.x, st === 'deck' ? 0 : strip.z, 'start', 'You');
    }
    if (m.fleet) pin(map.boundary * 0.42, 0, 'hit', 'Red fleet');
    const first = new Set<string>();
    for (const g of m.stages.flatMap((q) => q.goals)) {
      if (g.kind === 'destroy' && !first.has(g.set)) {
        first.add(g.set);
        const q = m.sets![g.set];
        pin(q.x, q.z, 'hit', first.size === 1 ? 'Target' : '');
      } else if (g.kind === 'reach') pin(g.x, g.z, 'way', '');
    }
    for (const k of m.keep ?? []) if (k.set) pin(m.sets![k.set].x, m.sets![k.set].z, 'keep', 'Defend');
    el('span', 'where', art, `${map.name}, ${TIMES.find((t) => t[0] === m.time)![1].toLowerCase()}`);

    const txt = el('div', 'btxt', p);
    el('h2', '', txt, m.name);
    for (const q of m.brief) el('p', '', txt, this.input.fill(q));
    const goals = el('ul', 'bonus', txt);
    el('li', 'main', goals, 'Complete the mission');
    for (const q of m.bonus) el('li', '', goals, q.text);
    const best = s.campaign[m.id];
    if (best) el('p', 'best', txt, `Best: ${best.stars} of 3 stars, ${formatClock(best.time)}`);

    const foot = el('div', 'bfoot', p);
    const jet = el('div', 'jet', foot);
    const mine = s.sortie === 'mission' && s.missionId === m.id ? s.aircraftId : m.aircraft;
    const a = getAircraft(mine);
    el('small', '', jet, mine === m.aircraft ? 'Suggested aircraft' : 'Your choice');
    el('b', '', jet, a.name);
    const ch = el('button', 'link', jet, 'Change');
    ch.addEventListener('click', () => {
      if (s.sortie !== 'mission' || s.missionId !== m.id) this.cb.mission(m.id);
      this.cb.hangar();
    });
    const lo = el('label', 'check', foot);
    const cb = el('input', '', lo);
    cb.type = 'checkbox';
    cb.checked = s.missionLoadout;
    lo.append(`Mission weapons (${m.loadout.toLowerCase()})`);
    lo.title = 'Off: use the loadout you saved in the hangar';
    cb.addEventListener('change', () => this.settings.set('missionLoadout', cb.checked));
    const go = this.button(foot, 'Fly mission', () => {
      if (s.sortie !== 'mission' || s.missionId !== m.id) this.cb.mission(m.id);
      this.cb.start();
    }, 'btn primary');
    if (!this.layer.contains(document.activeElement)) go.focus({ preventScroll: true });
  }

  /** The world is built. One more click, because browsers only hand over the mouse on a click. */
  showLaunch(): void {
    const s = this.settings.value;
    const m = s.sortie === 'mission' ? missionById(s.missionId) : null;
    this.backTo = () => (m ? (m === SCHOOL ? this.showBrief(m) : this.showCampaign(m.id)) : this.showReady());
    const o = el('div', 'main launch', this.clear());
    const c = el('div', 'main-l', o);
    const mode = MODES.find((x) => x.id === s.sortie) ?? MODES[0];
    el('h1', 'big', c, m ? m.name : mode.name);
    el('p', 'lead', c, m ? this.input.fill(m.brief[m.brief.length > 1 ? 1 : 0]) : `${(MAPS[mapIdFor(s.sortie, s.mapId)] ?? MAP_LIST[0]).name}. ${this.versus()}`);
    const go = this.button(c, 'Click to fly', () => this.cb.start(), 'btn primary', 'Captures the mouse. Esc pauses');
    const row = el('div', 'links', c);
    const lk = (t: string, fn: () => void): HTMLButtonElement => {
      const b = el('button', 'link', row, t);
      b.addEventListener('click', fn);
      return b;
    };
    lk(m ? 'Briefing' : 'Change setup', () => this.backTo()).dataset.back = '1';
    lk('Hangar', () => this.cb.hangar());
    lk('Main menu', () => this.showMain());
    const plate = el('div', 'plate', o);
    const a = getAircraft(s.aircraftId);
    el('b', '', plate, a.fullName);
    el('span', '', plate, a.role);
    go.focus({ preventScroll: true });
  }

  private versus(): string {
    const s = this.settings.value;
    return s.sortie === 'training' || s.sortie === 'freeflight' ? '' : `${s.teamSize} against ${s.teamSize}, ${LINEUPS[s.aiSkill].label.toLowerCase()}.`;
  }

  // ---- quick battle ----------------------------------------------------------------------------

  showReady(): void {
    this.backTo = () => this.showReady();
    if (this.settings.value.sortie === 'mission') this.settings.set('sortie', 'tdm');
    const s = this.settings.value;
    const b = this.screen('Quick battle', () => this.showMain(), 'quick');
    const again = (): void => {
      const top = b.scrollTop;
      const label = (document.activeElement as HTMLElement | null)?.dataset.k;
      this.showReady();
      const nb = this.layer.querySelector<HTMLElement>('.scr-body');
      if (nb) nb.scrollTop = top;
      if (label) this.layer.querySelector<HTMLElement>(`[data-k="${label}"]`)?.focus({ preventScroll: true });
    };
    const map = MAPS[mapIdFor(s.sortie, s.mapId)] ?? MAP_LIST[0];

    const modes = el('div', 'modes', b);
    for (const m of MODES) {
      const r = this.button(modes, m.name, () => {
        this.settings.set('sortie', m.id);
        again();
      }, 'mode' + (m.id === s.sortie ? ' on' : ''), m.desc);
      r.dataset.k = m.id;
    }

    const mid = el('div', 'qmid', b);
    const maps = el('div', 'maps', mid);
    for (const m of s.sortie === 'carrier' ? [map] : FREE_MAPS) {
      const c = el('button', 'mapc' + (m.id === map.id ? ' on' : ''), maps);
      c.dataset.k = 'map-' + m.id;
      this.mapArt(c, m.id);
      el('b', '', c, m.name);
      c.addEventListener('click', () => {
        this.settings.set('mapId', m.id);
        again();
      });
    }
    el('p', 'lead', mid, map.description);

    const opt = el('div', 'opts', mid);
    const ai = s.sortie === 'tdm' || s.sortie === 'elimination' || s.sortie === 'carrier';
    if (ai) {
      const row = el('div', 'seg-row', opt);
      el('label', '', row, 'Opposition');
      const seg = el('div', 'seg', row);
      for (const id of Object.keys(LINEUPS) as AiLineup[]) {
        const q = el('button', id === s.aiSkill ? 'on' : '', seg, LINEUPS[id].label);
        q.dataset.k = 'ai-' + id;
        q.addEventListener('click', () => {
          this.settings.set('aiSkill', id);
          again();
        });
      }
      el('p', 'hint', row, LINEUPS[s.aiSkill].desc);
      if (s.sortie === 'carrier') this.select(opt, 'Launch from', 'carrierSpawn', [['deck', 'Carrier deck (catapult)'], ['air', 'In the air']], undefined, 'Change it on the respawn screen with 1 and 2');
      this.select(opt, 'Team size', 'teamSize', [1, 2, 3, 5, 10].map((n) => [String(n), `${n} against ${n}`]), undefined, 'You are one of your side');
      if (s.sortie === 'tdm') this.select(opt, 'Kills to win', 'scoreLimit', [10, 20, 30, 50].map((n) => [String(n), String(n)]));
      this.select(opt, 'Time limit', 'timeLimit', [[0, 'None'], [5, '5 minutes'], [10, '10 minutes'], [15, '15 minutes']].map(([n, t]) => [String(n), String(t)]));
    } else if (s.sortie === 'training') this.select(opt, 'Drones', 'drones', [['passive', 'Only evade'], ['hostile', 'Shoot back']]);
    this.select(opt, 'Time and weather', 'timeOfDay', TIMES, () => this.cb.changed('timeOfDay'));
    this.select(opt, 'Flight model', 'difficulty', Object.values(DIFFICULTIES).map((d) => [d.id, d.label]), () => this.cb.changed('difficulty'), DIFFICULTIES[s.difficulty].description);

    const foot = el('div', 'bfoot', b.parentElement!);
    const jet = el('div', 'jet', foot);
    el('small', '', jet, 'Aircraft');
    el('b', '', jet, getAircraft(s.aircraftId).name);
    el('button', 'link', jet, 'Change').addEventListener('click', () => this.cb.hangar());
    const go = this.button(foot, 'Fly', () => this.cb.start(), 'btn primary');
    if (!this.layer.contains(document.activeElement)) go.focus({ preventScroll: true });
  }

  // ---- pause -----------------------------------------------------------------------------------

  showPause(): void {
    this.backTo = () => this.showPause();
    const s = this.settings.value;
    const mission = s.sortie === 'mission' ? missionById(s.missionId) : null;
    const o = el('div', 'main paused', this.clear());
    const p = el('div', 'main-l', o);
    el('h1', 'big', p, 'Paused');
    el('p', 'lead', p, mission ? mission.name : `${(MODES.find((m) => m.id === s.sortie) ?? MODES[0]).name}, ${(MAPS[mapIdFor(s.sortie, s.mapId)] ?? MAP_LIST[0]).name}`);
    const nav = el('nav', '', p);
    const mk = (label: string, sub: string, fn: () => void, cls = ''): HTMLButtonElement => this.button(nav, label, fn, 'nav ' + cls, sub);
    const r = mk('Resume', '', () => this.cb.resume(), 'primary');
    r.dataset.back = '1';
    if (mission) mk('Restart mission', '', () => this.cb.rematch());
    else {
      mk('Restart in the air', 'Over your side of the map', () => this.cb.respawnAir());
      if (s.sortie === 'carrier') mk('Launch from the carrier', '', () => this.cb.respawnCarrier());
      mk('Start on the runway', 'Throttle up, pull up at about 270 km/h', () => this.cb.respawnRunway());
      mk('Hangar', `${this.cb.aircraftName()}. Changing aircraft respawns you`, () => this.cb.hangar());
    }
    mk('Settings', '', () => this.showSettings(), 'minor');
    mk('Controls', '', () => this.showControls(), 'minor');
    if (!mission) mk('New battle', '', () => this.cb.setup(), 'minor');
    mk('Leave', '', () => this.cb.mainMenu(), 'minor');
    r.focus({ preventScroll: true });
  }

  // ---- controls / rebinding --------------------------------------------------------------------

  private showControls(note = ''): void {
    const b = this.screen('Controls', () => this.backTo(), 'wide', true);
    el('p', 'lead', b, 'The mouse steers: the jet follows the aiming circle. The wheel also sets the throttle. Click a key to change it, then press the new key or mouse button. Esc cancels.');
    if (note) el('p', 'note', b, note);
    const cols = el('div', 'bindcols', b);
    for (const g of BIND_GROUPS) {
      const col = el('section', '', cols);
      el('h2', '', col, g.title);
      for (const a of g.rows) {
        const row = el('div', 'kv', col);
        el('span', '', row, ACTION_LABELS[a]);
        const pad = PAD_BINDINGS[a];
        if (pad) el('kbd', 'pad', row, codeLabel(pad[0]));
        const codes = this.input.codes(a);
        const k = el('button', 'keybtn', row, codes.length ? [...new Set(codes.map(codeLabel))].join(' / ') : 'none');
        k.addEventListener('click', () => this.capture(a, k));
      }
    }
    el('p', 'hint', b, 'Round labels are gamepad buttons (Xbox names). Left stick steers, right stick looks around, both sticks pressed eject. Esc or Menu pauses.');
    this.button(b, 'Reset keys to defaults', () => {
      this.settings.set('bindings', {});
      this.showControls('Key bindings reset.');
    }, 'btn small');
  }

  /** Wait for the next key or mouse button and bind it to an action (taking it from any other action that had it). */
  private capture(action: Action, btn: HTMLButtonElement): void {
    btn.textContent = 'press a key…';
    btn.classList.add('listening');
    const stop = () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('mousedown', onMouse, true);
      window.removeEventListener('contextmenu', onCtx, true);
    };
    const assign = (code: string) => {
      stop();
      const b: Record<string, string[]> = { ...this.settings.value.bindings };
      let moved = '';
      for (const other of Object.keys(DEFAULT_BINDINGS) as Action[]) {
        if (other === action) continue;
        const cur = b[other] ?? DEFAULT_BINDINGS[other];
        if (cur.includes(code)) {
          b[other] = cur.filter((x) => x !== code);
          moved = ACTION_LABELS[other];
        }
      }
      b[action] = [code];
      this.settings.set('bindings', b);
      this.showControls(moved ? `${codeLabel(code)} was used for "${moved}", which has no key now.` : '');
    };
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === 'Escape') {
        stop();
        this.showControls();
        return;
      }
      assign(e.code);
    };
    const onMouse = (e: MouseEvent) => {
      if (e.target === btn) return; // the click that started the capture
      e.preventDefault();
      e.stopPropagation();
      assign('Mouse' + e.button);
    };
    const onCtx = (e: Event) => e.preventDefault();
    setTimeout(() => {
      window.addEventListener('keydown', onKey, true);
      window.addEventListener('mousedown', onMouse, true);
      window.addEventListener('contextmenu', onCtx, true);
    }, 0);
  }

  // ---- results ---------------------------------------------------------------------------------

  showResults(r: { outcome: 'win' | 'loss' | 'draw'; reason: string; data: ScoreData }): void {
    this.backTo = () => this.showReady();
    const b = this.screen(r.outcome === 'win' ? 'Victory' : r.outcome === 'loss' ? 'Defeat' : 'Draw', null, 'results ' + r.outcome, true);
    el('p', 'lead', b, r.reason);
    renderScoreboard(el('div', 'sb-body', b), r.data);
    const row = el('div', 'bfoot', b.parentElement!);
    this.button(row, 'Main menu', () => this.cb.mainMenu());
    this.button(row, 'Hangar', () => this.cb.hangar());
    this.button(row, 'Change setup', () => this.cb.setup());
    this.button(row, 'Rematch', () => this.cb.rematch(), 'btn primary').focus();
  }

  showDebrief(d: Debrief): void {
    const b = this.screen(d.won ? 'Mission complete' : 'Mission failed', null, 'results ' + (d.won ? 'win' : 'loss'), true);
    const school = d.def === SCHOOL;
    this.backTo = () => (school ? this.showBrief(d.def) : this.showCampaign(d.def.id));
    const top = el('div', 'dtop', b);
    el('h2', '', top, d.def.name);
    if (d.won) this.stars(top, d.stars);
    if (!d.won) el('p', 'lead', b, d.reason);
    const list = el('ul', 'bonus done', b);
    for (const g of [{ text: 'Complete the mission', done: d.won }, ...d.bonuses]) el('li', g.done ? 'ok' : 'no', list, g.text);
    const st = el('div', 'dstats', b);
    for (const [k, v] of [['Time', formatClock(d.time) + (d.record ? ' (best yet)' : '')] as [string, string], ...d.stats]) {
      const c = el('div', '', st);
      el('b', '', c, v);
      el('span', '', c, k);
    }
    const row = el('div', 'bfoot', b.parentElement!);
    this.button(row, 'Main menu', () => this.cb.mainMenu());
    const again = this.button(row, d.won ? 'Fly it again' : 'Try again', () => this.cb.rematch(), d.next ? 'btn' : 'btn primary');
    if (d.next) this.button(row, school ? 'Start the campaign' : `Next: ${d.next.name}`, () => {
      this.cb.setup();
      this.showCampaign(d.next!.id);
    }, 'btn primary').focus();
    else again.focus();
  }

  // ---- settings --------------------------------------------------------------------------------

  private showSettings(): void {
    const b = this.screen('Settings', () => this.backTo(), 'split', true);
    const tabs = el('div', 'tabs', b);
    for (const [id, label] of TABS) {
      const t = el('button', id === this.tab ? 'on' : '', tabs, label);
      t.addEventListener('click', () => {
        this.tab = id;
        this.showSettings();
        this.layer.querySelector<HTMLElement>('.tabs .on')?.focus();
      });
    }
    const p = el('div', 'rows', b);
    const pct = (v: number): string => Math.round(v * 100) + '%';
    const x = (v: number): string => v.toFixed(2) + 'x';
    if (this.tab === 'controls') {
      el('h2', '', p, 'Mouse');
      this.slider(p, 'Sensitivity', 'mouseSensitivity', 0.1, 5, 0.05, x, 'How far the aiming circle moves. Lower is more precise');
      this.slider(p, 'Vertical sensitivity', 'mouseSensitivityY', 0.3, 2, 0.05, x, 'Up and down compared with left and right');
      this.toggle(p, 'Invert vertical', 'invertY');
      this.select(p, 'Keyboard layout', 'controlScheme', [['mouse-throttle-ws', 'W/S throttle, A/D rudder, Q/E roll'], ['mouse', 'Shift/Ctrl throttle, W/S pitch']]);
      el('h2', '', p, 'Gamepad');
      this.slider(p, 'Stick sensitivity', 'padSensitivity', 0.4, 1.6, 0.05, x, 'How hard the jet turns at full stick');
      this.toggle(p, 'Invert stick', 'padInvertY', 'Pull back to climb');
      el('h2', '', p, 'Camera');
      this.slider(p, 'Distance', 'cameraDistance', 0.4, 1.5, 0.05, pct, 'Closer makes the jet look bigger');
      this.slider(p, 'Field of view', 'fov', 55, 100, 1, (v) => Math.round(v) + '°');
      this.toggle(p, 'Camera shake', 'cameraShake');
    } else if (this.tab === 'graphics') {
      this.select(p, 'Quality', 'quality', [['auto', 'Detect automatically'], ['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['ultra', 'Ultra']] as [QualitySetting, string][], () => this.cb.changed('quality'));
      this.slider(p, 'Resolution', 'resolutionScale', 0.5, 1.5, 0.05, pct, 'Compared with the window');
      this.toggle(p, 'Adaptive resolution', 'adaptiveResolution', 'Lowers it for a while when the frame rate drops');
      this.toggle(p, 'Show frame rate', 'showFps');
    } else if (this.tab === 'flight') {
      this.select(p, 'Flight model', 'difficulty', Object.values(DIFFICULTIES).map((d) => [d.id as DifficultyId, d.label]), () => this.cb.changed('difficulty'), DIFFICULTIES[this.settings.value.difficulty].description);
      this.select(p, 'Terrain avoidance', 'terrainAssist', [['auto', 'Warn and pull up'], ['warn', 'Warn only'], ['off', 'Off']]);
      this.toggle(p, 'Damage numbers', 'damageNumbers', 'Floating numbers on your hits');
      this.toggle(p, 'Hit camera', 'hitCam', 'X-ray of what your shots broke');
      this.toggle(p, 'Replays', 'replay', 'See how you were shot down, and the deciding kill');
    } else if (this.tab === 'hud') {
      this.select(p, 'Speed in', 'speedUnit', [['kmh', 'km/h'], ['kt', 'knots'], ['ms', 'm/s']]);
      this.slider(p, 'Size', 'hudScale', 0.8, 1.5, 0.05, pct);
      this.toggle(p, 'Pitch ladder', 'hudPitchLadder');
      this.toggle(p, 'Heading tape', 'hudHeadingTape');
      this.toggle(p, 'Flight path marker', 'hudFlightPath');
      this.toggle(p, 'Minimap', 'minimap');
    } else if (this.tab === 'audio') {
      this.slider(p, 'Effects', 'masterVolume', 0, 1, 0.05, pct);
      this.slider(p, 'Music', 'musicVolume', 0, 1, 0.05, pct);
    } else {
      this.toggle(p, 'Colour-blind safe colours', 'colorblind', 'Blue against orange. Applies when the next mission loads');
      this.toggle(p, 'Reduce motion', 'reduceMotion', 'No shake, speed streaks, glare or blinking');
      this.toggle(p, 'High-contrast HUD', 'highContrast', 'Heavier outlines and darker panels');
      el('h2', '', p, 'Saved data');
      this.button(p, 'Reset settings', () => {
        if (!window.confirm('Reset all settings to their defaults? Campaign progress and loadouts are kept.')) return;
        this.settings.reset();
        for (const k of Object.keys(this.settings.value) as (keyof Settings)[]) this.cb.changed(k);
        this.showSettings();
      }, 'btn small', 'Keeps campaign progress and loadouts');
      this.button(p, 'Erase campaign progress', () => {
        if (!window.confirm('Erase all campaign stars and times?')) return;
        this.settings.set('campaign', {});
        this.showSettings();
      }, 'btn small');
    }
  }

  private select<K extends keyof Settings>(
    parent: HTMLElement, label: string, key: K, options: [string, string][], after?: (v: string) => void, hint?: string,
  ): void {
    const row = el('div', 'row', parent);
    const l = el('label', '', row, label);
    const hintEl = hint ? el('span', 'hint', l, hint) : null;
    const sel = el('select', '', row);
    for (const [v, t] of options) {
      const op = el('option', '', sel, t);
      op.value = v;
    }
    const numeric = typeof this.settings.value[key] === 'number';
    sel.value = String(this.settings.value[key]);
    sel.addEventListener('change', () => {
      this.settings.set(key, (numeric ? Number(sel.value) : sel.value) as Settings[K]);
      if (key === 'difficulty' && hintEl) hintEl.textContent = DIFFICULTIES[sel.value as DifficultyId].description;
      after?.(sel.value);
    });
  }

  private slider<K extends keyof Settings>(
    parent: HTMLElement, label: string, key: K, min: number, max: number, step: number, fmt: (v: number) => string, hint?: string,
  ): void {
    const row = el('div', 'row', parent);
    const l = el('label', '', row, label);
    if (hint) el('span', 'hint', l, hint);
    const wrap = el('div', '', row);
    wrap.className = 'slide';
    const input = el('input', '', wrap);
    input.type = 'range';
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(this.settings.value[key]);
    const val = el('span', 'val', wrap, fmt(Number(input.value)));
    input.addEventListener('input', () => {
      val.textContent = fmt(Number(input.value));
      this.settings.set(key, Number(input.value) as Settings[K]);
    });
  }

  private toggle<K extends keyof Settings>(parent: HTMLElement, label: string, key: K, hint?: string): void {
    const row = el('div', 'row', parent);
    const l = el('label', '', row, label);
    if (hint) el('span', 'hint', l, hint);
    const t = el('button', 'toggle' + (this.settings.value[key] ? ' on' : ''), row);
    t.setAttribute('role', 'switch');
    t.setAttribute('aria-label', label);
    t.setAttribute('aria-checked', String(!!this.settings.value[key]));
    const flip = () => {
      const v = !this.settings.value[key];
      this.settings.set(key, v as Settings[K]);
      t.classList.toggle('on', v);
      t.setAttribute('aria-checked', String(v));
    };
    t.addEventListener('click', flip);
    l.addEventListener('click', flip);
  }

  // ---- crash banner ------------------------------------------------------------------------------

  showCrash(title: string, reason: string, sub: string): void {
    this.crashTitle.textContent = title;
    this.crashReason = reason;
    this.crashSub.textContent = [reason, sub].filter(Boolean).join('  ·  ');
    this.crash.classList.add('show');
  }

  updateCrash(sub: string): void {
    this.crashSub.textContent = [this.crashReason, sub].filter(Boolean).join('  ·  ');
  }

  /** Change the label of the main button (used when the browser refuses mouse capture). */
  flashPrimary(text: string): void {
    const b = this.layer.querySelector('.btn.primary b');
    if (b) b.textContent = text;
  }

  hideCrash(): void {
    this.crash.classList.remove('show');
  }
}
