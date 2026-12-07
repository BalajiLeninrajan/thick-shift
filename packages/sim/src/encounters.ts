// Encounters: rare things the players set off themselves. Each needs two things at once, each common on its own and
// rare together, so a crew playing normally meets one now and then and a crew that knows the trigger can set it up.
// The target is about one competent night in five to ten for each, a little more for big crews (the balance harness
// counts them per night). There is a tell in the building before each, never a HUD tip, and a way out of it. Some
// change the night and some only change the picture, but the room decides all of them here, so every screen agrees
// and the harness can count them.
//
// S.dev.off switches any of them off, for the harness to compare with and without (`--off` in tools/balance/floor.ts).
// Their numbers are tuned against the harness.
import type { Encounter } from './types.ts';

export const ENCOUNTERS: readonly Encounter[] = [];
export const isEncounter = (v: unknown): v is Encounter => ENCOUNTERS.includes(v as Encounter);
