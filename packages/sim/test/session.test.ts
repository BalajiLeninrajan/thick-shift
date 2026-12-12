// What whoever runs a night does with the guards' browsers (src/session.ts): letting them in and out, the next night
// from the card between nights, the dev menu's cheats, and messages that are not what they claim to be.
import { describe, expect, it } from 'vitest';
import { assert, isNight } from '../src/check.ts';
import { DEFAULT_NAME, FINAL_NIGHT } from '../src/config.ts';
import { ENCOUNTERS } from '../src/encounters.ts';
import { PAPERS } from '../src/log.ts';
import { REST } from '../src/map.ts';
import { seeded } from '../src/random.ts';
import { commandFloor, DEV_OFF, joinFloor, leaveFloor, pickupFloor, runSave } from '../src/session.ts';
import { F, newSim, newState, type Sim, stepFloor } from '../src/sim.ts';
import type { NightState, State } from '../src/types.ts';

function room(...ids: string[]): { sim: Sim; S: State } {
  const sim = newSim({ rng: seeded(7), now: 0 });
  const S = newState('TEST');
  for (const id of ids) joinFloor(sim, S, id);
  return { sim, S };
}
// Everyone in the room presses for the next night.
function allGo(sim: Sim, S: State): void {
  for (const p of [...S.players]) commandFloor(sim, S, p.id, { t: 'go' });
}
function night(S: State): asserts S is NightState {
  assert(isNight(S), 'a night has started');
}

describe('joinFloor and leaveFloor', () => {
  it('keep S.players the same records as sim.players', () => {
    const { sim, S } = room('a', 'b');
    expect(S.players.map(p => p.id)).toEqual(['a', 'b']);
    expect(S.players[0]).toBe(sim.players.a);
    leaveFloor(sim, S, 'a');
    expect(S.players.map(p => p.id)).toEqual(['b']);
    expect(sim.players.a).toBeUndefined();
  });

  it('gives a guard S still has their record back, place and all', () => {
    const { sim, S } = room('a', 'b');
    allGo(sim, S);
    night(S);
    const was = S.players.find(p => p.id === 'b');
    assert(was, 'b is in the night');
    // A room brought back from storage has S and a fresh sim.
    const sim2 = newSim({ rng: seeded(8), now: 0 });
    joinFloor(sim2, S, 'b');
    expect(sim2.players.b).toBe(was);
    expect(S.players.map(p => p.id)).toEqual(['b']);
  });

  it('fills in what a record kept by an older build does not have', () => {
    // A guard who left mid-night before the start at a breaker box was added comes back with no fixAt.
    const { sim, S } = room('a', 'b');
    allGo(sim, S);
    night(S);
    const was = sim.players.b;
    assert(was, 'b is in the night');
    leaveFloor(sim, S, 'b');
    delete was.fixAt;
    S.t = 20;
    joinFloor(sim, S, 'b', was);
    expect(sim.players.b).toBe(was);
    expect(was.fixAt).toBe(20); // no start at a box they did not have: see adoptFloor
  });

  it('lets someone who joins mid-night in at a spawn point on the next step', () => {
    const { sim, S } = room('a');
    commandFloor(sim, S, 'a', { t: 'go' });
    joinFloor(sim, S, 'late');
    stepFloor(sim, S, 100);
    night(S);
    expect(S.players.find(p => p.id === 'late')).toMatchObject({ flat: false, bat: 1 });
  });
});

describe("commandFloor's go", () => {
  it('starts night 1 from the lobby, the next after a win and the same one after everyone went flat', () => {
    const { sim, S } = room('a');
    expect(commandFloor(sim, S, 'a', { t: 'go' })).toBe(true);
    expect([S.phase, S.night]).toEqual(['play', 1]);
    expect(commandFloor(sim, S, 'a', { t: 'go' })).toBe(false); // already playing
    S.phase = 'win';
    expect(commandFloor(sim, S, 'a', { t: 'go' })).toBe(true);
    expect([S.phase, S.night]).toEqual(['play', 2]);
    S.phase = 'dead';
    commandFloor(sim, S, 'a', { t: 'go' });
    expect([S.phase, S.night]).toEqual(['play', 2]);
  });

  it('starts a new run after the last night', () => {
    const { sim, S } = room('a');
    commandFloor(sim, S, 'a', { t: 'go' });
    night(S);
    Object.assign(S, { phase: 'won', night: FINAL_NIGHT, deaths: 3 });
    commandFloor(sim, S, 'a', { t: 'go' });
    expect([S.phase, S.night, S.deaths]).toEqual(['play', 1, 0]);
  });

  it('does nothing during a night, so a press that arrives late starts nothing', () => {
    const { sim, S } = room('a');
    commandFloor(sim, S, 'a', { t: 'go' });
    S.t = 50;
    commandFloor(sim, S, 'a', { t: 'go' });
    expect([S.phase, S.night, S.t]).toEqual(['play', 1, 50]);
  });
});

