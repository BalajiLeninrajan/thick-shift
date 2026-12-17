// What the rooms tell PostHog about how a crew played: a night's pay stub and counts when it ends, a night nobody
// finished, and a run that reached its ending. Plain functions of S, so they run outside a Worker too.

import { dockedOf, FINAL_NIGHT, fullShift, isNight, type LineKey, MASC, MASCOTS, type NightCounts, RATE, runResult } from '@thick-shift/sim';
import type { State } from '@thick-shift/sim/types';

// What a night's counts say about how the crew played, for PostHog. flats_<mascot>:
// flattenings by each. encounters: which came up, and encounter_counts how often. timeline: when faults broke out,
// boxes burnt, guards went down (by: the mascot) and the power went and came back, the first MARKS_MAX of them.
// guards_seen: everyone who played any of it. pages: log pages picked up. guard_stats: each guard's night, without
// their name; its end only once the night has ended, which is when the sim sets it.
function tallyOf(c: NightCounts, ended = true): Record<string, unknown> {
  const guards = Object.values(c.guards),
    seen = c.crew.encounters ?? {};
  return {
    ...Object.fromEntries(MASCOTS.map(i => [`flats_${MASC[i].name.split(' ').at(-1)?.toLowerCase()}`, guards.reduce((n, g) => n + g.flats[i], 0)])),
    encounters: Object.keys(seen),
    encounter_counts: seen,
    timeline: c.marks.map(m => ({ t: m.t, k: m.k, ...(m.i !== undefined && { by: MASC[m.i].name }) })),
    first_flat: c.marks.find(m => m.k === 'flat')?.t ?? null,
    guards_seen: guards.length,
    pages: guards.reduce((n, g) => n + g.pages, 0),
    guard_stats: guards.map(g => ({
      ...(ended && { end: g.end }),
      worked: tenth(g.worked),
      fixed: g.fixed,
      peels: g.peels,
      flats: g.flats.reduce((n, f) => n + f, 0),
      thrown: g.thrown,
      bullseyes: g.bullseyes,
      shaves: g.shaves,
      shut: tenth(g.shut),
      desk: tenth(g.desk),
      torch: g.torch,
      pages: g.pages,
    })),
  };
}

// The night's pay stub for PostHog, to see how well real crews play and check the grade cutoffs against them. Money is
// in cents. net and grade as on the stub; docked, everything it took off; base, a full shift's base pay for the crew;
// docked_share, docked over base, which grades a won night (DOCKED_AT). Every line's count and cents under its key in snake_case, 0 for a line the stub left off (base counts
// guard-hours). attempt: which try at this night it was. power and cap: where they ended, in percent. left: guards
// who left before the end; joined_late, ones who stayed but came in more than LATE_S after it started. Then the
// counts (tallyOf). Nothing for a night a dev cheat was used in.
export function payOf(S: State): Record<string, unknown> {
  const run = S.run ?? [],
    r = run.at(-1);
  if (!r || r.dev) return {};
  const guards = Object.values(r.counts.guards),
    docked = dockedOf(r.lines),
    base = fullShift(r.crew),
    lines = new Map(r.lines.map(l => [l.key, l])),
    [power, cap] = r.counts.samples.at(-1) ?? [];
  return {
    net: r.net,
    grade: r.grade,
    docked,
    base,
    docked_share: share(docked, base),
    crew: r.crew,
    attempt: run.filter(x => x.night === r.night).reduce((n, x) => n + x.tries, 0),
    ...Object.fromEntries(
      (Object.keys(RATE) as LineKey[]).flatMap(k => [
        [snake(k), lines.get(k)?.count ?? 0],
        [`${snake(k)}_cents`, lines.get(k)?.cents ?? 0],
      ])
    ),
    power,
    cap,
    awards: r.awards.map(a => a.key),
    left: guards.filter(g => g.end === 'left').length,
    joined_late: guards.filter(g => g.end !== 'left' && g.worked < r.t - LATE_S).length,
    ...tallyOf(r.counts),
  };
}
const LATE_S = 10;
const tenth = (n: number) => Math.round(n * 10) / 10;

// A night nobody finished, for PostHog: the counts so far (tallyOf), and whether night 5's fire had started, whose
// counts go nowhere. dev: a dev cheat was on.
export function abandonedOf(S: State): Record<string, unknown> {
  if (!isNight(S)) return {};
  return { fire: S.burn >= 0, dev: !!S.dev, ...(S.burn < 0 && tallyOf(S.tally, false)) };
}

// A run that reached its ending, for PostHog. ending: fire or flowers. from_night: the night the run's results start
// at, which is over 1 for a run carried on from before the saves kept every night. tries: attempts at each night, 1
// to FINAL_NIGHT. grades: each won night's grade, in order. net, docked, base, docked_share and grade: the whole run's,
// as its card shows them, when it has one (runResult). dev: a dev cheat was used on some night.
export function runOf(S: State): Record<string, unknown> {
  const run = S.run ?? [],
    whole = runResult(run),
    tries = Array.from({ length: FINAL_NIGHT }, (_, i) => run.filter(r => r.night === i + 1).reduce((n, r) => n + r.tries, 0));
  return {
    ending: isNight(S) ? S.ending : undefined,
    from_night: run[0]?.night,
    tries,
    retries: tries.reduce((n, k) => n + Math.max(0, k - 1), 0),
    grades: run.filter(r => r.outcome === 'win').map(r => r.grade),
    dev: run.some(r => r.dev),
    ...(whole && { net: whole.net, docked: whole.docked, base: whole.base, docked_share: share(whole.docked, whole.base), grade: whole.grade }),
  };
}
const share = (docked: number, base: number) => (base > 0 ? Math.round((100 * docked) / base) / 100 : null);
const snake = (key: string) => key.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
