// The pay stub's arithmetic (pay.ts) on counts made up here, and the counts a real night leaves in S.run (count.ts).
import { describe, expect, it } from 'vitest';
import { newCounts } from '../src/count.ts';
import { awardsFor, dockedOf, foldTries, fullShift, gradeDocked, gradeLasted, nightResult, RATE, runResult, stubLines } from '../src/pay.ts';
import { seeded } from '../src/random.ts';
import { joinFloor } from '../src/session.ts';
import { F, newSim, newState, startFloorNight, stepFloor } from '../src/sim.ts';
import type { GuardCounts, NightCounts, NightResult } from '../src/stats.ts';
import type { NightState } from '../src/types.ts';

const guard = (name: string, set: Partial<GuardCounts> = {}): GuardCounts => ({
  name,
  end: 'up',
  worked: 6 * F.HOUR,
  fixed: 0,
  peels: 0,
  flats: [0, 0, 0, 0],
  thrown: 0,
  bullseyes: 0,
  returned: 0,
  shaves: 0,
  torch: true,
  shut: 0,
  desk: 0,
  pages: 0,
  ...set,
});
const counts = (guards: Record<string, GuardCounts>, crew: Partial<NightCounts['crew']> = {}): NightCounts => ({
  ...newCounts(),
  guards,
  crew: { ...newCounts().crew, ...crew },
});
const night = (n: number, outcome: 'win' | 'dead', c = counts({ a: guard('A') })): NightResult =>
  nightResult(c, { night: n, crew: Object.keys(c.guards).length, outcome, t: outcome === 'win' ? 6 * F.HOUR : 100, dev: false, hour: F.HOUR });

describe('gradeDocked', () => {
  it('gives S, A and B for docked within 10, 25 and 50% of base pay, and C past that', () => {
    expect(gradeDocked(0, 3600)).toBe('S');
    expect(gradeDocked(360, 3600)).toBe('S');
    expect(gradeDocked(361, 3600)).toBe('A');
    expect(gradeDocked(900, 3600)).toBe('A');
    expect(gradeDocked(1800, 3600)).toBe('B');
    expect(gradeDocked(1801, 3600)).toBe('C');
    expect(gradeDocked(99999, 3600)).toBe('C');
  });
});

describe('gradeLasted', () => {
  it('gives C for lasting to 4 AM, D for 2 AM, and F before that', () => {
    expect(gradeLasted(4 * F.HOUR, F.HOUR)).toBe('C');
    expect(gradeLasted(4 * F.HOUR - 1, F.HOUR)).toBe('D');
    expect(gradeLasted(2 * F.HOUR, F.HOUR)).toBe('D');
    expect(gradeLasted(2 * F.HOUR - 1, F.HOUR)).toBe('F');
    expect(gradeLasted(0, F.HOUR)).toBe('F');
  });
});

describe('stubLines', () => {
  it('pays base by guard-hours worked, leaves off lines with nothing to count and docks a failed night per guard', () => {
    const c = counts({ a: guard('A', { fixed: 4, worked: 3 * F.HOUR }), b: guard('B', { worked: 3 * F.HOUR, flats: [1, 0, 0, 1] }) }, { burnt: 2 });
    const lines = stubLines(c, 2, true, F.HOUR);
    expect(lines.map(l => l.key)).toEqual(['base', 'fixed', 'burnt', 'flats', 'unfinished']);
    expect(lines.find(l => l.key === 'base')).toEqual({ key: 'base', count: 6, rate: RATE.base, cents: 6 * RATE.base });
    expect(lines.find(l => l.key === 'flats')?.count).toBe(2);
    expect(lines.find(l => l.key === 'unfinished')).toMatchObject({ count: 2, cents: 2 * RATE.unfinished });
    expect(stubLines(c, 2, false, F.HOUR).some(l => l.key === 'unfinished')).toBe(false);
  });
});

describe('awardsFor', () => {
  it('gives each guard one award at most, the rarest they earned, and a "most" award only to a clear winner', () => {
    const c = counts({
      a: guard('A', { fixed: 9, bullseyes: 1 }),
      b: guard('B', { fixed: 5, peels: 2 }),
      c: guard('C', { flats: [0, 2, 1, 0] }),
      d: guard('D', { peels: 2, shut: 90 }),
    });
    const got = Object.fromEntries(awardsFor(c, true).map(a => [a.id, a]));
    expect(got.a?.key).toBe('bullseye');
    expect(got.c).toMatchObject({ key: 'favourite', by: 1 });
    expect(got.d?.key).toBe('potato');
    // B and D tie on peels, and A, who fixed the most, already has an award.
    expect(got.b).toBeUndefined();
  });
  it('gives lights off only on a night that was won', () => {
    const c = counts({ a: guard('A', { torch: false }) });
    expect(awardsFor(c, true).map(a => a.key)).toEqual(['lightsOff']);
    expect(awardsFor(c, false)).toEqual([]);
  });
});