describe('pickupFloor', () => {
  it('starts a saved run at its night from the lobby, carrying what the run had, and a new run at night 1', () => {
    const { sim, S } = room('a', 'b');
    allGo(sim, S);
    night(S);
    S.deaths = 2;
    S.pinned = [4];
    const save = structuredClone(runSave(S));
    const lobby = room('a', 'b');
    commandFloor(lobby.sim, lobby.S, 'a', { t: 'go' });
    expect(pickupFloor(lobby.sim, lobby.S, 3, save)).toBe(true);
    expect(lobby.sim.players.a?.ready).toBeUndefined(); // the press before the pick no longer counts
    allGo(lobby.sim, lobby.S);
    night(lobby.S);
    expect([lobby.S.night, lobby.S.deaths, lobby.S.pinned]).toEqual([3, 2, [4]]);
    const fresh = room('a');
    pickupFloor(fresh.sim, fresh.S, 3, save);
    pickupFloor(fresh.sim, fresh.S, 1);
    allGo(fresh.sim, fresh.S);
    night(fresh.S);
    expect([fresh.S.night, fresh.S.deaths, fresh.S.pinned]).toEqual([1, 0, []]);
  });

  it('only from the lobby, and only to a night there is', () => {
    const { sim, S } = room('a');
    for (const n of [0, FINAL_NIGHT + 1, 2.5]) expect(pickupFloor(sim, S, n)).toBe(false);
    allGo(sim, S);
    expect(pickupFloor(sim, S, 2)).toBe(false);
    expect(S.night).toBe(1);
  });
});

describe("commandFloor's go and wait in a crew", () => {
  it('starts the night only once everyone is ready, and clears who was', () => {
    const { sim, S } = room('a', 'b', 'c');
    expect(commandFloor(sim, S, 'a', { t: 'go' })).toBe(false);
    expect(commandFloor(sim, S, 'b', { t: 'go' })).toBe(false);
    expect(S.phase).toBe('lobby');
    expect(S.players.map(p => !!p.ready)).toEqual([true, true, false]);
    expect(commandFloor(sim, S, 'c', { t: 'go' })).toBe(true);
    expect([S.phase, S.night]).toEqual(['play', 1]);
    expect(S.players.some(p => p.ready)).toBe(false);
  });

  it('lets a guard take it back', () => {
    const { sim, S } = room('a', 'b');
    commandFloor(sim, S, 'a', { t: 'go' });
    commandFloor(sim, S, 'a', { t: 'wait' });
    expect(commandFloor(sim, S, 'b', { t: 'go' })).toBe(false);
    expect(S.phase).toBe('lobby');
    expect(commandFloor(sim, S, 'a', { t: 'go' })).toBe(true);
  });

  it('waits on whoever joins, and forgets that someone who left had been ready', () => {
    const { sim, S } = room('a', 'b');
    commandFloor(sim, S, 'a', { t: 'go' });
    const was = sim.players.a;
    assert(was, 'a is in the room');
    leaveFloor(sim, S, 'a');
    joinFloor(sim, S, 'a', was);
    joinFloor(sim, S, 'c');
    commandFloor(sim, S, 'b', { t: 'go' });
    commandFloor(sim, S, 'c', { t: 'go' });
    expect(S.phase).toBe('lobby');
    expect(commandFloor(sim, S, 'a', { t: 'go' })).toBe(true);
  });

  it('starts the night when the one everyone was waiting on leaves', () => {
    const { sim, S } = room('a', 'b');
    commandFloor(sim, S, 'a', { t: 'go' });
    expect(leaveFloor(sim, S, 'b')).toBe(true);
    expect([S.phase, S.players.map(p => p.id)]).toEqual(['play', ['a']]);
  });

  it('does not start one when nobody is left, or during a night', () => {
    const { sim, S } = room('a', 'b');
    expect(leaveFloor(sim, S, 'a')).toBe(false);
    expect(leaveFloor(sim, S, 'b')).toBe(false);
    expect(S.phase).toBe('lobby');
    const crew = room('a', 'b');
    commandFloor(crew.sim, crew.S, 'a', { t: 'go' });
    commandFloor(crew.sim, crew.S, 'b', { t: 'go' });
    crew.S.t = 50;
    commandFloor(crew.sim, crew.S, 'a', { t: 'go' });
    expect(crew.S.players.some(p => p.ready)).toBe(false);
    expect(leaveFloor(crew.sim, crew.S, 'b')).toBe(false);
    expect(crew.S.t).toBe(50);
  });

  it('waits on everyone again for the next night after a win', () => {
    const { sim, S } = room('a', 'b');
    commandFloor(sim, S, 'a', { t: 'go' });
    commandFloor(sim, S, 'b', { t: 'go' });
    S.phase = 'win';
    expect(commandFloor(sim, S, 'b', { t: 'go' })).toBe(false);
    expect(commandFloor(sim, S, 'a', { t: 'go' })).toBe(true);
    expect([S.phase, S.night]).toEqual(['play', 2]);
  });
});

