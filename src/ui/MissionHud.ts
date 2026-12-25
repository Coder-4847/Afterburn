import type { GoalView } from '../campaign/Mission';

function el(tag: string, cls: string, parent: HTMLElement, text = ''): HTMLElement {
  const e = document.createElement(tag);
  e.className = cls;
  if (text) e.textContent = text;
  parent.appendChild(e);
  return e;
}

interface Call { who: string; text: string; team: 'blue' | 'red'; age: number; life: number; node: HTMLElement | null }

/** Mission goals under the minimap, the radio log, and the little menu of orders for your wingmen. */
export class MissionHud {
  private goals: HTMLElement;
  private radio: HTMLElement;
  private order: HTMLElement;
  private goalText = '';
  private calls: Call[] = [];
  private queue: { who: string; text: string; team: 'blue' | 'red' }[] = [];
  private gap = 0;
  /** A radio call starts showing: play the squelch. */
  onCall: (() => void) | null = null;

  constructor(root: HTMLElement) {
    this.goals = el('div', 'hud-goals', root);
    this.radio = el('div', 'hud-radio', root);
    this.order = el('div', 'hud-orders', root);
  }

  setGoals(title: string, list: GoalView[] | null): void {
    const text = list ? title + JSON.stringify(list) : '';
    if (text === this.goalText) return;
    this.goalText = text;
    this.goals.textContent = '';
    if (!list?.length) return;
    el('b', 'gt', this.goals, title);
    for (const g of list) {
      const r = el('div', 'goal' + (g.done ? ' done' : ''), this.goals);
      el('i', '', r);
      const t = el('div', '', r);
      el('span', '', t, g.text);
      if (g.hint && !g.done) el('small', '', t, g.hint);
      if (g.progress) el('em', '', r, g.progress);
    }
  }

  say(who: string, text: string, team: 'blue' | 'red' = 'blue'): void {
    this.queue.push({ who, text, team });
    if (this.queue.length > 5) this.queue.shift();
  }

  clear(): void {
    this.queue = [];
    this.calls = [];
    this.radio.textContent = '';
    this.setGoals('', null);
    this.showOrders(null);
  }

  update(dt: number): void {
    this.gap -= dt;
    if (this.queue.length && this.gap <= 0) {
      const q = this.queue.shift()!;
      const node = el('div', 'call ' + q.team, this.radio);
      el('b', '', node, q.who);
      el('span', '', node, q.text);
      const life = 4.5 + q.text.length * 0.055;
      this.calls.push({ ...q, age: 0, life, node });
      if (this.calls.length > 3) this.calls.shift()!.node?.remove();
      this.gap = 1.2 + q.text.length * 0.035;
      this.onCall?.();
    }
    for (const c of this.calls) {
      c.age += dt;
      if (c.node) c.node.style.opacity = String(Math.min(1, c.age * 5, (c.life - c.age) * 2));
    }
    while (this.calls.length && this.calls[0].age > this.calls[0].life) this.calls.shift()!.node?.remove();
  }

  showOrders(items: { key: string; label: string; on: boolean }[] | null, title = ''): void {
    this.order.style.display = items ? 'block' : 'none';
    if (!items) return;
    this.order.textContent = '';
    el('b', 'gt', this.order, title);
    for (const i of items) {
      const r = el('div', i.on ? 'on' : '', this.order);
      el('kbd', '', r, i.key);
      el('span', '', r, i.label);
    }
  }
}
