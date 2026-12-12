// What whoever runs a night does with the guards' browsers: let them in and out of the room (joinFloor, leaveFloor)
// and act on what they send (commandFloor): an action for actFloor, 'go' or 'wait' for the next night, or a dev cheat.
// Every message is someone else's JSON, so like actFloor this checks every field it reads.

import { isNight, isPlaced } from './check.ts';
import { DEFAULT_NAME, FINAL_NIGHT } from './config.ts';
import { countCheat } from './count.ts';
import { fireEncounter, isEncounter } from './encounters.ts';
import { burn, endRun } from './ending.ts';
import { dropPage, PAPERS } from './log.ts';
import { REST } from './map.ts';
import { actFloor, emit, F, hourF, newRun, newState, type RunSave, restartFloor, type Sim, startFloorNight } from './sim.ts';
import type { Command, Dev, DevCommand, DevDo, Player, State } from './types.ts';

// Every cheat off. A missing field in S.dev reads as this.
export const DEV_OFF: Dev = { god: false, off: [], power: false, freeze: false, wake: false, speed: 1, rot: -1, dread: -1 };

// A guard comes into the room. One coming back keeps their record, and with it their place on the floor: was, or the
// one S still has. Anyone else gets placed by the next step (stepFloor). Whoever comes in has yet to say they are
// ready, even one who had before they left.
export function joinFloor(sim: Sim, S: State, id: string, was?: Player): void {
  if (!Object.hasOwn(sim.players, id)) {
    const p = was ?? S.players.find(q => q.id === id) ?? { id, name: DEFAULT_NAME };
    // A record kept by a build that gave no start at a breaker box has no fixAt: now, as adoptFloor gives it.
    if (isPlaced(p)) p.fixAt ??= S.t ?? 0;
    delete p.ready;
    sim.players[id] = p;
  }
  S.players = Object.values(sim.players);
}

// A guard leaves the room. Between nights, the rest may all have been waiting on them: then the next night starts,
// and this returns true.
export function leaveFloor(sim: Sim, S: State, id: string): boolean {
  dropPage(S, sim.players[id]);
  delete sim.players[id];
  S.players = Object.values(sim.players);
  return nextFloor(sim, S);
}

// What everyone in the room has pressed, if they all pressed the same.
const agreed = (sim: Sim): Player['ready'] => {
  const [first, ...rest] = Object.values(sim.players);
  return first?.ready && rest.every(p => p.ready === first.ready) ? first.ready : undefined;
};

// A night there is, from a message that could say anything.
const isNightNo = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= FINAL_NIGHT;
const unready = (sim: Sim): void => {
  for (const p of Object.values(sim.players)) delete p.ready;
};

// S's RunSave (sim.ts), for a channel's save.
export const runSave = (S: State): RunSave => ({
  run: S.run ?? [],
  deaths: S.deaths,
  papers: S.papers ?? [],
  pinned: S.pinned ?? [],
  ...(S.paged !== undefined && { paged: S.paged }),
  ...(S.thick && { thick: S.thick }),
  ...(S.month && { month: S.month }),
});

// In the lobby, the night the crew starts at and the run it carries on: a saved run at the night after its last win,
// or a new run at night 1. Anyone who had pressed to start has to again. True if it changed anything.
export function pickupFloor(sim: Sim, S: State, night: number, save?: RunSave): boolean {
  if (S.phase !== 'lobby' || !isNightNo(night)) return false;
  unready(sim);
  // A save without these, as one from before them is, has everyone at normal, no employee of the month, and its pages
  // counted from what is out (spreadPages).
  delete S.thick;
  delete S.month;
  delete S.paged;
  Object.assign(S, { night, ...(save ?? newRun()) });
  return true;
}

// The next night, once everyone is ready: the lobby's night (pickupFloor) from the lobby, the next one after a win, the same one again after
// everyone went flat, and night 1 of a new run after the last. True if it started one.
function nextFloor(sim: Sim, S: State): boolean {
  const vote = agreed(sim);
  if (S.phase === 'play' || !vote) return false;
  if (vote === 'abandon') {
    lobbyFloor(sim, S);
    return true;
  }
  unready(sim);
  if (S.phase === 'win') startFloorNight(sim, S, S.night + 1);
  else if (S.phase === 'lobby' || S.phase === 'dead') startFloorNight(sim, S, S.night);
  else restartFloor(sim, S);
  return true;
}

// pid pressed for the next night (go) or took it back (wait). Only between nights. True if that started one.
function readyFloor(sim: Sim, S: State, pid: string, ready: Player['ready']): boolean {
  const p = sim.players[pid];
  // A run can be abandoned only partway: not from the lobby, and not once it is over.
  if (S.phase === 'play' || !p || (ready === 'abandon' && S.phase !== 'win' && S.phase !== 'dead')) return false;
  if (ready) p.ready = ready;
  else delete p.ready;
  return nextFloor(sim, S);
}
const VOTES = { go: true, wait: false, abandon: 'abandon' } as const;
// Back to the lobby with a new run, as a new room has it, keeping who is there and the dev switches.
function lobbyFloor(sim: Sim, S: State): void {
  const { code, dev } = S,
    players = S.players.map(({ id, name }) => ({ id, name }));
  for (const k of Object.keys(S)) Reflect.deleteProperty(S, k);
  Object.assign(S, newState(code), dev && { dev });
  sim.players = {};
  for (const p of players) joinFloor(sim, S, p.id, p);
}

/* ---------- the dev menu ---------- */

