import type { Order } from './Pilot';

/** What you can tell your wingmen, in menu order. */
export const ORDERS: { id: Order; label: string }[] = [
  { id: 'attack', label: 'Attack my target' },
  { id: 'cover', label: 'Cover me' },
  { id: 'form', label: 'Form up on my wing' },
  { id: 'free', label: 'Weapons free' },
];

const pick = (a: string[]): string => a[Math.floor(Math.random() * a.length)];

/** The wingman's answer. */
export function orderReply(o: Order, ground: boolean, armed: boolean, target: string): string {
  const t = target.replace(/ ?★+/, '');
  if (o === 'attack' && ground && !armed) return 'Nothing left to drop on that, lead.';
  if (o === 'attack') return pick([`Going in on ${t}.`, `${t}, copy. Attacking.`, `I have ${t}. In hot.`]);
  if (o === 'cover') return pick(['On your six. Nobody gets behind you.', 'Copy, covering you.', 'I have your back.']);
  if (o === 'form') return pick(['Forming up.', 'Coming back to your wing.', 'On your wing in a moment.']);
  return pick(['Weapons free, copy.', 'Finally. Going hunting.', 'Copy, picking my own fights.']);
}
