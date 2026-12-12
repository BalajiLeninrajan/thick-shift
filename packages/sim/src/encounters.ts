// Encounters: rare things the players set off themselves. Each needs two things at once, each common on its own and
// rare together, so a crew playing normally meets one now and then and a crew that knows the trigger can set it up.
// The target is about one competent night in five to ten for each, a little more for big crews (the balance harness
// counts them per night). There is a tell in the building before each, never a HUD tip, and a way out of it. Some
// change the night and some only change the picture, but the room decides all of them here, so every screen agrees
// and the harness can count them.
//
//   overheat   Cranking for OVERHEAT.shut seconds with a booth door shut, or OVERHEAT.open with none. The whistle
//              starts at once and the steam OVERHEAT.steam seconds before the handle locks for OVERHEAT.lock, with a
//              bang that wanderers come to look at. Letting go resets it; a door opening or shutting does not.
//   short      Greg's charge ending in a wall within SHORT metres of a breaker box: a fault breaks out there with its
//              room already dark, or one already there starts burning.
//   phone      Every standing guard in the booth for PHONE.wait while a fault burns. The desk phone rings, once short
//              and then every PHONE.gap seconds as a noise of PHONE.heard metres, until someone sits at the desk,
//              which is answering it, or the crew leaves.
//   squeak     A mascot hunting a guard stepping on the Mini Biggs that guard left lying for SQUEAK.left. A squeak the
//              guards hear, and nothing for the mascots: a tripwire.
//   lastlight  A torch running dry while it alone holds a hunting mascot within LAST_LIGHT metres. The rules do not
//              change: the clients draw its eyes flaring and it standing still a second before it catches up.
//   party      3 AM striking with a guard at the camera desk and Biggs and Flan both off their marks on the stage.
//              The Stage feed shows a birthday party for a second, to whoever is watching it.
//   snack      Greg's charge ending in the Snack Bar's vending machine. A packet of crisps drops into the tray and
//              falls out onto the floor, where it lies for the rest of the night. Only the picture changes.
//   stuck      Greg charging at a guard standing in a narrow doorway (under STUCK.narrow metres), who gets out of the
//              line, so the charge ends in that doorway's frame. Greg is wedged there for as long as a crash stuns
//              him, and nothing gets through the doorway past him until he pops back out of it.
//
// S.dev.off switches any of them off, for the harness to compare with and without (`--off` in tools/balance/floor.ts).
// Their numbers are tuned against the harness.
//
// sim.ts imports this file and this file imports sim.ts, so nothing here reads sim.ts's values while the modules load.
import { defined } from './check.ts';
import { BIGGS, DOORS, FLAN, GREG } from './config.ts';
import { DRESSING, footprint } from './dressing.ts';
import { BOOTH, BOXES, DESK, DOORWAYS, DUCTS, dist, GENERATOR, hypot, MASCOT_R, PLAYER_R, REST, rectMid, roomAt, standNear, walkable } from './map.ts';
import { atDesk, beamOn, brainOf, breakOut, CHARGE_RUN, emit, FAULT, noise, type Sim, standing } from './sim.ts';
import type { Crisps, Encounter, Guard, Mascot, NightState, Point, State } from './types.ts';

export const ENCOUNTERS: readonly Encounter[] = ['overheat', 'short', 'phone', 'squeak', 'lastlight', 'party', 'snack', 'stuck'];
export const isEncounter = (v: unknown): v is Encounter => ENCOUNTERS.includes(v as Encounter);
const live = (S: NightState, e: Encounter) => !S.dev?.off?.includes(e);

// What a night starts with, and a night saved before the encounters is given (adoptEncounters).
export const ENCOUNTER_STATE = { boil: 0, locked: 0, ring: -1 };
export function adoptEncounters(S: NightState): void {
  for (const k of Object.keys(ENCOUNTER_STATE) as (keyof typeof ENCOUNTER_STATE)[]) S[k] ??= ENCOUNTER_STATE[k];
}

// What the encounters keep between steps that nobody else needs. It lives on the Sim, made the first time it is
// wanted, so a night picked up from S alone (adoptFloor) starts it afresh.
export interface EncounterMemory {
  answered: boolean; // someone picked up the phone, and it stays quiet until the crew stops hiding
  rings: number; // how many times it has rung since it started
  since: number; // S.t when the crew last went into the booth, or -1 while it is not all there
  stepped: Set<string>; // `${toy id} ${mascot index}` for each mascot standing on a toy
  aim: number; // the narrow doorway (DOORWAYS index) the guard Greg is charging at stood in as he set off, or -1
}
const memory = (sim: Sim): EncounterMemory => {
  sim.encounters ??= { answered: false, rings: 0, since: -1, stepped: new Set(), aim: -1 };
  return sim.encounters;
};

