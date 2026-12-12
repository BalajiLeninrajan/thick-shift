// The encounters (packages/sim/src/encounters.ts), each set up by hand: both of its conditions at once sets it off,
// either alone does not, its way out works, and S.dev.off switches it off.
import { describe, expect, it } from 'vitest';
import { defined } from '../src/check.ts';
import { BIGGS, FLAN, GREG, SQUISH } from '../src/config.ts';
import { boilAt, CONGA, congaAt, OVERHEAT, PHONE, SQUEAK } from '../src/encounters.ts';
import { BOXES, DESK, GENERATOR, REST, spawnPoint } from '../src/map.ts';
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
  // Play the night S is on to 6 AM, from half a second before. paid: breaker boxes fixed, at RATE.fixed each, enough
  // for an S on night 1 or 2 alone.
  function dawn(sim: Sim, S: NightState, now: { ms: number }, paid = 0): number {
    defined(S.tally.guards.g0, "g0's counts").fixed = paid;
    S.t = 6 * F.HOUR - 0.5;
    return step(sim, S, now, 10, 'budget');
  }

  it('cuts the lights for the night after a night won with an S, and that night alone', () => {
    const { sim, S, now } = start();
    expect(S.budget).toBe(false);
    expect(dawn(sim, S, now, 30)).toBe(1);
    expect(S.run.at(-1)).toMatchObject({ outcome: 'win', grade: 'S', dev: false });
    expect(S.evs.findLast(e => e.type === 'budget')?.x).toEqual({ night: 2 });
    startFloorNight(sim, S, 2);
    expect(S.budget).toBe(true);
    // Night 2 won, but not with an S: night 3 has its lights back.
    expect(dawn(sim, S, now)).toBe(0);
    expect(S.run.at(-1)?.grade).not.toBe('S');
    startFloorNight(sim, S, 3);
    expect(S.budget).toBe(false);
  });

  it('ends with the night it was for: a try again after everyone went flat has the lights back', () => {
    const { sim, S, now } = start();
    dawn(sim, S, now, 30);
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
    dawn(sim, S, now, 30);
    startFloorNight(sim, S, 2);
    adoptFloor(newSim({ rng: seeded(2), now: now.ms }), S, now.ms);
    expect(S.budget).toBe(true);
    Reflect.deleteProperty(S, 'budget');
    adoptFloor(newSim({ rng: seeded(2), now: now.ms }), S, now.ms);
    expect(S.budget).toBe(false);
  });

  it('does not cut after a win without an S, a dev night, or switched off', () => {
    const a = start();
    expect(dawn(a.sim, a.S, a.now)).toBe(0);
    startFloorNight(a.sim, a.S, 2);
    expect(a.S.budget).toBe(false);
    const b = start();
    b.S.dev = { ...DEV_OFF, god: true };
    expect(dawn(b.sim, b.S, b.now, 30)).toBe(0);
    expect(b.S.run.at(-1)).toMatchObject({ grade: 'S', dev: true });
    startFloorNight(b.sim, b.S, 2);
    expect(b.S.budget).toBe(false);
    const c = start();
    off(c.S, 'budget');
    expect(dawn(c.sim, c.S, c.now, 30)).toBe(0);
    startFloorNight(c.sim, c.S, 2);
    expect(c.S.budget).toBe(false);
  });
});
