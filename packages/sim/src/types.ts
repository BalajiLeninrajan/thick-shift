// The shapes of everything the simulation shares: the state S the room keeps and sends to every guard's browser ten
// times a second, the thinking that never leaves whoever runs the night, and every message that goes over the room's
// socket
// (packages/game/src/net.ts and packages/game/worker/room.ts). Types only: nothing here exists at runtime.

import type { NightCounts, NightResult } from './stats.ts';

/* ---------- small things ---------- */

// A random number in [0, 1), as Math.random gives. The caller supplies it (see Sim in sim.ts).
export type Rng = () => number;

export interface Point {
  x: number;
  z: number;
}
// [x0, z0, x1, z1] in metres.
export type Rect = [number, number, number, number];

// A list known to hold at least one entry, so [0] reads the entry rather than possibly undefined. isNonEmpty
// (check.ts) narrows a plain array to one.
export type NonEmpty<T> = readonly [T, ...T[]];

// The booth's three ways in: left door, vent, right door.
export type DoorKey = 'L' | 'V' | 'R';
// Which booth doors are shut, and jam: the doorway (DOORWAYS index) Greg is wedged in, which nothing can pass while
// he is (stuck in encounters.ts). Absent when he is not.
export type Doors = Record<DoorKey, boolean> & { jam?: number };

/* ---------- the state S ---------- */

// 'lobby' until every guard is ready for night 1, then 'play'. A night ends in 'win' or 'dead', and the last one in 'won'
// with S.ending saying how (ending.ts).
export type Phase = 'lobby' | 'play' | 'win' | 'dead' | 'won';

// What a guard's hands are on: the generator's crank or the charging dock while they hold the use key, a breaker box,
// or the camera desk while they sit at it.
export type GuardAct = '' | 'crank' | 'charge' | 'fix' | 'cams';

// A guard as they join the room (joinFloor), before their first night places them.
export interface Joined {
  id: string; // made up by the guard's own page (newId in packages/game/src/net.ts)
  name: string;
  // Between nights: pressed for the next one (true), or to abandon the run ('abandon'). Either happens once everyone in
  // the room has pressed the same (readyFloor in session.ts).
  ready?: boolean | 'abandon';
}
// A guard on the floor. The same object sits in S.players and in Sim.players, so a change to one is a change to the
// other.
export interface Guard extends Joined {
  x: number;
  z: number;
  yaw: number;
  pitch: number;
  on: boolean; // torch on
  ph: boolean; // phone up, reading the minimap
  bat: number; // torch battery, 0 to 1
  flat: boolean;
  flatBy: MascotIndex | -1; // the mascot that flattened them, or -1
  sp: boolean; // sprinting
  act: GuardAct;
  // S.t before which no mascot can see or flatten them: just after a peel, a mascot opening their locker, or one
  // catching them at a breaker box
  safe: number;
  callAt: number; // S.t before which their next call for help is ignored
  hid: number; // the locker (HIDES index) they are in, or -1
  // S.t before which their hands shake: just after a mascot pulled them out of a locker or caught them at a breaker
  // box. Getting into a locker is loud, and a mascot that reaches them at either gives no second start.
  shaky: number;
  inAt: number; // S.t they got into the locker they are in
  fixAt: number; // S.t they last put their hands in a breaker box or sat down at the camera desk
  toy: boolean; // holding their Mini Biggs
  paper?: number; // the page of Wes's log they are carrying back to the board (log.ts); none in empty hands
}
// A guard in S.players at any time: a guard who joined after the night began has only their id and name until the
// next step places them (stepFloor).
export type Player = Joined & Partial<Omit<Guard, keyof Joined>>;

// What a mascot is doing. rest: standing on its mark, switched off. roam: walking somewhere. search: going to look at
// something it heard or lost. hunt: after a guard. windup and charge: Greg's run. stun: Greg after hitting a wall,
// or any of them hit by a thrown Mini Biggs. siege: banging on a shut booth door. lurk: Big Biggs waiting in a
// locker (LURK in sim.ts).
export type MascotState = 'rest' | 'roam' | 'search' | 'hunt' | 'windup' | 'charge' | 'stun' | 'siege' | 'lurk';

// The cast, by their place in MASC (config.ts): Big Biggs, Madame Flan, Squish, Greg. Every table kept per mascot
// is a PerMascot, so reading one by a MascotIndex always finds an entry.
export type MascotIndex = 0 | 1 | 2 | 3;
export type PerMascot<T> = readonly [T, T, T, T];

// A mascot as every guard's browser sees it. i: its MASC index. rot: how far it has come apart, 0 to 2. lit: a torch is on it.
// ire: what torchlight and slammed doors have added to its rot. hid: the locker (HIDES index) it is lurking in, while
// st is 'lurk'. x and z stay where it stepped in, a metre or less in front of the doors.
export interface Mascot {
  i: MascotIndex;
  x: number;
  z: number;
  yaw: number;
  st: MascotState;
  rot: number;
  lit: boolean;
  ire: number;
  hid?: number;
}