describe("commandFloor's dev cheats", () => {
  it('sets the switches it is given and keeps the rest', () => {
    const { sim, S } = room('a');
    commandFloor(sim, S, 'a', { t: 'dev', set: { god: true, speed: 4 } });
    expect(S.dev).toEqual({ ...DEV_OFF, god: true, speed: 4 });
    commandFloor(sim, S, 'a', { t: 'dev', set: { freeze: true, dread: 0.5 } });
    expect(S.dev).toEqual({ ...DEV_OFF, god: true, speed: 4, freeze: true, dread: 0.5 });
  });

  it('turns down values off the wire that are out of range or the wrong type', () => {
    const { sim, S } = room('a');
    commandFloor(sim, S, 'a', { t: 'dev', set: { god: 'yes', speed: 99, rot: 7, dread: 2, power: 1 } });
    expect(S.dev).toEqual(DEV_OFF);
    commandFloor(sim, S, 'a', { t: 'dev', set: null });
    expect(S.dev).toEqual(DEV_OFF);
  });

  it('runs one-off cheats only during a night', () => {
    const { sim, S } = room('a');
    expect(commandFloor(sim, S, 'a', { t: 'dev', do: 'next' })).toBe(false);
    expect(S.phase).toBe('lobby');
    commandFloor(sim, S, 'a', { t: 'go' });
    expect(commandFloor(sim, S, 'a', { t: 'dev', do: 'hour' })).toBe(false);
    expect(S.t).toBe(F.HOUR);
    commandFloor(sim, S, 'a', { t: 'dev', do: 'low' });
    expect(S.power).toBe(5);
    expect(commandFloor(sim, S, 'a', { t: 'dev', do: 'night', i: FINAL_NIGHT })).toBe(true);
    expect([S.night, S.t]).toEqual([FINAL_NIGHT, 0]);
    expect(commandFloor(sim, S, 'a', { t: 'dev', do: 'night', i: FINAL_NIGHT + 1 })).toBe(false);
    commandFloor(sim, S, 'a', { t: 'dev', do: 'constructor' });
    commandFloor(sim, S, 'a', { t: 'dev', do: 'toString' });
    expect(S.night).toBe(FINAL_NIGHT);
  });

  it('brings a mascot in front of the guard who asked, and sends one home', () => {
    const { sim, S } = room('a');
    commandFloor(sim, S, 'a', { t: 'go' });
    night(S);
    const me = S.players[0];
    assert(me, 'a is placed');
    commandFloor(sim, S, 'a', { t: 'dev', do: 'near', i: 1 });
    expect(S.m[1]).toMatchObject({ x: me.x + Math.sin(me.yaw) * 4, z: me.z + Math.cos(me.yaw) * 4, st: 'roam' });
    expect(S.dev?.wake).toBe(true);
    commandFloor(sim, S, 'a', { t: 'dev', do: 'home', i: 1 });
    expect(S.m[1]).toMatchObject({ x: REST[1].x, z: REST[1].z, st: 'rest' });
    // An index that is not a whole number, or past the mascots, moves nobody.
    commandFloor(sim, S, 'a', { t: 'dev', do: 'near', i: 1 });
    const there = { ...S.m[1] };
    commandFloor(sim, S, 'a', { t: 'dev', do: 'home', i: '1' });
    commandFloor(sim, S, 'a', { t: 'dev', do: 'home', i: 1.5 });
    commandFloor(sim, S, 'a', { t: 'dev', do: 'home', i: 99 });
    expect(S.m[1]).toEqual(there);
  });
});

