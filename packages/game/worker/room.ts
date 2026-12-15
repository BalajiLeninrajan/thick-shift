// The rooms, shared by every app's Worker. /room/CODE is a WebSocket into that room's Durable Object, which runs the
// night: it takes what every guard's browser sends (commandFloor), steps the night ten times a second and sends the
// whole state to everyone in the room. No browser runs a room's night, so one slow tab or connection holds up only
// its own guard. An app's Worker hands requests to toRoom() and exports Room as its Durable Object.
import { DurableObject } from 'cloudflare:workers';
import {
  adoptFloor,
  commandFloor,
  cutsFor,
  DEFAULT_NAME,
  GRADES,
  joinFloor,
  type LineKey,
  leaveFloor,
  MASC,
  MASCOTS,
  newSim,
  newState,
  pickupFloor,
  RATE,
  runSave,
  type Sim,
  stepFloor,
} from '@thick-shift/sim';
import type { CloseCode, Phase, Player, State, StateMessage } from '@thick-shift/sim/types';
import { CLOSE, isForget, isPick, isTicket, isWhere, type Mode, nightCredit, PROTOCOL, parse, TICK_MS } from '../src/protocol';
import { capture, captureException, type PostHogEnv } from './posthog';
import { addCredits, type Credit, forget, readCard } from './records';
import { dropSave, readSave, type Saved, writeSave } from './saves';
import { readTicket } from './ticket';

const SAVE_TICKS = 20; // how often a night in play is saved, in ticks: every 2 s
const FORGET_MS = 5 * 60_000; // how long a room with nobody in it keeps its night, for guards who lost their connection
// How long a guard whose connection dropped mid-night stays in it, still standing (or still flat) where they were,
// before the room takes them out. Longer than a page spends reconnecting (RETRY_MS in src/net.ts).
const GRACE_MS = 20_000;
const MAX_MESSAGE = 2000; // characters. A guard's commands are tiny.

// A room is a four-letter code someone typed, or a lowercase letter, a dash and an id that an app gets from its
// platform, such as d- and a Discord Activity's instance id (apps/discord).
const ROOM = /^\/room\/([A-Z]{4}|[a-z]-[\w-]{1,80})$/;

// The bindings toRoom() needs from an app's Worker (its wrangler.jsonc). The PostHog ones are optional, and so are
// the two only an app that signs players in has: PLAYER_SECRET, a secret (worker/ticket.ts), and DB, the database
// their records go in (worker/records.ts).
export interface RoomEnv extends PostHogEnv {
  ROOMS: DurableObjectNamespace;
  PLAYER_SECRET?: string;
  DB?: D1Database;
}

export function toRoom(req: Request, env: RoomEnv): Promise<Response> | Response {
  const code = new URL(req.url).pathname.match(ROOM)?.[1];
  if (!code || req.headers.get('Upgrade') !== 'websocket') return new Response('Not found', { status: 404 });
  return env.ROOMS.get(env.ROOMS.idFromName(code)).fetch(req);
}

// A signed-in player's timecard on the title screen, before they are in a room to send it: POST { k: ticket, g: guild }
// answers their card, and with forget: true clears it first (Clear my record).
export async function toCard(req: Request, env: RoomEnv): Promise<Response> {
  type Body = { k?: unknown; g?: unknown; forget?: unknown };
  const b = await req.json<Body>().catch((): Body => ({}));
  const pid = env.PLAYER_SECRET && typeof b.k === 'string' && (await readTicket(env.PLAYER_SECRET, b.k));
  if (!env.DB || !pid) return Response.json({ error: 'no record' }, { status: 403 });
  const guild = typeof b.g === 'string' && /^\d{1,24}$/.test(b.g) ? b.g : '';
  return Response.json(await (b.forget === true ? forget : readCard)(env.DB, pid, guild));
}

const isMode = (m: string | null): m is Mode => m === 'make' || m === 'join' || m === 'either';

// Each socket's guard, kept on the socket so it outlasts the object sleeping between nights (hibernation). gone: its
// leaving has been handled, or the same guard came back on a new socket before the room saw this one close. pid: the
// player id from the page's ticket, once the room has checked it. at: when the room last credited their time (record).
interface Attachment {
  id: string;
  gone?: boolean;
  pid?: string;
  at?: number;
}
function att(ws: WebSocket): Attachment {
  const a: Attachment | null = ws.deserializeAttachment(); // typed any
  if (!a) throw new Error('a room socket has no attachment');
  return a;
}

