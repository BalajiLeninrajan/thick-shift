// The encounters (packages/sim/src/encounters.ts), each set up by hand: both of its conditions at once sets it off,
// either alone does not, its way out works, and S.dev.off switches it off.
import { describe, expect, it } from 'vitest';
import { defined } from '../src/check.ts';
import { BIGGS, FLAN, GREG, SQUISH } from '../src/config.ts';
import { boilAt, CHAIR, CONGA, congaAt, FLAN_TURN, OVERHEAT, PHONE, SNACK, SQUEAK, STUCK } from '../src/encounters.ts';
import { BOXES, DESK, DOORWAYS, dist, GENERATOR, MASCOT_R, PLAYER_R, REST, spawnPoint, walkable } from '../src/map.ts';
import { seeded } from '../src/random.ts';
import { DEV_OFF } from '../src/session.ts';
import { actFloor, adoptFloor, beamOn, brainOf, darkRoom, F, newSim, newState, type Sim, startFloorNight, stepFloor } from '../src/sim.ts';
import type { DoorKey, Encounter, EventType, GuardAct, NightState, SimEvent } from '../src/types.ts';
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
  function cranking(shut: DoorKey[] = ['L', 'V', 'R']) {
    const night = start();
    const { sim, S } = night;
    put(sim, S, crank, 'crank');
    S.doors = { L: shut.includes('L'), V: shut.includes('V'), R: shut.includes('R') };
    S.dev = { ...DEV_OFF, power: true }; // the power stays up, so the crank has something to do
    return night;
  }

  it('locks the handle after OVERHEAT.shut seconds with one door shut, and the timer starts again after', () => {
    const { sim, S, now } = cranking(['V']);
    expect(boilAt(S)).toBe(OVERHEAT.shut);
    expect(step(sim, S, now, OVERHEAT.shut * 10 - 5, 'overheat')).toBe(0);
    expect(S.boil).toBeGreaterThan(OVERHEAT.shut - OVERHEAT.steam);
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

  it('locks the handle after OVERHEAT.open seconds with every door open', () => {
    const { sim, S, now } = cranking([]);
    expect(boilAt(S)).toBe(OVERHEAT.open);
    expect(step(sim, S, now, OVERHEAT.open * 10 - 5, 'overheat')).toBe(0);
    expect(S.boil).toBeGreaterThan(OVERHEAT.open - OVERHEAT.steam);
    expect(step(sim, S, now, 10, 'overheat')).toBe(1);
  });

  it('sends what is wandering within earshot to the generator', () => {
    const { sim, S, now } = cranking();
    const m = defined(S.m[BIGGS], 'Big Biggs');
    Object.assign(m, { x: 21, z: 30, st: 'roam' });
    brainOf(sim, BIGGS).woke = true;
    S.dev = { ...S.dev, freeze: true };
    step(sim, S, now, OVERHEAT.shut * 10 + 5, 'overheat');
    expect(m.st).toBe('search');
    expect(brainOf(sim, BIGGS).last).toEqual({ x: GENERATOR.x, z: GENERATOR.z });
  });

  it('starts over when the guard lets go', () => {
    const { sim, S, now } = cranking();
    step(sim, S, now, OVERHEAT.shut * 10 - 20, 'overheat');
    put(sim, S, crank, '');
    step(sim, S, now, 2, 'overheat');
    expect(S.boil).toBe(0);
    put(sim, S, crank, 'crank');
    expect(step(sim, S, now, OVERHEAT.shut * 10 - 20, 'overheat')).toBe(0);
  });

  it('goes on counting when the doors change, and locks where they now stand', () => {
    // The last shut door opening puts the lock off to OVERHEAT.open, counted from the first turn.
    const a = cranking(['L']);
    step(a.sim, a.S, a.now, OVERHEAT.shut * 10 - 20, 'overheat');
    a.S.doors.L = false;
    expect(step(a.sim, a.S, a.now, (OVERHEAT.open - OVERHEAT.shut) * 10 + 15, 'overheat')).toBe(0);
    expect(step(a.sim, a.S, a.now, 10, 'overheat')).toBe(1);
    // A door shutting after OVERHEAT.shut seconds of cranking locks it straight away.
    const b = cranking([]);
    step(b.sim, b.S, b.now, OVERHEAT.shut * 10 + 50, 'overheat');
    b.S.doors.R = true;
    expect(step(b.sim, b.S, b.now, 2, 'overheat')).toBe(1);
  });

  it('does not boil switched off', () => {
    const { sim, S, now } = cranking();
    off(S, 'overheat');
    expect(step(sim, S, now, OVERHEAT.open * 10 + 50, 'overheat')).toBe(0);
  });
});