// Every step, before the power is drawn (stepFloor).
export function stepEncounters(sim: Sim, S: NightState, dt: number): void {
  overheat(sim, S, dt);
  phone(sim, S);
  squeak(sim, S);
  unjam(S);
}

/* ---------- overheat ---------- */

export const OVERHEAT = { shut: 10, open: 30, steam: 5, lock: 15, heard: 24 };
// Seconds of cranking that lock the handle, as the booth doors stand now. The clients ask too, for the steam and sound.
export const boilAt = (S: State): number => (DOORS.some(k => S.doors[k]) ? OVERHEAT.shut : OVERHEAT.open);

// S.boil counts every second of cranking, whatever the doors, and the doors only set where it locks. Opening the last
// shut door holds the lock off until OVERHEAT.open, and shutting one after OVERHEAT.shut locks it at once, so no
// flipping of doors gets more than OVERHEAT.open out of one go. Only letting go starts it again.
// S.crank is the last step's, which is near enough for a timer of seconds. While the handle is locked S.crank is
// false (drainPower), so the timer stays at 0 until the lock is over.
function overheat(sim: Sim, S: NightState, dt: number) {
  if (!live(S, 'overheat') || !S.crank) {
    S.boil = 0;
    return;
  }
  S.boil += dt;
  if (S.boil >= boilAt(S)) boilOver(sim, S);
}
function boilOver(sim: Sim, S: NightState) {
  S.boil = 0;
  S.locked = S.t + OVERHEAT.lock;
  emit(S, 'overheat');
  noise(sim, S, GENERATOR.x, GENERATOR.z, OVERHEAT.heard, 1);
}
// Can the crank turn? Not while it is locked after an overheat. The clients ask too, for the prompt, steam and sound.
export const crankFree = (S: State): boolean => S.t >= (S.locked ?? 0);

/* ---------- short ---------- */

const SHORT = 1.5; // metres from where Greg stops, which is MASCOT_R off the wall, to the box
const boxNear = (at: Point) => BOXES.findIndex(box => dist(box, at) < SHORT);

// The box Greg's charge is heading for: its index in BOXES, or -1. For the tell, which the clients draw from the moment
// the charge starts: the run ends where a body Greg's width stops fitting, at most a charge's length off, and a box
// within SHORT of there buzzes. A guard in the line can still end the charge sooner.
export function shortAhead(S: State, m: Mascot): number {
  if (m.i !== GREG || m.st !== 'charge') return -1;
  const sx = Math.sin(m.yaw),
    sz = Math.cos(m.yaw);
  let k = 0;
  while (k < CHARGE_RUN && walkable(m.x + sx * (k + 0.25), m.z + sz * (k + 0.25), MASCOT_R, S.doors)) k += 0.25;
  return k < CHARGE_RUN ? boxNear({ x: m.x + sx * k, z: m.z + sz * k }) : -1;
}

// Greg has just hit a wall (the charge in runMascot). A box within SHORT of him shorts: a fault breaks out there
// already old enough to have put its room's lights out, or one already open starts burning.
export function onCrash(sim: Sim, S: NightState, m: Mascot): void {
  if (live(S, 'short') && m.i === GREG) shortBox(sim, S, boxNear(m));
  if (live(S, 'snack') && m.i === GREG && hitMachine(m)) dropCrisps(S);
  if (m.i === GREG) wedge(sim, S, m);
}
function shortBox(sim: Sim, S: NightState, i: number) {
  const box = BOXES[i];
  if (!box) return;
  const was = S.faults[i];
  if (was) was.at = Math.min(was.at, S.t - FAULT.scar);
  else {
    breakOut(sim, S, i);
    const f = S.faults[i];
    if (f) f.at = S.t - FAULT.dark - 0.1;
  }
  emit(S, 'short', { i, x: box.x, z: box.z });
}

/* ---------- phone ---------- */

// wait: seconds the whole crew has been in the booth before it rings.
export const PHONE = { wait: 20, gap: 4, heard: 20 };

