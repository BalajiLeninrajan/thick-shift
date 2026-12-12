// Thick guards: a crew that is paid well eats well. After a night graded A or S every guard in the crew is one step
// thicker, up to THICK.max. A night graded D or F puts everyone back to normal, B and C hold, and a dev night changes
// nothing. S.thick keeps each guard's steps by id for the whole run, so every screen draws the same guards and a
// channel's save carries it. With no S.thick, as in a new run, everyone is normal. Only the pictures read it: the
// sim's guards keep PLAYER_R, so nothing about a night moves.

import { gradeRank, type NightResult } from './stats.ts';
import type { NightState, State } from './types.ts';

// max: the most steps a guard gets. step: how much wider and deeper each step draws them, height unchanged.
export const THICK = { max: 4, step: 0.08 };

// How many steps thicker guard id is. A guard S.thick has no entry for, and any guard in a room saved before it, is 0.
export const thickOf = (S: State, id: string): number => S.thick?.[id] ?? 0;
// What a guard id's width and depth are multiplied by.
export const girth = (S: State, id: string): number => 1 + THICK.step * thickOf(S, id);

// The night's result r is in: thicken, hold or reset the crew in the room as it ended. Returns the ids of the guards
// who got thicker, for the stub's remarks.
export function thicken(S: NightState, r: NightResult): string[] {
  if (r.dev) return [];
  const rank = gradeRank(r.grade);
  if (rank >= gradeRank('D')) {
    delete S.thick; // no entry is normal
    return [];
  }
  if (rank > gradeRank('A')) return [];
  const thick = { ...S.thick },
    grew: string[] = [];
  for (const p of S.players) {
    const n = thick[p.id] ?? 0;
    if (n >= THICK.max) continue;
    thick[p.id] = n + 1;
    grew.push(p.id);
  }
  S.thick = thick;
  return grew;
}
