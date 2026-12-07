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
//
// S.dev.off switches any of them off, for the harness to compare with and without (`--off` in tools/balance/floor.ts).
// Their numbers are tuned against the harness.
//
// sim.ts imports this file and this file imports sim.ts, so nothing here reads sim.ts's values while the modules load.
import { DOORS } from './config.ts';
import { GENERATOR } from './map.ts';
import { emit, noise, type Sim } from './sim.ts';
import type { Encounter, NightState, State } from './types.ts';

export const ENCOUNTERS: readonly Encounter[] = ['overheat'];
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
