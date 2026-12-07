// Encounters: rare things the players set off themselves. Each needs two things at once, each common on its own and
// rare together, so a crew playing normally meets one now and then and a crew that knows the trigger can set it up.
// The target is about one competent night in five to ten for each, a little more for big crews (the balance harness
// counts them per night). There is a tell in the building before each, never a HUD tip, and a way out of it. Some
// change the night and some only change the picture, but the room decides all of them here, so every screen agrees
// and the harness can count them.
//
//   overheat   Cranking with all three booth doors shut. The whistle starts at once and the steam at OVERHEAT.steam;
//              at OVERHEAT.boil seconds the handle locks for OVERHEAT.lock with a bang that wanderers come to look at.
//              Opening a door or letting go resets it.
//   short      Greg's charge ending in a wall within SHORT metres of a breaker box: a fault breaks out there with its
//              room already dark, or one already there starts burning.
//
// S.dev.off switches any of them off, for the harness to compare with and without (`--off` in tools/balance/floor.ts).
// Their numbers are tuned against the harness.
//
// sim.ts imports this file and this file imports sim.ts, so nothing here reads sim.ts's values while the modules load.
import { DOORS, GREG } from './config.ts';
import { BOXES, dist, GENERATOR, MASCOT_R, walkable } from './map.ts';
import { breakOut, CHARGE_RUN, emit, FAULT, noise, type Sim } from './sim.ts';
import type { Encounter, Mascot, NightState, Point, State } from './types.ts';

export const ENCOUNTERS: readonly Encounter[] = ['overheat', 'short'];
export const isEncounter = (v: unknown): v is Encounter => ENCOUNTERS.includes(v as Encounter);
const live = (S: NightState, e: Encounter) => !S.dev?.off?.includes(e);

// What a night starts with, and a night saved before the encounters is given (adoptEncounters).
export const ENCOUNTER_STATE = { boil: 0, locked: 0 };
export function adoptEncounters(S: NightState): void {
  for (const k of Object.keys(ENCOUNTER_STATE) as (keyof typeof ENCOUNTER_STATE)[]) S[k] ??= ENCOUNTER_STATE[k];
}

// Every step, before the power is drawn (stepFloor).
export function stepEncounters(sim: Sim, S: NightState, dt: number): void {
  overheat(sim, S, dt);
}

/* ---------- overheat ---------- */

export const OVERHEAT = { boil: 20, steam: 15, lock: 15, heard: 24 };

// S.crank is the last step's, which is near enough for a timer of seconds. While the handle is locked S.crank is
// false (drainPower), so the timer stays at 0 until the lock is over.
function overheat(sim: Sim, S: NightState, dt: number) {
  if (!live(S, 'overheat') || !S.crank || !DOORS.every(k => S.doors[k])) {
    S.boil = 0;
    return;
  }
  S.boil += dt;
  if (S.boil < OVERHEAT.boil) return;
  S.boil = 0;
  S.locked = S.t + OVERHEAT.lock;
  emit(S, 'overheat');
  noise(sim, S, GENERATOR.x, GENERATOR.z, OVERHEAT.heard, 1);
}
// Can the crank turn? Not while it is locked after an overheat. The clients ask too, for the prompt, steam and sound.
export const crankFree = (S: State): boolean => S.t >= (S.locked ?? 0);

/* ---------- short ---------- */

const SHORT = 1.5; // metres from where Greg stops, which is MASCOT_R off the wall, to the box
const boxNear = (at: Point) => BOXES.findIndex(box => dist(box, at) < SHORT);

// The box Greg's charge is heading for: its index in BOXES, or -1. For the tell, which the clients draw from the moment
// the charge starts: the run ends where a body Greg's width stops fitting, at most a charge's length off, and a box
// within SHORT of there buzzes. A guard in the line can still end the charge sooner.
export function shortAhead(S: State, m: Mascot): number {
  if (m.i !== GREG || m.st !== 'charge') return -1;
  const sx = Math.sin(m.yaw),
    sz = Math.cos(m.yaw);
  let k = 0;
  while (k < CHARGE_RUN && walkable(m.x + sx * (k + 0.25), m.z + sz * (k + 0.25), MASCOT_R, S.doors)) k += 0.25;
  return k < CHARGE_RUN ? boxNear({ x: m.x + sx * k, z: m.z + sz * k }) : -1;
}

// Greg has just hit a wall (the charge in runMascot). A box within SHORT of him shorts: a fault breaks out there
// already old enough to have put its room's lights out, or one already open starts burning.
export function onCrash(sim: Sim, S: NightState, m: Mascot): void {
  if (!live(S, 'short') || m.i !== GREG) return;
  const i = boxNear(m),
    box = BOXES[i];
  if (!box) return;
  const was = S.faults[i];
  if (was) was.at = Math.min(was.at, S.t - FAULT.scar);
  else {
    breakOut(sim, S, i);
    const f = S.faults[i];
    if (f) f.at = S.t - FAULT.dark - 0.1;
  }
  emit(S, 'short', { i, x: box.x, z: box.z });
}
