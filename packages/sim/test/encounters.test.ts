// The encounters (packages/sim/src/encounters.ts), each set up by hand: both of its conditions at once sets it off,
// either alone does not, its way out works, and S.dev.off switches it off.
import { describe, expect, it } from 'vitest';
import { defined } from '../src/check.ts';
import { BIGGS } from '../src/config.ts';
import { OVERHEAT } from '../src/encounters.ts';
import { GENERATOR } from '../src/map.ts';
import { seeded } from '../src/random.ts';
import { DEV_OFF } from '../src/session.ts';
import { actFloor, brainOf, newSim, newState, type Sim, startFloorNight, stepFloor } from '../src/sim.ts';
import type { Encounter, EventType, GuardAct, NightState, SimEvent } from '../src/types.ts';
import { eventsSince } from './nights.ts';

// A night for n guards with no wave coming, so nothing walks in unless a test puts it there.
function start(n = 1, night = 1): { sim: Sim; S: NightState; now: { ms: number } } {
  const sim = newSim({ rng: seeded(1), now: 0 });
  const S = newState('TEST');
  for (let i = 0; i < n; i++) sim.players[`g${i}`] = { id: `g${i}`, name: `G${i}` };
  startFloorNight(sim, S, night);
  S.stir = false;
  S.waveAt = 1e9;
  return { sim, S, now: { ms: 0 } };
}
// Step on by a tenth of a second k times, and count the events of one type that came up meanwhile.
function step(sim: Sim, S: NightState, now: { ms: number }, k: number, type: EventType): number {
  const got: SimEvent[] = [];
  let seen = S.evId;
  for (let i = 0; i < k && S.phase === 'play'; i++) {
    now.ms += 100;
    stepFloor(sim, S, now.ms);
    seen = eventsSince(S, seen, got);
  }
  return got.filter(e => e.type === type).length;
}
const off = (S: NightState, e: Encounter) => {
  S.dev = { ...DEV_OFF, ...S.dev, off: [e] };
};
// Where guard g0's own page says they are and what they are doing.
const put = (sim: Sim, S: NightState, at: { x: number; z: number }, act: GuardAct = '', yaw = 0, on = false) =>
  actFloor(sim, S, 'g0', { t: 'p', x: at.x, z: at.z, yaw, pitch: 0, on, sp: false, act });

describe('generator overheat', () => {
  const crank = { x: GENERATOR.x, z: GENERATOR.z - 0.9 };
  function cranking(shut = true) {
    const night = start();
    const { sim, S } = night;
    put(sim, S, crank, 'crank');
    S.doors = { L: shut, V: shut, R: shut };
    S.dev = { ...DEV_OFF, power: true }; // the power stays up, so the crank has something to do
    return night;
  }

  it('locks the handle after cranking with every door shut, and the timer starts again after', () => {
    const { sim, S, now } = cranking();
    expect(step(sim, S, now, OVERHEAT.boil * 10 - 5, 'overheat')).toBe(0);
    expect(S.boil).toBeGreaterThan(OVERHEAT.steam);
    expect(step(sim, S, now, 10, 'overheat')).toBe(1);
    expect(S.locked).toBeCloseTo(S.t + OVERHEAT.lock - 0.5, 0);
    // Locked: the handle does not turn, so nothing boils.
    step(sim, S, now, 50, 'overheat');
    expect(S.crank).toBe(false);
    expect(S.boil).toBe(0);
    step(sim, S, now, OVERHEAT.lock * 10, 'overheat');
    expect(S.crank).toBe(true);
    expect(S.boil).toBeGreaterThan(0);
  });

  it('sends what is wandering within earshot to the generator', () => {
    const { sim, S, now } = cranking();
    const m = defined(S.m[BIGGS], 'Big Biggs');
    Object.assign(m, { x: 21, z: 30, st: 'roam' });
    brainOf(sim, BIGGS).woke = true;
    S.dev = { ...S.dev, freeze: true };
    step(sim, S, now, OVERHEAT.boil * 10 + 5, 'overheat');
    expect(m.st).toBe('search');
    expect(brainOf(sim, BIGGS).last).toEqual({ x: GENERATOR.x, z: GENERATOR.z });
  });

  it('starts over when a door opens', () => {
    const { sim, S, now } = cranking();
    step(sim, S, now, 150, 'overheat');
    S.doors.V = false;
    step(sim, S, now, 2, 'overheat');
    expect(S.boil).toBe(0);
    S.doors.V = true;
    expect(step(sim, S, now, 150, 'overheat')).toBe(0);
  });

  it('does not boil with a door open, or with it switched off', () => {
    const a = cranking(false);
    expect(step(a.sim, a.S, a.now, 300, 'overheat')).toBe(0);
    const b = cranking();
    off(b.S, 'overheat');
    expect(step(b.sim, b.S, b.now, 300, 'overheat')).toBe(0);
  });
});
