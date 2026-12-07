// How a run ends (packages/sim/src/ending.ts): 6 AM on the last night ends the run in flowers for a crew that pinned
// everything that turned up with every night graded A or S, and otherwise starts the fire instead of ending the night. The boxes go one after
// another, and the fire takes the crew at the end of it, or as soon as they are all down.
import { describe, expect, it } from 'vitest';
import { defined } from '../src/check.ts';
import { FINAL_NIGHT } from '../src/config.ts';
import { newCounts } from '../src/count.ts';
import { BURN, topGraded } from '../src/ending.ts';
import { allPinned } from '../src/log.ts';
import { nightResult } from '../src/pay.ts';
import { seeded } from '../src/random.ts';
import { DEV_OFF } from '../src/session.ts';
import { F, newSim, newState, startFloorNight, stepFloor } from '../src/sim.ts';
import type { Grade, NightResult } from '../src/stats.ts';
import type { NightState } from '../src/types.ts';

// Night n, a tenth of a second short of 6 AM, with the mascots held still.
function dawnOf(n: number): { S: NightState; step: (s: number) => void } {
  const sim = newSim({ rng: seeded(1), now: 0 });
  const S = newState('TEST');
  sim.players.g0 = { id: 'g0', name: 'G0' };
  startFloorNight(sim, S, n);
  S.dev = { ...DEV_OFF, freeze: true };
  S.t = 6 * F.HOUR - 0.1;
  let ms = 0;
  const step = (s: number) => {
    for (let i = 0; i < s * 10 && S.phase === 'play'; i++) {
      ms += 100;
      stepFloor(sim, S, ms);
    }
  };
  return { S, step };
}
const burning = (S: NightState) => S.faults.filter(f => f?.burnt).length;

describe('the fire', () => {
  it('waits for the last night', () => {
    const { S, step } = dawnOf(FINAL_NIGHT - 1);
    step(1);
    expect(S.phase).toBe('win');
    expect(S.burn).toBe(-1);
  });

  it('starts at 6 AM on the last night and keeps it going while the boxes go one after another', () => {
    const { S, step } = dawnOf(FINAL_NIGHT);
    step(1);
    expect(S.phase).toBe('play');
    expect(S.evs.some(e => e.type === 'fire')).toBe(true);
    const early = burning(S);
    step(BURN.gap * 4);
    expect(burning(S)).toBeGreaterThan(early);
    step(BURN.end);
    expect(S.phase).toBe('won');
    expect(S.ending).toBe('fire');
    expect(burning(S)).toBe(S.faults.length);
  });

  it('takes a crew that all went down before the end of it', () => {
    const { S, step } = dawnOf(FINAL_NIGHT);
    step(1);
    for (const p of S.players) p.flat = true;
    step(0.2);
    expect(S.phase).toBe('won');
    expect(S.ending).toBe('fire');
    expect(S.deaths).toBe(0);
  });
});

describe('the true ending', () => {
  // Night n's result, won and graded g, or lost.
  const result = (n: number, g: Grade | 'lost' = 'S', dev = false): NightResult => ({
    ...nightResult(newCounts(), { night: n, crew: 1, outcome: g === 'lost' ? 'dead' : 'win', t: 6 * F.HOUR, dev, hour: F.HOUR }),
    ...(g === 'lost' ? {} : { grade: g }),
  });
  const run = (...grades: (Grade | 'lost')[]) => grades.map((g, i) => result(Math.min(i + 1, FINAL_NIGHT), g));

  it('needs every night won graded A or S, and not a lost try', () => {
    expect(topGraded(run('S', 'A', 'S', 'A', 'S'))).toBe(true);
    expect(topGraded([...run('S', 'A', 'S'), result(4, 'lost'), result(4), result(5)])).toBe(true);
    expect(topGraded(run('S', 'A', 'B', 'S', 'S'))).toBe(false);
  });

  it('turns down a run with a dev cheat in it, or one that did not start at night 1', () => {
    expect(topGraded([...run('S', 'S', 'S', 'S'), result(5, 'S', true)])).toBe(false);
    expect(topGraded(run('S', 'S', 'S', 'S', 'S').slice(1))).toBe(false);
  });

  it('needs everything that turned up on the board, and nothing lying about or in hand', () => {
    const { S } = dawnOf(FINAL_NIGHT);
    S.pinned.push(...S.papers.map(q => q.id));
    S.papers = [];
    expect(allPinned(S)).toBe(true);
    defined(S.players[0], 'the guard').paper = 1;
    expect(allPinned(S)).toBe(false);
    delete defined(S.players[0], 'the guard').paper;
    S.papers.push({ id: 1, x: 0, z: 0 });
    expect(allPinned(S)).toBe(false);
  });

  it('burns a run with a cheat in it at 6 AM, with everything pinned', () => {
    const { S, step } = dawnOf(FINAL_NIGHT);
    S.papers = [];
    step(1);
    expect(S.burn).toBeGreaterThanOrEqual(0);
    expect(S.run?.at(-1)?.night).toBe(FINAL_NIGHT);
  });
});
