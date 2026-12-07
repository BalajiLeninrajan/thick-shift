// What a page (net.ts) and a room (worker/room.ts) have to agree on, beside the messages themselves
// (@thick-shift/sim/types). No DOM and no Workers globals, since both sides import it.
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

// A page's first message, when its app signed the player in (platform.ticket): the ticket for their player id
// (worker/ticket.ts), and the Discord server it is played in (platform.guild), which the room takes on trust for its
// board. It is for the room, and never reaches the sim.
export interface TicketMessage {
  t: 'ticket';
  k: string;
  g: string;
}
const isT = (m: unknown, t: string): m is { t: string } => typeof m === 'object' && m !== null && 't' in m && m.t === t;
export const isState = (m: unknown): m is StateMessage => isT(m, 's') && 's' in m;
export const isTicket = (m: unknown): m is TicketMessage => isT(m, 'ticket') && 'k' in m && typeof m.k === 'string' && 'g' in m && typeof m.g === 'string';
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
