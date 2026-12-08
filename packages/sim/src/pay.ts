// The 6 AM pay stub: what a night's counts (count.ts) pay, the grade against par, and the awards under it. Also what
// a whole run comes to. Plain functions of plain data, so the room, a solo page and the balance harness all agree.
// Money is in whole cents. Pay is the crew's: every line adds up what the whole crew did, and the grade is the
// crew's net against what competent harness crews earned on that night with that crew size (par.ts, written by
// node tools/balance/floor.ts --par).

import { FINAL_NIGHT, MASCOTS, perMascot } from './config.ts';
import { CUTS } from './par.ts';
import {
  type Award,
  type AwardKey,
  GRADE_AT,
  GRADES,
  type Grade,
  type GuardCounts,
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

// The net pay in cents that each grade from S to D needs on a night with a crew: the percentiles in GRADE_AT of what
// competent harness crews earned. CUTS has crews of 1, 2, 3, 4 and 6: five is halfway between four and six, and more
// than six is six. A night past the last in CUTS is the last.
const COLUMNS = [1, 2, 3, 4, 6];
export function cutsFor(night: number, crew: number): number[] {
  const row = CUTS[Math.min(Math.max(1, night), CUTS.length) - 1] ?? [],
    n = Math.min(Math.max(1, crew), 6),
    lo = row[COLUMNS.indexOf(n === 5 ? 4 : n)] ?? [],
    hi = row[COLUMNS.indexOf(n === 5 ? 6 : n)] ?? [];
  return lo.map((cents, i) => Math.round((cents + (hi[i] ?? cents)) / 2));
}

// Par is the median, B's cutoff.
const PAR_AT = GRADE_AT.indexOf(50);

// The grade for net pay against the cutoffs from cutsFor: the best one it reaches.
export function gradeFor(net: number, cuts: readonly number[]): Grade {
  const i = cuts.findIndex(cents => net >= cents);
  return GRADES[i < 0 ? GRADES.length - 1 : i] ?? 'F';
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
  const lines = stubLines(counts, crew, outcome === 'dead', hour),
    net = sum(lines, l => l.cents),
    cuts = cutsFor(night, crew);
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
    net,
    par: cuts[PAR_AT] ?? 0,
    grade: gradeFor(net, cuts),
    awards: awardsFor(counts, outcome === 'win'),
  };
}

// Two failed tries at one night as one result: the pay, counts and awards added up, and the crew of the later. The run's
// grade takes the cutoffs for that crew once per try, which is only rough if the crew changed between tries.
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
    par: a.par + b.par,
    grade: gradeFor(net, triedCuts({ night: b.night, crew: b.crew, tries })),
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
// The cutoffs a result is graded against: its night's and crew's, once for each try it adds up.
const triedCuts = (r: Pick<NightResult, 'night' | 'crew' | 'tries'>) => cutsFor(r.night, r.crew).map(c => c * r.tries);

// What a run comes to: every attempt's net, par and cutoffs added up, so a retried night is one more par to beat.
// Only a run that started at night 1 and won the last night has one; anything else is undefined.
export function runResult(run: readonly NightResult[]): RunResult | undefined {
  const [first] = run,
    last = run.at(-1);
  if (first?.night !== 1 || last?.night !== FINAL_NIGHT || last.outcome !== 'win') return undefined;
  const net = sum(run, r => r.net),
    par = sum(run, r => r.par),
    tried = run.map(triedCuts),
    cuts = GRADE_AT.slice(0, -1).map((_, i) => sum(tried, c => c[i] ?? 0));
  // Every award each guard got, then fullHouse for anyone flattened by all four over the run.
  const awards = run.flatMap(r => r.awards),
    whole = run.reduce<Record<string, GuardCounts>>((g, r) => addGuards(g, r.counts.guards), {});
  for (const [id, g] of Object.entries(whole)) if (g.flats.every(n => n > 0)) awards.push({ id, name: g.name, key: 'fullHouse' });
  return { nights: [...run], net, par, grade: gradeFor(net, cuts), awards };
}
