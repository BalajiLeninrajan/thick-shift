// What a page (net.ts) and a room (worker/room.ts) have to agree on, beside the messages themselves
// (@thick-shift/sim/types). No DOM and no Workers globals, since both sides import it.
import { GRADES, type GuardCounts, gradeRank, type NightResult, perMascot, runResult } from '@thick-shift/sim';
import type { CloseCode, PerMascot, StateMessage } from '@thick-shift/sim/types';

export const TICK_MS = 100; // a night's step, in a room or solo
// A page from a build that speaks another protocol is told to reload.
export const PROTOCOL = 4;
// Why a room turns a socket away.
export const CLOSE = { BAD: 1008, NO_ROOM: 4404, CODE_TAKEN: 4409, ELSEWHERE: 4410, OUTDATED: 4426 } satisfies Record<string, CloseCode>;

// How a page comes into a room (?mode=): make a new one under a code nobody is using, join one that has a night, or
// either, for a room an app fixes (everyone in a Discord channel opens the same one) and for a guard coming back after
// losing their connection.
export type Mode = 'make' | 'join' | 'either';

// Where a Discord Activity is played (platform.guild and platform.channel), which the room takes on trust: the server,
// for its board, or '' in a DM, and the channel, whose saved run it offers. Discord's ids are digits. Sent first.
export interface WhereMessage {
  t: 'where';
  g: string;
  c: string;
}
// A page's message when its app signed the player in (platform.ticket): the ticket for their player id
// (worker/ticket.ts). Like where, it is for the room, and never reaches the sim.
export interface TicketMessage {
  t: 'ticket';
  k: string;
}
const isT = (m: unknown, t: string): m is { t: string } => typeof m === 'object' && m !== null && 't' in m && m.t === t;
export const isState = (m: unknown): m is StateMessage => isT(m, 's') && 's' in m;
export const isTicket = (m: unknown): m is TicketMessage => isT(m, 'ticket') && 'k' in m && typeof m.k === 'string';
const SNOWFLAKE = /^\d{1,24}$/;
export const isWhere = (m: unknown): m is WhereMessage =>
  isT(m, 'where') && 'g' in m && typeof m.g === 'string' && (m.g === '' || SNOWFLAKE.test(m.g)) && 'c' in m && typeof m.c === 'string' && SNOWFLAKE.test(m.c);
// From the lobby: carry on the channel's saved run (saved), or start a new one at night (up to the room's unlocked).
export interface PickMessage {
  t: 'pick';
  saved: boolean;
  night: number;
}
export const isPick = (m: unknown): m is PickMessage =>
  isT(m, 'pick') && 'saved' in m && typeof m.saved === 'boolean' && 'night' in m && typeof m.night === 'number';
// A page with no record in the room (no ticket) says the furthest night its own timecard has survived, for unlocks.
export interface BestMessage {
  t: 'best';
  n: number;
}
export const isBest = (m: unknown): m is BestMessage => isT(m, 'best') && 'n' in m && typeof m.n === 'number';
// The room's word on the latest night a new run can start at: the one after the furthest any guard there has survived.
export interface UnlockedMessage {
  t: 'unlocked';
  night: number;
}
export const isUnlocked = (m: unknown): m is UnlockedMessage => isT(m, 'unlocked');
// The room's answer to where: the night the channel's saved run is at, and when it was saved (ms), or night 0 for none.
export interface SavedMessage {
  t: 'saved';
  night: number;
  at: number;
}
export const isSaved = (m: unknown): m is SavedMessage => isT(m, 'saved');
// Clear my record, from the timecard: the room deletes the sender's record.
export const isForget = (m: unknown): m is { t: 'forget' } => isT(m, 'forget');

// A signed-in player's record as the timecard shows it (worker/records.ts). Seconds are real seconds, money is cents,
// and bestRank is a place in GRADES, or GRADES.length for none.
export interface Timecard {
  shift: number;
  lobby: number;
  nights: number;
  survived: number;
  flats: PerMascot<number>;
  bestNight: number;
  bestRank: number;
  runs: number;
  bestRun: number | null;
}
// What one night adds to a guard's timecard, by the same rules in the room's records (worker/records.ts) and a page's
// own (localcard.ts). A dev night adds nothing. A guard who left before the end played the night but did not survive
// it, so the crew's grade and run are not theirs. nights, survived, flats and runs add up; the rest are bests.
export type NightCredit = Omit<Timecard, 'shift' | 'lobby'>;
export const NO_CREDIT: NightCredit = { nights: 0, survived: 0, flats: perMascot(() => 0), bestNight: 0, bestRank: GRADES.length, runs: 0, bestRun: null };
export function nightCredit(r: NightResult, g: GuardCounts, run: readonly NightResult[]): NightCredit {
  if (r.dev) return NO_CREDIT;
  const stayed = g.end !== 'left',
    survived = stayed && r.outcome === 'win',
    all = stayed && !run.some(n => n.dev) ? runResult(run) : undefined;
  return {
    nights: 1,
    survived: survived ? 1 : 0,
    flats: g.flats,
    bestNight: survived ? r.night : 0,
    bestRank: stayed ? gradeRank(r.grade) : GRADES.length,
    runs: all ? 1 : 0,
    bestRun: all?.net ?? null,
  };
}

// A card with a night and some time added, as records.ts's UPSERT adds them in SQL. null: no card yet.
export function addCredit(me: Timecard | null, n: NightCredit, shift: number, lobby: number): Timecard {
  const c = me ?? { shift: 0, lobby: 0, ...NO_CREDIT };
  return {
    shift: c.shift + shift,
    lobby: c.lobby + lobby,
    nights: c.nights + n.nights,
    survived: c.survived + n.survived,
    flats: perMascot(i => c.flats[i] + n.flats[i]),
    bestNight: Math.max(c.bestNight, n.bestNight),
    bestRank: Math.min(c.bestRank, n.bestRank),
    runs: c.runs + n.runs,
    bestRun: n.bestRun === null ? c.bestRun : Math.max(c.bestRun ?? n.bestRun, n.bestRun),
  };
}

// One guard on the server's board: their time and nights survived on that server, and their best run anywhere.
export interface BoardRow {
  name: string;
  shift: number;
  survived: number;
  bestRun: number | null;
}
// The room's answer to a ticket or a forget: the sender's record (null for none) and their server's board (null
// outside a server).
export interface CardMessage {
  t: 'card';
  me: Timecard | null;
  board: BoardRow[] | null;
}
export const isCard = (m: unknown): m is CardMessage => isT(m, 'card');

export const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