// The booth phone. It rings once every standing guard has been in the booth for PHONE.wait while a fault is burning,
// until someone sits at the desk, which is answering it. One already sitting there picks up straight after the short
// first ring. Answered, it stays quiet until the crew stops hiding.
function phone(sim: Sim, S: NightState) {
  const mem = memory(sim),
    up = standing(S);
  const inside = live(S, 'phone') && !S.out && up.length > 0 && up.every(p => p.hid < 0 && roomAt(p.x, p.z) === BOOTH);
  if (!inside) mem.since = -1;
  else if (mem.since < 0) mem.since = S.t;
  if (!inside || S.t - mem.since < PHONE.wait || !S.faults.some(f => f?.burnt)) {
    mem.answered = false;
    mem.rings = 0;
    S.ring = -1;
    return;
  }
  if (mem.answered) return;
  const sitter = mem.rings > 0 && up.find(atDesk);
  if (sitter) {
    mem.answered = true;
    S.ring = -1;
    emit(S, 'answer', { by: sitter.id });
    return;
  }
  if (S.ring < 0) S.ring = S.t; // starts now, with the short first ring
  if (S.t < S.ring) return;
  mem.rings++;
  emit(S, 'phone', { n: mem.rings });
  // The first ring is short and quiet: the tell. The rest carry.
  if (mem.rings > 1) noise(sim, S, DESK.x, DESK.z, PHONE.heard, 1);
  S.ring = S.t + PHONE.gap;
}

/* ---------- squeak ---------- */

// A mascot whose middle comes this close to a toy has stepped on it. It has to get this far off it again before
// stepping on it counts again. heard: metres off the guards hear the squeak (the clients' toast); the mascots pay it no
// mind. left: seconds a toy has to have lain there, forgotten, before stepping on it counts.
export const SQUEAK = { on: 0.5, off: 1.5, heard: 14, left: 90 };

// A mascot hunting a guard walks onto the Mini Biggs that guard threw and left lying. (A song turns a mascot from the
// hunt, so one going to a toy never squeaks it.) Any mascot standing on one counts as on it, so one that stood there before it
// started hunting does not squeak it.
function squeak(sim: Sim, S: NightState) {
  const mem = memory(sim),
    was = mem.stepped;
  mem.stepped = new Set();
  if (!live(S, 'squeak')) return;
  for (const t of S.toys) {
    if (!t.heard || S.t - t.land < SQUEAK.left) continue;
    for (const m of S.m) {
      const key = `${t.id} ${m.i}`,
        d = dist(m, t);
      if (was.has(key) ? d > SQUEAK.off : d >= SQUEAK.on) continue;
      mem.stepped.add(key);
      if (!was.has(key) && m.st === 'hunt' && brainOf(sim, m.i).tgt === t.by) emit(S, 'squeak', { i: m.i, x: t.x, z: t.z });
    }
  }
}

/* ---------- lastlight ---------- */

const LAST_LIGHT = 3;

// A torch has just run dry (drainPower). Its battery already reads 0, so beamOn is asked about it as it was a moment
// before: a mascot it alone held, hunting and close, gets the last of the light.
export function lastLight(S: NightState, p: Guard): void {
  if (!live(S, 'lastlight') || !p.on) return;
  const was = { ...p, bat: 1 },
    m = S.m.find(m => m.st === 'hunt' && dist(p, m) < LAST_LIGHT && beamOn(S, was, m) && !S.players.some(o => o !== p && beamOn(S, o, m)));
  if (m) emit(S, 'lastlight', { id: p.id, i: m.i, x: m.x, z: m.z });
}

/* ---------- party ---------- */

const PARTY_HOUR = 3; // 3 AM, the one hour the party shows

// The hour has struck (stepFloor).
export function onHour(S: NightState, hour: number): void {
  if (hour !== PARTY_HOUR || !live(S, 'party') || S.out) return;
  const offStage = (i: typeof BIGGS | typeof FLAN) => {
    const m = S.m[i];
    return !!m && (m.st !== 'rest' || dist(m, REST[i]) > 1.5);
  };
  if (standing(S).some(atDesk) && offStage(BIGGS) && offStage(FLAN)) emit(S, 'party');
}

/* ---------- snack ---------- */