// The ids net.ts makes up (newId): a g and lowercase letters and digits. Nothing that could name an Object property.
const GUARD_ID = /^g[a-z0-9]{8,40}$/;
const isPosition = (c: unknown): boolean => typeof c === 'object' && c !== null && 't' in c && c.t === 'p';

// One instance per room code. Between nights nothing runs, so the object can sleep, and S is saved whenever it changes
// so a fresh instance picks up where it left off. A night in play runs on a timer and is saved every SAVE_TICKS. A
// fresh instance (after a deploy, say) makes the mascots' thinking up from S (adoptFloor).
export class Room extends DurableObject<RoomEnv> {
  night: { sim: Sim; S: State } | null = null;
  // Guards whose connection dropped during this night, and when the room takes them out of it. Until then they are
  // still in the night, so a flat guard who gets back first does not end it for a crew that is still reconnecting.
  lost = new Map<string, number>();
  // Guards out of this night, with their records, so one who comes back later is where they were and as flat as they
  // were. Saved with S. A new night clears it, since startFloorNight places everyone afresh.
  away = new Map<string, Player>();
  loop: ReturnType<typeof setInterval> | null = null;
  ticks = 0;
  // The phase the room last acted on, so a night's start and end each go to PostHog and the records once (notice).
  phase: Phase | null = null;
  // The host the room's guards came in on, which tells this site's events apart from the others' in PostHog. Kept in
  // storage, since a room woken from sleep runs its night before any guard's request has come in.
  host = '';
  // The Discord server and channel the room is in, as its pages say (WhereMessage): the server's board and the
  // channel's save. Kept in storage like host. '' for none.
  guild = '';
  channel = '';
  // The channel's save as D1 has it: undefined until read, null for none.
  saved: Saved | null | undefined;
  // Someone in the lobby chose to start over from night 1, so it stays there (settle). Cleared when a night starts.
  fresh = false;
  // Errors PostHog has already heard about from this instance. One in tick would otherwise go out ten times a second.
  reported = new Set<string>();
  // The player ids of this night's signed-in guards, by guard id, so one who left before it ended still gets it on
  // their record. Cleared with the night. Stale entries do no harm, since a night's guards are looked up in its counts.
  pids = new Map<string, string>();

  constructor(ctx: DurableObjectState, env: RoomEnv) {
    super(ctx, env);
    this.host = ctx.storage.kv.get<string>('host') ?? '';
    this.guild = ctx.storage.kv.get<string>('guild') ?? '';
    this.channel = ctx.storage.kv.get<string>('channel') ?? '';
    // After sleep: everyone still connected was admitted before it.
    for (const ws of ctx.getWebSockets()) {
      const { id, pid } = att(ws);
      if (pid) this.pids.set(id, pid);
    }
    const S = ctx.storage.kv.get<State>('S');
    if (S) this.restore(S, ctx.storage.kv.get<Player[]>('away') ?? []);
  }

  // The night as storage has it, with whoever is still connected (the object woke from sleep) or nobody yet (it was
  // restarted, and the guards come back as their pages reconnect). Mid-night, everyone the saved night had stays in it
  // as lost until they are back or GRACE_MS runs out. Between nights, a guard still connected never left, so they keep
  // their place and their vote for the next night (joinFloor would clear it).
  restore(S: State, away: Player[]): void {
    const now = Date.now(),
      sim = newSim({ rng: Math.random, now });
    this.night = { sim, S };
    this.phase = S.phase;
    this.away = new Map(away.map(p => [p.id, p]));
    this.lost.clear();
    // Pages have seen events numbered past the last save, so number the new ones after anything they can have seen.
    S.evId += 1000;
    const here = new Set(this.open().map(ws => att(ws).id));
    for (const p of S.players)
      if (S.phase === 'play') {
        sim.players[p.id] = p;
        this.lost.set(p.id, now + GRACE_MS);
      } else if (here.has(p.id)) sim.players[p.id] = p;
      else this.away.set(p.id, p);
    S.players = Object.values(sim.players);
    if (S.phase === 'play') adoptFloor(sim, S, now);
    for (const ws of this.open()) this.enter(att(ws).id);
    if (this.open().length) this.run();
  }

  open(): WebSocket[] {
    return this.ctx.getWebSockets().filter(s => s.readyState === WebSocket.READY_STATE_OPEN && !att(s).gone);
  }