// An open fault in a breaker box. k: its kind (an index into F.FIX). at: S.t when it broke out. burnt: it has started
// on the ceiling.
export interface Fault {
  k: number;
  at: number;
  burnt: boolean;
}

// A thrown Mini Biggs that nobody has picked up. by: the thrower's id. x0, z0: where it left the hand. x, z: where
// it lands. at: S.t when it was thrown. land: S.t when it lands. heard: it has sung. One that hits a mascot on the way
// comes down at its feet there and then: x, z and land change to that.
export interface Toy {
  id: number;
  by: string;
  x0: number;
  z0: number;
  x: number;
  z: number;
  at: number;
  land: number;
  heard: boolean;
}

// The dev menu's cheats (packages/game/src/dev.ts). Any guard in the room sets them with a dev command (devFloor in
// session.ts), and the sim reads them.
// rot and dread: -1 leaves them to the night. The dev menu sets all of them; the balance harness sets only some
// (`{ freeze: true }`), so S.dev is a Partial<Dev>, and a missing field reads as off everywhere the sim looks at it.
export interface Dev {
  god: boolean;
  off: Encounter[]; // the encounters switched off (ENCOUNTERS in encounters.ts); empty for all of them on
  power: boolean;
  freeze: boolean;
  wake: boolean;
  speed: number;
  rot: number;
  dread: number;
}

// The rare things players set off by doing two things at once (encounters.ts). Each id is also the type of the event
// that marks it, and the lore memos name them, so they stay as they are.
export type Encounter = 'overheat' | 'short' | 'phone' | 'squeak' | 'lastlight' | 'party' | 'chair' | 'flanturn' | 'conga' | 'budget' | 'snack' | 'stuck';

// What each event carries in its x, by type. undefined: nothing.
export interface EventData {
  fault: { i: number; x: number; z: number }; // i: the box
  burn: undefined;
  on: undefined; // the power is back
  out: undefined; // the power is gone
  stir: undefined;
  calm: undefined;
  hour: undefined;
  win: undefined;
  scare: undefined; // the last guard standing was flattened
  toy: { by: string; x: number; z: number };
  flat: { id: string; by: MascotIndex; x: number; z: number };
  spot: { i: MascotIndex; id: string; x: number; z: number };
  found: { i: MascotIndex; id: string; h: number; x: number; z: number }; // h: the locker
  startle: { i: MascotIndex; id: string; x: number; z: number }; // caught at a breaker box, and let run
  check: { i: MascotIndex; h: number; x: number; z: number };
  crash: { x: number; z: number };
  bonk: { i: MascotIndex; by: string; x: number; z: number }; // a thrown Mini Biggs hit mascot i
  bang: DoorKey;
  arrive: DoorKey;
  roar: { i: MascotIndex; x: number; z: number };
  call: { id: string; x: number; z: number };
  fix: { i: number; by: string; x: number; z: number };
  fumble: { k: DoorKey; by: string };
  door: boolean; // the door is now shut
  bat: { by: string };
  grab: { by: string; x: number; z: number };
  locker: { i: number; id: string; in: boolean; loud: boolean; x: number; z: number }; // loud: banged shut by shaking hands
  lurk: { i: MascotIndex; h: number; in: boolean; x: number; z: number }; // Biggs into locker h, or out of it
  peel: { id: string; by: string; x: number; z: number };
  page: { id: number; by: string }; // a page of the log picked up
  pin: { id: number; by: string }; // and pinned to the board
  // The encounters (encounters.ts).
  overheat: undefined; // the generator overheated, and its handle is locked until S.locked
  short: { i: number; x: number; z: number }; // Greg's charge ended at box i, and shorted it
  phone: { n: number }; // the booth phone's nth ring since it started: 1 is the short first one
  answer: { by: string }; // a guard sat at the desk and so picked up the booth phone
  squeak: { i: MascotIndex; x: number; z: number }; // mascot i stepped on the Mini Biggs lying at x, z
  lastlight: { id: string; i: MascotIndex; x: number; z: number }; // guard id's torch died on mascot i, which is at x, z
  party: undefined; // the Stage feed shows the party, for whoever is watching it
  snack: Can; // Greg's charge ended in the Snack Bar's vending machine, and this can dropped out of it
  stuck: { d: number; x: number; z: number }; // Greg is wedged in doorway d (a DOORWAYS index), at x, z
  free: { x: number; z: number }; // and has popped out of it backwards, to x, z
  conga: { id: string }; // the PA started the conga, for three mascots in single file after guard id
  budget: { night: number }; // head office cut night `night`'s lights to save costs, after an S the night before
  chair: { id: string }; // guard id's phone map shows someone in the camera desk's chair
  flanturn: { a: string; b: string; x: number; z: number }; // Madame Flan, at x, z, froze between guard a's torch and b's ('' for nobody)
  fire: undefined; // 6 AM on the last night, and the breaker boxes start going (ending.ts)
  end: { how: Ending }; // the run is over
}
export type EventType = keyof EventData;
// One entry in S.evs. id counts up through the night (S.evId), so a client reacts to each once.
export type SimEvent = {
  [K in EventType]: EventData[K] extends undefined ? { id: number; type: K; x?: undefined } : { id: number; type: K; x: EventData[K] };
}[EventType];