describe('Greg shorts a box', () => {
  // Greg charging east at box 1, in Backstage's east wall, `dz` metres along the wall from it.
  function charge(dz: number) {
    const night = start();
    const { sim, S } = night;
    const box = defined(BOXES[1], 'box 1'),
      m = defined(S.m[GREG], 'Greg'),
      b = brainOf(sim, GREG);
    put(sim, S, spawnPoint(0));
    Object.assign(m, { x: box.x - 4, z: box.z + dz, yaw: Math.PI / 2, st: 'charge' });
    Object.assign(b, { woke: true, dir: { x: 1, z: 0 }, timer: 2.4 });
    return { ...night, box };
  }

  it('breaks a fault out in a box beside the wall it hits, with the room already dark', () => {
    const { sim, S, now, box } = charge(0.5);
    expect(step(sim, S, now, 15, 'short')).toBe(1);
    expect(S.faults[1]).not.toBeNull();
    expect(darkRoom(S, box.room)).toBe(true);
  });

  it('sets a fault already in the box burning', () => {
    const { sim, S, now } = charge(0.5);
    S.faults[1] = { k: 0, at: S.t, burnt: false };
    step(sim, S, now, 15, 'short');
    expect(S.faults[1]?.burnt).toBe(true);
  });

  it('leaves the box alone when the wall it hits is further along, or when switched off', () => {
    const a = charge(-3);
    expect(step(a.sim, a.S, a.now, 15, 'short')).toBe(0);
    const b = charge(0.5);
    off(b.S, 'short');
    expect(step(b.sim, b.S, b.now, 15, 'short')).toBe(0);
    expect(b.S.faults[1]).toBeNull();
  });
});

describe('the booth phone', () => {
  // Guard g0 standing in the booth, with a fault burning, for half a second short of PHONE.wait.
  function hiding() {
    const night = start();
    const { sim, S, now } = night;
    put(sim, S, { x: DESK.x, z: DESK.z + 0.9 });
    S.faults[3] = { k: 0, at: -80, burnt: true };
    S.dev = { ...DEV_OFF, freeze: true };
    expect(step(sim, S, now, PHONE.wait * 10 - 5, 'phone')).toBe(0);
    return night;
  }

  it('rings once short, then every few seconds out loud, until someone answers', () => {
    const { sim, S, now } = hiding();
    expect(step(sim, S, now, 10, 'phone')).toBe(1);
    expect(S.evs.findLast(e => e.type === 'phone')?.x).toEqual({ n: 1 });
    expect(step(sim, S, now, PHONE.gap * 10 * 2 + 5, 'phone')).toBe(2);
    put(sim, S, { x: DESK.x, z: DESK.z + 0.9 }, 'cams');
    expect(step(sim, S, now, 1, 'answer')).toBe(1);
    expect(S.ring).toBe(-1);
    expect(step(sim, S, now, 100, 'phone')).toBe(0);
  });

  it('brings a wanderer in earshot to the booth with the loud rings, not the first', () => {
    const { sim, S, now } = hiding();
    const m = defined(S.m[SQUISH], 'Squish');
    Object.assign(m, { x: 21, z: 30, st: 'roam' });
    brainOf(sim, SQUISH).woke = true;
    step(sim, S, now, 10, 'phone');
    expect(m.st).toBe('roam');
    step(sim, S, now, PHONE.gap * 10, 'phone');
    expect(m.st).toBe('search');
  });

  it('is picked up straight after the first ring by a guard already at the desk', () => {
    const { sim, S, now } = hiding();
    put(sim, S, { x: DESK.x, z: DESK.z + 0.9 }, 'cams');
    expect(step(sim, S, now, 10, 'answer')).toBe(1);
    expect(S.evs.filter(e => e.type === 'phone')).toHaveLength(1);
    expect(step(sim, S, now, 100, 'phone')).toBe(0);
  });

  it('stops when a guard leaves the booth, and starts again from the wait and the first ring', () => {
    const { sim, S, now } = hiding();
    step(sim, S, now, 50, 'phone');
    put(sim, S, { x: 21, z: 30 });
    step(sim, S, now, 1, 'phone');
    expect(S.ring).toBe(-1);
    put(sim, S, { x: DESK.x, z: DESK.z + 0.9 });
    expect(step(sim, S, now, PHONE.wait * 10 - 5, 'phone')).toBe(0);
    step(sim, S, now, 10, 'phone');
    expect(S.evs.findLast(e => e.type === 'phone')?.x).toEqual({ n: 1 });
  });

  it('does not ring with no fault burning, or switched off, and is not answered from away from the desk', () => {
    const a = hiding();
    a.S.faults[3] = { k: 0, at: a.S.t, burnt: false };
    expect(step(a.sim, a.S, a.now, 50, 'phone')).toBe(0);
    const b = hiding();
    put(b.sim, b.S, { x: 24, z: 42 }, 'cams'); // in the booth, out of reach of the desk
    step(b.sim, b.S, b.now, 20, 'phone');
    expect(b.S.ring).toBeGreaterThan(0);
    const c = hiding();
    off(c.S, 'phone');
    expect(step(c.sim, c.S, c.now, 50, 'phone')).toBe(0);
  });
});

