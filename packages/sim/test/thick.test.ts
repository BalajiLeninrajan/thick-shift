// Thick guards (src/thick.ts): a step thicker for every guard after a night graded A or S, held on B and C, back to
// normal on D and F, nothing on a dev night, at most THICK.max steps, and carried through the run and its save.
import { describe, expect, it } from 'vitest';
import { defined } from '../src/check.ts';
import { closeNight, guardCounts, newCounts } from '../src/count.ts';
import { nightResult } from '../src/pay.ts';
import { seeded } from '../src/random.ts';
import { joinFloor, pickupFloor, runSave } from '../src/session.ts';
import { F, newSim, newState, restartFloor, startFloorNight } from '../src/sim.ts';
import type { Grade, NightResult } from '../src/stats.ts';
import { girth, THICK, thicken, thickOf } from '../src/thick.ts';
import type { NightState } from '../src/types.ts';

// A night for guards a and b.
function start(): NightState {
  const sim = newSim({ rng: seeded(3), now: 0 });
  const S = newState('TEST');
  for (const id of ['a', 'b']) joinFloor(sim, S, id);
  startFloorNight(sim, S, 1);
  return S;
}
// A night's result with this grade, as closeNight would hand thicken.
const graded = (grade: Grade, dev = false): NightResult => ({
  ...nightResult(newCounts(), { night: 1, crew: 2, outcome: 'win', t: 6 * F.HOUR, dev, hour: F.HOUR }),
  grade,
});
const steps = (S: NightState) => [thickOf(S, 'a'), thickOf(S, 'b')];

describe('thicken', () => {
  it('makes every guard a step thicker on an A or an S', () => {
    const S = start();
    expect(steps(S)).toEqual([0, 0]);
    expect(thicken(S, graded('A'))).toEqual(['a', 'b']);
    expect(steps(S)).toEqual([1, 1]);
    thicken(S, graded('S'));
    expect(steps(S)).toEqual([2, 2]);
    expect(girth(S, 'a')).toBeCloseTo(1 + 2 * THICK.step);
  });

  it('holds on a B or a C, and changes nothing on a dev night', () => {
    const S = start();
    thicken(S, graded('S'));
    for (const g of ['B', 'C'] as const) expect(thicken(S, graded(g))).toEqual([]);
    expect(thicken(S, graded('S', true))).toEqual([]);
    expect(thicken(S, graded('F', true))).toEqual([]);
    expect(steps(S)).toEqual([1, 1]);
  });

  it('puts everyone back to normal on a D or an F', () => {
    for (const g of ['D', 'F'] as const) {
      const S = start();
      thicken(S, graded('S'));
      thicken(S, graded('A'));
      thicken(S, graded(g));
      expect(steps(S)).toEqual([0, 0]);
      expect(S.thick).toBeUndefined();
    }
  });

  it('stops at THICK.max, and says only who grew', () => {
    const S = start();
    S.thick = { a: THICK.max - 1 };
    expect(thicken(S, graded('S'))).toEqual(['a', 'b']);
    expect(thicken(S, graded('S'))).toEqual(['b']);
    for (let i = 0; i < 5; i++) thicken(S, graded('A'));
    expect(steps(S)).toEqual([THICK.max, THICK.max]);
    expect(thicken(S, graded('S'))).toEqual([]);
  });

  it('only thickens the guards in the room at the end', () => {
    const S = start();
    S.thick = { gone: 2 };
    thicken(S, graded('A'));
    expect(S.thick).toEqual({ gone: 2, a: 1, b: 1 });
  });
});

describe('closeNight', () => {
  it('thickens the crew after a night it grades S, and puts who grew on the result', () => {
    const S = start();
    S.t = 6 * F.HOUR;
    S.phase = 'win';
    // Both guards worked the whole night and fixed ten faults between them: well over the S cutoff for two on night 1.
    for (const id of ['a', 'b']) Object.assign(defined(guardCounts(S, id), id), { worked: 6 * F.HOUR, fixed: 5 });
    closeNight(S, F.HOUR);
    const r = S.run.at(-1);
    expect(r?.grade).toBe('S');
    expect(r?.thicker).toEqual(['a', 'b']);
    expect(steps(S)).toEqual([1, 1]);
  });

  it('leaves thicker off a night nobody grew on', () => {
    const S = start();
    S.thick = { a: 1, b: 1 };
    S.phase = 'dead';
    closeNight(S, F.HOUR);
    const r = S.run.at(-1);
    expect(r?.grade).toBe('F');
    expect(r?.thicker).toBeUndefined();
    expect(steps(S)).toEqual([0, 0]);
  });
});

describe('a run', () => {
  it('carries the thickness in its save, and a new run starts everyone at normal', () => {
    const S = start();
    S.thick = { a: 3, b: 2 };
    const save = structuredClone(runSave(S));
    const sim = newSim({ rng: seeded(4), now: 0 }),
      L = newState('TEST');
    joinFloor(sim, L, 'a');
    pickupFloor(sim, L, 2, save);
    expect(L.thick).toEqual({ a: 3, b: 2 });
    pickupFloor(sim, L, 1);
    expect(L.thick).toBeUndefined();
    const won = start();
    won.thick = { a: 4 };
    restartFloor(newSim({ rng: seeded(5), now: 0 }), won);
    expect(thickOf(won, 'a')).toBe(0);
  });

  it('reads a room or a save from before thick guards as everyone at normal', () => {
    const S = start();
    delete S.thick;
    expect(steps(S)).toEqual([0, 0]);
    const { thick: _thick, ...old } = runSave(S);
    const sim = newSim({ rng: seeded(4), now: 0 }),
      L = newState('TEST');
    joinFloor(sim, L, 'a');
    L.thick = { a: 2 }; // what a save picked a moment before had
    pickupFloor(sim, L, 2, old);
    expect(thickOf(L, 'a')).toBe(0);
  });
});