// A room's state before its first night (newState). deaths counts the whole run.
export interface LobbyState {
  phase: Phase;
  night: number;
  t: number; // seconds into the night
  power: number; // percent
  doors: Doors;
  m: Mascot[];
  players: Player[];
  killer: MascotIndex | -1; // the mascot that ended the night, or -1
  evs: SimEvent[]; // the last ten events
  evId: number;
  deaths: number;
  code: string;
  dev?: Partial<Dev>;
}
// The state once a night has started (startFloorNight).
export interface NightState extends LobbyState {
  players: Guard[];
  cap: number; // percent of power the building can still hold
  out: boolean; // the power is out; S.power is 0 for exactly as long as this is set
  restart: number; // with the power out, how far the crank is to bringing it back, 0 to 1
  stir: boolean; // the mascots are in a wave
  crank: boolean; // someone is turning the crank
  round: number; // the last hour the night has counted, or -1
  waveAt: number; // S.t when the mascots next stir or settle
  faults: (Fault | null)[]; // one per breaker box (BOXES)
  tally: NightCounts; // this night's counts for the pay stub (count.ts)
  run: NightResult[]; // every night of the run so far, failed ones too, a result each as it ended (pay.ts)
  batN: number; // the night's batteries, lying about or due back
  bats: number[]; // the BATTERY_SPOTS that have one lying there
  toys: Toy[];
  toyId: number;
  toyBox: number; // Mini Biggses left in the booth's carton (TOY_BOX)
  papers: Paper[]; // pages of the log lying loose, kept from night to night
  pinned: number[]; // the pages on the board, for the whole run
  paged?: number; // the last night of the run whose new pages have turned up (spreadPages in log.ts)
  thick?: Record<string, number>; // how many steps thicker each guard is, by id, for the whole run (thick.ts)
  month?: Month; // the guard best on the last few nights in a row, for the whole run (month.ts)
  // The encounters (encounters.ts).
  boil: number; // seconds the generator has been cranked without letting go, toward boilAt in encounters.ts
  locked: number; // S.t until which its handle will not turn, after it overheated
  ring: number; // S.t of the booth phone's next ring while it rings, or -1
  cans?: Can[]; // cans Greg knocked out of the vending machine tonight (snack), none until the first
  conga: number; // S.t three mascots fell into single file and the PA came on (congaAt in encounters.ts), or -1
  budget: boolean; // head office has cut this night's lights to save costs (BUDGET in encounters.ts)
  burn: number; // S.t the fire started at 6 AM on the last night (ending.ts), or -1
  ending?: Ending; // how the run ended, once S.phase is 'won'
}
export type Ending = 'fire' | 'flowers';
// A can of soda knocked out of the Snack Bar's vending machine (snack in encounters.ts). It drops into the tray
// at x0, z0 at S.t `at`, then rolls out onto the floor at x, z, turned to yaw, and lies there for the rest of the night.
// Nothing can pick it up or use it.
export interface Can extends Point {
  x0: number;
  z0: number;
  yaw: number;
  at: number;
}
// Employee of the month (month.ts): the guard best on the last `nights` nights in a row, by id and name, and whether
// their picture hangs crooked this night.
export interface Month {
  id: string;
  name: string;
  nights: number;
  crooked?: boolean;
}
// A page of Wes's log lying where it turned up or was dropped, or a keepsake (log.ts). id: its shift. on: the mascot
// it is taped to, which it goes round with; then x and z are only where it started.
export interface Paper extends Point {
  id: number;
  on?: MascotIndex;
}
// S as it is sent and received: a lobby state, or a night's.
export type State = LobbyState & Partial<Omit<NightState, keyof LobbyState>>;

/* ---------- the mascots' thinking ---------- */

