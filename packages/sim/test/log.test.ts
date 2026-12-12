// Wes's lost log (src/log.ts): pages turning up from night 2, carried one at a time, dropped by a flattened guard and
// pinned to the board, all kept for the run.
import { describe, expect, it } from 'vitest';
import { assert, defined, isNight } from '../src/check.ts';
import { FLAN, SQUISH } from '../src/config.ts';
import { KEEPSAKES, NOTICE, PHOTOS } from '../src/log.ts';
import { BOARD, REST } from '../src/map.ts';
import { seeded } from '../src/random.ts';
import { commandFloor, joinFloor, leaveFloor } from '../src/session.ts';
import { actFloor, newSim, newState, restartFloor, type Sim, startFloorNight } from '../src/sim.ts';
import type { Guard, NightState, State } from '../src/types.ts';

function night(n: number, ...ids: string[]): { sim: Sim; S: NightState } {
  const sim = newSim({ rng: seeded(3), now: 0 });
  const S: State = newState('TEST');
  for (const id of ids) joinFloor(sim, S, id);
  startFloorNight(sim, S, n);
  return { sim, S };
}
const guard = (S: NightState, id: string): Guard => {
  const p = S.players.find(q => q.id === id);
  assert(p, `${id} is in the night`);
  return p;
};
// Stand guard id beside the first loose page and pick it up.
function take(sim: Sim, S: NightState, id: string): number {
  const q = S.papers[0];
  assert(q, 'a page is lying about');
  Object.assign(guard(S, id), { x: q.x, z: q.z });
  actFloor(sim, S, id, { t: 'use', what: 'page', id: q.id });
  return q.id;
}

describe('the log', () => {
  it('turns up one to four pages a night from night 2, once each, and none again when a night is played again', () => {
    const { sim, S } = night(1, 'a');
    expect(S.papers).toEqual([]);
    const pages = () => S.papers.filter(q => q.id < NOTICE).length;
    startFloorNight(sim, S, 2);
    const two = pages();
    expect(two).toBeGreaterThanOrEqual(1);
    expect(two).toBeLessThanOrEqual(4);
    startFloorNight(sim, S, 2);
    expect(pages()).toBe(two);
    // Skipping night 3 still brings its pages along with night 4's.
    startFloorNight(sim, S, 4);
    expect(pages() - two).toBeGreaterThanOrEqual(2);
    expect(pages() - two).toBeLessThanOrEqual(8);
    expect(S.paged).toBe(4);
    expect(new Set(S.papers.map(q => q.id)).size).toBe(S.papers.length);
  });

  it('finds every page somewhere to lie when nobody pins anything all run', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const sim = newSim({ rng: seeded(seed), now: 0 }),
        S: State = newState('TEST');
      joinFloor(sim, S, 'a');
      for (let n = 1; n <= 5; n++) startFloorNight(sim, S, n);
      expect(S.papers?.length).toBeGreaterThan(0);
    }
  });

  it('brings two pages most often, and one or four now and then', () => {
    const seen = [0, 0, 0, 0, 0];
    for (let seed = 1; seed <= 400; seed++) {
      const sim = newSim({ rng: seeded(seed), now: 0 }),
        S: State = newState('TEST');
      joinFloor(sim, S, 'a');
      startFloorNight(sim, S, 1);
      startFloorNight(sim, S, 2);
      const c = (S.papers ?? []).filter(q => q.id < NOTICE).length;
      seen[c] = (seen[c] ?? 0) + 1;
    }
    expect(seen[0]).toBe(0);
    expect(Math.max(...seen)).toBe(seen[2]);
    for (const c of [1, 4]) expect(seen[c]).toBeGreaterThan(400 * 0.02);
    for (const c of [1, 4]) expect(seen[c]).toBeLessThan(400 * 0.16);
  });

  it('counts a run saved before it kept S.paged from what is out, and a fresh run from nothing', () => {
    // Saved at 6 AM on night 2, so night 3 is next: only night 3's pages are new.
    const { sim, S } = night(2, 'a');
    const pages = () => S.papers.filter(q => q.id < NOTICE).length,
      before = pages();
    delete S.paged;
    startFloorNight(sim, S, 3);
    expect(pages() - before).toBeGreaterThanOrEqual(1);
    expect(pages() - before).toBeLessThanOrEqual(4);
    const fresh = night(1, 'b');
    delete fresh.S.paged;
    startFloorNight(fresh.sim, fresh.S, 3);
    expect(fresh.S.papers.filter(q => q.id < NOTICE).length).toBeGreaterThanOrEqual(2);
  });

  it('turns up each keepsake on its own night, and the one taped to Flan goes where she goes', () => {
    const { sim, S } = night(2, 'a');
    expect(S.papers.filter(q => q.id >= NOTICE).map(q => q.id)).toEqual([PHOTOS + SQUISH]);
    startFloorNight(sim, S, 5);
    expect(S.papers.filter(q => q.id >= NOTICE).map(q => q.id)).toEqual(KEEPSAKES.map(k => k.id));
    const flan = defined(S.m[FLAN], 'Flan'),
      a = guard(S, 'a');
    Object.assign(flan, { x: 30, z: 20 });
    Object.assign(a, { x: REST[FLAN].x, z: REST[FLAN].z });
    actFloor(sim, S, 'a', { t: 'use', what: 'page', id: PHOTOS + FLAN });
    expect(a.paper).toBeUndefined();
    Object.assign(a, { x: 30, z: 20.5 });
    actFloor(sim, S, 'a', { t: 'use', what: 'page', id: PHOTOS + FLAN });
    expect(a.paper).toBe(PHOTOS + FLAN);
  });

  it('takes a page into empty hands only, pins it at the board, and keeps it for the run', () => {
    const { sim, S } = night(3, 'a');
    const id = take(sim, S, 'a'),
      a = guard(S, 'a');
    expect(a.paper).toBe(id);
    expect(S.evs.at(-1)).toMatchObject({ type: 'page', x: { id, by: 'a' } });
    const next = S.papers[0]?.id;
    take(sim, S, 'a');
    expect(a.paper).toBe(id);
    expect(S.papers[0]?.id).toBe(next);
    actFloor(sim, S, 'a', { t: 'use', what: 'pin' });
    expect(a.paper).toBe(id); // not at the board
    Object.assign(a, { x: BOARD.x, z: BOARD.z - 0.8 });
    actFloor(sim, S, 'a', { t: 'use', what: 'pin' });
    expect(S.pinned).toEqual([id]);
    expect(a.paper).toBeUndefined();
    expect(S.evs.at(-1)).toMatchObject({ type: 'pin', x: { id, by: 'a' } });
    startFloorNight(sim, S, 4);
    expect(S.pinned).toEqual([id]);
    restartFloor(sim, S);
    expect(S.pinned).toEqual([]);
    expect(S.papers).toEqual([]);
  });

  it('drops a carried page where the guard leaves or ends the night', () => {
    const { sim, S } = night(2, 'a', 'b');
    const id = take(sim, S, 'b'),
      b = guard(S, 'b');
    Object.assign(b, { x: 30, z: 20 });
    leaveFloor(sim, S, 'b');
    expect(S.papers).toContainEqual({ id, x: 30, z: 20 });
    const again = take(sim, S, 'a'),
      a = guard(S, 'a');
    Object.assign(a, { x: 10, z: 20 });
    S.phase = 'win';
    commandFloor(sim, S, 'a', { t: 'go' });
    assert(isNight(S), 'night 3 has started');
    expect(guard(S, 'a').paper).toBeUndefined();
    expect(S.papers).toContainEqual({ id: again, x: 10, z: 20 });
  });
});
