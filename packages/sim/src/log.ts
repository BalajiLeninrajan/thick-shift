// Wes's lost log. From night 2 its pages turn up round the building, two more each night, and a guard carries one at a
// time back to the board in the booth. A page turns up once a run and counts once it is pinned: one dropped by a
// flattened guard, or left lying at 6 AM, waits where it is for the next night. The words are the game's
// (packages/game/src/lore.ts); here a page is its shift number. The keepsakes go round the same way.

import { defined, isPlaced } from './check.ts';
import { BIGGS, FLAN, GREG, SQUISH } from './config.ts';
import { BOARD, dist, PAGE_SPOTS, REST } from './map.ts';
import type { Guard, NightState, Paper, Player, Point, Rng, State } from './types.ts';

// Shifts 1 to 30 and 32. Shift 31 is the page on the camera desk, there every night.
const SHIFTS = [...Array.from({ length: 30 }, (_, i) => i + 1), 32];
// The night a shift can first turn up: the later the shift, the later in the run.
const FROM = (shift: number): number => (shift <= 10 ? 2 : shift <= 22 ? 3 : 4);
// Pages that always lie in one place, because they say where they were found: the party hats in the Storage Stage
// trunk, the hospital band under the camera desk, the coat on the Backstage costume rack.
const PLACED: Record<number, Point> = { 13: { x: 22.4, z: 9.75 }, 21: { x: 20, z: 37.35 }, 28: { x: 36.75, z: 6.4 } };
const A_NIGHT = 2;

// The keepsakes, numbered past the shifts: mascot i's polaroid is PHOTOS + i, and Wes's death notice is NOTICE, the
// shift after his last. Each turns up on its own night in a place of its own, the hardest to get to in the building:
// the dead end of the ducts, the stage between two mascots' marks, behind Greg, on Flan's back, and under the Arcade
// breaker box that killed him.
export const PHOTOS = 40,
  NOTICE = 33;
export const KEEPSAKES: (Paper & { night: number })[] = [
  { id: PHOTOS + SQUISH, night: 2, x: 25.4, z: 34.75 },
  { id: PHOTOS + BIGGS, night: 3, x: 18.6, z: 3.3 },
  { id: PHOTOS + GREG, night: 4, x: 33, z: 1.9 },
  { id: PHOTOS + FLAN, night: 5, x: REST[FLAN].x, z: REST[FLAN].z, on: FLAN },
  { id: NOTICE, night: 5, x: 0.8, z: 14.4 },
];
// Every page and keepsake that goes on the board, in the order the dev menu hands them out.
export const PAPERS = [...SHIFTS, ...KEEPSAKES.map(k => k.id)];
// Where a paper is now: on the mascot it is taped to, or where it lies.
export const paperAt = (S: NightState, q: Paper): Point => (q.on === undefined ? q : (S.m[q.on] ?? q));

// At the start of night n, before the guards are placed: a page still in someone's hands goes down where they stood,
// and new pages turn up until A_NIGHT have for every night after the first. A night played again after the crew went
// flat brings none, since its pages are already out.
export function spreadPages(rng: Rng, S: NightState, n: number, all: Player[]): void {
  S.papers ||= [];
  S.pinned ||= [];
  for (const p of all) dropPage(S, p);
  const out = new Set([...S.pinned, ...S.papers.map(q => q.id)]);
  // Keepsakes first, so no page turns up on top of one.
  for (const { night, ...q } of KEEPSAKES) if (night <= n && !out.has(q.id)) S.papers.push(q);
  const left = SHIFTS.filter(id => !out.has(id) && FROM(id) <= n);
  for (let k = SHIFTS.filter(id => out.has(id)).length; k < A_NIGHT * (n - 1) && left.length; k++) {
    const id = defined(left.splice(Math.floor(rng() * left.length), 1)[0], 'a page left to turn up');
    const open = PAGE_SPOTS.filter(s => !S.papers.some(q => dist(q, s) < 1));
    const at = PLACED[id] ?? defined(open[Math.floor(rng() * open.length)], 'a free page spot');
    S.papers.push({ id, x: at.x, z: at.z });
  }
}

// Is everything that turned up this run on the board? Asked by what is still out, not by what is pinned, because no
// run turns up every page.
export const allPinned = (S: NightState): boolean => !S.papers.length && S.players.every(p => p.paper === undefined);

// A guard who goes flat or leaves the room drops what they carry where they are.
export function dropPage(S: State, p: Player | undefined): void {
  if (!p || !isPlaced(p) || p.paper === undefined) return;
  S.papers?.push({ id: p.paper, x: p.x, z: p.z });
  delete p.paper;
}

// The use key on a loose page (what 'page', id its shift) or on the board ('pin'). sim.ts emits what comes back under
// the same name, since only it can emit.
export function usePaper(S: NightState, p: Guard, what: 'page' | 'pin', id: unknown, near: (at: Point) => boolean): { id: number; by: string } | null {
  if (p.hid >= 0) return null;
  if (what === 'pin') {
    const held = p.paper;
    if (held === undefined || !near(BOARD)) return null;
    S.pinned.push(held);
    delete p.paper;
    return { id: held, by: p.id };
  }
  const q = S.papers.find(q => q.id === id);
  if (p.paper !== undefined || !q || !near(paperAt(S, q))) return null;
  S.papers = S.papers.filter(o => o !== q);
  p.paper = q.id;
  return { id: q.id, by: p.id };
}
