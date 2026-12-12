// Employee of the month (src/month.ts): the night's best guard, the frame after two nights in a row, the frame hanging
// crooked once its guard is flattened, and the streak carried through the run and its save.
import { describe, expect, it } from 'vitest';
import { defined } from '../src/check.ts';
import { FLAN } from '../src/config.ts';
import { closeNight, guardCounts, newCounts } from '../src/count.ts';
import { bestOf, framed, knockFrame, MONTH, monthEnds } from '../src/month.ts';
import { nightResult } from '../src/pay.ts';
import { seeded } from '../src/random.ts';
import { joinFloor, pickupFloor, runSave } from '../src/session.ts';
import { brainOf, F, newSim, newState, restartFloor, type Sim, startFloorNight, stepFloor } from '../src/sim.ts';
import type { GuardCounts, NightResult } from '../src/stats.ts';
import type { NightState } from '../src/types.ts';

// A night for guards a, b and c, named A, B and C.
function start(ids = ['a', 'b', 'c']): { sim: Sim; S: NightState } {
  const sim = newSim({ rng: seeded(3), now: 0 });
  const S = newState('TEST');
  for (const id of ids) joinFloor(sim, S, id, { id, name: id.toUpperCase() });
  startFloorNight(sim, S, 1);
  return { sim, S };
}
// A night's result where each guard fixed and was flattened as given: [fixed, flats], or 'left' for one who went.
type Did = [fixed: number, flats: number] | 'left';
function result(did: Record<string, Did>, dev = false): NightResult {
  const c = newCounts();
  for (const [id, d] of Object.entries(did)) {
    const g = guardOf(id);
    if (d === 'left') g.end = 'left';
    else Object.assign(g, { fixed: d[0], flats: [d[1], 0, 0, 0] });
    c.guards[id] = g;
  }
  const crew = Object.values(did).filter(d => d !== 'left').length;
  return nightResult(c, { night: 1, crew, outcome: 'win', t: 6 * F.HOUR, dev, hour: F.HOUR });
}
// A guard's counts as a night starts them.
function guardOf(id: string): GuardCounts {
  const { S } = start([id]);
  return defined(guardCounts(S, id), id);
}

describe('bestOf', () => {
  it('is the guard who fixed the most faults', () => {
    expect(bestOf(result({ a: [2, 0], b: [5, 3], c: [1, 0] }))).toEqual({ id: 'b', name: 'B' });
  });

  it('breaks a tie on faults with fewer flattenings, and has nobody if that ties too', () => {
    expect(bestOf(result({ a: [4, 2], b: [4, 1] }))?.id).toBe('b');
    expect(bestOf(result({ a: [4, 1], b: [4, 1], c: [0, 0] }))).toBeUndefined();
  });

  it('has nobody for a guard alone, a night nobody fixed anything, or a guard who left', () => {
    expect(bestOf(result({ a: [6, 0] }))).toBeUndefined();
    expect(bestOf(result({ a: [0, 0], b: [0, 1] }))).toBeUndefined();
    expect(bestOf(result({ a: [9, 0], b: 'left', c: [1, 0] }))?.id).toBe('a');
    expect(bestOf(result({ a: 'left', b: [2, 0], c: [1, 0] }))?.id).toBe('b');
    expect(bestOf(result({ a: [9, 0], b: 'left' }))).toBeUndefined(); // a crew of one by the end
  });
});

