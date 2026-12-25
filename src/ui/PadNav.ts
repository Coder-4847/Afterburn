import type { Input } from '../core/Input';

const SEL = 'button, select, input, [data-nav]';

/** Lets a gamepad drive the HTML menus: the stick or d-pad moves to the nearest control in that direction, A presses, B goes back. */
export class PadNav {
  private hold = 0;
  private last = '';

  constructor(private root: HTMLElement, private input: Input) {}

  private items(): HTMLElement[] {
    return [...this.root.querySelectorAll<HTMLElement>(SEL)].filter((e) => e.offsetParent !== null && !(e as HTMLButtonElement).disabled);
  }

  update(dt: number): void {
    const i = this.input;
    if (!i.padActive) {
      this.last = '';
      return;
    }
    const s = i.stick;
    const dir = i.padPressed(12) || s.ly < -0.45 ? 'u' : i.padPressed(13) || s.ly > 0.45 ? 'd' : i.padPressed(14) || s.lx < -0.45 ? 'l' : i.padPressed(15) || s.lx > 0.45 ? 'r' : '';
    this.hold -= dt;
    if (dir && (dir !== this.last || this.hold <= 0)) {
      this.hold = dir === this.last ? 0.13 : 0.36;
      this.move(dir);
    }
    this.last = dir;
    const cur = document.activeElement as HTMLElement | null;
    if (i.padPressed(0) && cur && this.root.contains(cur)) {
      if (cur instanceof HTMLSelectElement) this.step(cur, 1, true);
      else cur.click();
    } else if (i.padPressed(1)) this.root.querySelector<HTMLElement>('[data-back]')?.click();
    if (Math.abs(s.ry) > 0.2) {
      const pane = [...this.root.querySelectorAll<HTMLElement>('[data-scroll]')].find((e) => e.offsetParent !== null);
      if (pane) pane.scrollTop += s.ry * 900 * dt;
    }
  }

  private step(e: HTMLSelectElement, by: number, wrap = false): void {
    const n = e.options.length;
    const k = e.selectedIndex + by;
    e.selectedIndex = wrap ? (k + n) % n : Math.max(0, Math.min(n - 1, k));
    e.dispatchEvent(new Event('change'));
  }

  private move(dir: string): void {
    const list = this.items();
    if (!list.length) return;
    const cur = document.activeElement as HTMLElement;
    if (!list.includes(cur)) {
      (list.find((e) => e.classList.contains('primary')) ?? list[0]).focus();
      return;
    }
    const by = dir === 'r' ? 1 : -1;
    if ((dir === 'l' || dir === 'r') && cur instanceof HTMLSelectElement) return this.step(cur, by);
    if ((dir === 'l' || dir === 'r') && cur instanceof HTMLInputElement && cur.type === 'range') {
      if (by > 0) cur.stepUp();
      else cur.stepDown();
      cur.dispatchEvent(new Event('input'));
      return;
    }
    const a = cur.getBoundingClientRect();
    const ax = a.left + a.width / 2;
    const ay = a.top + a.height / 2;
    let best: HTMLElement | null = null;
    let bs = Infinity;
    for (const e of list) {
      if (e === cur) continue;
      const r = e.getBoundingClientRect();
      const dx = r.left + r.width / 2 - ax;
      const dy = r.top + r.height / 2 - ay;
      const along = dir === 'u' ? -dy : dir === 'd' ? dy : dir === 'l' ? -dx : dx;
      if (along < 4) continue;
      // overlapping in the other axis counts as straight ahead
      const vertical = dir === 'u' || dir === 'd';
      const off = vertical ? Math.max(0, r.left - a.right, a.left - r.right) : Math.max(0, r.top - a.bottom, a.top - r.bottom);
      const s = along + off * 3 + (vertical ? Math.abs(dx) : Math.abs(dy)) * 0.15;
      if (s < bs) {
        bs = s;
        best = e;
      }
    }
    if (best) {
      best.focus();
      best.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }
}
