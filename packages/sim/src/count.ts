// What a night counts for the pay stub (pay.ts) and the player records: S.tally, a NightCounts (stats.ts). sim.ts
// calls in here at a few places and nowhere decides anything on it, so nothing counted here changes how a night goes.
// Most counts come off the events as they are emitted (tallyEvent); the rest are timers run each step (countStep).
// When the night ends, closeNight turns them into the night's result and adds it to S.run.

import { DOORS, perMascot } from './config.ts';
import { isEncounter } from './encounters.ts';
import { NOTICE } from './log.ts';
import { BOOTH, dist, roomAt } from './map.ts';
import { monthEnds } from './month.ts';
import { foldTries, nightResult } from './pay.ts';
import { type GuardCounts, MARKS_MAX, type Mark, type NightCounts } from './stats.ts';
import { thicken } from './thick.ts';
import type { NightState, SimEvent, State } from './types.ts';

// The night graph takes one sample of power and ceiling every sixth of an hour: 36 in a full night.
const SAMPLES_PER_HOUR = 6,
  SAMPLES = 6 * SAMPLES_PER_HOUR;
// A hunting mascot this close that does not get its guard is a close shave, counted once it is SHAVE_CLEAR away again.
const SHAVE = 1.5,
  SHAVE_CLEAR = 3;

const tenth = (n: number) => Math.round(n * 10) / 10;

export const newCounts = (): NightCounts => ({
  crew: { burnt: 0, capLost: 0, doors: 0 },
  guards: {},
  samples: [],
  marks: [],
});
const newGuard = (name: string): GuardCounts => ({
  name,
  end: 'up',
  worked: 0,
  fixed: 0,
  peels: 0,
  flats: perMascot(() => 0),
  thrown: 0,
  bullseyes: 0,
  returned: 0,
  shaves: 0,
  torch: false,
  shut: 0,
  desk: 0,
  pages: 0,
});

// What only lives as long as the room's object: which hunting mascots are close to which guards, and whether a dev
// cheat was used. A night picked up after a restart starts these over, which costs a close shave at most; a cheat
// still on shows in S.dev at the end.
interface Loose {
  near: Set<string>;
  dev: boolean;
}
const loose = new WeakMap<NightCounts, Loose>();
const looseOf = (c: NightCounts): Loose => {
  const had = loose.get(c);
  if (had) return had;
  const l = { near: new Set<string>(), dev: false };
  loose.set(c, l);
  return l;
};

// A guard's counts, made the first time they are needed. Undefined outside a night or for an id nobody played.
export function guardCounts(S: State, id: string): GuardCounts | undefined {
  const c = S.tally;
  if (!c) return undefined;
  const had = c.guards[id],
    p = had ? undefined : S.players.find(q => q.id === id);
  if (had || !p) return had;
  const g = newGuard(p.name);
  c.guards[id] = g;
  return g;
}
type Tallied = 'fixed' | 'peels' | 'thrown' | 'bullseyes' | 'returned' | 'shaves' | 'pages';
const bump = (S: State, id: string, k: Tallied) => {
  const g = guardCounts(S, id);
  if (g) g[k]++;
};

const mark = (S: State, c: NightCounts, k: Mark['k'], i?: Mark['i']) => {
  if (c.marks.length < MARKS_MAX) c.marks.push(i === undefined ? { t: tenth(S.t), k } : { t: tenth(S.t), k, i });
};
const sample = (S: NightState, c: NightCounts) => c.samples.push([Math.round(S.power), Math.round(S.cap)]);

// A night starts: fresh counts, and the earlier results in the run lose their graphs so S stays small. Two failed
// tries at the same night fold into one, so a night retried all evening is at most two results.
export function openNight(S: NightState): void {
  S.tally = newCounts();
  S.run ??= [];
  for (const r of S.run) {
    r.counts.samples = [];
    r.counts.marks = [];
  }
  const [a, b] = S.run.slice(-2);
  if (a?.outcome === 'dead' && b?.outcome === 'dead' && a.night === b.night) S.run.splice(-2, 2, foldTries(a, b));
  for (const p of S.players) guardCounts(S, p.id);
}

