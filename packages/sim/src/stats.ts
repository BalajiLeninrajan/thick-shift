// What a night counts and what it pays: the shapes the 6 AM pay stub (pay.ts) and the player records and channel saves
// (packages/game/worker) share. Types and a few constants only. The sim fills NightCounts as the night runs; pay.ts
// turns them into a NightResult at 6 AM or when everyone is flat. Money is in whole cents everywhere.

import type { Encounter, MascotIndex, PerMascot } from './types.ts';

// The grade on a stub or a run. A night reached at 6 AM is graded on how clean it was: what the stub docked, as a
// share of a full shift's base pay for the crew (fullShift in pay.ts). A night everyone went flat in is graded on how
// long it lasted, D at best: C is the lowest passing grade, and a night nobody finished does not pass. GRADES is best first, so a lower rank is a better grade.
export type Grade = 'S' | 'A' | 'B' | 'C' | 'D' | 'F';
export const GRADES: readonly Grade[] = ['S', 'A', 'B', 'C', 'D', 'F'];
export const gradeRank = (g: Grade): number => GRADES.indexOf(g);
// The most a won night or run may be docked for S, A and B, as a share of full-shift base pay. More is C.
export const DOCKED_AT: readonly number[] = [0.1, 0.25, 0.5];
// The hours past midnight a night everyone went flat in must last for a D. Less is F.
export const LASTED_AT = 4.75; // 4:45 AM

// One guard's night, kept by guard id in NightCounts.guards. Seconds are seconds of S.t.
export interface GuardCounts {
  name: string; // the name they last played under this night
  end: 'up' | 'flat' | 'left'; // how the night ended for them: standing, on the floor, or gone from the room
  worked: number; // seconds on the floor, for base pay: less than the night for a guard who joined late or left early
  fixed: number; // faults fixed
  peels: number; // other guards peeled up
  flats: PerMascot<number>; // times flattened, by mascot
  thrown: number; // Mini Biggses thrown
  bullseyes: number; // hits on Greg winding up or charging
  returned: number; // Mini Biggses picked up that someone else threw
  shaves: number; // times a hunting mascot came within 1.5 m and did not get them
  torch: boolean; // switched the torch on at least once
  shut: number; // seconds in the booth with a booth door shut
  desk: number; // seconds at the camera desk
  pages: number; // shift log pages picked up (the lore code counts these; nothing else does yet)
}

// What the whole crew did, for the lines no one guard owns.
export interface CrewCounts {
  burnt: number; // faults left to burn
  capLost: number; // ceiling lost, percent (100 - S.cap at the end)
  doors: number; // door-seconds: two doors shut for ten seconds is 20
  encounters?: Partial<Record<Encounter, number>>; // times each encounter's event came up, for PostHog; none until one does
}

// One point on the night graph's time line. fault: one broke out. burn: one started burning. flat: a guard went
// down, i the mascot. out and on: the power went and came back.
export interface Mark {
  t: number;
  k: 'fault' | 'burn' | 'flat' | 'out' | 'on';
  i?: MascotIndex;
}

// Everything the sim counts in a night. S.tally holds this night's.
export interface NightCounts {
  crew: CrewCounts;
  guards: Record<string, GuardCounts>; // by guard id
  samples: [power: number, cap: number][]; // every sixth of an hour (F.HOUR / 6 s), whole percents; 36 in a full night
  marks: Mark[]; // at most MARKS_MAX, the first ones kept
}
export const MARKS_MAX = 80;

// One line of a stub. The words come from the key (pay.ts); count is what it multiplies, rate the cents per one.
export type LineKey = 'base' | 'fixed' | 'peels' | 'thrown' | 'burnt' | 'capLost' | 'flats' | 'doors' | 'unfinished';
export interface StubLine {
  key: LineKey;
  count: number;
  rate: number;
  cents: number; // count * rate, rounded, signed: a deduction is negative
}

// One award under a stub: a guard and what they earned it for. by: the mascot, for the ones named after one.
export type AwardKey =
  | 'electrician'
  | 'samaritan'
  | 'potato'
  | 'bullseye'
  | 'shave'
  | 'favourite'
  | 'fullHouse'
  | 'lightsOff'
  | 'desk'
  | 'returned'
  | 'archivist';
export interface Award {
  id: string; // guard id
  name: string;
  key: AwardKey;
  by?: MascotIndex;
}

// One attempt at one night, as the stub shows it. A night everyone went flat in is an attempt too: its stub is
// docked (an 'unfinished' line, base pay for the hours worked) and the night is played again.
export interface NightResult {
  v: 1; // bumped if the shape changes, so a stored one can be read or skipped
  night: number;
  crew: number; // guards in the room at the end
  outcome: 'win' | 'dead'; // reached 6 AM ('win' for night 5's 'won' too), or everyone flat
  t: number; // seconds into the night it ended
  tries: number; // failed tries at the night this one adds up (count.ts folds them as the night is retried); else 1
  dev: boolean; // a dev cheat was on at some point: shown, never ranked
  counts: NightCounts;
  lines: StubLine[];
  net: number; // cents, the sum of lines; can be negative
  grade: Grade;
  awards: Award[];
}

// S.run holds the run's attempts in order, failed ones too. Only the last keeps its counts' samples and marks (the
// graph). When a night starts, the earlier results lose theirs, and failed tries at one night fold into one result, so
// S.run holds at most two a night however often one is retried. The room leaves S.run out of what it sends during a
// night.
// A run so far: every attempt (S.run), added up. docked: everything every attempt's stub docked, failed tries too, in
// cents. base: the full-shift base pay of the nights won. The grade is docked as a share of base, so a retried night
// costs the run what its failed tries were docked. A run is graded only once it has a won night 5 and started at
// night 1.
export interface RunResult {
  nights: NightResult[];
  net: number;
  docked: number;
  base: number;
  grade: Grade;
  awards: Award[]; // every award each guard got, plus the run-only ones (fullHouse)
}
