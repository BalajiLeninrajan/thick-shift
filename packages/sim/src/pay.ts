// The 6 AM pay stub: what a night's counts (count.ts) pay, the grade, and the awards under it. Also what
// a whole run comes to. Plain functions of plain data, so the room, a solo page and the balance harness all agree.
// Money is in whole cents. Pay is the crew's: every line adds up what the whole crew did. The grade is how clean the
// night was, not how much it paid: fixes and peels pay, but only deductions move the grade (gradeFor).

import { FINAL_NIGHT, MASCOTS, perMascot } from './config.ts';
import {
  type Award,
  type AwardKey,
  DOCKED_AT,
  GRADES,
  type Grade,
  type GuardCounts,
  LASTED_AT,
  type LineKey,
  type NightCounts,
  type NightResult,
  type RunResult,
  type StubLine,
} from './stats.ts';

// Cents per one of each line's count. base: per guard-hour worked. capLost: per percent of ceiling. doors: per
// door-minute. unfinished: per guard, on a night everyone went flat in. A deduction is negative.
// Tuned with the balance harness: base pay is most of a night's pay, so lasting the night is what pays, and no
// deduction is so steep that a crew which fights on loses more than one that gives up early.
export const RATE: Record<LineKey, number> = {
  base: 600,
  fixed: 300,
  peels: 100,
  thrown: -50,
  burnt: -400,
  capLost: -50,
  flats: -300,
  doors: -200,
  unfinished: -500,
};

const sum = <T>(list: readonly T[], f: (v: T) => number) => list.reduce((s, v) => s + f(v), 0);
const two = (n: number) => Math.round(n * 100) / 100;

// Hours in a full shift, midnight to 6 AM.
export const SHIFT_HOURS = 6;
// A full shift's base pay for a crew: what a night's deductions are measured against.
export const fullShift = (crew: number): number => Math.max(1, crew) * SHIFT_HOURS * RATE.base;
// Everything a stub took off, in cents, as a positive number.
export const dockedOf = (lines: readonly StubLine[]): number => -sum(lines, l => Math.min(0, l.cents));

// A won night's or run's grade: S, A or B for docked within that share of base (DOCKED_AT), else C.
export function gradeDocked(docked: number, base: number): Grade {
  const i = DOCKED_AT.findIndex(at => docked <= at * base);
  return GRADES[i < 0 ? DOCKED_AT.length : i] ?? 'C';
}
// A night everyone went flat in, t seconds in: C or D for lasting the hours in LASTED_AT, else F. hour: seconds per
// in-game hour (F.HOUR).
export function gradeLasted(t: number, hour: number): Grade {
  const i = LASTED_AT.findIndex(h => t >= h * hour);
  return GRADES[i < 0 ? GRADES.length - 1 : DOCKED_AT.length + i] ?? 'F';
}
// A night's grade, from how it ended.
export function gradeFor(r: Pick<NightResult, 'outcome' | 't' | 'crew' | 'lines'>, hour: number): Grade {
  return r.outcome === 'win' ? gradeDocked(dockedOf(r.lines), fullShift(r.crew)) : gradeLasted(r.t, hour);
}

// The lines of a night's stub. Base pay is always there; any other line with nothing to count is left off.
export function stubLines(c: NightCounts, crew: number, dead: boolean, hour: number): StubLine[] {
  const guards = Object.values(c.guards),
    count: Record<LineKey, number> = {
      base: two(sum(guards, g => g.worked) / hour),
      fixed: sum(guards, g => g.fixed),
      peels: sum(guards, g => g.peels),
      thrown: sum(guards, g => g.thrown),
      burnt: c.crew.burnt,
      capLost: c.crew.capLost,
      flats: sum(guards, g => sum(g.flats, n => n)),
      doors: two(c.crew.doors / 60),
      unfinished: dead ? Math.max(1, crew) : 0,
    };
  return (Object.keys(RATE) as LineKey[]).flatMap(key => {
    const n = count[key];
    return key === 'base' || n ? [{ key, count: n, rate: RATE[key], cents: Math.round(n * RATE[key]) }] : [];
  });
}

/* ---------- awards ---------- */

// The awards, rarest first: each guard gets the first they qualify for and no more. A "most" award goes to the one
// guard with strictly more than anyone else, if they have no award yet. fullHouse is for the run only (runResult).
type Rule = { key: AwardKey; most?: (g: GuardCounts) => number; min?: number; has?: (g: GuardCounts, won: boolean) => boolean };
const RULES: Rule[] = [
  { key: 'archivist', has: g => g.pages > 0 },
  { key: 'bullseye', has: g => g.bullseyes > 0 },
  { key: 'favourite', has: g => g.flats.some(n => n >= 2) },
  { key: 'lightsOff', has: (g, won) => won && !g.torch && g.end !== 'left' },
  { key: 'returned', has: g => g.returned >= 3 },
  { key: 'shave', has: g => g.shaves > 0 },
  { key: 'desk', has: g => g.desk > g.worked / 2 },
  { key: 'potato', most: g => g.shut, min: 60 },
  { key: 'samaritan', most: g => g.peels, min: 1 },
  { key: 'electrician', most: g => g.fixed, min: 3 },
];

