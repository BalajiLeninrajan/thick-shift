// The timecard of a player the room keeps no record for: on the web, or in Discord without signing in. It lives in
// this browser's localStorage (tsCard), and the page adds each night it sees end to it, by the rules the room's
// records follow (nightCredit). Time on shift is the guard's time on the floor. The lobby is not counted.
import type { Phase, State } from '@thick-shift/sim/types';
import { addCredit, nightCredit, type Timecard } from './protocol';
import { game, platform } from './state';

const KEY = 'tsCard';
// The furthest night this page's guard has survived, which the room counts toward unlocks.
export const localBest = (): number => read()?.bestNight ?? 0;

function read(): Timecard | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) || 'null') as Timecard | null;
  } catch {
    return null;
  }
}
function write(me: Timecard | null): void {
  game.card = { t: 'card', me, board: null };
  try {
    if (me) localStorage.setItem(KEY, JSON.stringify(me));
    else localStorage.removeItem(KEY);
  } catch {
    /* storage blocked */
  }
}

// Called every frame. A page that arrives after a night ended did not see it end, and adds nothing for it.
let was: Phase | null = null;
export function keepLocalCard(S: State): void {
  if (platform.ticket) return;
  game.card ??= { t: 'card', me: read(), board: null };
  const ended = was === 'play' && S.phase !== 'play';
  was = S.phase;
  const r = ended ? S.run?.at(-1) : undefined,
    g = r?.counts.guards[game.myId];
  if (!r || !g) return;
  write(addCredit(game.card.me, nightCredit(r, g, S.run ?? []), Math.round(g.worked), 0));
}

export const forgetLocalCard = (): void => write(null);