// Every event as emit() adds it.
export function tallyEvent(S: State, e: SimEvent): void {
  const c = S.tally;
  if (!c || S.phase !== 'play') return;
  switch (e.type) {
    case 'fault':
    case 'out':
    case 'on':
      mark(S, c, e.type);
      return;
    case 'burn':
      c.crew.burnt++;
      mark(S, c, 'burn');
      return;
    case 'flat': {
      const g = guardCounts(S, e.x.id),
        by = e.x.by;
      if (g) g.flats = perMascot(i => g.flats[i] + +(i === by)); // a PerMascot is read-only, so the count is a new one
      mark(S, c, 'flat', by);
      return;
    }
    case 'fix':
      bump(S, e.x.by, 'fixed');
      return;
    case 'peel':
      bump(S, e.x.by, 'peels');
      return;
    case 'toy':
      bump(S, e.x.by, 'thrown');
      return;
    case 'pin': // a page of the log, not a keepsake
      if (e.x.id < NOTICE) bump(S, e.x.by, 'pages');
      return;
  }
  if (isEncounter(e.type)) {
    const seen = c.crew.encounters ?? {};
    seen[e.type] = (seen[e.type] ?? 0) + 1;
    c.crew.encounters = seen;
  }
}

// A thrown Mini Biggs knocked Greg out of a wind-up or a charge.
export const countBullseye = (S: State, by: string): void => bump(S, by, 'bullseyes');
// A guard picked up a Mini Biggs that someone else threw.
export function countReturned(S: State, id: string, thrower: string): void {
  if (thrower !== id) bump(S, id, 'returned');
}

// A dev cheat that leaves no mark in S.dev (a skip to 6 AM, say) was used this night.
export function countCheat(S: State): void {
  if (S.tally) looseOf(S.tally).dev = true;
}
const cheating = (S: State) => {
  const d = S.dev;
  return !!d && (!!d.god || !!d.power || !!d.freeze || !!d.wake || (d.speed ?? 1) > 1 || (d.rot ?? -1) >= 0 || (d.dread ?? -1) >= 0);
};

// One step's timers, after S.t has moved on by dt. hour: seconds per in-game hour (F.HOUR).
export function countStep(S: NightState, dt: number, hour: number): void {
  const c = S.tally,
    shut = DOORS.filter(k => S.doors[k]).length;
  if (cheating(S)) looseOf(c).dev = true;
  c.crew.doors += dt * shut;
  while (c.samples.length < SAMPLES && S.t >= ((c.samples.length + 1) * hour) / SAMPLES_PER_HOUR) sample(S, c);
  for (const p of S.players) {
    const g = guardCounts(S, p.id);
    if (!g) continue;
    g.name = p.name;
    g.worked += dt;
    if (p.flat) continue;
    if (p.on) g.torch = true;
    if (shut && p.hid < 0 && roomAt(p.x, p.z) === BOOTH) g.shut += dt;
    if (p.act === 'cams') g.desk += dt;
  }
  // Close shaves: a hunting mascot within SHAVE of a guard who is still up once it is SHAVE_CLEAR away again.
  const near = looseOf(c).near;
  for (const m of S.m) {
    const after = m.st === 'hunt' || m.st === 'charge';
    if (!after && !near.size) continue;
    for (const p of S.players) {
      const key = `${m.i}:${p.id}`;
      if (p.flat) near.delete(key);
      else if (after && p.hid < 0 && dist(m, p) < SHAVE) near.add(key);
      else if (near.has(key) && (!after || dist(m, p) > SHAVE_CLEAR)) {
        near.delete(key);
        bump(S, p.id, 'shaves');
      }
    }
  }
}

// The night is over, at 6 AM or with everyone flat: settle the counts, work out the stub and add it to the run.
// hour: as for countStep.
export function closeNight(S: NightState, hour: number): void {
  const c = S.tally;
  c.crew.capLost = tenth(100 - S.cap);
  if (S.phase !== 'dead' && c.samples.length < SAMPLES) sample(S, c);
  for (const [id, g] of Object.entries(c.guards)) {
    const p = S.players.find(q => q.id === id);
    g.end = !p ? 'left' : p.flat ? 'flat' : 'up';
    for (const k of ['worked', 'shut', 'desk'] as const) g[k] = tenth(g[k]);
  }
  c.crew.doors = tenth(c.crew.doors);
  const dev = looseOf(c).dev || cheating(S);
  const r = nightResult(c, { night: S.night, crew: S.players.length, outcome: S.phase === 'dead' ? 'dead' : 'win', t: tenth(S.t), dev, hour });
  thicken(S, r);
  monthEnds(S, r);
  S.run ??= [];
  S.run.push(r);
}
