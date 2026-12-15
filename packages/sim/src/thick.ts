// Thick guards: a crew that is paid well eats well, and it goes to the rear, as it has on the mascots. After a night
// graded S every guard in the crew is one step thicker, up to THICK.max. A night graded D or F puts everyone back to
// normal, A, B and C hold, and a dev night changes nothing. S.thick keeps each guard's steps by id for the whole run,
// so every screen draws the same guards and a channel's save carries it. With no S.thick, as in a new run, everyone is
// normal. Only the pictures read it: the sim's guards keep PLAYER_R, so nothing about a night moves.

import { gradeRank, type NightResult } from './stats.ts';
import type { NightState, State } from './types.ts';

// max: the most steps a guard gets. What a step looks like is the game's (guard.ts).
export const THICK = { max: 3 };

// How many steps thicker guard id is. A guard S.thick has no entry for, and any guard in a room saved before it, is 0.
export const thickOf = (S: State, id: string): number => S.thick?.[id] ?? 0;

// The night's result r is in: thicken, hold or reset the crew in the room as it ended.
export function thicken(S: NightState, r: NightResult): void {
  if (r.dev) return;
  const rank = gradeRank(r.grade);
  if (rank >= gradeRank('D')) delete S.thick; // no entry is normal
  if (rank !== gradeRank('S')) return;
  const thick = { ...S.thick };
  for (const p of S.players) thick[p.id] = Math.min(THICK.max, (thick[p.id] ?? 0) + 1);
  S.thick = thick;
}