describe('squeaky step', () => {
  // A Mini Biggs g0 threw lying in the Main Hall since `land`, and Biggs, in state st and after g0, standing on it.
  function onToy(st: 'hunt' | 'search' | 'roam', land = -SQUEAK.left - 1) {
    const night = start();
    const { sim, S } = night;
    S.toys = [{ id: 1, by: 'g0', x0: 18, z0: 18, x: 20, z: 18, at: land - 1, land, heard: true }];
    const m = defined(S.m[BIGGS], 'Big Biggs');
    Object.assign(m, { x: 20.2, z: 18, st });
    Object.assign(brainOf(sim, BIGGS), { woke: true, tgt: 'g0', last: { x: 30, z: 18 } });
    S.dev = { ...DEV_OFF, freeze: true };
    return { ...night, m };
  }

  it('squeaks once when a hunting mascot steps on it, and again only after it has stepped off', () => {
    const { sim, S, now, m } = onToy('hunt');
    expect(step(sim, S, now, 10, 'squeak')).toBe(1);
    m.x = 23;
    step(sim, S, now, 1, 'squeak');
    m.x = 20;
    expect(step(sim, S, now, 1, 'squeak')).toBe(1);
  });

  it('stays quiet for a wandering mascot, and one that wanders on and then starts hunting where it stands', () => {
    const { sim, S, now, m } = onToy('roam');
    expect(step(sim, S, now, 10, 'squeak')).toBe(0);
    m.st = 'hunt';
    expect(step(sim, S, now, 10, 'squeak')).toBe(0);
  });

  it('stays quiet for a searching mascot, one after another guard, a toy only just down, or switched off', () => {
    const d = onToy('hunt');
    brainOf(d.sim, BIGGS).tgt = 'g1';
    expect(step(d.sim, d.S, d.now, 10, 'squeak')).toBe(0);
    const a = onToy('search');
    expect(step(a.sim, a.S, a.now, 10, 'squeak')).toBe(0);
    const b = onToy('hunt', 0);
    expect(step(b.sim, b.S, b.now, 10, 'squeak')).toBe(0);
    const c = onToy('hunt');
    off(c.S, 'squeak');
    expect(step(c.sim, c.S, c.now, 10, 'squeak')).toBe(0);
  });
});

describe('last light', () => {
  // Guard g0 in the West Hall with the torch on Madame Flan, hunting them two and a half metres ahead, and `bat` left.
  function holding(bat: number, d = 2.5, n = 1) {
    const night = start(n);
    const { sim, S } = night;
    const p = defined(S.players[0], 'g0'),
      m = defined(S.m[FLAN], 'Madame Flan');
    put(sim, S, { x: 3, z: 30 }, '', 0, true);
    p.bat = bat;
    Object.assign(m, { x: 3, z: 30 + d, st: 'hunt' });
    brainOf(sim, FLAN).woke = true;
    S.dev = { ...DEV_OFF, freeze: true };
    return { ...night, p };
  }

  it('fires when the torch runs dry on a mascot in its beam', () => {
    const { sim, S, now, p } = holding(0.5 / F.BAT_LIFE);
    expect(step(sim, S, now, 10, 'lastlight')).toBe(1);
    expect(p.bat).toBe(0);
    expect(S.evs.find(e => e.type === 'lastlight')?.x).toMatchObject({ id: 'g0', i: FLAN });
  });

  it('does not fire for a torch with charge left, a mascot too far off or not hunting, or switched off', () => {
    const a = holding(0.5);
    expect(step(a.sim, a.S, a.now, 10, 'lastlight')).toBe(0);
    const b = holding(0.5 / F.BAT_LIFE, 6);
    expect(step(b.sim, b.S, b.now, 10, 'lastlight')).toBe(0);
    const d = holding(0.5 / F.BAT_LIFE);
    defined(d.S.m[FLAN], 'Madame Flan').st = 'roam';
    expect(step(d.sim, d.S, d.now, 10, 'lastlight')).toBe(0);
    // A second torch on it from beside g0: g0's going out leaves it lit.
    const e = holding(0.5 / F.BAT_LIFE, 2.5, 2);
    actFloor(e.sim, e.S, 'g1', { t: 'p', x: 3.5, z: 30, yaw: 0, pitch: 0, on: true, sp: false, act: '' });
    expect(beamOn(e.S, defined(e.S.players[1], 'g1'), defined(e.S.m[FLAN], 'Madame Flan'))).toBe(true);
    expect(step(e.sim, e.S, e.now, 10, 'lastlight')).toBe(0);
    const c = holding(0.5 / F.BAT_LIFE);
    off(c.S, 'lastlight');
    expect(step(c.sim, c.S, c.now, 10, 'lastlight')).toBe(0);
  });
});