// The Snack Bar's vending machine (soda_machine in dressing.ts): the floor it covers, its middle, and the way its front
// faces (fx, fz). tray: where the delivery tray is, at the foot of its front and 8 cm off the middle, as in the model.
const MACHINE = (() => {
  const [name, x, z, yaw] = defined(
      DRESSING.flat().find(p => p[0] === 'soda_machine'),
      'the vending machine'
    ),
    a = (yaw * Math.PI) / 180,
    fx = Math.sin(a),
    fz = Math.cos(a),
    rect = footprint(name, x, z, yaw);
  // The front is half the depth (0.76 m) out from the middle. The model's -x, turned by yaw, is (-fz, fx).
  return { x, z, fx, fz, rect, tray: { x: x + fx * 0.38 - fz * 0.08, z: z + fz * 0.38 + fx * 0.08 } };
})();
// HIT: how far past Greg's edge the machine may be and still be what stopped him. A charge moves Greg in steps of
// MASCOT_R / 2, so he stops up to that far short of whatever he hit. stock: the packets the machine drops in a night;
// after that a hit is only a crash. out: where each one comes to rest from the tray, as metres out in front and metres
// across, so they lie side by side rather than in one heap.
export const SNACK = {
  hit: MASCOT_R / 2 + 0.05,
  stock: 6,
  out: [
    [0.45, 0],
    [0.6, 0.25],
    [0.4, -0.3],
    [0.7, -0.05],
    [0.55, 0.45],
    [0.75, -0.4],
  ] as const,
};

// Did Greg's charge end in the machine? Its nearest part is within his reach of his edge, and ahead of him.
function hitMachine(m: Mascot): boolean {
  const [x0, z0, x1, z1] = MACHINE.rect,
    nx = Math.max(x0, Math.min(x1, m.x)) - m.x,
    nz = Math.max(z0, Math.min(z1, m.z)) - m.z,
    d = hypot(nx, nz);
  return d < MASCOT_R + SNACK.hit && Math.sin(m.yaw) * nx + Math.cos(m.yaw) * nz > d * 0.5;
}

// A packet into the tray and out onto the floor in front of it, while the machine has any left. It is only for the
// picture: nothing picks it up or uses it, and it lies there until the night ends (startFloorNight clears S.crisps).
function dropCrisps(S: NightState) {
  S.crisps ??= [];
  const list = S.crisps,
    out = SNACK.out[list.length];
  if (!out) return;
  const { fx, fz, tray } = MACHINE,
    [ahead, across] = out,
    c: Crisps = {
      x0: tray.x,
      z0: tray.z,
      x: tray.x + fx * ahead - fz * across,
      z: tray.z + fz * ahead + fx * across,
      yaw: Math.atan2(fx, fz) + ((list.length * 2.4) % (Math.PI * 2)),
      at: S.t,
    };
  list.push(c);
  emit(S, 'snack', c);
}

/* ---------- stuck ---------- */

// narrow: a doorway narrower than this many metres is one Greg can wedge in. Only the two into the ducts are, at 1.8 m,
// which Greg's 1.4 m clears by 20 cm a side; the rest are 2.6 m. back: how far he pops back out of the frame when he
// comes free. time: seconds he is wedged, which is the stun of any crash (the charge in runMascot), set again here
// only for the dev menu.
export const STUCK = { narrow: 2, back: 1.2, time: 4 };
// The narrow doorways, as DOORWAYS indices.
export const NARROW: readonly number[] = DOORWAYS.flatMap((d, i) => {
  const [x0, z0, x1, z1] = d.rect;
  return (d.axis === 'x' ? z1 - z0 : x1 - x0) < STUCK.narrow ? [i] : [];
});

// Is a body of radius r at p in doorway i's frame: its middle in the opening, and the body into the frame?
function inFrame(p: Point, i: number, r: number): boolean {
  const d = DOORWAYS[i];
  if (!d) return false;
  const [x0, z0, x1, z1] = d.rect;
  return d.axis === 'x' ? p.z >= z0 && p.z <= z1 && p.x > x0 - r && p.x < x1 + r : p.x >= x0 && p.x <= x1 && p.z > z0 - r && p.z < z1 + r;
}

// Greg has just set off (the wind-up in runMascot): the narrow doorway the guard he is charging at stands in, if any.
export function onCharge(sim: Sim, S: NightState, p: Guard | undefined): void {
  memory(sim).aim = live(S, 'stuck') && p ? (NARROW.find(i => inFrame(p, i, PLAYER_R)) ?? -1) : -1;
}

