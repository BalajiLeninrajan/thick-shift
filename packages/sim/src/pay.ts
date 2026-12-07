// The 6 AM pay stub: what a night's counts (count.ts) pay, the grade against par, and the awards under it. Plain functions of plain data, so the room, a solo page and the balance harness all agree.
// Money is in whole cents. Pay is the crew's: every line adds up what the whole crew did, and the grade is the
// crew's net against what competent harness crews earned on that night with that crew size (par.ts, written by
// node tools/balance/floor.ts --par).

import { MASCOTS } from './config.ts';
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
  type StubLine,
} from './stats.ts';

// Cents per one of each line's count. base: per guard-hour worked. capLost: per percent of ceiling. doors: per
// door-minute. unfinished: per guard, on a night everyone went flat in. A deduction is negative.
// Tuned with the balance harness: base pay is most of a night's pay, so lasting the night is what pays, and no
// deduction is so steep that a crew which fights on loses more than one that gives up early.
export const RATE: Record<LineKey, number> = {
  base: 600,
  fixed: 300,
  peels: 500,
  thrown: -50,
  burnt: -400,
  capLost: -50,
  flats: -200,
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
// guard with strictly more than anyone else, if they have no award yet.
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
