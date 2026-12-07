// How a run ends, at 6 AM on the last night (stepFloor). A crew that has put the whole log back together, with every
// night graded A or S, has the true ending: they take flowers to Wes's grave, beside Amy's. Short of that, the night
// does not end there: the breaker boxes go one after another, starting from the Arcade's, the one Wes died at, and
// BURN.end seconds later the fire takes the crew. A crew that all goes flat before then is taken by it too.

import { defined } from './check.ts';
import { closeNight, newCounts } from './count.ts';
import { allPinned, KEEPSAKES, NOTICE } from './log.ts';
import { BOXES, dist } from './map.ts';
import { runResult } from './pay.ts';
import { breakOut, emit, F, FAULT, type Sim } from './sim.ts';
import { gradeRank, type NightResult } from './stats.ts';
import type { Ending, NightState, State } from './types.ts';

// gap: seconds between one box going and the next. end: seconds from the first to the last of the crew.
export const BURN = { gap: 0.7, end: 25 };
// The boxes in the order they go: nearest the Arcade's first, which is the one the death notice lies under.
const ARCADE = defined(
  KEEPSAKES.find(k => k.id === NOTICE),
  "Wes's death notice"
);
const ORDER = BOXES.map((box, i) => ({ i, d: dist(box, ARCADE) }))
  .sort((a, b) => a.d - b.d)
  .map(o => o.i);

// How far the fire has got, 0 to 1, and 0 before it starts. A night saved before the fire has no S.burn.
export const burnF = (S: State): number => ((S.burn ?? -1) < 0 ? 0 : Math.min(1, (S.t - (S.burn ?? 0)) / BURN.end));

// Every night won graded A or S, in a run from night 1 with no dev cheat in it. A night lost and retried does not count
// against it: only its win does.
export const topGraded = (results: readonly NightResult[]): boolean =>
  !!runResult(results) && results.every(r => !r.dev && (r.outcome !== 'win' || gradeRank(r.grade) <= gradeRank('A')));

// Where the run's ending is decided. The last night is won at 6 AM, so it is closed and graded first.
// The fire counts into a tally of its own that goes nowhere: openNight would also drop the last night's graph from
// the run card.
export function dawn(S: NightState): void {
  closeNight(S, F.HOUR);
  if (allPinned(S) && topGraded(S.run ?? [])) {
    endRun(S, 'flowers');
    return;
  }
  S.tally = newCounts();
  burn(S);
}

export function burn(S: NightState): void {
  S.burn = S.t;
  emit(S, 'fire');
}

export function endRun(S: NightState, how: Ending): void {
  S.phase = 'won';
  S.ending = how;
  emit(S, 'end', { how });
}

// Every step of the fire: the next box goes, already burning with its room dark, and one a guard has fixed goes again.
// Set burning here rather than aged into it, so the fire's boxes are not counted as the crew's or toasted one by one.
export function stepBurn(sim: Sim, S: NightState): void {
  if (S.burn < 0) return;
  if (burnF(S) >= 1) {
    endRun(S, 'fire');
    return;
  }
  const due = Math.min(ORDER.length, Math.floor((S.t - S.burn) / BURN.gap) + 1);
  for (let j = 0; j < due; j++) {
    const i = defined(ORDER[j], `box ${j} of the fire`);
    if (S.faults[i]) continue;
    breakOut(sim, S, i);
    const f = S.faults[i];
    if (f) Object.assign(f, { at: S.t - FAULT.scar, burnt: true });
  }
}