// Greg has just crashed. If the guard got out of the line and the charge ended in their doorway's frame, he is wedged
// in it for as long as the crash stuns him. A shut booth door is a wall, not a frame.
function wedge(sim: Sim, S: NightState, m: Mascot) {
  const mem = memory(sim),
    i = mem.aim,
    d = DOORWAYS[i];
  mem.aim = -1;
  if (d && live(S, 'stuck') && inFrame(m, i, MASCOT_R) && !(d.key && S.doors[d.key])) jamIn(S, m, i);
}
// Square in the frame of doorway i on the side he came from, facing through it. Nothing passes the doorway while he
// is there (Doors.jam, which walkable() reads), guards and mascots alike, and nothing sees through it.
function jamIn(S: NightState, m: Mascot, i: number) {
  const d = defined(DOORWAYS[i], `doorway ${i}`),
    [x0, z0, x1, z1] = d.rect,
    low = d.axis === 'x' ? m.x < (x0 + x1) / 2 : m.z < (z0 + z1) / 2;
  if (d.axis === 'x') Object.assign(m, { x: low ? x0 : x1, z: (z0 + z1) / 2, yaw: low ? Math.PI / 2 : -Math.PI / 2 });
  else Object.assign(m, { x: (x0 + x1) / 2, z: low ? z0 : z1, yaw: low ? 0 : Math.PI });
  S.doors.jam = i;
  emit(S, 'stuck', { d: i, x: m.x, z: m.z });
}

// Greg's stun is over (runMascot): if he is wedged, he pops back out the way he came, STUCK.back metres or to the
// nearest floor he fits on, and the doorway opens.
export function popFree(_sim: Sim, S: NightState, m: Mascot): void {
  const i = S.doors.jam,
    d = DOORWAYS[i ?? -1];
  if (m.i !== GREG || i === undefined) return;
  delete S.doors.jam;
  if (!d) return;
  const [x0, z0, x1, z1] = d.rect,
    back = d.axis === 'x' ? (m.x < (x0 + x1) / 2 ? -1 : 1) : m.z < (z0 + z1) / 2 ? -1 : 1,
    to = d.axis === 'x' ? { x: m.x + back * STUCK.back, z: m.z } : { x: m.x, z: m.z + back * STUCK.back };
  Object.assign(m, standNear(to.x, to.z, MASCOT_R, S.doors, false) ?? to);
  emit(S, 'free', { x: m.x, z: m.z });
}
// Never a doorway jammed without Greg stunned in it, whatever took him out of the stun (each step, stepEncounters).
function unjam(S: NightState) {
  if (S.doors.jam !== undefined && S.m[GREG]?.st !== 'stun') delete S.doors.jam;
}

/* ---------- the dev menu ---------- */

// Encounter e now, whatever its trigger and even switched off, at the breaker box or mascot nearest guard p.
export function fireEncounter(sim: Sim, S: NightState, e: Encounter, p: Guard): void {
  const nearest = (list: readonly Point[]): number => list.reduce((best, q, i) => (dist(q, p) < dist(list[best] ?? q, p) ? i : best), 0),
    m = S.m[nearest(S.m)];
  if (e === 'overheat') boilOver(sim, S);
  else if (e === 'short') shortBox(sim, S, nearest(BOXES));
  else if (e === 'snack') dropCrisps(S);
  else if (e === 'stuck') stuckNear(sim, S, p);
  else if (e === 'phone') {
    emit(S, 'phone', { n: 2 });
    noise(sim, S, DESK.x, DESK.z, PHONE.heard, 1);
  } else if (e === 'party') emit(S, 'party');
  else if (m) emit(S, e, e === 'squeak' ? { i: m.i, x: m.x, z: m.z } : { id: p.id, i: m.i, x: m.x, z: m.z });
}

// Greg wedged in the narrow doorway nearest guard p, as if he had just charged into it from the side that is not the
// ducts.
function stuckNear(sim: Sim, S: NightState, p: Guard) {
  const g = S.m[GREG],
    i = NARROW.reduce((best, j) => (dist(mid(j), p) < dist(mid(best), p) ? j : best), defined(NARROW[0], 'a narrow doorway')),
    d = defined(DOORWAYS[i], `doorway ${i}`);
  if (!g || S.doors.jam !== undefined) return;
  const [x0, z0, x1, z1] = d.rect,
    c = mid(i),
    low = (d.axis === 'x' ? roomAt(x0 - 0.3, c.z) : roomAt(c.x, z0 - 0.3)) !== DUCTS;
  Object.assign(g, d.axis === 'x' ? { x: low ? x0 - 0.3 : x1 + 0.3, z: c.z } : { x: c.x, z: low ? z0 - 0.3 : z1 + 0.3 }, { st: 'stun' });
  Object.assign(brainOf(sim, GREG), { woke: true, timer: STUCK.time, path: [] });
  jamIn(S, g, i);
}
const mid = (i: number): Point => rectMid(defined(DOORWAYS[i], `doorway ${i}`).rect);