describe('party on the Stage feed', () => {
  // Guard g0 at the camera desk just before `hour`, with Biggs and Flan where `away` says.
  function desk(away: boolean, act: GuardAct = 'cams', hour = 3) {
    const night = start();
    const { sim, S } = night;
    put(sim, S, { x: DESK.x, z: DESK.z + 0.9 }, act, Math.PI);
    if (away)
      for (const i of [BIGGS, FLAN] as const) {
        Object.assign(defined(S.m[i], `mascot ${i}`), { x: 20, z: 18, st: 'roam' });
        brainOf(sim, i).woke = true;
      }
    S.dev = { ...DEV_OFF, freeze: true };
    S.t = hour * F.HOUR - 0.5;
    return night;
  }

  it('shows at 3 AM with someone at the cameras and the stage empty', () => {
    const { sim, S, now } = desk(true);
    expect(step(sim, S, now, 10, 'party')).toBe(1);
  });

  it('does not show at another hour, with Biggs or Flan on the stage, or with nobody at the desk', () => {
    const d = desk(true, 'cams', 2);
    expect(step(d.sim, d.S, d.now, 10, 'party')).toBe(0);
    const a = desk(false);
    expect(step(a.sim, a.S, a.now, 10, 'party')).toBe(0);
    const b = desk(true);
    Object.assign(defined(b.S.m[FLAN], 'Madame Flan'), { ...REST[FLAN], st: 'rest' });
    expect(step(b.sim, b.S, b.now, 10, 'party')).toBe(0);
    const c = desk(true, '');
    expect(step(c.sim, c.S, c.now, 10, 'party')).toBe(0);
  });
});

describe('snack drop', () => {
  // The Snack Bar's vending machine stands against the east wall at (30.5, 29), its front facing west. Greg charging
  // east at it from 3 metres off, `dz` metres south of its middle.
  function charge(dz: number) {
    const night = start();
    const { sim, S } = night;
    const m = defined(S.m[GREG], 'Greg'),
      b = brainOf(sim, GREG);
    put(sim, S, spawnPoint(0));
    Object.assign(m, { x: 26.5, z: 29 + dz, yaw: Math.PI / 2, st: 'charge' });
    Object.assign(b, { woke: true, dir: { x: 1, z: 0 }, timer: 2.4 });
    return night;
  }

  it('drops a can into the tray and onto the floor in front of the machine, and it stays there', () => {
    const { sim, S, now } = charge(0.3);
    expect(step(sim, S, now, 15, 'snack')).toBe(1);
    const c = defined(S.cans?.[0], 'the can');
    expect(c.x0).toBeCloseTo(30.12, 2);
    expect(c.x).toBeLessThan(c.x0);
    expect(walkable(c.x, c.z, PLAYER_R)).toBe(true);
    // Nothing on the floor touches it: a guard standing on it leaves it there.
    put(sim, S, c);
    step(sim, S, now, 50, 'snack');
    expect(S.cans).toEqual([c]);
  });

  it('runs out after SNACK.stock cans, each on its own bit of floor', () => {
    const { sim, S, now } = charge(0);
    for (let k = 0; k < SNACK.stock + 2; k++) {
      Object.assign(defined(S.m[GREG], 'Greg'), { x: 26.5, z: 29, yaw: Math.PI / 2, st: 'charge' });
      Object.assign(brainOf(sim, GREG), { dir: { x: 1, z: 0 }, timer: 2.4 });
      step(sim, S, now, 15, 'snack');
    }
    const list = S.cans ?? [];
    expect(list).toHaveLength(SNACK.stock);
    for (const [i, a] of list.entries()) for (const c of list.slice(i + 1)) expect(Math.hypot(a.x - c.x, a.z - c.z)).toBeGreaterThan(0.2);
  });

  it('does not drop one for a charge into the wall beside the machine, or switched off', () => {
    const a = charge(-2);
    expect(step(a.sim, a.S, a.now, 15, 'crash')).toBe(1);
    expect(defined(a.S.m[GREG], 'Greg').x).toBeGreaterThan(30); // at the wall, past the machine's front
    expect(a.S.cans).toBeUndefined();
    const b = charge(0.3);
    off(b.S, 'snack');
    expect(step(b.sim, b.S, b.now, 15, 'snack')).toBe(0);
    expect(b.S.cans).toBeUndefined();
  });

  it('sweeps the floor for the next night', () => {
    const { sim, S, now } = charge(0.3);
    step(sim, S, now, 15, 'snack');
    startFloorNight(sim, S, 2);
    expect(S.cans).toBeUndefined();
  });
});