export function awardsFor(c: NightCounts, won: boolean): Award[] {
  const all = Object.entries(c.guards),
    out = new Map<string, Award>();
  const give = (id: string, g: GuardCounts, key: AwardKey) => {
    const award: Award = { id, name: g.name, key };
    // Named after the mascot that flattened them twice or more: the one that did it most.
    if (key === 'favourite') {
      const by = MASCOTS.reduce((a, i) => (g.flats[i] > g.flats[a] ? i : a));
      award.by = by;
    }
    out.set(id, award);
  };
  for (const rule of RULES) {
    if (rule.has) {
      for (const [id, g] of all) if (!out.has(id) && rule.has(g, won)) give(id, g, rule.key);
      continue;
    }
    const most = rule.most;
    if (!most) continue;
    const ranked = [...all].sort((a, b) => most(b[1]) - most(a[1])),
      [top, next] = ranked;
    if (!top || most(top[1]) < (rule.min ?? 0) || (next && most(next[1]) === most(top[1])) || out.has(top[0])) continue;
    give(top[0], top[1], rule.key);
  }
  return [...out.values()];
}

/* ---------- a night and a run ---------- */

export interface NightInfo {
  night: number;
  crew: number; // guards in the room at the end
  outcome: 'win' | 'dead';
  t: number;
  dev: boolean;
  hour: number; // seconds per in-game hour (F.HOUR)
}

export function nightResult(counts: NightCounts, { night, crew, outcome, t, dev, hour }: NightInfo): NightResult {
  const lines = stubLines(counts, crew, outcome === 'dead', hour);
  return {
    v: 1,
    night,
    crew,
    outcome,
    t,
    tries: 1,
    dev,
    counts,
    lines,
    net: sum(lines, l => l.cents),
    grade: gradeFor({ outcome, t, crew, lines }, hour),
    awards: awardsFor(counts, outcome === 'win'),
  };
}

// Two failed tries at one night as one result: the pay, counts and awards added up, and the crew, time and grade of the
// later.
export function foldTries(a: NightResult, b: NightResult): NightResult {
  const guards = addGuards(a.counts.guards, b.counts.guards),
    crew = { ...b.counts.crew };
  for (const k of ['burnt', 'capLost', 'doors'] as const) crew[k] = two(a.counts.crew[k] + crew[k]);
  const both = [...a.lines, ...b.lines],
    lines = (Object.keys(RATE) as LineKey[]).flatMap(key => {
      const of = both.filter(l => l.key === key);
      return of.length ? [{ key, count: two(sum(of, l => l.count)), rate: RATE[key], cents: sum(of, l => l.cents) }] : [];
    }),
    net = a.net + b.net,
    tries = a.tries + b.tries;
  return {
    ...b,
    tries,
    dev: a.dev || b.dev,
    counts: { crew, guards, samples: [], marks: [] },
    lines,
    net,
    awards: [...a.awards, ...b.awards],
  };
}
// Two sets of counts by guard id as one: a guard in both gets the two added up, with the later name and end.
function addGuards(a: Record<string, GuardCounts>, b: Record<string, GuardCounts>): Record<string, GuardCounts> {
  const guards = { ...a };
  for (const [id, y] of Object.entries(b)) {
    const x = guards[id];
    if (!x) {
      guards[id] = y;
      continue;
    }
    const g = { ...y, flats: perMascot(i => x.flats[i] + y.flats[i]), torch: x.torch || y.torch };
    for (const k of ['worked', 'fixed', 'peels', 'thrown', 'bullseyes', 'returned', 'shaves', 'shut', 'desk', 'pages'] as const) g[k] = two(x[k] + y[k]);
    guards[id] = g;
  }
  return guards;
}
// What a run comes to: every attempt's net and deductions added up, against the full-shift base pay of the nights won.
// Only a run that started at night 1 and won the last night has one; anything else is undefined.
export function runResult(run: readonly NightResult[]): RunResult | undefined {
  const [first] = run,
    last = run.at(-1);
  if (first?.night !== 1 || last?.night !== FINAL_NIGHT || last.outcome !== 'win') return undefined;
  const net = sum(run, r => r.net),
    docked = sum(run, r => dockedOf(r.lines)),
    base = sum(run, r => (r.outcome === 'win' ? fullShift(r.crew) : 0));
  // Every award each guard got, then fullHouse for anyone flattened by all four over the run.
  const awards = run.flatMap(r => r.awards),
    whole = run.reduce<Record<string, GuardCounts>>((g, r) => addGuards(g, r.counts.guards), {});
  for (const [id, g] of Object.entries(whole)) if (g.flats.every(n => n > 0)) awards.push({ id, name: g.name, key: 'fullHouse' });
  return { nights: [...run], net, docked, base, grade: gradeDocked(docked, base), awards };
}