const DO: Record<DevDo, (sim: Sim, S: State, me: Player | undefined) => void> = {
  hour(_sim, S) {
    S.t = Math.min(6 * F.HOUR - 1, (hourF(S) + 1) * F.HOUR);
  },
  late(_sim, S) {
    S.t = 6 * F.HOUR - F.HOUR / 6;
  },
  win(_sim, S) {
    S.t = 6 * F.HOUR;
  },
  next(sim, S) {
    startFloorNight(sim, S, S.night + 1);
  },
  low(_sim, S) {
    S.power = 5;
  },
  out(_sim, S) {
    S.power = 0.01;
  },
  bat(_sim, S) {
    for (const p of S.players) p.bat = 1;
  },
  peel(_sim, S) {
    for (const p of S.players) p.flat = false;
  },
  // The first page or keepsake not on the board, into the hands of the guard who asked, to carry there.
  page(_sim, S, me) {
    if (!isNight(S) || !me || !isPlaced(me) || me.paper !== undefined) return;
    const held = new Set(S.players.map(p => p.paper)),
      id = PAPERS.find(id => !S.pinned.includes(id) && !held.has(id));
    if (id === undefined) return;
    S.papers = S.papers.filter(q => q.id !== id);
    me.paper = id;
    emit(S, 'page', { id, by: me.id });
  },
  board(_sim, S) {
    if (!isNight(S)) return;
    for (const p of S.players) delete p.paper;
    S.papers = [];
    S.pinned = [...PAPERS];
  },
  // Start the run's fire on any night, at 6 AM so the night cannot end first.
  fire(_sim, S) {
    if (!isNight(S) || S.burn >= 0) return;
    S.round = 6;
    S.t = Math.max(S.t, 6 * F.HOUR);
    burn(S);
  },
  // Straight to the true ending, on any night. Not through dawn(), whose gate turns down any run with a cheat in it.
  flowers(_sim, S) {
    if (isNight(S)) endRun(S, 'flowers');
  },
};
const isDo = (v: unknown): v is DevDo => typeof v === 'string' && Object.hasOwn(DO, v);

const flag = (v: unknown, was: boolean): boolean => (typeof v === 'boolean' ? v : was);
const within = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && v >= lo && v <= hi;

// A dev cheat from pid's browser. Switches and a jump to a night apply whenever there is a room; the rest only
// during a night. True if it started a night.
function devFloor(sim: Sim, S: State, pid: string, d: DevCommand): boolean {
  if ('set' in d) {
    const set: Partial<Record<keyof Dev, unknown>> = typeof d.set === 'object' && d.set ? d.set : {},
      dev: Dev = { ...DEV_OFF, ...S.dev };
    dev.god = flag(set.god, dev.god);
    dev.power = flag(set.power, dev.power);
    dev.freeze = flag(set.freeze, dev.freeze);
    dev.wake = flag(set.wake, dev.wake);
    if (Array.isArray(set.off)) dev.off = set.off.filter(isEncounter);
    if (within(set.speed, 1, 12)) dev.speed = Math.round(set.speed);
    if (set.rot === -1 || set.rot === 0 || set.rot === 1 || set.rot === 2) dev.rot = set.rot;
    if (set.dread === -1 || within(set.dread, 0, 1)) dev.dread = set.dread;
    S.dev = dev;
    return false;
  }
  if ('do' in d && d.do === 'night') {
    if (!isNightNo(d.i)) return false;
    startFloorNight(sim, S, d.i);
    countCheat(S); // a night jumped to is a dev night, and so is the run it ends
    return true;
  }
  if (S.phase !== 'play') return false;
  countCheat(S); // the night's stub is marked as a dev night
  const me = sim.players[pid];
  if ('fire' in d) {
    if (isNight(S) && me && isPlaced(me) && isEncounter(d.fire)) fireEncounter(sim, S, d.fire, me);
    return false;
  }
  if (d.do === 'near' || d.do === 'home') {
    const m = Number.isInteger(d.i) ? S.m[d.i] : undefined;
    if (!m) return false;
    if (d.do === 'home') {
      const rest = REST[m.i];
      Object.assign(m, { x: rest.x, z: rest.z, yaw: rest.yaw, st: 'rest' });
      return false;
    }
    // In front of the guard who asked, and every mascot awake.
    if (!me || !isPlaced(me)) return false;
    Object.assign(m, { x: me.x + Math.sin(me.yaw) * 4, z: me.z + Math.cos(me.yaw) * 4, st: 'roam' });
    S.dev = { ...DEV_OFF, ...S.dev, wake: true };
    return false;
  }
  if (!isDo(d.do)) return false;
  DO[d.do](sim, S, me);
  return d.do === 'next';
}

/* ---------- a guard's message ---------- */

// Anything pid's browser sent. Someone not in the room is ignored, and so is a message that is not one of these.
// True if it started a night: the last guard's 'go' from a card between nights, or a dev skip to another night.
export function commandFloor(sim: Sim, S: State, pid: string, c: unknown): boolean {
  if (typeof c !== 'object' || c === null || !('t' in c) || !Object.hasOwn(sim.players, pid)) return false;
  const cmd = c as Command;
  if (cmd.t === 'go' || cmd.t === 'wait' || cmd.t === 'abandon') return readyFloor(sim, S, pid, VOTES[cmd.t]);
  if (cmd.t === 'dev') return devFloor(sim, S, pid, cmd);
  actFloor(sim, S, pid, cmd);
  return false;
}
