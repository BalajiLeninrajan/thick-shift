// Employee of the month. In a crew of two or more, each night has a best guard: the one who fixed the most faults,
// with fewer flattenings breaking a tie (bestOf). The same guard best on MONTH.nights nights in a row gets a framed
// picture on the booth wall, with their name, for the next night, and for each night after that the streak goes on.
// If they are flattened while it is up, it hangs crooked until the night ends. S.month keeps the streak for the whole
// run, and a channel's save carries it. Nothing in the sim reads it, so nothing about a night moves.

import type { NightResult } from './stats.ts';
import type { NightState, State } from './types.ts';

// crew: the fewest guards a night needs to have a best. nights: how many in a row put the frame up.
export const MONTH = { crew: 2, nights: 2 };

// The night's best guard by id and name, or undefined: a crew too small, nobody who fixed a fault, or a tie on both
// faults fixed and flattenings. A guard who left before the end is not in the running.
export function bestOf(r: NightResult): { id: string; name: string } | undefined {
  if (r.crew < MONTH.crew) return undefined;
  const flats = (n: readonly number[]) => n.reduce((a, b) => a + b, 0);
  const ranked = Object.entries(r.counts.guards)
    .filter(([, g]) => g.end !== 'left')
    .map(([id, g]) => ({ id, name: g.name, fixed: g.fixed, flats: flats(g.flats) }))
    .sort((a, b) => b.fixed - a.fixed || a.flats - b.flats);
  const [top, next] = ranked;
  if (!top || top.fixed < 1 || (next && next.fixed === top.fixed && next.flats === top.flats)) return undefined;
  return { id: top.id, name: top.name };
}

// The picture on the wall this night, if there is one.
export const framed = (S: State): NightState['month'] => (S.month && S.month.nights >= MONTH.nights ? S.month : undefined);

// Guard id was flattened: the frame hangs crooked if it is theirs.
export function knockFrame(S: NightState, id: string): void {
  const m = framed(S);
  if (m?.id === id) m.crooked = true;
}

// The night's result r is in: the streak goes on, starts again with someone else, or ends. A dev night leaves it as
// it was. Either way the frame is straight again.
export function monthEnds(S: NightState, r: NightResult): void {
  if (S.month) delete S.month.crooked;
  if (r.dev) return;
  const best = bestOf(r);
  if (!best) delete S.month;
  else S.month = { ...best, nights: S.month?.id === best.id ? S.month.nights + 1 : 1 };
}
