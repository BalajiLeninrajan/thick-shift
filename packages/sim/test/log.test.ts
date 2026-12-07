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
  it('turns up two pages a night from night 2, once each, and none again when a night is played again', () => {
    const { sim, S } = night(1, 'a');
    expect(S.papers).toEqual([]);
    const pages = () => S.papers.filter(q => q.id < NOTICE).length;
    startFloorNight(sim, S, 2);
    expect(pages()).toBe(2);
    startFloorNight(sim, S, 2);
    expect(pages()).toBe(2);
    startFloorNight(sim, S, 4);
    expect(pages()).toBe(6);
    expect(new Set(S.papers.map(q => q.id)).size).toBe(S.papers.length);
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