describe('nightResult', () => {
  it('nets the lines, grades a win on what it docked and a loss on how long it lasted, and gives awards only on a win', () => {
    const c = counts({ a: guard('A', { torch: false }) }),
      won = night(3, 'win', c),
      lost = night(3, 'dead', c);
    expect(won.net).toBe(won.lines.reduce((n, l) => n + l.cents, 0));
    expect(won).toMatchObject({ grade: 'S', tries: 1 });
    expect(lost.grade).toBe('F');
    expect(won.awards.map(a => a.key)).toEqual(['lightsOff']);
    expect(lost.net).toBeLessThan(won.net);
    expect(lost.awards).toEqual([]);
  });
  it('grades a won night by what was docked, however much fixing paid', () => {
    // Two guards flattened four times each and two boxes burnt: $32 off a $72 shift, 44%, for a B. The 20 fixes
    // still put the net well over base pay.
    const c = counts({ a: guard('A', { fixed: 10, flats: [2, 2, 0, 0] }), b: guard('B', { fixed: 10, flats: [0, 0, 2, 2] }) }, { burnt: 2 }),
      won = night(5, 'win', c);
    expect(dockedOf(won.lines)).toBe(8 * -RATE.flats + 2 * -RATE.burnt);
    expect(won.net).toBeGreaterThan(fullShift(2));
    expect(won.grade).toBe('B');
  });
});

describe('runResult', () => {
  it('adds up every attempt, failed ones too, against the base pay of the nights won, once night 5 is won from night 1', () => {
    const run = [night(1, 'win'), night(2, 'dead'), night(2, 'win'), night(3, 'win'), night(4, 'win'), night(5, 'win')];
    const r = runResult(run);
    expect(r?.net).toBe(run.reduce((s, n) => s + n.net, 0));
    expect(r?.docked).toBe(dockedOf(run[1]?.lines ?? []));
    expect(r?.base).toBe(5 * fullShift(1));
    expect(r?.grade).toBe(gradeDocked(r?.docked ?? 0, r?.base ?? 0));
    expect(runResult(run.slice(0, -1))).toBeUndefined();
    expect(runResult(run.slice(1))).toBeUndefined();
  });
  it('gives the full house to a guard flattened by all four over the run', () => {
    const by = (flats: GuardCounts['flats']) => counts({ a: guard('A', { flats }) });
    const run = [night(1, 'win', by([1, 0, 0, 0])), night(2, 'win', by([0, 1, 1, 0])), night(3, 'win'), night(4, 'win'), night(5, 'win', by([0, 0, 0, 1]))];
    expect(runResult(run)?.awards.filter(a => a.key === 'fullHouse')).toEqual([{ id: 'a', name: 'A', key: 'fullHouse' }]);
  });
});

describe('foldTries', () => {
  it('adds up two failed tries: pay, lines, counts by guard and awards', () => {
    const a = night(2, 'dead', counts({ a: guard('A', { fixed: 2, flats: [1, 0, 0, 0] }) }, { burnt: 1 })),
      b = night(2, 'dead', counts({ a: guard('A', { fixed: 3, flats: [0, 1, 0, 0] }), b: guard('B') })),
      f = foldTries(a, b);
    expect(f).toMatchObject({ night: 2, outcome: 'dead', tries: 2, crew: 2, net: a.net + b.net, t: b.t, grade: b.grade });
    expect(f.counts.guards.a).toMatchObject({ fixed: 5, flats: [1, 1, 0, 0], worked: 12 * F.HOUR });
    expect(f.counts.crew.burnt).toBe(1);
    expect(f.lines.reduce((n, l) => n + l.cents, 0)).toBe(f.net);
    expect(f.lines.find(l => l.key === 'unfinished')?.count).toBe(3);
  });
});

describe('a night in S.run', () => {
  it('adds one result as the night ends, with a sample every sixth of an hour, keeps the graph of only the last and folds failed tries', () => {
    const sim = newSim({ rng: seeded(3), now: 0 }),
      S = newState('TEST');
    joinFloor(sim, S, 'g1');
    startFloorNight(sim, S, 1);
    S.dev = { god: true };
    const T = S as NightState;
    let now = 0;
    while (T.phase === 'play') {
      now += 100;
      stepFloor(sim, T, now);
    }
    expect(T.run).toHaveLength(1);
    const [r] = T.run;
    expect(r).toMatchObject({ v: 1, night: 1, crew: 1, outcome: 'win', dev: true });
    expect(r?.counts.samples).toHaveLength(36);
    expect(r?.counts.guards.g1?.worked).toBeCloseTo(6 * F.HOUR, 0);
    startFloorNight(sim, T, 2);
    expect(T.run[0]?.counts.samples).toEqual([]);
    // Two failed tries at night 2, then a third starting: the first two are one result.
    T.run.push({ ...(T.run[0] as NightResult), night: 2, outcome: 'dead' }, { ...(T.run[0] as NightResult), night: 2, outcome: 'dead' });
    startFloorNight(sim, T, 2);
    expect(T.run.map(r => [r.night, r.outcome, r.tries])).toEqual([
      [1, 'win', 1],
      [2, 'dead', 2],
    ]);
    expect(JSON.parse(JSON.stringify(T.run))).toEqual(T.run);
  });
});