  enter(id: string): void {
    if (!this.night) return;
    this.lost.delete(id);
    joinFloor(this.night.sim, this.night.S, id, this.away.get(id));
    this.away.delete(id);
  }

  // Take a guard out of the night, keeping their record for when they come back. True if the rest were all ready and
  // waiting on them, so the next night has started.
  out(id: string): boolean {
    if (!this.night) return false;
    const record = this.night.sim.players[id];
    if (record) this.away.set(id, record);
    this.lost.delete(id);
    return leaveFloor(this.night.sim, this.night.S, id);
  }

  fetch(req: Request): Response {
    const url = new URL(req.url),
      q = url.searchParams,
      id = q.get('id') ?? '',
      mode = q.get('mode');
    const { 0: client, 1: server } = new WebSocketPair();
    // A refused socket is still accepted first, so the browser sees the close code.
    const refuse = (code: CloseCode, why: string): Response => {
      server.accept();
      server.close(code, why);
      return new Response(null, { status: 101, webSocket: client });
    };
    if (q.get('v') !== String(PROTOCOL)) return refuse(CLOSE.OUTDATED, 'reload for the new version');
    if (!isMode(mode) || !GUARD_ID.test(id)) return refuse(CLOSE.BAD, 'bad id or mode');
    const socks = this.open(),
      mine = socks.filter(s => att(s).id === id),
      others = socks.length - mine.length;
    if (mode === 'make' && others) return refuse(CLOSE.CODE_TAKEN, 'room code in use');
    if (mode === 'join' && !this.night) return refuse(CLOSE.NO_ROOM, 'no such room');
    // A new night: nobody has one here, or someone starting a room under a code whose night everyone has left.
    if (!this.night || (mode === 'make' && !others)) {
      this.stop();
      if (this.night?.S.phase === 'play') this.track('night_ended', { outcome: 'abandoned' });
      this.night = { sim: newSim({ rng: Math.random, now: Date.now() }), S: newState(url.pathname.match(ROOM)?.[1] ?? '') };
      this.phase = this.night.S.phase;
      this.away.clear();
      this.lost.clear();
      this.pids.clear();
      this.fresh = false;
    }
    // The same guard on an older socket the room has not seen close: the new one takes over, and they stay in the night.
    // Usually the old one is a dead connection the page is replacing. If it is another page still open, such as a
    // Discord account playing on a second device, ELSEWHERE tells it not to reconnect and take the place back.
    for (const old of mine) {
      old.serializeAttachment({ ...att(old), gone: true });
      try {
        old.close(CLOSE.ELSEWHERE, 'opened elsewhere');
      } catch {
        /* already closing */
      }
    }

    if (url.host !== this.host) {
      this.host = url.host;
      this.ctx.storage.kv.put('host', this.host);
    }
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ id } satisfies Attachment);
    this.enter(id);
    // The alarm stays set for as long as the room has a night, so it also fires for one whose instance died.
    this.ctx.storage.kv.delete('empty');
    void this.ctx.storage.setAlarm(Date.now() + FORGET_MS);
    this.changed();
    if (this.night.S.phase === 'play') this.run();
    return new Response(null, { status: 101, webSocket: client });
  }

  webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): void {
    if (typeof msg !== 'string' || msg.length > MAX_MESSAGE || !this.night) return;
    const { sim, S } = this.night,
      c = parse(msg);
    if (isWhere(c)) {
      void this.where(c.g, c.c);
      return;
    }
    if (isTicket(c)) {
      void this.admit(ws, c.k);
      return;
    }
    if (isPick(c)) {
      void this.pick(c.saved);
      return;
    }
    if (isForget(c)) {
      void this.clear(ws);
      return;
    }
    if (this.caught('message', () => commandFloor(sim, S, att(ws).id, c))) {
      this.away.clear();
      this.notice();
      this.changed();
    }
    // A night in play goes out on the next tick. Between nights, anything but a position goes out now.
    if (S.phase === 'play') this.run();
    else if (!isPosition(c)) this.changed();
  }

  async admit(ws: WebSocket, ticket: string): Promise<void> {
    const pid = this.env.PLAYER_SECRET && (await readTicket(this.env.PLAYER_SECRET, ticket));
    if (!pid || ws.readyState !== WebSocket.READY_STATE_OPEN) return;
    const a = att(ws);
    ws.serializeAttachment({ ...a, pid, at: Date.now() } satisfies Attachment);
    this.pids.set(a.id, pid);
    await this.card(ws, pid);
  }

  // Where the room is (WhereMessage), and so the channel's save, which the lobby carries on (settle).
  async where(guild: string, channel: string): Promise<void> {
    if (guild !== this.guild || channel !== this.channel) {
      this.guild = guild;
      this.channel = channel;
      this.ctx.storage.kv.put('guild', guild);
      this.ctx.storage.kv.put('channel', channel);
      this.saved = undefined;
    }
    await this.channelSave().catch((e: unknown) => this.report('where', e));
    if (this.settle()) this.changed();
  }

  // The channel's save, read once and then kept up to date (keep).
  async channelSave(): Promise<Saved | null> {
    if (!this.env.DB || !this.channel) return null;
    this.saved ??= await readSave(this.env.DB, this.guild, this.channel);
    return this.saved;
  }

  // From the lobby, whoever is there: carry on the channel's saved run, or start a new one at night 1. The lobby's
  // Start from night 1 is the new one, which settle then leaves alone.
  async pick(saved: boolean): Promise<void> {
    const s = saved ? await this.channelSave().catch((e: unknown) => void this.report('pick', e)) : null;
    if (saved && !s) return;
    if (!saved) this.fresh = true;
    if (this.night && pickupFloor(this.night.sim, this.night.S, s?.night ?? 1, s?.save)) this.changed();
  }

  // Carries the channel's saved run on in the lobby, once it has been read. With no save the lobby is already a new
  // run at night 1. Not once someone has chosen night 1. True if it moved.
  settle(): boolean {
    const S = this.night?.S,
      s = this.saved;
    if (!this.night || !S || S.phase !== 'lobby' || this.fresh || !s || S.run?.length) return false;
    return pickupFloor(this.night.sim, S, s.night, s.save);
  }

  // A night just ended, or the crew abandoned the run. At 6 AM the channel's save moves on to the next night; once the
  // run is over or abandoned it goes.
  keep(): void {
    const db = this.env.DB,
      S = this.night?.S;
    if (!db || !this.channel || !S) return;
    let done: Promise<unknown>;
    if (S.phase === 'win') {
      this.saved = { night: S.night + 1, at: Date.now(), save: runSave(S) };
      done = writeSave(db, this.guild, this.channel, this.saved);
    } else if (S.phase === 'won' || S.phase === 'lobby') {
      this.saved = null;
      done = dropSave(db, this.guild, this.channel);
    } else return;
    this.ctx.waitUntil(done.catch(e => this.report('save', e)));
  }

  // Sends a guard their timecard and their server's board, if they are signed in.
  card(ws: WebSocket, pid: string | undefined): Promise<void> {
    const db = this.env.DB;
    return db && pid ? this.reply(ws, 'card', () => readCard(db, pid, this.guild)) : Promise.resolve();
  }

  // Clear my record. Time from now on starts a new one.
  clear(ws: WebSocket): Promise<void> {
    const db = this.env.DB,
      { pid } = att(ws);
    return db && pid ? this.reply(ws, 'forget', () => forget(db, pid, this.guild)) : Promise.resolve();
  }

  // Sends one page what make comes back with, or tells PostHog what went wrong.
  async reply(ws: WebSocket, where: string, make: () => Promise<object>): Promise<void> {
    try {
      const msg = JSON.stringify(await make());
      if (ws.readyState === WebSocket.READY_STATE_OPEN) ws.send(msg);
    } catch (e) {
      this.report(where, e);
    }
  }

  webSocketClose(ws: WebSocket): void {
    this.left(ws);
  }
  webSocketError(ws: WebSocket): void {
    this.left(ws);
  }

  left(ws: WebSocket): void {
    const a = att(ws);
    if (a.gone) return; // an error and a close can both arrive for one socket, and a replaced one was handled
    this.record(this.phase, [ws]);
    ws.serializeAttachment({ ...att(ws), gone: true });
    try {
      ws.close();
    } catch {
      /* already closed */
    }
    if (!this.night) return;
    // Mid-night they may only have lost their connection: give them a while to get back (lost). Between nights, out.
    if (this.night.S.phase === 'play' && this.night.sim.players[a.id]) this.lost.set(a.id, Date.now() + GRACE_MS);
    else if (this.out(a.id)) {
      this.away.clear();
      this.notice();
    }
    if (this.open().length) {
      this.changed();
      if (this.night.S.phase === 'play') this.run();
      return;
    }
    // Nobody is left. Stop running the night, and keep it a while in case they lost their connection.
    this.stop();
    void this.save();
    void this.ctx.storage.setAlarm(Date.now() + FORGET_MS);
  }

  // Nobody here on two looks in a row: let the night go. The second look, GRACE_MS on, is for a room restarted a
  // moment before the first, whose pages are still on their way back.
  async alarm(): Promise<void> {
    const empty = !this.open().length;
    if (!empty || !this.ctx.storage.kv.get('empty')) {
      this.ctx.storage.kv.put('empty', empty);
      await this.ctx.storage.setAlarm(Date.now() + (empty ? GRACE_MS : FORGET_MS));
      return;
    }
    this.stop();
    if (this.night?.S.phase === 'play') this.track('night_ended', { outcome: 'abandoned' });
    this.night = null;
    this.away.clear();
    this.lost.clear();
    this.pids.clear();
    this.host = ''; // deleteAll takes the stored ones with it
    this.guild = '';
    this.channel = '';
    await this.ctx.storage.deleteAll();
  }

  /* ---------- the night ---------- */

  run(): void {
    this.loop ??= setInterval(() => this.tick(), TICK_MS);
  }
  stop(): void {
    if (this.loop) clearInterval(this.loop);
    this.loop = null;
  }

  tick(): void {
    const night = this.night;
    if (!night || !this.open().length) {
      this.stop();
      return;
    }
    const now = Date.now();
    for (const [id, until] of this.lost) if (now > until) this.out(id);
    this.caught('tick', () => stepFloor(night.sim, night.S, now));
    this.notice();
    this.send();
    if (night.S.phase !== 'play') {
      // The night is over, so anyone still lost is out of it.
      for (const id of this.lost.keys()) this.out(id);
      this.stop();
      void this.save();
    } else if (++this.ticks % SAVE_TICKS === 0) void this.save();
  }

  // S changed between ticks: send it and save it.
  changed(): void {
    this.send();
    void this.save();
  }

  send(): void {
    if (!this.night) return;
    // During a night the pages have no use for the run's pay stubs (S.run), which only the cards between nights
    // show, so they stay out of the ten sends a second.
    let s: State = this.night.S;
    if (s.phase === 'play') {
      const { run: _run, ...rest } = s;
      s = rest;
    }
    this.broadcast(JSON.stringify({ t: 's', s } satisfies StateMessage));
  }
  broadcast(msg: string, socks = this.open()): void {
    for (const ws of socks)
      try {
        ws.send(msg);
      } catch {
        /* closing */
      }
  }

  /* ---------- PostHog ---------- */

  // A night started or ended since PostHog last heard. Between nights the phase is lobby, win, dead or won.
  notice(): void {
    const S = this.night?.S;
    if (!S || S.phase === this.phase) return;
    const was = this.phase;
    this.phase = S.phase;
    this.record(was);
    if (was === 'play' || S.phase === 'lobby') this.keep(); // a night ended, or the crew abandoned the run
    if (S.phase === 'play') {
      this.fresh = false;
      this.track('night_started', {});
    } else if (was === 'play') this.track('night_ended', { outcome: S.phase, killer: S.killer, ...payOf(S) });
  }

  track(event: string, properties: Record<string, unknown>): void {
    const S = this.night?.S;
    const night = S && { night: S.night, guards: S.players.length, seconds: Math.round(S.t), deaths: S.deaths };
    this.ctx.waitUntil(capture(this.env, this.ctx.id.toString(), event, { $host: this.host, ...night, ...properties }));
  }

  /* ---------- records ---------- */

  // Credits the signed-in guards' time since the room last did to where they spent it: on shift if the night was in
  // play (was), in the lobby if not. A night that just ended also goes to the record of everyone who played it, and
  // records.ts decides what of it counts. socks: whose time, by default everyone's, as on a night's start or end.
  record(was: Phase | null, socks = this.open()): void {
    const db = this.env.DB,
      night = this.night;
    if (!db || !night) return;
    const { sim, S } = night,
      now = Date.now(),
      credits = new Map<string, Credit>();
    for (const ws of socks) {
      const a = att(ws);
      if (!a.pid || a.at === undefined) continue;
      ws.serializeAttachment({ ...a, at: now } satisfies Attachment);
      const s = Math.round((now - a.at) / 1000);
      if (s) credits.set(a.pid, { pid: a.pid, name: sim.players[a.id]?.name ?? DEFAULT_NAME, shift: was === 'play' ? s : 0, lobby: was === 'play' ? 0 : s });
    }
    const run = S.run ?? [],
      r = was === 'play' && S.phase !== 'play' ? run.at(-1) : undefined;
    if (r)
      for (const [id, g] of Object.entries(r.counts.guards)) {
        const pid = this.pids.get(id);
        if (pid) credits.set(pid, { ...(credits.get(pid) ?? { pid, shift: 0, lobby: 0 }), name: g.name, night: nightCredit(r, g, run) });
      }
    if (!credits.size) return;
    // Once a night's credits are in, its guards' timecards are out of date: send them again.
    const write = addCredits(db, this.guild, [...credits.values()]),
      done = r ? write.then(() => Promise.all(this.open().map(ws => this.card(ws, att(ws).pid)))) : write;
    this.ctx.waitUntil(done.catch(e => this.report('records', e)));
  }

  // Runs f, and tells PostHog if it throws before letting the error go on as before.
  caught<T>(where: string, f: () => T): T {
    try {
      return f();
    } catch (e) {
      this.report(where, e);
      throw e;
    }
  }

  // Tells PostHog about an error, once per instance.
  report(where: string, e: unknown): void {
    const S = this.night?.S,
      seen = `${where} ${e instanceof Error ? e.message : String(e)}`;
    if (this.reported.has(seen)) return;
    this.reported.add(seen);
    this.ctx.waitUntil(captureException(this.env, this.ctx.id.toString(), e, { $host: this.host, where, phase: S?.phase, night: S?.night }));
  }

  // allowUnconfirmed: the state goes out without waiting for the write. Losing the last save to a crash costs two
  // seconds of night, which is cheaper than holding every send behind the disk.
  save(): Promise<void> {
    if (!this.night) return Promise.resolve();
    return this.ctx.storage.put({ S: this.night.S, away: [...this.away.values()] }, { allowUnconfirmed: true });
  }
}