describe('Greg stuck in a doorway', () => {
  // The doorway from the Snack Bar into the ducts, 1.8 m wide, its frame from z 33 to 33.5 at x 15 to 16.8.
  const DUCT_DOOR = DOORWAYS.findIndex(d => d.a === 6 && d.b === 8);
  // Guard g0 at `at`, and Greg 5 metres north of the doorway, about to charge at them due south (yaw 0), so the
  // charge runs into the doorway. The guard then steps out of the line to `to`.
  function charge(at: { x: number; z: number }, from = { x: 15.9, z: 28 }, to = { x: 13.8, z: 31 }) {
    const night = start();
    const { sim, S, now } = night;
    const m = defined(S.m[GREG], 'Greg'),
      b = brainOf(sim, GREG);
    put(sim, S, at);
    Object.assign(m, { ...from, yaw: 0, st: 'windup' });
    Object.assign(b, { woke: true, tgt: 'g0', timer: 0.05 });
    step(sim, S, now, 1, 'stuck');
    expect(m.st).toBe('charge');
    put(sim, S, to);
    return { ...night, m };
  }
  const inDoor = { x: 15.9, z: 33.2 };

  // The 2.6 m doorway from the hall into the Snack Bar, its frame from z 25 to 25.5 at x 18 to 20.6. Greg charging
  // south at a guard standing in it, from 5 metres north, along a line x metres east.
  const WIDE_DOOR = DOORWAYS.findIndex(d => d.a === 3 && d.b === 6);
  const wide = (x: number) => charge({ x, z: 25.25 }, { x, z: 20 }, { x: 22, z: 27 });

  it('wedges him against the jamb of a wide doorway he catches going through off-centre', () => {
    const { sim, S, now, m } = wide(20.1);
    expect(step(sim, S, now, 15, 'stuck')).toBe(1);
    expect(S.doors.jam).toBe(WIDE_DOOR);
    expect([m.st, m.x, m.z]).toEqual(['stun', 19.3, 25]);
    expect(walkable(19.3, 25.25, PLAYER_R, S.doors)).toBe(false);
  });

  it('lets him through a wide doorway he hits square', () => {
    const { sim, S, now, m } = wide(19.3);
    expect(step(sim, S, now, 15, 'stuck')).toBe(0);
    expect(S.doors.jam).toBeUndefined();
    expect(m.z).toBeGreaterThan(26);
  });

  it('wedges Greg in the frame when the guard he charged at in it steps out of the line, and shuts it to everyone', () => {
    const { sim, S, now, m } = charge(inDoor);
    expect(step(sim, S, now, 15, 'stuck')).toBe(1);
    expect(S.doors.jam).toBe(DUCT_DOOR);
    expect([m.st, m.x, m.z]).toEqual(['stun', 15.9, 33]);
    // Nobody fits through it: not a guard, not a mascot, and the room will not put a guard there.
    for (const r of [PLAYER_R, MASCOT_R]) expect(walkable(15.9, 33.5, r, S.doors)).toBe(false);
    expect(walkable(15.9, 33.5, PLAYER_R)).toBe(true);
    put(sim, S, { x: 15.9, z: 33.4 });
    expect(defined(S.players[0], 'g0').z).toBe(31);
  });

  it('always lets him go after a crash stun, popping back out the way he came', () => {
    const { sim, S, now, m } = charge(inDoor);
    step(sim, S, now, 15, 'stuck');
    expect(step(sim, S, now, STUCK.time * 10 + 5, 'free')).toBe(1);
    expect(S.doors.jam).toBeUndefined();
    expect(m.st).not.toBe('stun');
    expect(m.z).toBeLessThan(33 - 0.9);
    expect(walkable(m.x, m.z, MASCOT_R, S.doors)).toBe(true);
    expect(walkable(15.9, 33.5, PLAYER_R, S.doors)).toBe(true);
  });

  it('keeps the doorway shut through the power going out, and opens it if anything else takes Greg out of the stun', () => {
    const { sim, S, now, m } = charge(inDoor);
    step(sim, S, now, 15, 'stuck');
    S.power = 0.001;
    step(sim, S, now, 2, 'stuck');
    expect(S.out).toBe(true);
    expect(S.doors.jam).toBe(DUCT_DOOR);
    m.st = 'roam';
    step(sim, S, now, 1, 'stuck');
    expect(S.doors.jam).toBeUndefined();
  });

  it('is only a crash when the guard was not in the doorway, or switched off', () => {
    const a = charge({ x: 20, z: 30 });
    expect(step(a.sim, a.S, a.now, 15, 'crash')).toBe(1);
    expect(a.S.evs.some(e => e.type === 'stuck')).toBe(false);
    expect(a.S.doors.jam).toBeUndefined();
    const b = charge(inDoor);
    off(b.S, 'stuck');
    expect(step(b.sim, b.S, b.now, 15, 'crash')).toBe(1);
    expect(b.S.doors.jam).toBeUndefined();
  });
});