describe('monthEnds', () => {
  it('puts the frame up once the same guard is best two nights in a row, and keeps it up while they stay best', () => {
    const { S } = start();
    monthEnds(S, result({ a: [3, 0], b: [1, 0] }));
    expect(S.month).toEqual({ id: 'a', name: 'A', nights: 1 });
    expect(framed(S)).toBeUndefined();
    monthEnds(S, result({ a: [2, 0], b: [1, 0] }));
    expect(framed(S)).toEqual({ id: 'a', name: 'A', nights: MONTH.nights });
    monthEnds(S, result({ a: [5, 0], b: [1, 0] }));
    expect(framed(S)?.nights).toBe(3);
  });

  it('starts again with someone else best, and ends with nobody best', () => {
    const { S } = start();
    monthEnds(S, result({ a: [3, 0], b: [1, 0] }));
    monthEnds(S, result({ a: [3, 0], b: [1, 0] }));
    monthEnds(S, result({ a: [1, 0], b: [3, 0] }));
    expect(S.month).toEqual({ id: 'b', name: 'B', nights: 1 });
    expect(framed(S)).toBeUndefined();
    monthEnds(S, result({ a: [1, 0], b: [1, 0] }));
    expect(S.month).toBeUndefined();
    monthEnds(S, result({ a: [3, 0], b: [1, 0] }));
    monthEnds(S, result({ a: [4, 0] }));
    expect(S.month).toBeUndefined(); // a night alone breaks the streak
  });

  it('leaves the streak alone on a dev night', () => {
    const { S } = start();
    monthEnds(S, result({ a: [3, 0], b: [1, 0] }));
    monthEnds(S, result({ a: [0, 0], b: [9, 0] }, true));
    expect(S.month?.nights).toBe(1);
    monthEnds(S, result({ a: [3, 0], b: [1, 0] }));
    expect(framed(S)?.id).toBe('a');
  });
});

describe('the frame hanging crooked', () => {
  it('goes crooked when its guard is flattened, not anyone else, and is straight again when the night ends', () => {
    const { S } = start();
    S.month = { id: 'a', name: 'A', nights: 2 };
    knockFrame(S, 'b');
    expect(S.month.crooked).toBeUndefined();
    knockFrame(S, 'a');
    expect(framed(S)?.crooked).toBe(true);
    monthEnds(S, result({ a: [3, 0], b: [1, 0] }));
    expect(S.month).toEqual({ id: 'a', name: 'A', nights: 3 });
    S.month.crooked = true;
    monthEnds(S, result({ a: [3, 0], b: [1, 0] }, true));
    expect(S.month).toEqual({ id: 'a', name: 'A', nights: 3 });
  });

  it('does not when there is no frame up yet', () => {
    const { S } = start();
    S.month = { id: 'a', name: 'A', nights: 1 };
    knockFrame(S, 'a');
    expect(S.month.crooked).toBeUndefined();
  });

  it('goes crooked when a mascot flattens the guard on the wall', () => {
    const { sim, S } = start(['a', 'b']);
    S.month = { id: 'a', name: 'A', nights: 2 };
    S.stir = true;
    S.waveAt = 1e9;
    const p = defined(S.players[0], 'a'),
      m = defined(S.m[FLAN], 'Madame Flan');
    Object.assign(p, { x: 19.5, z: 18, yaw: 0, pitch: 0 });
    Object.assign(m, { x: 19.5, z: 18.9, yaw: Math.PI, st: 'hunt' });
    Object.assign(brainOf(sim, FLAN), { woke: true, tgt: p.id, last: { x: p.x, z: p.z } });
    stepFloor(sim, S, 100);
    expect(p.flat).toBe(true);
    expect(S.month.crooked).toBe(true);
  });
});

describe('closeNight', () => {
  it('counts the night toward the streak', () => {
    const { S } = start(['a', 'b']);
    S.month = { id: 'b', name: 'B', nights: 1 };
    S.t = 6 * F.HOUR;
    S.phase = 'win';
    Object.assign(defined(guardCounts(S, 'a'), 'a'), { fixed: 1 });
    Object.assign(defined(guardCounts(S, 'b'), 'b'), { fixed: 3 });
    closeNight(S, F.HOUR);
    expect(framed(S)).toEqual({ id: 'b', name: 'B', nights: 2 });
  });
});

describe('a run', () => {
  it('carries the streak in its save, and a new run or a save from before it has none', () => {
    const { S } = start();
    S.month = { id: 'a', name: 'A', nights: 2 };
    const save = structuredClone(runSave(S));
    const sim = newSim({ rng: seeded(4), now: 0 }),
      L = newState('TEST');
    joinFloor(sim, L, 'a');
    pickupFloor(sim, L, 2, save);
    expect(framed(L)?.id).toBe('a');
    const { month: _month, ...old } = save;
    pickupFloor(sim, L, 2, old);
    expect(L.month).toBeUndefined();
    pickupFloor(sim, L, 2, save);
    pickupFloor(sim, L, 1);
    expect(L.month).toBeUndefined();
    restartFloor(newSim({ rng: seeded(5), now: 0 }), S);
    expect(S.month).toBeUndefined();
  });
});