// The night's pay stub for PostHog, to see how well real crews play and check the grade cutoffs against them. Money is
// in cents. net, par and grade as on the stub; vs_par, net as a share of par; cut_s to cut_d, the least net each grade
// needed. Every line's count and cents under its key in snake_case, 0 for a line the stub left off (base counts guard-hours). attempt: which try at
// this night it was. flats_<mascot>: flattenings by each. power and cap: where they ended, in percent. guard_stats: each
// guard's night, without their name. Nothing for a night a dev cheat was used in.
function payOf(S: State): Record<string, unknown> {
  const run = S.run ?? [],
    r = run.at(-1);
  if (!r || r.dev) return {};
  const guards = Object.values(r.counts.guards),
    cuts = cutsFor(r.night, r.crew),
    lines = new Map(r.lines.map(l => [l.key, l])),
    [power, cap] = r.counts.samples.at(-1) ?? [];
  return {
    net: r.net,
    par: r.par,
    grade: r.grade,
    vs_par: r.par > 0 ? Math.round((100 * r.net) / r.par) / 100 : null,
    ...Object.fromEntries(cuts.map((c, i) => [`cut_${GRADES[i]?.toLowerCase()}`, c])),
    crew: r.crew,
    attempt: run.filter(x => x.night === r.night).reduce((n, x) => n + x.tries, 0),
    ...Object.fromEntries(
      (Object.keys(RATE) as LineKey[]).flatMap(k => [
        [snake(k), lines.get(k)?.count ?? 0],
        [`${snake(k)}_cents`, lines.get(k)?.cents ?? 0],
      ])
    ),
    ...Object.fromEntries(MASCOTS.map(i => [`flats_${MASC[i].name.split(' ').at(-1)?.toLowerCase()}`, guards.reduce((n, g) => n + g.flats[i], 0)])),
    power,
    cap,
    awards: r.awards.map(a => a.key),
    guard_stats: guards.map(g => ({
      end: g.end,
      worked: g.worked,
      fixed: g.fixed,
      peels: g.peels,
      flats: g.flats.reduce((n, f) => n + f, 0),
      thrown: g.thrown,
      bullseyes: g.bullseyes,
      shaves: g.shaves,
      shut: g.shut,
      desk: g.desk,
      torch: g.torch,
    })),
  };
}
const snake = (key: string) => key.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`);