describe('conga on the PA', () => {
  // Guard g0 in the West Hall, and Biggs, Flan and Squish hunting them in single file up the hall, `gap` metres apart.
  function line(gap = 2.5, n = 1) {
    const night = start(n);
    const { sim, S } = night;
    put(sim, S, { x: 3, z: 30 });
    for (const [k, i] of [BIGGS, FLAN, SQUISH].entries()) {
      Object.assign(defined(S.m[i], `mascot ${i}`), { x: 3, z: 33 + k * gap, yaw: Math.PI, st: 'hunt' });
      Object.assign(brainOf(sim, i), { woke: true, tgt: 'g0' });
    }
    S.dev = { ...DEV_OFF, freeze: true };
    return night;
  }

  it('hums, then plays until the line breaks, and for CONGA.least at the least', () => {
    const { sim, S, now } = line();
    expect(step(sim, S, now, 1, 'conga')).toBe(0);
    expect(congaAt(S)).toBeLessThan(0);
    expect(step(sim, S, now, CONGA.lead * 10 + 1, 'conga')).toBe(1);
    expect(S.evs.findLast(e => e.type === 'conga')?.x).toEqual({ id: 'g0' });
    // Squish wanders off: the tune plays on to CONGA.least, then stops.
    defined(S.m[SQUISH], 'Squish').st = 'roam';
    step(sim, S, now, CONGA.least * 10 - 10, 'conga');
    expect(congaAt(S)).toBeGreaterThanOrEqual(0);
    step(sim, S, now, 15, 'conga');
    expect(S.conga).toBe(-1);
  });

  it('goes on while the line holds, through a wobble the start would not allow', () => {
    const { sim, S, now } = line();
    step(sim, S, now, (CONGA.lead + CONGA.least) * 10, 'conga');
    defined(S.m[SQUISH], 'Squish').z += CONGA.keepGap - 2.6;
    step(sim, S, now, 50, 'conga');
    expect(congaAt(S)).toBeGreaterThan(CONGA.least);
  });

  it('gets no tune if the line breaks while the PA hums', () => {
    const { sim, S, now } = line();
    step(sim, S, now, 2, 'conga');
    defined(S.m[FLAN], 'Madame Flan').st = 'search';
    expect(step(sim, S, now, CONGA.lead * 10 + 5, 'conga')).toBe(0);
    expect(S.conga).toBe(-1);
  });

  it('does not start for a line too spread out, two in file, three after different guards, or switched off', () => {
    const a = line(CONGA.gap + 0.5);
    expect(step(a.sim, a.S, a.now, 30, 'conga')).toBe(0);
    expect(a.S.conga).toBe(-1);
    const b = line();
    defined(b.S.m[SQUISH], 'Squish').st = 'roam';
    expect(step(b.sim, b.S, b.now, 30, 'conga')).toBe(0);
    const c = line(2.5, 2);
    brainOf(c.sim, SQUISH).tgt = 'g1';
    expect(step(c.sim, c.S, c.now, 30, 'conga')).toBe(0);
    // Facing every which way is a crowd, not a line.
    const d = line();
    defined(d.S.m[FLAN], 'Madame Flan').yaw = 0;
    expect(step(d.sim, d.S, d.now, 30, 'conga')).toBe(0);
    const e = line();
    off(e.S, 'conga');
    expect(step(e.sim, e.S, e.now, 30, 'conga')).toBe(0);
    expect(e.S.conga).toBe(-1);
  });
});