// Where a mascot reaching over furniture for a guard started: who, how far, where they stood, and when.
export interface Reach {
  id: string;
  d: number;
  x: number;
  z: number;
  t: number;
}
// What one mascot is thinking. It is never sent. Browsers get the result (m.st, m.x, m.z, m.yaw).
export interface Brain {
  path: Point[];
  repath: number;
  dest: Point | null;
  tgt: string | null; // the guard it is after
  last: Point | null; // where it last knew they were, or what it heard
  lost: number;
  timer: number;
  bangs: number;
  cool: number;
  dir: Point | null; // a charge's heading
  stuck: number;
  key: DoorKey | null; // the shut door in its way
  home: boolean;
  spent: boolean;
  woke: boolean;
  notice: number;
  stared: number;
  reach: Reach | null;
  saw: Point | null; // where it last saw the guard it is after, which is not always where it last knew they were
  knows: number; // the locker it saw a guard step into, or -1
  heard: number; // the locker it heard a guard shut themselves into, or -1
  sniff: number;
  checks: number[]; // the lockers it means to look in
  since: number; // S.t when it took up what it is doing now
  was: MascotState | null; // what that is, as of its last think; null before the first
  noShort: number; // S.t before which it will not cut straight across to its guard again
  park: (Point & { t: number }) | null; // where a hunt that is getting nowhere has been standing, and since when
  away: Point | null; // where the guard it has just caught lies, while it is walking away from them
  shun: { id: string; until: number } | null; // the guard it gave up on, and the S.t until which it leaves them be
  barred: number; // S.t before which it does not wander to the booth, after a shut door turned it away (BARRED)
  noCatch: number; // S.t before which it will not catch another guard, having just caught one
  near: number; // how close it has come to where it last saw its guard since it lost them
  nearAt: number; // and when it last got closer
  song: Point | null; // where the last Mini Biggs it went to was singing (lured in sim.ts)
  wise: number; // S.t before which a Mini Biggs does nothing to it
  puff: number; // its breath for running, 0 to 1 (TIRE in sim.ts)
  ran: boolean; // it ran on its last step, which costs breath on this one
  winded: boolean; // out of breath, and slow until enough of it is back
  lurk: number; // the locker Biggs is walking to, to wait in, or -1 (LURK in sim.ts)
  lurkAt: number; // S.t before which Biggs does not get into another
  itch: number; // seconds a guard has been creeping past the locker he is in
}

/* ---------- the wire ---------- */

// A guard's action, sent by their own browser (packages/game/src/three/player.ts) to the room, or in a night played
// solo handed straight to commandFloor. It comes off the wire as JSON from someone else's browser, so actFloor checks
// every field.
export type UseWhat = 'fix' | 'door' | 'bat' | 'toy' | 'carton' | 'hide' | 'peel' | 'page' | 'pin';
export type Action =
  | { t: 'name'; n: string }
  // Where the guard's own browser has moved them, and what they are doing.
  | { t: 'p'; x: number; z: number; yaw: number; pitch: number; on: boolean; ph?: boolean; sp: boolean; act: GuardAct }
  // A flat guard calling for help.
  | { t: 'call' }
  // A Mini Biggs thrown along yaw, d metres.
  | { t: 'throw'; yaw: number; d: number }
  // i: a box, battery spot or locker. k: a door. id: a toy (number) or a flat guard (string). A solo night hands
  // actFloor the object player.ts built, which can carry a field set to undefined (copied from its Target); JSON drops
  // those on the way to a room.
  | { t: 'use'; what: UseWhat; i?: number | undefined; k?: DoorKey | undefined; id?: string | number | undefined };

// The dev menu's cheats (packages/game/src/dev.ts), which devFloor runs: switch cheats on or off (set), a one-off
// change to the night (do), or one for a mascot (i, its MASC index). Like an action, it comes off the wire.
export type DevDo = 'hour' | 'late' | 'win' | 'next' | 'low' | 'out' | 'bat' | 'peel' | 'page' | 'board' | 'fire' | 'flowers';
export type DevCommand =
  | { t: 'dev'; set: Partial<Dev> }
  | { t: 'dev'; do: DevDo }
  | { t: 'dev'; do: 'near' | 'home' | 'night'; i: number }
  | { t: 'dev'; fire: Encounter };
// Anything a guard's browser sends whoever runs the night (commandFloor): an action, 'go' from the card between
// nights to say they are ready for the next one, 'abandon' from the 6 AM or flattened card to give up the run, 'wait' to
// take either back, or a dev cheat.
export type Command = Action | { t: 'go' } | { t: 'abandon' } | { t: 'wait' } | DevCommand;

// Why a room turned a socket away (worker/room.ts): an id or mode it will not use (1008, policy violation), nobody playing
// under the code someone tried to join, a code taken when someone tried to start a room, a page from an older build,
// or the same guard opening the room on another page, which takes their place from this one.
export type CloseCode = 1008 | 4404 | 4409 | 4410 | 4426;

// Room to every guard in it: the whole state, ten times a second during a night and whenever it changes between nights.
export interface StateMessage {
  t: 's';
  s: State;
}
