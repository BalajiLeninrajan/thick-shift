// What a page (net.ts) and a room (worker/room.ts) have to agree on, beside the messages themselves
// (@thick-shift/sim/types). No DOM and no Workers globals, since both sides import it.
import type { CloseCode } from '@thick-shift/sim/types';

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
// (worker/ticket.ts). It is for the room, and never reaches the sim.
export interface TicketMessage {
  t: 'ticket';
  k: string;
}
export const isTicket = (m: unknown): m is TicketMessage =>
  typeof m === 'object' && m !== null && 't' in m && m.t === 'ticket' && 'k' in m && typeof m.k === 'string';

export const parse = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