describe('budget cut', () => {
  // Play the night S is on to 6 AM, from half a second before. flats: times g0 was flattened, docked at RATE.flats
  // each. None is an S; two dock a guard alone more than 10% of a full shift, which is not.
  function dawn(sim: Sim, S: NightState, now: { ms: number }, flats = 0): number {
    defined(S.tally.guards.g0, "g0's counts").flats = [flats, 0, 0, 0];
    S.t = 6 * F.HOUR - 0.5;
    return step(sim, S, now, 10, 'budget');
  }

  it('cuts the lights for the night after a night won with an S, and that night alone', () => {
    const { sim, S, now } = start();
    expect(S.budget).toBe(false);
    expect(dawn(sim, S, now)).toBe(1);
    expect(S.run.at(-1)).toMatchObject({ outcome: 'win', grade: 'S', dev: false });
    expect(S.evs.findLast(e => e.type === 'budget')?.x).toEqual({ night: 2 });
    startFloorNight(sim, S, 2);
    expect(S.budget).toBe(true);
    // Night 2 won, but not with an S: night 3 has its lights back.
    expect(dawn(sim, S, now, 2)).toBe(0);
    expect(S.run.at(-1)?.grade).not.toBe('S');
    startFloorNight(sim, S, 3);
    expect(S.budget).toBe(false);
  });

  it('ends with the night it was for: a try again after everyone went flat has the lights back', () => {
    const { sim, S, now } = start();
    dawn(sim, S, now);
    startFloorNight(sim, S, 2);
    expect(S.budget).toBe(true);
    defined(S.players[0], 'g0').flat = true;
    step(sim, S, now, 1, 'budget');
    expect(S.phase).toBe('dead');
    startFloorNight(sim, S, 2);
    expect(S.budget).toBe(false);
  });

  it('is kept through a night picked up from S alone, and a night saved before it has none', () => {
    const { sim, S, now } = start();
    dawn(sim, S, now);
    startFloorNight(sim, S, 2);
    adoptFloor(newSim({ rng: seeded(2), now: now.ms }), S, now.ms);
    expect(S.budget).toBe(true);
    Reflect.deleteProperty(S, 'budget');
    adoptFloor(newSim({ rng: seeded(2), now: now.ms }), S, now.ms);
    expect(S.budget).toBe(false);
  });

  it('does not cut after a win without an S, a dev night, or switched off', () => {
    const a = start();
    expect(dawn(a.sim, a.S, a.now, 2)).toBe(0);
    startFloorNight(a.sim, a.S, 2);
    expect(a.S.budget).toBe(false);
    const b = start();
    b.S.dev = { ...DEV_OFF, god: true };
    expect(dawn(b.sim, b.S, b.now)).toBe(0);
    expect(b.S.run.at(-1)).toMatchObject({ grade: 'S', dev: true });
    startFloorNight(b.sim, b.S, 2);
    expect(b.S.budget).toBe(false);
    const c = start();
    off(c.S, 'budget');
    expect(dawn(c.sim, c.S, c.now)).toBe(0);
    startFloorNight(c.sim, c.S, 2);
    expect(c.S.budget).toBe(false);
  });
});

describe('someone in the desk chair', () => {
  // Guard g0 in the booth, `at`, with the phone's map up or not, just before `hour` is out by a few seconds.
  const BOOTH_FLOOR = { x: DESK.x, z: DESK.z + 3 };
  function reading(ph = true, hour = 3, at = BOOTH_FLOOR, n = 1) {
    const night = start(n);
    const { sim, S } = night;
    actFloor(sim, S, 'g0', { t: 'p', x: at.x, z: at.z, yaw: 0, pitch: 0, on: false, ph, sp: false, act: '' });
    S.dev = { ...DEV_OFF, freeze: true };
    S.t = hour * F.HOUR + 1;
    return night;
  }

  it('shows on the map of a guard reading it in the booth between 3 and 4 AM, once they have had it up a moment', () => {
    const { sim, S, now } = reading();
    expect(step(sim, S, now, CHAIR.look * 10 - 2, 'chair')).toBe(0);
    expect(step(sim, S, now, 4, 'chair')).toBe(1);
    expect(S.evs.find(e => e.type === 'chair')?.x).toEqual({ id: 'g0' });
  });

  it('shows once a night', () => {
    const { sim, S, now } = reading();
    expect(step(sim, S, now, 20, 'chair')).toBe(1);
    const down = { t: 'p', x: BOOTH_FLOOR.x, z: BOOTH_FLOOR.z, yaw: 0, pitch: 0, on: false, sp: false, act: '' } as const;
    actFloor(sim, S, 'g0', { ...down, ph: false });
    step(sim, S, now, 5, 'chair');
    actFloor(sim, S, 'g0', { ...down, ph: true });
    expect(step(sim, S, now, 50, 'chair')).toBe(0);
  });

  it('does not show at another hour, with the phone down, outside the booth, with someone at the desk, or switched off', () => {
    for (const hour of [2, 4]) {
      const h = reading(true, hour);
      expect(step(h.sim, h.S, h.now, 20, 'chair')).toBe(0);
    }
    const d = reading(false);
    expect(step(d.sim, d.S, d.now, 20, 'chair')).toBe(0);
    const o = reading(true, 3, { x: 3, z: 30 }); // the West Hall
    expect(step(o.sim, o.S, o.now, 20, 'chair')).toBe(0);
    const a = reading(true, 3, BOOTH_FLOOR, 2);
    actFloor(a.sim, a.S, 'g1', { t: 'p', x: DESK.x, z: DESK.z + 0.9, yaw: Math.PI, pitch: 0, on: false, sp: false, act: 'cams' });
    expect(step(a.sim, a.S, a.now, 20, 'chair')).toBe(0);
    const c = reading();
    off(c.S, 'chair');
    expect(step(c.sim, c.S, c.now, 20, 'chair')).toBe(0);
  });
});

