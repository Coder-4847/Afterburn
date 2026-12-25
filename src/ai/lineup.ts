import type { AiLineup, AiSkillId } from '../core/Settings';
import type { Team } from '../weapons/types';

/** Who you meet: the choice in mission setup, turned into a skill for each pilot. */
export const LINEUPS: Record<AiLineup, { label: string; desc: string }> = {
  rookie: { label: 'Rookies', desc: 'New pilots. They fix on one target, notice you late, turn flat and waste ammunition.' },
  mixed: { label: 'Mixed', desc: 'Mostly rookies and regulars, led by an ace marked with a star. Find the ace first.' },
  ace: { label: 'Aces', desc: 'They manage speed, yo-yo out of an overshoot, scissor when you are behind, and work in pairs.' },
  elite: { label: 'Elite aces', desc: 'Aces with no weak side: fast reactions, straight shooting, signature moves.' },
};

/** Skill of the pilot in a given seat. In a mixed fight each side has one leader; on Blue that is you, so your wingmen are good hands. */
export function pilotSkill(l: AiLineup, team: Team, index: number): AiSkillId {
  if (l !== 'mixed') return l;
  if (team === 'red') return index % 5 === 0 ? 'ace' : index % 5 === 2 ? 'regular' : 'rookie';
  return index % 5 === 3 ? 'ace' : index % 2 === 0 ? 'regular' : 'rookie';
}

/** How well ships and flak shoot. */
export function gunnerySkill(l: AiLineup): AiSkillId {
  return l === 'mixed' ? 'regular' : l === 'elite' ? 'veteran' : l;
}

const NAMES: Record<Team, string[]> = {
  blue: ['Saber', 'Falcon', 'Hatch', 'Jester', 'Dusty', 'Comet', 'Brick', 'Echo', 'Lancer', 'Tango', 'Slate', 'Wolf', 'Piper'],
  red: ['Volkov', 'Cobra', 'Zhao', 'Sokol', 'Dragan', 'Kestrel', 'Lin', 'Orlov', 'Viktor', 'Tiger', 'Petrov', 'Han', 'Raven'],
};

export const callsign = (team: Team, index: number): string => NAMES[team][index % NAMES[team].length];