describe("commandFloor's abandon", () => {
  // A crew partway through a run: night 1 won, with something the run carries.
  function partway(...ids: string[]): { sim: Sim; S: State } {
    const r = room(...ids);
    allGo(r.sim, r.S);
    night(r.S);
    r.S.phase = 'win';
    r.S.pinned = [2];
    return r;
  }

  it('takes the crew back to the lobby with a new run once everyone has pressed it, and not before', () => {
    const { sim, S } = partway('a', 'b');
    commandFloor(sim, S, 'a', { t: 'abandon' });
    commandFloor(sim, S, 'b', { t: 'go' });
    expect(S.phase).toBe('win'); // one for each is no agreement
    commandFloor(sim, S, 'b', { t: 'abandon' });
    expect([S.phase, S.night, S.run, S.pinned, S.code]).toEqual(['lobby', 1, undefined, undefined, 'TEST']);
    expect(S.players).toEqual([
      { id: 'a', name: DEFAULT_NAME },
      { id: 'b', name: DEFAULT_NAME },
    ]);
    expect(S.players[0]).toBe(sim.players.a);
    allGo(sim, S);
    night(S);
    expect(S.night).toBe(1);
  });

  it('is only for a run partway through', () => {
    const lobby = room('a');
    expect(commandFloor(lobby.sim, lobby.S, 'a', { t: 'abandon' })).toBe(false);
    expect(lobby.sim.players.a?.ready).toBeUndefined();
    const over = partway('a');
    over.S.phase = 'won';
    commandFloor(over.sim, over.S, 'a', { t: 'abandon' });
    expect(over.S.phase).toBe('won');
  });

  it('happens when the one everyone was waiting on leaves', () => {
    const { sim, S } = partway('a', 'b');
    commandFloor(sim, S, 'a', { t: 'abandon' });
    leaveFloor(sim, S, 'b');
    expect(S.phase).toBe('lobby');
  });
});

describe('the dev menu', () => {
  it('jumps to a night from the lobby', () => {
    const { sim, S } = room('a');
    expect(commandFloor(sim, S, 'a', { t: 'dev', do: 'night', i: 3 })).toBe(true);
    expect([S.phase, S.night]).toEqual(['play', 3]);
  });

  it('fires an encounter on demand, even one switched off', () => {
    const { sim, S } = room('a');
    commandFloor(sim, S, 'a', { t: 'go' });
    night(S);
    commandFloor(sim, S, 'a', { t: 'dev', set: { off: ['overheat'] } });
    // S.evs keeps only the latest few, so look after each one.
    const seen = new Set<string>();
    for (const e of ENCOUNTERS) {
      commandFloor(sim, S, 'a', { t: 'dev', fire: e });
      for (const ev of S.evs) seen.add(ev.type);
    }
    expect([...seen]).toEqual(expect.arrayContaining([...ENCOUNTERS]));
    expect(S.locked).toBeGreaterThan(S.t);
    expect(S.faults.some(Boolean)).toBe(true);
  });

  it('hands out the next page, then pins every one', () => {
    const { sim, S } = room('a');
    commandFloor(sim, S, 'a', { t: 'go' });
    night(S);
    commandFloor(sim, S, 'a', { t: 'dev', do: 'page' });
    expect(S.players[0]?.paper).toBe(PAPERS[0]);
    commandFloor(sim, S, 'a', { t: 'dev', do: 'board' });
    expect([S.pinned, S.papers, S.players[0]?.paper]).toEqual([PAPERS, [], undefined]);
  });
});

describe('commandFloor', () => {
  it('ignores anyone not in the room, and anything that is not a command', () => {
    const { sim, S } = room('a');
    commandFloor(sim, S, 'stranger', { t: 'go' });
    expect(S.phase).toBe('lobby');
    for (const junk of [null, 3, 'go', [], {}, { t: 'nope' }, { t: 'use', what: 'door' }]) commandFloor(sim, S, 'a', junk);
    expect(S.phase).toBe('lobby');
  });

  it('does not take an id named after an Object property as someone in the room', () => {
    const { sim, S } = room('a');
    for (const id of ['__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
      commandFloor(sim, S, id, { t: 'go' });
      commandFloor(sim, S, id, { t: 'name', n: 'sneaky' });
    }
    expect(S.phase).toBe('lobby');
    expect(({} as { name?: string }).name).toBeUndefined();
    joinFloor(sim, S, 'constructor');
    expect(S.players.map(p => p.id)).toEqual(['a', 'constructor']);
  });

  it('passes actions to actFloor', () => {
    const { sim, S } = room('a');
    commandFloor(sim, S, 'a', { t: 'name', n: 'Biggs fan' });
    expect(S.players[0]?.name).toBe('Biggs fan');
  });
});