describe("Flan's turn", () => {
  // Madame Flan wandering in the West Hall, g0 south of her and g1 north, both torches on her. `g1At` moves g1, and
  // `on` says whose torches are lit. Everything stands still unless `move`.
  const FLAN_AT = { x: 3, z: 32.5 };
  function between(g1At = { x: 3, z: 35 }, on = [true, true], move = false, n = 2) {
    const night = start(n);
    const { sim, S } = night;
    const m = defined(S.m[FLAN], 'Madame Flan');
    Object.assign(m, { ...FLAN_AT, yaw: 0, st: 'roam' });
    brainOf(sim, FLAN).woke = true;
    const aim = (id: string, at: { x: number; z: number }, lit: boolean) =>
      actFloor(sim, S, id, { t: 'p', x: at.x, z: at.z, yaw: Math.atan2(FLAN_AT.x - at.x, FLAN_AT.z - at.z), pitch: 0, on: lit, sp: false, act: '' });
    aim('g0', { x: 3, z: 30 }, on[0] ?? false);
    if (n > 1) aim('g1', g1At, on[1] ?? false);
    S.dev = { ...DEV_OFF, freeze: !move };
    return { ...night, m, aim };
  }
  const beams = (S: NightState) => S.players.filter(p => beamOn(S, p, defined(S.m[FLAN], 'Madame Flan'))).length;

  it('freezes her after two torches hold her from either side for FLAN_TURN.tell', () => {
    const { sim, S, now } = between();
    expect(beams(S)).toBe(2);
    expect(step(sim, S, now, FLAN_TURN.tell * 10 - 2, 'flanturn')).toBe(0);
    expect(step(sim, S, now, 4, 'flanturn')).toBe(1);
    expect(S.evs.find(e => e.type === 'flanturn')?.x).toMatchObject({ a: 'g0', b: 'g1' });
  });

  it('holds her still for FLAN_TURN.hold, torches or not, and then lets her go', () => {
    const { sim, S, now, m, aim } = between(undefined, undefined, true);
    expect(step(sim, S, now, FLAN_TURN.tell * 10 + 2, 'flanturn')).toBe(1);
    // Both torches off: nothing holds her but the turn.
    aim('g0', { x: 3, z: 30 }, false);
    aim('g1', { x: 3, z: 35 }, false);
    const at = { x: m.x, z: m.z, yaw: m.yaw };
    step(sim, S, now, FLAN_TURN.hold * 10 - 5, 'flanturn');
    expect({ x: m.x, z: m.z, yaw: m.yaw }).toEqual(at);
    step(sim, S, now, 30, 'flanturn');
    expect(dist(m, at)).toBeGreaterThan(0.3);
  });

  it('does not happen again for FLAN_TURN.gap', () => {
    const { sim, S, now } = between();
    expect(step(sim, S, now, 20, 'flanturn')).toBe(1);
    for (let k = 0; k < FLAN_TURN.gap - 3; k++) {
      for (const p of S.players) p.bat = 1;
      expect(step(sim, S, now, 10, 'flanturn')).toBe(0);
    }
    for (const p of S.players) p.bat = 1;
    expect(step(sim, S, now, 10 * (3 + FLAN_TURN.tell) + 2, 'flanturn')).toBe(1);
  });

  it('does not happen for one guard, two torches on the same side, one torch off, another mascot, or switched off', () => {
    const solo = between(undefined, undefined, false, 1);
    expect(beams(solo.S)).toBe(1);
    expect(step(solo.sim, solo.S, solo.now, 30, 'flanturn')).toBe(0);
    // g1 beside g0: about 20 degrees apart at Flan.
    const same = between({ x: 4, z: 30 });
    expect(beams(same.S)).toBe(2);
    expect(step(same.sim, same.S, same.now, 30, 'flanturn')).toBe(0);
    const dark = between(undefined, [true, false]);
    expect(step(dark.sim, dark.S, dark.now, 30, 'flanturn')).toBe(0);
    // Biggs where Flan was, and Flan back on her mark.
    const biggs = between();
    Object.assign(defined(biggs.S.m[BIGGS], 'Big Biggs'), { ...FLAN_AT, st: 'roam' });
    Object.assign(biggs.m, { ...REST[FLAN], st: 'rest' });
    expect(step(biggs.sim, biggs.S, biggs.now, 30, 'flanturn')).toBe(0);
    const c = between();
    off(c.S, 'flanturn');
    expect(step(c.sim, c.S, c.now, 30, 'flanturn')).toBe(0);
  });
});
