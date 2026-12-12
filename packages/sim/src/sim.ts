// The night simulation. The room's object (packages/game/worker/room.ts) runs a night and sends the state S it keeps
// to every guard's browser, or a page with no room runs it alone. Only they call stepFloor() and actFloor(). S.phase
// is 'lobby' until a guard starts night 1, then 'play', and a night ends in 'win', 'dead' or, after the last one,
// 'won'.
//
// Nothing here keeps a night's state at module level. The thinking that never leaves whoever runs the night (the
// guards in the room, the mascots' brains, the timers) lives on a Sim the caller makes with newSim() and passes in,
// beside S. Every random draw goes through sim.rng and the time comes in as `now`, so the balance harness can seed
// one and fake the other.
// packages/sim/CONTRACT.md says how to call it.
//
// The night in one paragraph: faults break out in the breaker boxes around the
// building, and a guard has to walk to each and fix it. An open fault leaks
// power, more the longer it is left, and darkens its room; left long enough it
// burns out some of what the building can hold. When the power goes the doors
// open, the lights go out
// and every mascot comes for whoever is left. The mascots walk the same rooms,
// in waves: they stir, then go back to where they stand. A torch beam holds one
// still, less so the more it has rotted, and the torch runs down. Touch a
// mascot and you are flattened, and stay on the floor until another guard
// peels you up. Everyone flat at once ends the night. A guard can step into a
// locker to get out of sight. Only a mascot that saw them go in knows which one
// and pulls them out. One that lost them nearby may check a locker, and one that
// lingers at the doors sniffs them out.
// A guard can also throw a Mini Biggs, a plush keyring with a voice box, which
// sings on a bar of the torch's battery where it lands, and a mascot wandering
// nearby goes to see whose birthday it is.
//
// The numbers here were tuned against scripted guards in tools/balance/floor.ts
// (`node tools/balance/floor.ts`), which plays every night with careless,
// competent and expert guards alone and in groups, and with the strategies that
// should not work. What each number was tuned against is noted beside it. The
// target: a competent crew of three survives night 1 every time and each later
// night about 22 points less often (78, 55, 33, then 10% of night 5s); a guard
// alone and crews of two, four and six fall the same way with no cliffs; and
// every strategy in the harness's second half loses. Nothing is there yet: a
// guard alone wins 55% of night 1s and 33% of night 3s, and crews of two to six
// win 68 to 90% of night 1s and 3 to 33% of night 3s (see "Balance" in docs/internals.md).
import { assert, defined, isNonEmpty, isPlaced } from './check.ts';
import { BIGGS, DEFAULT_NAME, DOORS, FINAL_NIGHT, FLAN, GREG, MASC, MASCOTS, NAME_MAX, SQUISH } from './config.ts';
import { closeNight, countBullseye, countReturned, countStep, openNight, tallyEvent } from './count.ts';
import {
  adoptEncounters,
  budgetNight,
  crankFree,
  ENCOUNTER_STATE,
  type EncounterMemory,
  flanFrozen,
  lastLight,
  onCharge,
  onCrash,
  onHour,
  onWin,
  popFree,
  stepEncounters,
} from './encounters.ts';
import { dawn, endRun, stepBurn } from './ending.ts';
import { dropPage, spreadPages, usePaper } from './log.ts';
import {
  angDiff,
  BATTERY_SPOTS,
  BOOTH,
  BOXES,
  CHARGER,
  clear,
  DESK,
  DOORWAYS,
  DUCTS,
  dist,
  GENERATOR,
  HIDES,
  hypot,
  MASCOT_R,
  PANELS,
  PLAYER_R,
  REST,
  ROOMS3,
  reaches,
  roomAt,
  roomCentre,
  route,
  sees,
  slide,
  spawnPoint,
  standNear,
  TOY_BOX,
  walkable,
} from './map.ts';
import { knockFrame } from './month.ts';
import type {
  Action,
  Brain,
  DoorKey,
  Doors,
  EventData,
  EventType,
  Guard,
  LobbyState,
  Mascot,
  MascotIndex,
  MascotState,
  NightState,
  NonEmpty,
  PerMascot,
  Player,
  Point,
  Rng,
  SimEvent,
  State,
} from './types.ts';

// Tuning. Clients read some of these to draw bars and prompts.
export const F = {
  HOUR: 70, // seconds per in-game hour: a night is seven minutes
  WALK: 3,
  SPRINT: 5.2,
  // Seconds of light in a full torch, what a spare battery adds, and charge per second at the booth dock. The
  // battery numbers were tuned with a one-minute dock (a competent guard spent a quarter to a third of night 5
  // under a quarter of a torch); the dock is now four times faster at the same power per torch, untuned.
  BAT_LIFE: 65,
  // The phone's minimap is meant for a glance. It draws on the torch's battery at PHONE times the torch's rate:
  // a full battery lasts 16 seconds with only the phone up and 13 with the torch on too, so a two-second look
  // costs an eighth of a battery. While it is up the guard walks at PHONE_WALK of their pace and cannot run
  // (player.ts), and the torch hangs at the floor and holds nothing (beamOn). Not tuned in the balance harness,
  // whose guards never use it.
  PHONE: 4,
  PHONE_WALK: 0.6,
  BAT_PICKUP: 0.5,
  CHARGE: 1 / 15, // a full torch in 15 s at the dock (it was a minute, which felt like standing still for nothing)
  REACH: 2.2, // how close you must be to use something
  PEEL_HOLD: 3,
  HIDE_HOLD: 0.2, // seconds of holding the use key (timed by the client): long enough not to step in by accident
  // Seconds a fault takes to fix, by kind: the length of its minigame for a steady hand (the client times it; the
  // balance harness's guards hold use this long).
  FIX: [1.8, 2.4, 2.2],
  BEAM_RANGE: 12,
  BEAM_HALF: 0.3, // how far and how wide (radians) a torch holds a mascot
  CATCH: 1.25, // a mascot this close has you
  GRAB: 2.6, // and one that cannot get closer than this reaches in for you, after GRAB_TIME
  CALL_GAP: 3, // seconds between a flat guard's calls for help
  RESTART: 14, // with the power out, the crank has to put this much back before anything works again
};
// Percent of building power per second, and per event. Tuned so a competent guard alone ends night 5 near half
// power, and so a crew that shuts the doors and stays in is dead by about 3 AM. A crew pays less for each shut door,
// each bang and each torch on the dock (crewDraw): it has more guards in the booth and more mascots at its doors
// than a guard alone, and at the full price doors and bangs took 55 to 60 points of a crew of four's night 1
// against a lone guard's 13, which put the power out on 85% of its nights.
const DRAIN = { base: 0.02, lights: 0.03, door: 0.18, charge: 0.48 }; // charge: four times the old rate, to match the dock's 4x speed, so a full torch still costs the same power
const WEAR = 0.07; // everything draws this much more for each night after the first
const CRANK = 0.7,
  BANG_COST = 2.5;
// Faults (breakOut, stepFaults, drainPower). A guard alone gets one every `every` seconds on night 1 at midnight, a
// little sooner each night and hour; each guard past the first adds `crew` of that again (at 0.75 a crew of four
// left a third of its faults to burn on night 1 against a lone guard's eighth). An open one leaks leak[0]
// percent a second, rising to leak[1] over `ripen` seconds, and after `dark` seconds its room's lights go. Past
// `scar` seconds it burns `cap` points of ceiling a second, which the crank cannot put back. Leaks and burns are
// shared by the guards (crewShare), and both grow by `pile` for every fault open past what the crew can be expected
// to have on its hands (see drainPower). With the power out the open faults eat outLeak times their leak out of
// what the crank puts back. A bang on a booth door breaks one in the room outside it `bang` of the time.
// Tuned against the harness so that ignoring them, or leaving them to one guard while the rest stay in, loses.
export const FAULT = {
  every: 50,
  crew: 0.5,
  first: 18,
  leak: [0.01, 0.06] as const,
  ripen: 50,
  scar: 65,
  cap: 0.2,
  dark: 25,
  bang: 0.35,
  outLeak: 3,
  pile: 0.4,
};
// How many points of ceiling count as an hour's worth of neglect, for the night's heat and the mascots' speed.
const CAP_SCALE = 25;
// The box nearest each booth door from outside, for the bang that breaks one.
const BANG_BOX: Record<DoorKey, number> = { L: 5, R: 7, V: 6 };
// Metres per second. Hunt speed is per mascot, by MASC index. Biggs is slower
// than a walking guard and never stops coming. Flan crawls while a guard is
// looking at her and runs when nobody is. Squish is a little quicker than
// Biggs, and quicker again in the ducts. Greg walks until it has a straight run, then charges. All but Biggs
// run out of breath on a long hunt and slow down for a while (TIRE). With the
// power out every one of them moves `out` times as fast and none of them tires.
// Squish then outruns a sprinting guard on any night. With no ceiling burnt,
// Biggs is just short of a sprint until night 4 and Greg until night 5 (KEEN
// and RAMP below set the night), and Flan outruns one only while nobody watches
// her. A sprint does not last, so the crank is still the only way out. (Untuned
// against the harness.)
// With the lights on, an unwatched Flan is slower than a walking guard on night 1 and short of a sprint on night 5,
// dark rooms and burnt ceiling included. At 4.2 she outran a walk from night 1 and nearly matched a sprint late on.
// Squish was 3.6, 1.4 times that in the ducts: 3.9 m/s there on night 1 against a guard's 3 m/s walk. At 3.2 and 1.25
// it is under a walk in the open on night 1 and about a walk in the ducts.
const CHARGE_TIME = 2.4; // seconds a charge lasts
const SPEED = { roam: 1.5, search: 2.3, hunt: [2.7, 2.4, 3.2, 2.6] satisfies PerMascot<number>, unwatched: 3.5, ducts: 1.25, charge: 7, dark: 1.15, out: 2 };
export const CHARGE_RUN = SPEED.charge * CHARGE_TIME; // metres: the farthest a charge goes
const KEEN: [number, number] = [0.78, 0.025]; // the share of those speeds they manage on night 1, and what each later night adds (with ROT and heat, the night-5 targets)
// How much of its speed a mascot keeps in a torch beam, by rot stage.
const LIT_SPEED = [0, 0.2, 0.4] as const;
const ROT = { night: 0.12, hour: 0.066, ire: 0.25 };
// What a bang on a shut door adds to m.ire, and the seconds in a torch beam that add 1. Torchlight is what rots them:
// on night 1, about 40 s of beam on one mascot at midnight brings out stage 1 and 80 s stage 2, less later in the
// night. At 18 it was 25 s and 35 to 50 s, which rotted them faster than players liked.
const BANG_IRE = 0.1,
  GLARE_PER_IRE = 30;
const FLAT_BAT = 0.5; // what is left of a torch its guard was flattened on top of
// Metres one that has just caught a guard puts between the body and where it wanders next, so it does not stand over
// them waiting for whoever comes to peel them up. It makes that walk before a calm sends it home (b.away).
const AWAY = 8;
// Seconds before one that has just caught a guard can catch another. Without it a crew standing together goes down in
// one go: the guard beside the one it caught is already in reach, and nothing holds it still any more.
const CATCH_GAP = 1.8;
const GRAB_TIME = 1.2; // seconds a mascot stuck behind furniture takes to reach over it
const STARE = 5; // seconds one waiting its turn stands and stares before it goes back to what it was doing
const CHARGE_GAP = 10; // seconds before Greg can charge again
export const WINDUP = { time: 1.5, commit: 0.5 }; // Greg's wind-up before a charge, and how much of it at the end is spent not turning
// A mascot's breath for running, as a guard has STAMINA. One that moves faster than it searches is running: any hunt
// but Biggs's. `run` seconds of that empty a full breath, and `rest` seconds of anything slower fill it again
// (roaming, searching, standing, stunned, or held in a torch beam). Out of breath it is winded: it hunts at `winded`
// of its speed, which is slower than a guard walks, until its breath is back to `back`. That takes six seconds, and
// what it has then lasts under five, so a guard who keeps moving away from one gets clear of it in the end.
// Biggs never runs: he is slower than a walking guard already, and never stopping is all he has. Greg's charge
// costs nothing (CHARGE_GAP spaces those out), and with the power out nothing tires: the crank is the only way out.
// The harness's guards stand and hold a hunter in the torch more than they run from it, so its table hardly moves
// with these: what they are worth is to a guard who runs.
const TIRE = { run: 8, rest: 10, winded: 0.6, back: 0.6 };
const SEARCH_MAX = 14; // seconds one spends looking for what it heard or lost before it gives that up
// How far a mascot sees a guard, in metres. `torch` is for a guard with their torch on, `lit` for one in a lit room
// with it off and `dark` for one in a dark room with it off. Past `near` metres it only sees within `cone` radians
// either side of the way it faces, and closer than that it notices a guard behind it too. Walls and shut doors block
// all of it (sees). The first two were 17 and 12, which spotted a guard from across a hall. They are 14 and 10 so that
// a guard can get closer, and no shorter because a mascot at the bend of either side hall should see a torch in the
// booth, which is about 14.5 m from the bend: at 10 and 7.5 it saw nothing in there. Picked by hand, not tuned
// against the harness.
const SIGHT = { torch: 14, lit: 10, dark: 5, near: 2.5, cone: 1.2 };
const NOTICE = 1.2; // seconds a mascot stands and stares after spotting a guard, before it moves
// Seconds a mascot keeps knowing where its guard is after losing sight of them: Biggs, and the rest. Biggs's also
// covers a guard stepping into a locker: get in within this long of leaving his sight and he knows which one. It was 8
// until the game was eased. The balance harness's win rates did not move with it.
export const RELENT = 4.5,
  KEEP = 1.2;
// Every state a mascot can be in. A saved night may hold one an older build had (adoptFloor).
const STATES: readonly string[] = ['rest', 'roam', 'search', 'hunt', 'windup', 'charge', 'stun', 'siege', 'lurk'] satisfies MascotState[];
const keepsFor = (m: Mascot) => (m.i === BIGGS ? RELENT : KEEP);
const NEAREST = 3; // seconds one that has lost its guard goes without getting closer to where it last saw them before it searches there
// A hunt that gets nowhere: one free to move that has not left a circle of STUCK.within metres in STUCK.time seconds,
// and is not reaching in for anyone, gives that guard up and wanders off, and does not look at them again for
// STUCK.shun seconds. Nothing in the building should bring this on (the harness checks that every spot can be
// reached); it is there so that a mascot the furniture has beaten walks away instead of standing there all night.
const STUCK = { within: 1, time: 8, shun: 10 };
// The mascots stir and settle in turns: seconds of each, before the night's heat stretches one and shrinks the other.
const STIR: [number, number] = [28, 42],
  CALM: [number, number] = [24, 38];
const SPENT: [number, number] = [18, 30]; // seconds one stays put after a shut door has turned it away
// Seconds after a shut door turned it away before one picks the booth to wander to again (pickDest). Without it,
// opening the vent once Squish had gone brought it straight back: home, SPENT, then the booth again, half a minute
// round.
const BARRED = 60;
// Metres off Squish hears a guard in the ducts. It used to know of anyone in them from anywhere, get up off its mark
// for them at once, and come whatever the pack said: going into the vent called it. Being in there still wakes it
// early (isActive).
const DUCT_EAR = 8;
// How many nights' worth of wear each night has had, for rot, heat, speed and power drain. Night 5 counts for more
// than one step past night 4: with a plain 4, a crew of three won 18% of night 5s against a target of 10.
const RAMP = [0, 1, 2, 3.15, 4.3] as const;
// Lockers (HIDES in map.ts). A mascot that saw a guard step in opens that locker when it gets there. Seeing and
// hearing are all that give a locker away: one that was hunting them and lost sight before they stepped in, however
// close behind, and did not hear the doors, goes to where it last saw them and searches from there (CHECK). When it
// also knew where they went round the corner (keepsFor), a guard could turn a corner, step in and be pulled straight
// out. Any other that stands within SNIFF.near of an occupied locker for SNIFF.cold seconds opens it anyway, so a
// locker is for getting out of sight, not for waiting out the night. The doors are heard: LOCKER_NOISE is [metres,
// chance], as for noise(), and one that hears them (b.heard), hunting or not, knows that locker. A hunter goes to its
// doors, a searcher checks it first, and stood at its doors either opens them after SNIFF.time, as do all of them in
// the dark. One that did not hear them is slower and checks less (SNIFF.cold, CHECK.chance). Neither of those was
// tuned: they make the old 3 s and 0.3 a little weaker for a guard who got in out of earshot. A guard it pulls out
// is not caught there: it stands for ESCAPE.head seconds, and nothing can touch them in that time, so they have a moment to run. For ESCAPE.shaky seconds after that their hands
// shake: getting into a locker bangs its doors (LOCKER_DIN, heard across most of the building), and whatever opens
// that locker has them at once, or stepping straight back in would start the same moment over. Nothing tells the
// guard this. Not tuned: the balance harness's `hides`
// scenarios only show that a guard who uses lockers does about as well as one who does not, and sitting in one loses.
// A guard caught with their hands in a breaker box, or sitting at the camera desk, gets the same: they let go, they
// have ESCAPE.head seconds to run, and their hands shake for ESCAPE.shaky after. Shaking hands earn no second start,
// at a box, the desk or a locker, so the fix or the watching has to have begun after the shaking stopped. The harness's `stand at a box` scenarios lose.
const SNIFF = { near: 1.6, time: 3, cold: 4.5 };
const ESCAPE = { head: 0.6, shaky: 8 };
// One that loses the guard it was hunting checks the lockers near where it last knew they were: each within
// CHECK.near metres of that spot, nearest first, with CHECK.chance, at most CHECK.most of them, after the one it
// heard shut, if any. It walks to the doors and opens them, empty or not. The way to beat it is to get further than
// that, or in without it hearing. At 8 metres, even odds and two lockers, the one round the corner (most often the
// nearest) was opened about half the time, so breaking sight and stepping in was a coin flip. 0.3 before hearing
// counted for more than the guess.
const CHECK = { near: 6, chance: 0.2, most: 1 };
const LOCKER_NOISE: [number, number] = [6, 0.5],
  LOCKER_DIN: [number, number] = [24, 1];
// Big Biggs is too slow to catch anyone who sees him coming, so he waits for them. With the lights on, roaming or
// done searching, he may get into a free locker within LURK.near metres (LURK.chance at each place he stops, no
// sooner than LURK.gap seconds after he last came out of one) and stay LURK.time seconds. The clients draw a tell on
// that locker. A guard who comes within LURK.reach of its doors with the torch on or running has given themselves
// away: he has them there and then (catchOne, so hands in a breaker box still get a start). One creeping past, torch
// off, he notices after LURK.delay seconds, and then he comes out after them, slow as ever. Stepping into his locker
// is walking into him. The power going out brings him out at once, as it brings everything. Not tuned.
export const LURK = { near: 5, chance: 0.35, gap: 45, time: [20, 35] as [number, number], reach: 2.2, delay: 2.5 };
// Mini Biggs: a palm-sized plush of Big Biggs on a keyring, from the gift shop, with a voice box that sings "Happy
// Birthday from Big Biggs!". Each guard clocks in holding one (p.toy) and holds one at most. Its own cell died years
// ago, so a guard tops it up from the torch: a throw costs `cost` of the battery (one of the five bars on the HUD)
// and needs that much left. It is thrown along the guard's view, no further than `range` metres, and flies at `speed`
// metres a second over the furniture until a wall or a shut door stops it. Where it lands it sings for `sing`
// seconds, and the mascots put that first (sing()): each one within `hear` metres that is wandering, searching or
// hunting drops what it was doing, `chance` of the time, and walks to the toy. On the way and for the `linger`
// seconds it stands over it, it sees and hears nothing else, though walking into it still gets a guard flattened.
// So a song ends a chase as well as clearing a corridor. One that is winding up, charging, stunned, banging on a
// door or on its way home does not listen.
// A throw that hits a mascot does more (flyToys()). A toy whose flight passes within `hit` metres of one's edge stops
// and drops at its feet, and that mascot is stunned for `stun` seconds, whatever it was doing, a charge included.
// One standing switched off on its mark is missed, and so is one banging on a booth door, which a song does not turn
// either. Nor does a toy hit through a wall or a shut door: the mascot has to be in reach of where the toy passes.
// The toy sings where it dropped for the others to hear.
// The toy has to have flown `armed` metres before it touches the mascot: one that reaches it sooner flies on past
// and lands and sings as any other, so a guard about to be caught cannot stun their way out with a throw at their
// own feet.
// With the power out a toy does less, so that the crank is still the only way out of the dark. One that is hunting,
// winding up or charging does not turn for a song, and a thrown toy sails past it. One that is wandering or
// searching still goes to a song, but with its eyes and ears open, as it would to any noise: it hunts the guard it
// sees on the way.
// For `wise` seconds after a song takes it or a toy hits it, a mascot falls for neither: a thrown one sails past it
// and a song does not turn it. That is what stops a crew with a carton keeping one stunned all night: at most `stun`
// seconds in every `wise`.
// Then the toy lies there (S.toys) until a guard with empty hands picks it up, which means walking to where the
// mascots were sent. The cost was set against the harness, whose competent and expert guards throw theirs at
// whatever is coming for them, or at a wanderer in their way, while they have the battery to spare, and go back for
// it once things are quiet. Light spent on a song is light not holding a mascot off.
// A carton of them from the gift shop sits in the booth (TOY_BOX in map.ts) with `box` in it at clock-in, shared by
// the crew and not restocked until the next night (S.toyBox), so a throw need not mean the walk back for it.
export const TOY = { cost: 0.2, range: 14, speed: 11, hear: 12, chance: 0.9, sing: 3, box: 6, linger: 4, hit: 0.3, armed: 4, stun: 5, wise: 15 };
// How near a mascot going to a singing toy has to get to count as standing over it. A toy can lie closer to a wall
// than a mascot fits.
const TOY_STAND = 1.5;

const OPEN = (): Doors => ({ L: false, V: false, R: false });
// The night's random numbers, all drawn from sim.rng (CONTRACT.md).
const rnd = (sim: Sim, a: number, b: number) => a + sim.rng() * (b - a);
// A draw in [0, 1) times the length of a list that is not empty always lands on an entry.
const pick = <T>(sim: Sim, list: NonEmpty<T>): T => defined(list[(sim.rng() * list.length) | 0], 'a random pick');
const hidden = (p: Guard) => p.hid >= 0;

export const hourF = (S: State): number => Math.min(6, Math.floor(S.t / F.HOUR));
export const clockF = (S: State): string => `${hourF(S) || 12} AM`;
// The building has light, doors and a charging dock until the power runs out, and again once it has been cranked
// back to F.RESTART. S.power is 0 for exactly as long as S.out is set.
export const lightsF = (S: State): boolean => !S.out;
// How eerie the building is, 0 to 1: fog, colour drained from the picture, sagging lamps and the background
// sound (app.ts, post.ts, audio.ts) all follow it. It fills over seven 45-second spans counted from midnight
// on night 1, with two more already counted for each later night: full at 4:30 on night 1, from midnight on night 5.
const DREAD_SPAN = 45,
  DREAD_FULL = 7;
// S.dev is a Partial<Dev>: the harness leaves dread unset, which leaves it to the night, as -1 does.
export const dreadF = (S: State): number => {
  const dread = S.dev?.dread;
  return dread !== undefined && dread >= 0 ? dread : Math.min(1, (S.t / DREAD_SPAN + (S.night - 1) * 2) / DREAD_FULL);
};
// Past the last night in RAMP each night adds one more.
const late = (S: State) => (S.night <= RAMP.length ? defined(RAMP[S.night - 1], `night ${S.night}'s ramp`) : RAMP[4] + S.night - RAMP.length);
// Mascots start the night as the costumes they were and come apart: 0 is cute, 1 is off, 2 is what is underneath. Left alone they are whole until 5 AM on
// night 1, so the torch stops them dead while a guard is learning what it is for, and fully rotten from
// 3 AM on night 5, when it only slows them. Torchlight and doors slammed on one (m.ire) bring it on sooner.
function rot(S: NightState, m: Mascot): number {
  // As in dreadF: an unset rot leaves it to the night.
  const set = S.dev?.rot;
  if (set !== undefined && set >= 0) return set;
  const r = late(S) * ROT.night + (S.t / F.HOUR) * ROT.hour + (m.ire || 0) * ROT.ire;
  return r < 0.34 ? 0 : r < 0.67 ? 1 : 2;
}
// How bad the night is by now, 0 to 1: later nights, later hours, burnt-out ceiling and bigger crews all raise it.
// It shortens the calm between waves, lengthens the waves, and draws the mascots toward the guards. The crew term
// grows with the square of the extra guards: crews of two and three already carry each other's loss, and a linear
// term had them losing night 5 far more often than a guard alone while four and six won it twice as often.
const heat = (S: NightState) =>
  S.out ? 1 : Math.min(1, late(S) * 0.07 + (S.t / F.HOUR) * 0.03 + ((100 - S.cap) / CAP_SCALE) * 0.06 + (S.players.length - 1) ** 2 * 0.02);
// How many mascots may be after the guards at the same time.
const pack = (S: NightState) => (S.out ? 4 : 1 + Math.floor(heat(S) * 1.2 + (S.players.length - 1) * 0.45));
// How many may be out of their places at the same time. A guard alone meets two at once, and three from 5 AM on
// night 3, 3 AM on night 4 and 1 AM on night 5. A crew of three meets all four from 2 AM on night 1, four or more
// from the start.
const roster = (S: NightState) => (S.out ? 4 : 2 + Math.floor(heat(S) * 3.3 + (S.players.length - 1) * 0.75));
// The states in which a mascot is coming for a guard.
export const COMING: readonly MascotState[] = ['hunt', 'windup', 'charge'];
// How many are taking a turn against the guards (pack): coming for one, or banging on a booth door.
const onGuards = (S: NightState) => S.m.filter(o => COMING.includes(o.st) || o.st === 'siege').length;
const inDucts = (p: Guard) => !p.flat && roomAt(p.x, p.z) === DUCTS;
// When each mascot first comes out, by MASC index: hours of the run (six to a night), and how many hours sooner
// for each guard past the first. Alone, Squish turns up at 3 AM on night 1. Greg turns up on night 2 for every
// crew: at 4 AM alone, 2:24 for three, midnight for six. When it waited for night 3 or 4, night 2 played like
// night 1 and the night it woke was a cliff. With the power out they are all up, and anyone in its ducts wakes
// Squish early. Woken, it still waits on its mark for a wave to get it moving.
const WAKE: PerMascot<[number, number]> = [
  [0, 2],
  [0, 2],
  [3, 2],
  [10, 0.8],
];
const isActive = (S: NightState, m: Mascot) =>
  !!S.dev?.wake ||
  S.out ||
  (S.night - 1) * 6 + S.t / F.HOUR + (S.players.length - 1) * WAKE[m.i][1] >= WAKE[m.i][0] ||
  (m.i === SQUISH && S.players.some(inDucts));

// Events with nothing to say take no x, and the rest must give theirs. The entry always has the key x, as it always
// has, even when it is undefined.
export function emit<K extends EventType>(S: LobbyState, type: K, ...[x]: EventData[K] extends undefined ? [] : [x: EventData[K]]): void {
  const e = { id: ++S.evId, type, x } as SimEvent;
  S.evs.push(e);
  if (S.evs.length > 10) S.evs.shift();
  tallyEvent(S, e); // the pay stub's counts (count.ts)
}

/* ---------- the night ---------- */

export interface SimOptions {
  rng: Rng; // every random draw the night makes
  now: number; // milliseconds on the caller's clock, as performance.now() gives: the start of the first step
}

// What only whoever runs the night knows: the guards in the room and the mascots' thinking. The caller makes one with
// newSim() and passes it, with S, to every call below. Nothing else in the package keeps state about a night.
export interface Sim {
  rng: Rng; // the caller may swap it between calls
  players: Record<string, Player>; // guard id -> that guard's record, the same object as their entry in S.players
  // What each mascot is thinking, by MASC index. It is never sent. Browsers get the result (m.st, m.x, m.z, m.yaw).
  brains: Brain[];
  batTimers: number[]; // seconds until a taken battery turns up somewhere else
  crankNoise: number; // seconds until the turning crank is heard again
  nextFault: number; // seconds until the next fault breaks out
  lastStep: number; // the `now` of the last stepFloor or adoptFloor, or of newSim
  encounters?: EncounterMemory; // made by encounters.ts when it first needs it
}

export function newSim(opts: SimOptions): Sim {
  return { rng: opts.rng, players: {}, brains: [], batTimers: [], crankNoise: 0, nextFault: 0, lastStep: opts.now };
}

// The balance harness reads what a mascot is after. Nothing in the game does.
// i: an index into S.m, and there is a brain for each.
export const brainOf = (sim: Sim, i: number): Brain => defined(sim.brains[i], `mascot ${i}'s brain`);

const guards = (sim: Sim) => Object.values(sim.players);
export const standing = (S: NightState) => S.players.filter(p => !p.flat);
// The guards a mascot could see, light, hear or walk into: standing and not in a locker.
export const outside = (S: NightState) => S.players.filter(p => !p.flat && !hidden(p));

// A mascot with nothing in mind, and a few seconds before it first stirs.
const newBrain = (sim: Sim): Brain => ({
  path: [],
  repath: 0,
  dest: null,
  tgt: null,
  last: null,
  lost: 0,
  timer: rnd(sim, 0, 8),
  bangs: 0,
  cool: 0,
  dir: null,
  stuck: 0,
  key: null,
  home: false,
  spent: false,
  woke: false,
  notice: 0,
  stared: 0,
  reach: null,
  saw: null,
  knows: -1,
  heard: -1,
  sniff: 0,
  checks: [],
  since: 0,
  was: null,
  noShort: 0,
  park: null,
  away: null,
  shun: null,
  barred: 0,
  noCatch: 0,
  near: Infinity,
  nearAt: 0,
  song: null,
  wise: 0,
  puff: 1,
  ran: false,
  winded: false,
  lurk: -1,
  lurkAt: 0,
  itch: 0,
});

// Sets every Guard field at once (isPlaced relies on that).
function placeGuard(p: Player, i: number): asserts p is Guard {
  Object.assign(p, spawnPoint(i), {
    pitch: 0,
    on: false,
    ph: false,
    bat: 1,
    flat: false,
    flatBy: -1,
    sp: false,
    act: '',
    safe: 0,
    callAt: 0,
    hid: -1,
    shaky: 0,
    inAt: 0,
    fixAt: 0,
    toy: true,
  });
}

// A room's state before its first night. evs is the event list (emit); deaths counts the whole run.
export function newState(code: string): State {
  return { phase: 'lobby', night: 1, t: 0, power: 100, doors: OPEN(), m: [], players: [], killer: -1, evs: [], evId: 0, deaths: 0, code };
}

// Start night n: the guards in sim.players on their spawn points, the mascots on their marks.
export function startFloorNight(sim: Sim, state: State, n: number): asserts state is NightState {
  const S = state as NightState;
  Object.assign(S, {
    phase: 'play',
    night: n,
    t: 0,
    power: 100,
    cap: 100,
    out: false,
    restart: 0,
    stir: false,
    doors: OPEN(),
    killer: -1,
    crank: false,
    round: -1,
    burn: -1,
    ...ENCOUNTER_STATE,
  });
  S.m = MASCOTS.map(i => ({ i, x: REST[i].x, z: REST[i].z, yaw: REST[i].yaw, st: 'rest', rot: 0, lit: false, ire: 0 }));
  // Nothing moves for the first half minute of night 1, and a quarter minute after that.
  // S.waveAt is when the mascots next stir or settle, on S.t, kept in S so a night picked up from S alone has it.
  const quiet = n === 1 ? 34 : Math.max(12, 26 - n * 3);
  S.waveAt = quiet + rnd(sim, 0, 6);
  sim.brains = MASC.map(() => newBrain(sim));
  // One entry per breaker box: null, or the fault in it. Any guard can fix any fault. (Faults given to one guard each
  // were tried in the balance harness: alone it made no difference, and crews of two to six won a third to half as
  // often, crossing the building past each other instead of each taking the nearest.)
  S.faults = BOXES.map(() => null);
  sim.nextFault = FAULT.first + (n === 1 ? 6 : 0) + rnd(sim, 0, 6);
  const all = guards(sim);
  spreadPages(sim.rng, S, n, all);
  S.players = all.map((p, i) => {
    placeGuard(p, i);
    return p;
  });
  openNight(S);
  budgetNight(S);
  // Fisher-Yates.
  const spots = BATTERY_SPOTS.map((_, i) => i);
  for (let i = spots.length - 1; i > 0; i--) {
    const j = (sim.rng() * (i + 1)) | 0;
    [spots[i], spots[j]] = [defined(spots[j], `spot ${j}`), defined(spots[i], `spot ${i}`)];
  }
  S.batN = Math.min(spots.length, 3 + all.length); // the night's batteries, lying about or due back
  S.bats = spots.slice(0, S.batN);
  S.toys = [];
  delete S.cans;
  S.toyId = 0;
  S.toyBox = TOY.box;
  sim.batTimers = [];
  sim.crankNoise = 0;
  delete sim.encounters;
}

// A night picked up from S alone has none of the mascots' thinking, so make it up from S. That happens when a room's
// object restarts (after a deploy, say) and has only the S it saved, and when a page loses its room mid-night and
// carries on solo. Each mascot keeps its place and state, except the ones that need what was lost (a charge's
// heading, a besieged door): those look round where they stand. One on a hunt goes after the nearest guard.
// What is lost errs toward the crew: Greg waits out a full gap before it charges, every one of them waits out
// CATCH_GAP as if it had just caught a guard, and one standing where it stands stays put as long as one a door
// turned away would. now: as for stepFloor.
export function adoptFloor(sim: Sim, state: State, now: number): void {
  const S = state as NightState,
    up = standing(S),
    h = heat(S);
  sim.lastStep = now;
  // A night saved by a build that gave no start at a breaker box has guards without fixAt. Their hands go in now,
  // as far as it knows: after any shaking that has stopped (a start is fixAt >= shaky), and not after any that has not.
  for (const p of S.players) p.fixAt ??= S.t;
  // A night saved before the log has none of it.
  S.papers ||= [];
  S.pinned ||= [];
  S.burn ??= -1; // and one saved before the fire has none of that
  // A night saved before the pay stub has the old tally, so its counts start now.
  if (!S.tally?.crew) openNight(S);
  adoptEncounters(S);
  sim.brains = S.m.map(m => {
    const b: Brain = { ...newBrain(sim), last: { x: m.x, z: m.z }, cool: m.i === GREG ? CHARGE_GAP : 0, noCatch: S.t + CATCH_GAP, woke: m.st !== 'rest' };
    if (m.st === 'rest') b.timer = rnd(sim, ...SPENT) * (1 - 0.5 * h);
    const prey = up.reduce<Guard | null>((a, p) => (!a || dist(m, p) < dist(m, a) ? p : a), null);
    if (m.st === 'hunt' && prey) Object.assign(b, { tgt: prey.id, last: { x: prey.x, z: prey.z }, saw: { x: prey.x, z: prey.z } });
    else if (['hunt', 'windup', 'charge', 'siege'].includes(m.st)) {
      m.st = 'search';
      b.timer = rnd(sim, 3, 6);
    } else if (m.st === 'stun') b.timer = rnd(sim, 1, 3);
    // Biggs in a locker stays there for a while yet, unless the save has no locker for him or a guard is in it.
    else if (m.st === 'lurk' && (m.hid === undefined || !HIDES[m.hid] || S.players.some(p => p.hid === m.hid))) {
      m.st = 'roam';
      delete m.hid;
    }
    // A night saved by a build whose mascots sat on the guard they caught ('feast'): it wanders off, as one does now.
    else if (!STATES.includes(m.st)) m.st = 'roam';
    return b;
  });
  // Batteries taken are back in 30 to 50 s. How long ago these went is lost, so they come back any time in that.
  sim.batTimers = Array.from({ length: S.batN - S.bats.length }, () => rnd(sim, 5, 50)).sort((a, b) => a - b);
  // When the next fault was due is lost too, so it comes any time in a usual gap.
  sim.nextFault = faultGap(S) * rnd(sim, 0.2, 1);
  sim.crankNoise = 0;
}

// Back to night 1 with the run's counts and stubs cleared.
// What a run carries from night to night, as a new run starts it. A channel's save keeps the same (packages/game/worker).
// A run with no S.thick has every guard at normal (thick.ts), and one with no S.month no employee of the month (month.ts).
export type RunSave = Pick<NightState, 'run' | 'deaths' | 'papers' | 'pinned' | 'paged' | 'thick' | 'month'>;
export const newRun = (): RunSave => ({ run: [], deaths: 0, papers: [], pinned: [] });
export function restartFloor(sim: Sim, S: State): void {
  delete S.thick;
  delete S.month;
  delete S.paged;
  Object.assign(S, newRun());
  startFloorNight(sim, S, 1);
}

// Is a room dark: lights out with the power, or a fault in it left long enough.
export const darkRoom = (S: NightState, room: number): boolean =>
  S.out ||
  BOXES.some((box, i) => {
    const f = S.faults[i];
    return f && box.room === room && S.t - f.at > FAULT.dark;
  });
// Seconds left before a fault starts burning ceiling.
export const faultLeft = (S: NightState, f: { at: number }): number => FAULT.scar - (S.t - f.at);
const boxAt = (i: number) => defined(BOXES[i], `box ${i}`);
const hideAt = (h: number) => defined(HIDES[h], `locker ${h}`);
const crewRate = (S: NightState) => 1 + FAULT.crew * (Math.max(1, S.players.length) - 1),
  crewShare = (S: NightState) => 1 / Math.max(1, S.players.length),
  // What a crew pays of a lone guard's price for a shut door or a bang on one: all of it alone, two thirds for two,
  // two fifths for four. A torch on the dock is priced the same way in drainPower.
  crewDraw = (S: NightState) => 2 / (Math.max(1, S.players.length) + 1);
const leakOf = (S: NightState, f: { at: number }) => (FAULT.leak[0] + (FAULT.leak[1] - FAULT.leak[0]) * Math.min(1, (S.t - f.at) / FAULT.ripen)) * crewShare(S);

// A fault breaks out in a box nobody is standing at; or, from a bang, in the box by that door.
export function breakOut(sim: Sim, S: NightState, at?: number) {
  let i = at;
  if (i == null || S.faults[i]) {
    const free = BOXES.map((_, j) => j).filter(j => !S.faults[j]);
    if (!isNonEmpty(free)) return;
    const far = free.filter(j => !standing(S).some(p => dist(p, boxAt(j)) < 4));
    i = pick(sim, isNonEmpty(far) ? far : free);
  }
  S.faults[i] = { k: (sim.rng() * F.FIX.length) | 0, at: S.t, burnt: false };
  const box = boxAt(i);
  emit(S, 'fault', { i, x: box.x, z: box.z });
}
// More faults later in the night and on later nights, and one stream for each guard.
const faultGap = (S: NightState) => FAULT.every / (1 + 0.04 * late(S) + (0.03 * S.t) / F.HOUR) / crewRate(S);
function stepFaults(sim: Sim, S: NightState, dt: number) {
  sim.nextFault -= dt;
  if (sim.nextFault <= 0) {
    breakOut(sim, S);
    sim.nextFault = faultGap(S) * rnd(sim, 0.7, 1.3);
  }
  for (const f of S.faults)
    if (f && !f.burnt && faultLeft(S, f) <= 0) {
      f.burnt = true;
      emit(S, 'burn');
    }
}

function drainPower(S: NightState, dt: number) {
  const shut = DOORS.filter(k => S.doors[k]).length;
  const near = (p: Guard, thing: Point) => !p.flat && dist(p, thing) < F.REACH;
  const charging = S.out ? [] : S.players.filter(p => p.act === 'charge' && near(p, CHARGER) && p.bat < 1);
  // One handle: a second guard at the generator adds nothing.
  S.crank = crankFree(S) && S.players.some(p => p.act === 'crank' && near(p, GENERATOR));
  for (const p of charging) p.bat = Math.min(1, p.bat + F.CHARGE * dt);
  // Shorts compound: each open fault past one makes all of them leak and burn FAULT.pile more, so a crew that keeps
  // on top of them pays little and one that lets them pile up (one guard doing the rounds for three who stay in, say)
  // pays a lot. A crew's count is divided by how many times a lone guard's faults it gets (crewRate), so four guards
  // with five open pay what one guard pays with two. (The allowance was one more fault for every two guards past the
  // first, which fell behind the rate: a crew of four spent 19 points of night 1 on this against a lone guard's 2.)
  const open = S.faults.filter(Boolean).length,
    pile = 1 + FAULT.pile * Math.max(0, open / crewRate(S) - 1);
  const leaks = S.faults.reduce((sum, f) => sum + (f ? leakOf(S, f) : 0), 0) * pile;
  // A fault left too long burns out ceiling, power or no power.
  const burning = S.faults.filter(f => f?.burnt).length;
  if (burning) {
    S.cap = Math.max(0, S.cap - FAULT.cap * burning * pile * crewShare(S) * dt);
    S.power = Math.min(S.power, S.cap);
  }
  if (S.dev?.power) {
    S.power = S.cap = 100;
    S.out = false;
  }
  if (S.out) {
    // Dead until the crank has put F.RESTART back in. S.power reads 0 the whole time; S.restart is how far along it is.
    // Open faults leak what the crank puts in, so a building full of them will not come back until they are fixed.
    S.power = 0;
    const net = (S.crank ? CRANK : 0) - leaks * FAULT.outLeak;
    S.restart = Math.max(0, S.restart + (net * dt) / F.RESTART);
    if (S.crank && S.cap >= F.RESTART && S.restart >= 1) {
      S.out = false;
      S.power = F.RESTART;
      emit(S, 'on');
    }
  } else {
    // A bigger crew has more torches to charge from the same supply, so each draws less: two guards' worth at most.
    const doors = DRAIN.door * shut * crewDraw(S);
    const drain = (DRAIN.base + DRAIN.lights + doors + (DRAIN.charge * charging.length * 2) / (S.players.length + 1)) * (1 + WEAR * late(S)) + leaks;
    // A bang on a door can take the last of it between ticks, crank turning or not.
    if (S.power > 0) S.power = Math.max(0, Math.min(S.cap, S.power + ((S.crank ? CRANK : 0) - drain) * dt));
    if (S.power <= 0) {
      S.out = true;
      S.restart = 0;
      const jam = S.doors.jam; // the power does not get Greg out of a doorway
      S.doors = OPEN();
      if (jam !== undefined) S.doors.jam = jam;
      emit(S, 'out');
    }
  }
  for (const p of S.players) {
    const draw = (p.on ? 1 : 0) + (p.ph ? F.PHONE : 0);
    if (draw) {
      p.bat = Math.max(0, p.bat - (draw * dt) / F.BAT_LIFE);
      if (p.bat <= 0) {
        lastLight(S, p);
        p.on = p.ph = false;
      }
    }
  }
}

function respawnBatteries(sim: Sim, S: NightState, dt: number) {
  sim.batTimers = sim.batTimers.map(t => t - dt);
  while (isNonEmpty(sim.batTimers) && sim.batTimers[0] <= 0) {
    sim.batTimers.shift();
    const free = BATTERY_SPOTS.flatMap((spot, i) => (!S.bats.includes(i) && !S.players.some(p => dist(p, spot) < 8) ? [i] : []));
    if (isNonEmpty(free)) S.bats.push(pick(sim, free));
    else sim.batTimers.push(5);
  }
}

// The mascots stir, then settle, then stir again. With the power out they do not settle.
function turnWave(sim: Sim, S: NightState) {
  if (S.out) {
    if (!S.stir) {
      S.stir = true;
      emit(S, 'stir');
    }
    S.waveAt = S.t;
    return;
  }
  if (S.t < S.waveAt) return;
  S.stir = !S.stir;
  const h = heat(S);
  S.waveAt = S.t + (S.stir ? rnd(sim, ...STIR) * (1 + h) : rnd(sim, ...CALM) * (1 - 0.7 * h));
  emit(S, S.stir ? 'stir' : 'calm');
}

/* ---------- mascots ---------- */

// Is this guard's torch on this mascot?
export function beamOn(S: NightState, p: Guard, m: Mascot) {
  if (!p.on || p.bat <= 0 || p.flat || p.ph || p.act === 'fix' || Math.abs(p.pitch) > 0.7) return false;
  const d = dist(p, m);
  if (d > F.BEAM_RANGE) return false;
  // Close up the beam is wider than the thing in it.
  const half = F.BEAM_HALF + Math.atan2(0.6, Math.max(d, 0.5));
  return Math.abs(angDiff(Math.atan2(m.x - p.x, m.z - p.z), p.yaw)) < half && sees(p.x, p.z, m.x, m.z, S.doors);
}
// Is the guard looking its way at all? Madame Flan cares.
const watchedBy = (S: NightState, p: Guard, m: Mascot) =>
  !p.flat && Math.abs(angDiff(Math.atan2(m.x - p.x, m.z - p.z), p.yaw)) < 0.9 && dist(p, m) < 20 && sees(p.x, p.z, m.x, m.z, S.doors);

function canSee(S: NightState, m: Mascot, p: Guard) {
  const d = dist(m, p);
  // A lit torch shows furthest. With the room dark and the torch off, the guard has to be close.
  const range = p.on ? SIGHT.torch : darkRoom(S, roomAt(p.x, p.z)) ? SIGHT.dark : SIGHT.lit;
  if (d > range) return false;
  if (d > SIGHT.near && Math.abs(angDiff(Math.atan2(p.x - m.x, p.z - m.z), m.yaw)) > SIGHT.cone) return false;
  // What it could reach over it can see over: within arm's reach only a wall or a shut door hides a guard.
  return d < F.GRAB ? reaches(m.x, m.z, p.x, p.z, S.doors) : sees(m.x, m.z, p.x, p.z, S.doors);
}

// Is it going to a singing Mini Biggs, or standing over one? b.song is the spot the song gave it to look at, and it
// is lured for as long as that is still the very spot it is looking for: anything else that sends it somewhere gives
// b.last a new one.
const lured = (m: Mascot, b: Brain) => m.st === 'search' && !!b.song && b.last === b.song;
// And does the toy have all its attention, so that it sees and hears nothing else? Not with the power out: a song
// in the dark is only a noise to go and look at.
const charmed = (S: NightState, m: Mascot, b: Brain) => lured(m, b) && !S.out;

// Something made a sound here. Mascots that are out, not on their way home, not already after someone and not taken
// up with a Mini Biggs (charmed) may come and look. shut: the locker whose doors a guard has just shut behind them,
// or -1. One that hears that knows the locker (b.heard), and so does one hunting, though it does not stop to look.
export function noise(sim: Sim, S: NightState, x: number, z: number, radius: number, chance: number, shut = -1) {
  for (const [i, m] of S.m.entries()) {
    const b = brainOf(sim, i);
    const looks = m.st === 'roam' || m.st === 'search';
    if (!(looks || (shut >= 0 && m.st === 'hunt')) || b.home || charmed(S, m, b) || hypot(m.x - x, m.z - z) > radius || sim.rng() > chance) continue;
    if (shut >= 0) b.heard = shut;
    if (!looks) continue;
    m.st = 'search';
    b.last = { x, z };
    b.timer = rnd(sim, 3, 6);
    b.repath = 0;
  }
}

// Where a thrown thing comes down: along `yaw` from (x, z), as far as d, but short of a wall or a shut door. It goes
// over the furniture, not onto it: one that would come down on a table drops back toward the thrower.
export function landing(S: State, x: number, z: number, yaw: number, d: number): Point {
  const sx = Math.sin(yaw),
    sz = Math.cos(yaw),
    step = 0.25;
  let k = 0;
  while (k + step <= d && walkable(x + sx * (k + step), z + sz * (k + step), 0.1, S.doors, true)) k += step;
  while (k > 0 && !walkable(x + sx * k, z + sz * k, 0.1, S.doors)) k -= step;
  return { x: x + sx * k, z: z + sz * k };
}

// A Mini Biggs has started singing here. Every mascot in earshot that is wandering, searching or hunting, and not
// wise to it, may drop that and come: one draw each, in S.m order. With the power out the hunting ones do not, and
// the ones that come keep looking and listening on the way (charmed).
function sing(sim: Sim, S: NightState, x: number, z: number) {
  for (const [i, m] of S.m.entries()) {
    const b = brainOf(sim, i);
    const listens = m.st === 'roam' || m.st === 'search' || (m.st === 'hunt' && !S.out);
    if (!listens || b.home || S.t < b.wise || hypot(m.x - x, m.z - z) > TOY.hear || sim.rng() > TOY.chance) continue;
    m.st = 'search';
    b.song = { x, z };
    // was and since: it has not lost a guard, so it checks no lockers (runMascot).
    Object.assign(b, { last: b.song, timer: TOY.linger, repath: 0, tgt: null, reach: null, checks: [], was: 'search', since: S.t, wise: S.t + TOY.wise });
  }
}

// The point on the line from a to b that is nearest p, and how far p is from the line.
function segNear(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x,
    dz = b.z - a.z,
    len2 = dx * dx + dz * dz,
    k = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / len2)) : 0;
  return { x: a.x + dx * k, z: a.z + dz * k };
}
const segDist = (p: Point, a: Point, b: Point) => dist(p, segNear(p, a, b));

// The thrown Mini Biggses still in the air. One whose flight this tick passes a mascot close enough hits it: the
// toy drops at its feet and the mascot is stunned (TOY). Only the flight past TOY.armed metres from the hand counts.
// One that has come down, there or where it was thrown to, sings, and whatever hears it comes to look. No random
// draws but sing()'s.
function flyToys(sim: Sim, S: NightState, dt: number) {
  for (const s of S.toys) {
    if (s.heard) continue;
    // Where it was at the last tick and where it is now.
    const at = (t: number) => {
      const k = Math.max(0, Math.min(1, (t - s.at) / (s.land - s.at)));
      return { x: s.x0 + (s.x - s.x0) * k, z: s.z0 + (s.z - s.z0) * k };
    };
    const hand = { x: s.x0, z: s.z0 },
      from = at(S.t - dt),
      to = at(S.t),
      flown = dist(hand, to),
      touch = MASCOT_R + TOY.hit;
    // Until it has flown TOY.armed metres it hits nothing. `armed` is the spot on its flight where that is.
    const live = flown >= TOY.armed,
      armed = live ? { x: s.x0 + ((to.x - s.x0) * TOY.armed) / flown, z: s.z0 + ((to.z - s.z0) * TOY.armed) / flown } : hand;
    // The first one in its way: not one switched off on its mark, banging on a door, already stunned or wise to it,
    // and with the power out not one that is after a guard. Nor one the toy was already touching before it got to
    // `armed`: it flies on past that one. Nor one with a wall or a shut door between it and the toy.
    let hit: Mascot | null = null;
    for (const [i, m] of S.m.entries()) {
      const b = brainOf(sim, i);
      if (!live || !b.woke || m.st === 'rest' || m.st === 'stun' || m.st === 'siege' || m.st === 'lurk' || S.t < b.wise) continue;
      if (S.out && (m.st === 'hunt' || m.st === 'windup' || m.st === 'charge')) continue;
      const at = segNear(m, from, to);
      if (dist(m, at) > touch || segDist(m, hand, armed) <= touch || !reaches(at.x, at.z, m.x, m.z, S.doors)) continue;
      if (!hit || dist(m, from) < dist(hit, from)) hit = m;
    }
    if (hit) {
      const b = brainOf(sim, hit.i);
      // A charge or a wind-up it knocks Greg out of is spent, as one that ends in a wall is.
      if (hit.st === 'windup' || hit.st === 'charge') {
        b.cool = CHARGE_GAP;
        countBullseye(S, s.by);
      }
      hit.st = 'stun';
      Object.assign(b, { timer: TOY.stun, wise: S.t + TOY.wise, tgt: null, reach: null, path: [] });
      Object.assign(s, { x: hit.x, z: hit.z, land: S.t });
      emit(S, 'bonk', { i: hit.i, by: s.by, x: hit.x, z: hit.z });
    }
    if (S.t >= s.land) {
      s.heard = true;
      emit(S, 'toy', { by: s.by, x: s.x, z: s.z });
      sing(sim, S, s.x, s.z);
    }
  }
}

// Has it given this guard up for now (STUCK)?
const shuns = (S: NightState, b: Brain, p: Guard) => !!b.shun && b.shun.id === p.id && S.t < b.shun.until;

// Where to walk next. body: the guard it has just flattened, if this is the walk away from them. That walk ends in
// another room and at least AWAY from them. (In the dark it goes to a guard still standing, as ever.)
function pickDest(sim: Sim, S: NightState, m: Mascot, b: Brain, body?: Point): Point {
  const clearOf = (at: Point) => !body || dist(at, body) >= AWAY;
  const up = outside(S);
  let room: number | undefined;
  // In the dark they do not wander. They come to where you are, and a locker does not hide that: they stand at its
  // doors until they open them (openLockers). Sitting out the night in one ends in the dark.
  const all = standing(S).filter(p => !shuns(S, b, p));
  if (S.out && isNonEmpty(all)) {
    const p = pick(sim, all);
    return hidden(p) ? { ...hideAt(p.hid).at } : { x: p.x, z: p.z };
  }
  if (isNonEmpty(up)) {
    // Squish goes for whoever is sitting in the booth, by the vent if it is open: more often as the night gets
    // worse, and not for a while after a shut door turned it away.
    if (m.i === SQUISH && S.t >= b.barred && up.some(p => roomAt(p.x, p.z) === BOOTH) && sim.rng() < 0.25 + 0.35 * heat(S)) room = BOOTH;
    else if (S.crank && sim.rng() < 0.5) room = GENERATOR.room;
    else if (sim.rng() < 0.25 + 0.5 * heat(S)) {
      const p = pick(sim, up);
      room = roomAt(p.x, p.z);
      // Nor does anything else wander back to a booth whose door has just turned it away.
      if (room === BOOTH && S.t < b.barred) room = undefined;
    }
  }
  // Walking away from a body, a room is no good if the body is in it or its middle is within AWAY of the body.
  const far = (i: number) => !body || (i !== roomAt(body.x, body.z) && clearOf(roomCentre(i)));
  if (room == null || room < 0 || (room === DUCTS && m.i !== SQUISH) || !far(room)) {
    const rooms = ROOMS3.map((_, i) => i).filter(i => i !== BOOTH && (i !== DUCTS || m.i === SQUISH) && i !== roomAt(m.x, m.z) && far(i));
    assert(isNonEmpty(rooms), 'there is a room to wander to'); // eight outside the booth; it stands in one at most, and no body is near them all
    room = pick(sim, rooms);
  }
  const [x0, z0, x1, z1] = pick(sim, defined(ROOMS3[room], `room ${room}`).rects);
  for (let tries = 0; tries < 8; tries++) {
    const x = rnd(sim, x0 + 1, x1 - 1),
      z = rnd(sim, z0 + 1, z1 - 1);
    if (walkable(x, z, MASCOT_R + 0.2) && clearOf({ x, z })) return { x, z };
  }
  return roomCentre(room);
}

const turn = (m: Mascot, to: number, rate: number) => {
  m.yaw += Math.max(-rate, Math.min(rate, angDiff(to, m.yaw)));
};

// Walk toward a goal by the open route. Returns 'there', 'blocked' (a shut door
// is in the way), 'nowhere' (there is no way to it at all), 'jammed' (wedged on
// furniture short of it) or 'going'.
type Going = 'there' | 'blocked' | 'nowhere' | 'jammed' | 'going';
function goTo(S: NightState, m: Mascot, b: Brain, goal: Point, speed: number, dt: number, eager: boolean): Going {
  b.repath -= dt;
  // Close enough. (Asking for a route from here can lead away and back, when the goal is no place for a mascot.)
  if (dist(m, goal) < 0.6) {
    b.path = [];
    return 'there';
  }
  if (b.repath <= 0 || !b.path.length) {
    // The ducts are Squish's. The others find their way through them only with the power out, when they come to
    // wherever the guards are, and to get back out if they have followed one in.
    const ducts = m.i === SQUISH || S.out || roomAt(m.x, m.z) === DUCTS;
    // A goal that is no place for a mascot (a guard tucked in behind the furniture, or in the ducts): it makes for
    // the nearest place to it that is, and whatever is still between them it reaches over (see tucked).
    const fits = walkable(goal.x, goal.z, MASCOT_R, S.doors) && (ducts || roomAt(goal.x, goal.z) !== DUCTS);
    const to = fits ? goal : (standNear(goal.x, goal.z, MASCOT_R, S.doors, ducts) ?? goal);
    // One after a guard in the booth makes for the door between them. Shut, it bangs on it (siege): it does not go
    // round to another door that may be open, which made shutting one on it do nothing but send it the long way.
    const direct = eager && roomAt(goal.x, goal.z) === BOOTH && roomAt(m.x, m.z) !== BOOTH;
    const r = route(m.x, m.z, to.x, to.z, { doors: S.doors, ducts, direct });
    // It asks again while it walks, and from a step past a waypoint the answer can begin by sending it back there:
    // clear() looks every 0.35 m, so a line that brushes the corner of a prop is clear from one end and not from a
    // step along it. If the new way goes through the point it was already making for, it carries on to that.
    const [was] = b.path,
      on = was ? r.path.findIndex(q => dist(q, was) < 0.01) : -1;
    if (on > 0) r.path.splice(0, on);
    b.path = r.path;
    b.key = r.blocked || null;
    b.repath = eager ? 0.35 : 1.5;
    if (!r.path.length && !r.blocked) return 'nowhere';
    // The last few metres to a guard it can walk right up to: straight at them, not back to the nearest waypoint
    // every time it asks again. Not straight after that line jammed it: a gap a guard fits through and it does not
    // would hold it there for good.
    if (eager && fits && r.path.length > 1 && !r.blocked && dist(m, goal) < 4 && b.noShort <= S.t && clear(m.x, m.z, goal.x, goal.z, PLAYER_R, S.doors))
      b.path = [goal];
  }
  // Near enough a waypoint counts as there, but only if the way on is clear from here: a prop can stand close
  // beside the line between two waypoints. Standing on the waypoint counts whatever is ahead. The end of the way
  // it walks right up to: that is as near its goal as it gets. (Short of a shut door, near enough will do.)
  const passed = () => {
    const [here, after] = b.path;
    if (!here || dist(m, here) >= 0.6) return false;
    return dist(m, here) < 0.1 || (after ? clear(m.x, m.z, after.x, after.z, MASCOT_R, S.doors) : !!b.key);
  };
  while (passed()) b.path.shift();
  const next = b.path[0];
  if (!next) return b.key ? 'blocked' : 'there';
  const dx = next.x - m.x,
    dz = next.z - m.z,
    d = hypot(dx, dz),
    stepLen = Math.min(d, speed * dt);
  turn(m, Math.atan2(dx, dz), 7 * dt);
  // Getting nowhere is sliding along something without getting nearer, as well as not moving at all.
  if (stepLen > 0 && (slide(m, (dx / d) * stepLen, (dz / d) * stepLen, MASCOT_R, S.doors) < 0.3 || d - dist(m, next) < stepLen * 0.3)) {
    b.stuck += dt;
    // Wedged on a prop: this is as near as it gets to a goal it cannot stand on.
    if (b.stuck > 0.8) {
      b.stuck = 0;
      b.repath = 0;
      if (b.path.length === 1) b.noShort = S.t + 3;
      b.path = [];
      return 'jammed';
    }
  } else b.stuck = 0;
  return 'going';
}

function flatten(sim: Sim, S: NightState, p: Guard, m: Mascot, b: Brain) {
  if (S.dev?.god) return;
  spendCharge(m, b);
  Object.assign(p, { flat: true, on: false, ph: false, flatBy: m.i, act: '', hid: -1 });
  dropPage(S, p);
  emit(S, 'flat', { id: p.id, by: m.i, x: p.x, z: p.z });
  knockFrame(S, p.id); // employee of the month's picture, if it is theirs
  p.bat *= FLAT_BAT;
  // It does not sit on what it caught or wait there for whoever comes to peel them up. It goes back to wandering,
  // somewhere else first, and it still comes for any guard it sees on the way.
  m.st = 'roam';
  Object.assign(b, { tgt: null, path: [], repath: 0, timer: 0, home: false, reach: null, noCatch: S.t + CATCH_GAP });
  if (!standing(S).length) {
    b.dest = null;
    return endNight(S, m.i);
  }
  b.away = { x: p.x, z: p.z };
  b.dest = pickDest(sim, S, m, b, b.away);
}
function endNight(S: NightState, by: MascotIndex | -1) {
  if (S.burn >= 0) return endRun(S, 'fire');
  S.phase = 'dead';
  S.killer = by;
  S.deaths++;
  emit(S, 'scare');
  closeNight(S, F.HOUR);
}

// Touching is being within F.CATCH with no wall between: a table between does not save anyone. One that has just
// caught a guard touches nobody for CATCH_GAP.
function catchGuards(sim: Sim, S: NightState, m: Mascot, b: Brain) {
  if (S.t < b.noCatch) return false;
  for (const p of outside(S))
    if (S.t >= p.safe && dist(m, p) < F.CATCH && reaches(m.x, m.z, p.x, p.z, S.doors)) {
      catchOne(sim, S, p, m, b);
      return true;
    }
  return false;
}
// It has its hands on this guard. One busy in a breaker box or at the camera desk, whose hands are not still shaking
// from the last time, gets a start. Anyone else is flattened. Every catch of a guard on the floor comes through here.
function catchOne(sim: Sim, S: NightState, p: Guard, m: Mascot, b: Brain) {
  if (busy(S, p) && p.fixAt >= p.shaky) startle(S, p, m, b);
  else flatten(sim, S, p, m, b);
}
// Hands in a breaker box, with an open fault in reach to have them in, or sitting at the camera desk, with it in reach.
// The client says which.
const busy = (S: NightState, p: Guard) => (p.act === 'fix' && BOXES.some((box, i) => S.faults[i] && dist(p, box) < F.REACH)) || atDesk(p);
export const atDesk = (p: Guard) => p.act === 'cams' && dist(p, DESK) < F.REACH;
// A split second's start on the mascot that has just reached them, as openLockers gives a guard it pulls out.
function headStart(S: NightState, p: Guard, m: Mascot, b: Brain) {
  p.safe = Math.max(p.safe, S.t + ESCAPE.head);
  p.shaky = S.t + ESCAPE.shaky;
  Object.assign(b, {
    tgt: p.id,
    last: { x: p.x, z: p.z },
    saw: { x: p.x, z: p.z },
    lost: 0,
    near: Infinity,
    notice: ESCAPE.head,
    home: false,
    repath: 0,
    path: [],
  });
  m.st = 'hunt';
}
// A charge that ends at a guard is spent, like one that runs out or hits a wall: Greg waits before the next.
// startle() and flatten() call it once the catch has landed. Under the dev god mode none does, and Greg charges on
// with its heading.
function spendCharge(m: Mascot, b: Brain) {
  if (m.st !== 'windup' && m.st !== 'charge') return;
  b.cool = Math.max(b.cool, CHARGE_GAP);
  b.dir = null;
}
// It reached a guard who was busy in a breaker box or at the camera desk. They let go, and it is after them.
function startle(S: NightState, p: Guard, m: Mascot, b: Brain) {
  spendCharge(m, b);
  p.act = '';
  emit(S, 'startle', { i: m.i, id: p.id, x: p.x, z: p.z });
  headStart(S, p, m, b);
}

// It has seen this guard. The first time, it stops and stares before it comes.
function spot(S: NightState, m: Mascot, b: Brain, p: Guard) {
  if (m.st !== 'hunt') {
    emit(S, 'spot', { i: m.i, id: p.id, x: m.x, z: m.z });
    b.notice = NOTICE;
    b.repath = 0;
    b.home = false;
  }
  m.st = 'hunt';
  b.tgt = p.id;
  b.last = { x: p.x, z: p.z };
  b.saw = { x: p.x, z: p.z };
  b.lost = 0;
  b.near = Infinity;
}

// The locker a searching mascot means to look in next, and its index in HIDES. Nothing when it has no check left or
// the next one is not a locker.
function nextCheck(m: Mascot, b: Brain) {
  const [i] = b.checks;
  if (m.st !== 'search' || i === undefined) return undefined;
  const hide = HIDES[i];
  return hide && { i, hide };
}

// It stands outside an occupied locker: one that knows who is in there opens it at once, one that heard them get in
// (or any, in the dark) after SNIFF.time, and any other after SNIFF.cold.
function openLockers(sim: Sim, S: NightState, m: Mascot, b: Brain, dt: number) {
  if (S.t < b.noCatch) return false; // it has just caught a guard: it opens nothing yet
  const p = standing(S).find(
    q => hidden(q) && S.t >= q.safe && dist(m, hideAt(q.hid).at) < SNIFF.near && reaches(m.x, m.z, hideAt(q.hid).at.x, hideAt(q.hid).at.z, S.doors)
  );
  if (!p) {
    b.sniff = Math.max(0, b.sniff - dt);
    return false;
  }
  const h = hideAt(p.hid);
  turn(m, Math.atan2(h.x - m.x, h.z - m.z), 4 * dt);
  if (b.knows !== p.hid) {
    b.sniff += dt;
    if (b.sniff < (S.out || b.heard === p.hid ? SNIFF.time : SNIFF.cold)) return false;
  }
  emit(S, 'found', { i: m.i, id: p.id, h: p.hid, x: h.x, z: h.z });
  b.knows = b.heard = -1;
  b.sniff = 0;
  // They banged their way in, shaking: no start on it this time.
  if (p.inAt < p.shaky) {
    flatten(sim, S, p, m, b);
    return true;
  }
  // Out on the floor in front of the doors, with a split second's start on it.
  p.hid = -1;
  headStart(S, p, m, b);
  return true;
}

// The lockers a mascot looks in after losing a guard near here (CHECK): the one it heard shut first, wherever that is.
function lockersNear(sim: Sim, at: Point | null, heard: number) {
  const first = heard >= 0 ? [heard] : [];
  if (!at) return first;
  const near = HIDES.map((h, i) => ({ i, d: dist(h.at, at) }))
    .filter(c => c.d < CHECK.near && sim.rng() < CHECK.chance && c.i !== heard)
    .sort((a, b) => a.d - b.d)
    .slice(0, CHECK.most)
    .map(c => c.i);
  return [...first, ...near];
}

// Can Biggs get into a locker now (LURK)? Not with the power out, on his way home, or taken up with a Mini Biggs.
const mayLurk = (S: NightState, m: Mascot, b: Brain) => m.i === BIGGS && !S.out && !b.home && b.woke && S.t >= b.lurkAt && !charmed(S, m, b);
// The free locker nearest him within LURK.near, with no wall between, and no guard standing near enough its doors to
// see him get in. -1 if there is none.
function lurkSpot(S: NightState, m: Mascot): number {
  let best = -1,
    bd = LURK.near;
  for (const [i, h] of HIDES.entries()) {
    const d = dist(m, h.at);
    if (d >= bd || S.players.some(p => p.hid === i) || outside(S).some(p => dist(p, h.at) < 2 * LURK.reach)) continue;
    if (!reaches(m.x, m.z, h.at.x, h.at.z, S.doors)) continue;
    best = i;
    bd = d;
  }
  return best;
}
// At a place he stopped: he may make for a locker nearby instead of wherever was next. Draws only when he may and
// there is one.
function thinkLurk(sim: Sim, S: NightState, m: Mascot, b: Brain) {
  if (!mayLurk(S, m, b)) return;
  const h = lurkSpot(S, m);
  if (h < 0 || sim.rng() >= LURK.chance) return;
  Object.assign(b, { lurk: h, dest: { ...hideAt(h).at }, path: [], repath: 0 });
}
function enterLocker(sim: Sim, S: NightState, m: Mascot, b: Brain, i: number) {
  const h = hideAt(i);
  // He stays where he walked up to: `at` is room for a guard, and a mascot standing on it may have no way out.
  Object.assign(m, { st: 'lurk', hid: i, yaw: h.face });
  Object.assign(b, { lurk: -1, itch: 0, timer: rnd(sim, ...LURK.time), path: [], dest: null, tgt: null, reach: null });
  emit(S, 'lurk', { i: m.i, h: i, in: true, x: h.x, z: h.z });
}
// Out of the locker he was lurking in, onto the floor in front of its doors, wandering until something says otherwise.
function leaveLocker(S: NightState, m: Mascot, b: Brain) {
  const i = defined(m.hid, "Biggs's locker"),
    h = hideAt(i);
  m.st = 'roam';
  delete m.hid;
  Object.assign(b, { lurk: -1, lurkAt: S.t + LURK.gap, itch: 0, dest: null, path: [], repath: 0, home: false });
  emit(S, 'lurk', { i: m.i, h: i, in: false, x: h.x, z: h.z });
}
// Biggs in a locker. A guard near its doors with the torch on or running he has at once. One creeping past he
// notices after LURK.delay, and comes out after them. Otherwise he waits out LURK.time, or the lights.
function lurk(sim: Sim, S: NightState, m: Mascot, b: Brain, dt: number) {
  const h = hideAt(defined(m.hid, "Biggs's locker"));
  const near = outside(S).filter(p => S.t >= p.safe && dist(p, h.at) < LURK.reach && reaches(h.at.x, h.at.z, p.x, p.z, S.doors));
  const loud = near.find(p => p.on || p.sp);
  if (loud && S.t >= b.noCatch) {
    leaveLocker(S, m, b);
    catchOne(sim, S, loud, m, b);
    return;
  }
  b.itch = near.length ? b.itch + dt : Math.max(0, b.itch - dt);
  b.timer -= dt;
  if (!S.out && b.itch < LURK.delay && b.timer > 0) return;
  const felt = b.itch >= LURK.delay ? near.reduce<Guard | null>((a, p) => (!a || dist(p, h.at) < dist(a, h.at) ? p : a), null) : null;
  leaveLocker(S, m, b);
  if (!felt) return;
  // The pack is full: he goes to look where they were, as for a noise.
  if (onGuards(S) < pack(S)) return spot(S, m, b, felt);
  m.st = 'search';
  Object.assign(b, { last: { x: felt.x, z: felt.z }, timer: rnd(sim, 3, 6) });
}

// A guard stepped into a locker. Whatever could see them do it knows where they are, and nothing else does.
function seenHiding(sim: Sim, S: NightState, p: Guard) {
  for (const [i, m] of S.m.entries()) {
    const b = brainOf(sim, i);
    if (m.st === 'rest' || m.st === 'lurk' || (b.spent && !S.out) || !b.woke || charmed(S, m, b)) continue;
    if (!canSee(S, m, p)) continue;
    b.knows = p.hid;
    if (m.st === 'roam' || m.st === 'search') {
      m.st = 'search';
      b.last = { ...hideAt(p.hid).at };
      b.timer = rnd(sim, 3, 6);
      b.repath = 0;
      b.since = S.t;
      b.was = 'search';
    }
  }
}

function runMascot(sim: Sim, S: NightState, m: Mascot, b: Brain, dt: number) {
  // Once one is up it is up for the night, even if what woke it (the power going out) is put right.
  b.woke ||= isActive(S, m);
  if (!b.woke) return;
  m.rot = rot(S, m);
  const up = outside(S);
  // The guard it knew was in a locker has come out (or been pulled out).
  if (b.knows >= 0 && !S.players.some(p => p.hid === b.knows)) b.knows = -1;
  if (b.heard >= 0 && !S.players.some(p => p.hid === b.heard)) b.heard = -1;
  // One standing where it stands is switched off: a torch does nothing to it.
  const lighter = m.st === 'rest' || m.st === 'lurk' ? null : up.find(p => beamOn(S, p, m));
  m.lit = !!lighter;
  if (lighter) m.ire += dt / GLARE_PER_IRE;
  b.cool -= dt;
  // Its breath: spent if it ran on the last step, coming back if it did not.
  b.puff = Math.max(0, Math.min(1, b.puff + (b.ran ? -dt / TIRE.run : dt / TIRE.rest)));
  b.ran = false;
  if (b.puff <= 0) b.winded = true;
  else if (b.puff >= TIRE.back) b.winded = false;
  if (m.st !== b.was) {
    // It has just lost the guard it was after: which lockers it will look in.
    b.checks = m.st === 'search' && b.was === 'hunt' ? lockersNear(sim, b.last, b.heard) : m.st === 'search' ? b.checks : [];
    if (m.st !== 'roam') b.lurk = -1; // anything but wandering ends Biggs's walk to a locker
    b.was = m.st;
    b.since = S.t;
    // Getting nowhere (STUCK) is timed from here: what it stood through banging on a door or winding up is not held
    // against the hunt that follows.
    b.park = null;
    // Anything but wandering ends its walk away from the guard it caught.
    if (m.st !== 'roam') b.away = null;
  }
  // Squish hears a guard crawling in its ducts within DUCT_EAR, through the walls, once it is up and about.
  const ductGuest = m.i === SQUISH && m.st !== 'rest' ? up.find(p => inDucts(p) && dist(m, p) < DUCT_EAR && S.t >= p.safe && !shuns(S, b, p)) : undefined;

  // Standing where it stands. A wave gets it moving.
  if (m.st === 'rest') {
    b.timer -= dt;
    if (b.timer <= 0 && S.stir && S.m.filter(o => o.st !== 'rest').length < roster(S)) {
      m.st = 'roam';
      b.dest = null;
      b.home = false;
    }
    return;
  }
  if (m.st === 'lurk') {
    lurk(sim, S, m, b, dt);
    return;
  }
  // Knocked silly: it runs on a timer and ignores everything else.
  if (m.st === 'stun') {
    b.timer -= dt;
    if (b.timer > 0) return;
    popFree(sim, S, m); // Greg wedged in a doorway backs out of it first
    m.st = 'roam';
    b.dest = null;
    b.home = false;
    b.path = [];
    return;
  }
  // Madame Flan torn between two torches (flanturn in encounters.ts): she stands where she is and does nothing else.
  if (flanFrozen(sim, S, m)) return;
  if (m.st === 'windup') {
    // It lines up on its guard, then commits: for the last moment of the wind-up it has stopped turning.
    const tp = S.players.find(p => p.id === b.tgt);
    if (tp && b.timer > WINDUP.commit) turn(m, Math.atan2(tp.x - m.x, tp.z - m.z), 5 * dt);
    b.timer -= dt;
    if (b.timer <= 0) {
      m.st = 'charge';
      b.timer = CHARGE_TIME;
      b.dir = { x: Math.sin(m.yaw), z: Math.cos(m.yaw) };
      onCharge(sim, S, tp);
    }
    return;
  }
  if (m.st === 'charge') {
    // Greg does not steer and does not stop for a torch.
    const dir = defined(b.dir, "Greg's heading");
    const from = { x: m.x, z: m.z };
    let got = slide(m, dir.x * SPEED.charge * dt, dir.z * SPEED.charge * dt, MASCOT_R, S.doors);
    // The vent is too low for it: charging into the ducts is charging into a wall.
    if (roomAt(m.x, m.z) === DUCTS) {
      Object.assign(m, from);
      got = 0;
    }
    if (catchGuards(sim, S, m, b)) return;
    b.timer -= dt;
    if (got < 0.5) {
      m.st = 'stun';
      b.timer = 4;
      b.cool = CHARGE_GAP;
      emit(S, 'crash', { x: m.x, z: m.z });
      onCrash(sim, S, m);
    } else if (b.timer <= 0) {
      m.st = 'hunt';
      b.cool = CHARGE_GAP;
    }
    return;
  }

  // Who can it see? One turned away at a door is on its way home and looks at nobody, though walking into it still
  // counts. Nor does one taken up with a singing Mini Biggs, unless the power is out: in the dark every one of them
  // looks, or a toy would be a second way out of it.
  let seen: Guard | null = null,
    near = 1e9;
  const deaf = charmed(S, m, b),
    looking = (!b.spent || S.out) && !deaf;
  if (looking)
    for (const p of up)
      if (S.t >= p.safe && !shuns(S, b, p) && canSee(S, m, p) && dist(m, p) < near) {
        near = dist(m, p);
        seen = p;
      }
  if (!seen && looking && lighter && S.t >= lighter.safe && !shuns(S, b, lighter)) seen = lighter; // a beam on it gives you away
  if (!seen && looking && ductGuest) seen = ductGuest;
  // Only so many come for the guards at once. The rest stop and stare, and wait their turn. One banging on a booth
  // door takes a turn too: without it, every one a shut door held gave its turn to the next, and a crew in the booth
  // had all four at its doors. Squish waits its turn for one it hears in the ducts like any other.
  let stare = false;
  if (seen && (m.st === 'hunt' || onGuards(S) < pack(S))) {
    near = dist(m, seen);
    spot(S, m, b, seen);
  } else if (seen) {
    b.stared += dt;
    if (b.stared < STARE) {
      turn(m, Math.atan2(seen.x - m.x, seen.z - m.z), 3 * dt);
      stare = true;
    }
    seen = null;
  } else b.stared = Math.max(0, b.stared - dt * 2);

  if (m.st === 'siege') {
    const key = defined(b.key, 'the door it is banging on');
    const door = DOORWAYS.find(d => d.key === key);
    if (door) turn(m, Math.atan2((door.rect[0] + door.rect[2]) / 2 - m.x, (door.rect[1] + door.rect[3]) / 2 - m.z), 5 * dt);
    if (catchGuards(sim, S, m, b)) return;
    if (!S.doors[key]) {
      m.st = b.tgt ? 'hunt' : 'roam';
      b.repath = 0;
      return;
    }
    b.timer -= dt;
    if (b.timer > 0) return;
    emit(S, 'bang', key);
    m.ire += BANG_IRE;
    b.bangs++;
    if (sim.rng() < FAULT.bang) breakOut(sim, S, BANG_BOX[key]);
    if (!S.dev?.power) S.power = Math.max(0, S.power - BANG_COST * crewDraw(S));
    b.timer = rnd(sim, 1.6, 3);
    if (b.bangs >= 3 + (S.night > 2 ? 1 : 0)) {
      m.st = 'roam';
      b.tgt = null;
      b.dest = null;
      b.path = [];
      b.bangs = 0;
      b.timer = 0;
      b.spent = true;
      b.barred = S.t + BARRED;
    }
    return;
  }

  // At the doors of a locker it meant to check: it opens them. Whoever is inside is found (openLockers, below).
  const next = nextCheck(m, b);
  if (next && dist(m, next.hide.at) < SNIFF.near) {
    const { i, hide } = next;
    b.checks.shift();
    if (S.players.some(p => p.hid === i && !p.flat)) b.knows = i;
    else {
      emit(S, 'check', { i: m.i, h: i, x: hide.x, z: hide.z });
      b.timer = Math.max(b.timer, 1.5);
    }
  }
  if (looking && openLockers(sim, S, m, b, dt)) return;

  // A hunt slows when the mascot is out of breath (TIRE), and ends when the guard is caught, shut out behind a door
  // (siege) or lost from sight.
  if (!seen && m.st === 'hunt') {
    const tp = S.players.find(p => p.id === b.tgt);
    b.lost += dt;
    // It saw them get into a locker, or heard them: straight to its doors.
    if (tp && hidden(tp) && (b.knows === tp.hid || b.heard === tp.hid)) {
      b.last = { ...hideAt(tp.hid).at };
      b.lost = 0;
    } else if (tp && hidden(tp)) {
      // They got into one out of its sight. It does not know which: following them round the corner would walk it to
      // the doors, so it goes back to where it last saw them.
      if (b.saw && b.last !== b.saw) Object.assign(b, { last: b.saw, near: Infinity, repath: 0 });
    } else if (tp && !tp.flat && b.lost < keepsFor(m)) {
      b.last = { x: tp.x, z: tp.z }; // it knows which way you went round the corner
      b.near = Infinity;
    }
    // Otherwise it keeps on to the last place it knew they were, and searches there:
    // once it gets there, or once it has gone NEAREST seconds without getting any closer (the spot is somewhere a
    // guard fits and it does not, and it is as near as it gets).
    const d = dist(m, defined(b.last, 'the guard it is after'));
    if (d < b.near - 0.3) Object.assign(b, { near: d, nearAt: S.t });
    if (!tp || tp.flat || S.t - b.nearAt > NEAREST) {
      m.st = 'search';
      b.timer = rnd(sim, 4, 7);
    }
  } else if (!seen) {
    const loud = !b.home && !deaf && up.find(p => p.sp && dist(m, p) < 9);
    if (loud) {
      m.st = 'search';
      b.last = { x: loud.x, z: loud.z };
      b.timer = rnd(sim, 3, 6);
    }
  }

  // They are slow on night 1 and quicker every night after, quicker the more ceiling neglected faults have burnt, and quickest in the dark.
  const angry = (KEEN[0] + KEEN[1] * late(S)) * (1 + 0.04 * Math.min(4, (100 - S.cap) / CAP_SCALE)) * (darkRoom(S, roomAt(m.x, m.z)) ? SPEED.dark : 1);
  let speed: number,
    goal: Point,
    eager = false;
  if (m.st === 'hunt') {
    goal = defined(b.last, 'the guard it is after');
    eager = true;
    if (b.notice > 0) {
      b.notice -= dt;
      turn(m, Math.atan2(goal.x - m.x, goal.z - m.z), 5 * dt);
      speed = 0;
    }
    // Greg: with a clear run at you, it winds up and charges.
    else if (m.i === GREG && seen && b.cool <= 0 && near > 6 && near < 16 && clear(m.x, m.z, seen.x, seen.z, MASCOT_R, S.doors)) {
      m.st = 'windup';
      b.timer = WINDUP.time;
      emit(S, 'roar', { i: m.i, x: m.x, z: m.z });
      return;
    } else {
      speed = SPEED.hunt[m.i] * angry;
      if (m.i === FLAN && !up.some(p => watchedBy(S, p, m))) speed = SPEED.unwatched * angry;
      if (m.i === SQUISH && roomAt(m.x, m.z) === DUCTS) speed *= SPEED.ducts;
      if (b.winded && !S.out) speed *= TIRE.winded;
    }
  } else if (m.st === 'search' && S.t - b.since > SEARCH_MAX) {
    m.st = 'roam';
    b.dest = null;
    return;
  } else if (m.st === 'search') {
    speed = SPEED.search * angry;
    goal = nextCheck(m, b)?.hide.at ?? defined(b.last, 'what it is looking for');
  } else {
    // Between waves they walk back to where they stand. So does one that has been turned away at a door, and
    // it stays there a while. With the power out nothing goes home.
    // One walking away from the guard it caught gets clear of them first: AWAY off and out of their room, or where it
    // was going. In the dark it is not walking away from anyone.
    if (b.away && (S.out || (dist(m, b.away) >= AWAY && roomAt(m.x, m.z) !== roomAt(b.away.x, b.away.z)))) b.away = null;
    // Nor does it go home to stand by them: with a guard it flattened still on the floor within AWAY of its mark,
    // it keeps wandering, clear of them, until they are peeled up. One a door turned away has no mark to stand on
    // either, so it is done with that and looks about again: spent, it would wander blind for as long as they lay there.
    const body = b.away ?? (S.out ? undefined : S.players.find(p => p.flat && p.flatBy === m.i && dist(p, REST[m.i]) < AWAY));
    if (body && !b.away) b.spent = false;
    const settle = (!S.stir || b.spent) && !S.out && !body;
    if (settle !== b.home) {
      b.home = settle;
      b.dest = settle ? REST[m.i] : null;
      b.repath = 0;
      b.lurk = -1;
    }
    if (b.home && dist(m, REST[m.i]) < 1.5) {
      m.st = 'rest';
      b.timer = b.spent ? rnd(sim, ...SPENT) * (1 - 0.5 * heat(S)) : rnd(sim, 0, 8);
      b.spent = false;
      b.path = [];
      return;
    }
    if (!b.dest) {
      b.dest = pickDest(sim, S, m, b, body);
      b.repath = 0;
    }
    speed = SPEED.roam;
    goal = b.dest;
  }
  if (S.out) speed *= SPEED.out;
  if (m.lit) speed *= defined(LIT_SPEED[m.rot], 'a rot stage'); // rot is 0, 1 or 2
  if (stare) speed = 0;
  b.ran = !b.winded && !S.out && m.i !== BIGGS && speed > SPEED.search * angry;
  if (m.lit && lighter) turn(m, Math.atan2(lighter.x - m.x, lighter.z - m.z), 4 * dt); // it turns to face the light

  // Close enough to a singing toy is there: it stands over it and looks about.
  const atToy = lured(m, b) && dist(m, goal) < TOY_STAND && reaches(m.x, m.z, goal.x, goal.z, S.doors);
  const res = atToy ? 'there' : speed > 0 ? goTo(S, m, b, goal, speed, dt, eager) : 'going';
  if (catchGuards(sim, S, m, b)) return;
  // The guard it is hunting, while it knows where they are: in sight, or out of it for less time than it keeps them
  // in mind. Stepping behind a prop does not start a reach over, or lose one that has begun.
  const tp = m.st === 'hunt' ? S.players.find(p => p.id === b.tgt) : undefined;
  const prey = tp && !tp.flat && !hidden(tp) && S.t >= tp.safe && (seen === tp || b.lost < keepsFor(m)) ? tp : null,
    gap = prey ? dist(m, prey) : Infinity;
  // Free to move, within arm's reach of a guard who is staying put, and getting no nearer however it tries: they
  // are tucked in behind the furniture. It reaches in. (A mascot wedged on a prop can rock back and forth a metre
  // looking for a way round, so this goes by the gap between them, not by whether it has moved.)
  const tucked = speed > 0 && prey && gap < F.GRAB && reaches(m.x, m.z, prey.x, prey.z, S.doors) ? prey : null;
  // Rocking back out of arm's reach for a moment does not start it over, while the guard it means stays put.
  const r = b.reach,
    holds = (p: Guard | null) => !!p && !!r && r.id === p.id && dist(p, r) <= 0.5;
  if (tucked && r && holds(tucked) && gap >= r.d - 0.3) {
    if (S.t - r.t > GRAB_TIME && S.t >= b.noCatch) {
      catchOne(sim, S, tucked, m, b);
      return;
    }
  } else if (tucked) b.reach = { id: tucked.id, d: gap, x: tucked.x, z: tucked.z, t: S.t };
  else if (!(holds(prey) && gap < F.GRAB + 1)) b.reach = null;
  // Walking, and going nowhere (STUCK): it gives this guard up.
  if (m.st !== 'hunt' || speed <= 0 || b.reach || !b.park || dist(m, b.park) > STUCK.within) b.park = { x: m.x, z: m.z, t: S.t };
  else if (S.t - b.park.t > STUCK.time) {
    if (b.tgt) b.shun = { id: b.tgt, until: S.t + STUCK.shun };
    m.st = 'roam';
    b.tgt = null;
    b.dest = null;
    b.path = [];
    return;
  }
  if (res === 'blocked') {
    // One that was only wandering bangs on the door only if the pack has a turn for it. Otherwise the shut door
    // turns it away and it wanders somewhere else: wanderers sent to the booth by pickDest used to start banging
    // whatever the pack said, and a crew in the booth found all four at its doors.
    if (m.st !== 'hunt' && onGuards(S) >= pack(S)) {
      b.dest = null;
      b.path = [];
      b.barred = S.t + BARRED;
      return;
    }
    m.st = 'siege';
    b.timer = 1.2;
    b.bangs = 0;
    emit(S, 'arrive', defined(b.key, 'the shut door')); // goTo only says blocked with b.key set
    return;
  }
  if (res === 'nowhere') {
    m.st = 'roam';
    b.tgt = null;
    b.dest = b.home ? REST[m.i] : null;
    return;
  }
  // Wedged short of somewhere it was only looking: look somewhere else.
  if (res === 'jammed' && !seen) {
    if (m.st === 'hunt') {
      m.st = 'search';
      b.timer = rnd(sim, 3, 5);
      b.last = { x: m.x, z: m.z };
    } else if (m.st === 'search' && b.checks.length) b.checks.shift();
    else if (m.st === 'search') {
      m.st = 'roam';
      b.dest = null;
    } else if (!b.home) {
      b.dest = null;
      b.lurk = -1;
    }
    return;
  }
  if (res === 'there') {
    if (m.st === 'roam') {
      b.away = null;
      // Biggs at the doors of the locker he was making for: in, if nobody has taken it meanwhile.
      if (b.lurk >= 0) {
        const free = mayLurk(S, m, b) && dist(m, hideAt(b.lurk).at) < 1.5 && !S.players.some(p => p.hid === b.lurk);
        if (free) return enterLocker(sim, S, m, b, b.lurk);
        b.lurk = -1;
        b.dest = null;
        return;
      }
      b.timer -= dt;
      if (b.timer <= 0) {
        b.dest = null;
        b.timer = rnd(sim, 2, 7);
        thinkLurk(sim, S, m, b);
      }
    } else if (m.st === 'search') {
      m.yaw += dt * 1.5;
      b.timer -= dt;
      if (b.timer <= 0) {
        m.st = 'roam';
        b.dest = null;
        b.timer = rnd(sim, 1, 3);
        thinkLurk(sim, S, m, b);
      }
    } else if (m.st === 'hunt' && !seen) {
      m.st = 'search';
      b.timer = rnd(sim, 3, 5);
    }
  }
}

/* ---------- the tick ---------- */

// One tick, of however long it has been since the last (at most a quarter second). now: milliseconds on the
// caller's clock, as performance.now() gives.
export function stepFloor(sim: Sim, state: State, now: number): void {
  const dt = Math.min(0.25, (now - sim.lastStep) / 1000) * (state.dev?.speed || 1);
  sim.lastStep = now;
  state.players = guards(sim);
  if (state.phase !== 'play') return;
  state.players.forEach((p, i) => {
    if (!isPlaced(p)) placeGuard(p, i);
  }); // joined after the night began
  // A night is on and every guard in it is placed.
  const S = state as NightState;
  // The last guard standing left the room: the ones on the floor are not getting up.
  const [first] = S.players;
  if (first && !standing(S).length) {
    endNight(S, first.flatBy);
    return;
  }
  S.t += dt;
  const hour = Math.floor(S.t / F.HOUR);
  if (hour > S.round) {
    if (S.round >= 0) emit(S, 'hour');
    S.round = hour;
    if (hour < 6) onHour(S, hour);
    else if (S.night >= FINAL_NIGHT) dawn(S);
    else {
      S.phase = 'win';
      emit(S, 'win');
      closeNight(S, F.HOUR);
      onWin(S);
    }
  }
  stepBurn(sim, S);
  if (S.phase !== 'play') return;
  countStep(S, dt, F.HOUR);
  stepFaults(sim, S, dt);
  stepEncounters(sim, S, dt);
  drainPower(S, dt);
  respawnBatteries(sim, S, dt);
  turnWave(sim, S);
  if (S.crank) {
    sim.crankNoise -= dt;
    if (sim.crankNoise <= 0) {
      sim.crankNoise = 2;
      noise(sim, S, GENERATOR.x, GENERATOR.z, 24, 0.35);
    }
  }
  flyToys(sim, S, dt);
  if (S.dev?.freeze) return;
  for (const [i, m] of S.m.entries()) {
    if (S.phase !== 'play') break;
    runMascot(sim, S, m, brainOf(sim, i), dt);
  }
}

// A field off the wire: a finite number, clamped, or the fallback.
const num = (v: unknown, lo: number, hi: number, fallback: number) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, v as number)) : fallback);

// One guard's action, from their own browser or sent over the wire (net.ts). a is someone else's JSON, so every field
// it reads is checked here; the casts below only tell TypeScript what those checks found.
export function actFloor(sim: Sim, state: State, pid: string, a: Action): void {
  const S = state as NightState,
    p = sim.players[pid];
  if (!p) return;
  if (a.t === 'name') {
    p.name = String(a.n || DEFAULT_NAME).slice(0, NAME_MAX);
    return;
  }
  if (S.phase !== 'play' || !isPlaced(p)) return;
  if (a.t === 'p') {
    // The guard's own browser moves them. Whoever runs the night only refuses a position inside a wall or a shut door.
    // In a locker they stay where they stepped in, with the torch off.
    p.yaw = num(a.yaw, -1e3, 1e3, p.yaw);
    p.pitch = num(a.pitch, -1.6, 1.6, p.pitch);
    if (hidden(p)) {
      p.on = p.sp = false;
      p.act = '';
      p.ph = !!a.ph && p.bat > 0;
      return;
    }
    if (!p.flat && Number.isFinite(a.x) && Number.isFinite(a.z) && walkable(a.x, a.z, 0.2, S.doors)) {
      p.x = a.x;
      p.z = a.z;
    }
    p.on = !!a.on && p.bat > 0 && !p.flat;
    p.ph = !!a.ph && p.bat > 0 && !p.flat; // the phone up, reading the map
    p.sp = !!a.sp && !p.flat && !p.ph;
    const act = p.flat ? '' : ['crank', 'charge', 'fix', 'cams'].includes(a.act) ? a.act : ''; // fix: hands in a breaker box; cams: at the desk
    if ((act === 'fix' || act === 'cams') && p.act !== act) p.fixAt = S.t;
    p.act = act;
    return;
  }
  if (a.t === 'call') {
    // A flat guard shouting for help: everyone gets a ping where they lie.
    if (p.flat && S.t >= (p.callAt || 0)) {
      p.callAt = S.t + F.CALL_GAP;
      emit(S, 'call', { id: p.id, x: p.x, z: p.z });
    }
    return;
  }
  if (a.t === 'throw') {
    // Their Mini Biggs, along the way the guard is looking (yaw) and as far as they aimed (d), sung on the torch's
    // battery. Not from a locker, and not on less than it costs.
    if (p.flat || hidden(p) || !p.toy || p.bat < TOY.cost) return;
    const to = landing(S, p.x, p.z, num(a.yaw, -1e3, 1e3, p.yaw), num(a.d, 0, TOY.range, TOY.range));
    p.bat = Math.max(0, p.bat - TOY.cost);
    p.toy = false;
    if (p.bat <= 0) p.on = p.ph = false;
    S.toys.push({ id: ++S.toyId, by: p.id, x0: p.x, z0: p.z, x: to.x, z: to.z, at: S.t, land: S.t + Math.max(0.3, dist(p, to) / TOY.speed), heard: false });
    return;
  }
  if (a.t !== 'use' || p.flat) return;
  // i indexes the table the action names (BOXES, BATTERY_SPOTS or HIDES), so only a whole number will do: a string
  // "0" would index like 0 and end up in p.hid and the event as a string. k is one of DOORS; id is a toy's number or
  // a flat guard's id. An action with any of these wrong does nothing.
  const i = typeof a.i === 'number' && Number.isInteger(a.i) ? a.i : undefined,
    k = DOORS.find(d => d === a.k);
  const near = (thing: Point) => dist(p, thing) < F.REACH;
  switch (a.what) {
    case 'fix': {
      const box = i === undefined ? undefined : BOXES[i];
      if (i === undefined || !box || !S.faults[i] || !near(box)) return;
      S.faults[i] = null;
      emit(S, 'fix', { i, by: p.id, x: box.x, z: box.z });
      noise(sim, S, p.x, p.z, 16, 0.5); // the clunk of the lights coming back
      return;
    }
    case 'door': {
      const door = k && DOORWAYS.find(d => d.key === k);
      if (!k || !door || !lightsF(S) || !near(PANELS[k])) return;
      // A door will not shut on someone standing in it.
      const [x0, z0, x1, z1] = door.rect;
      const inWay = (q: Point, r: number) => q.x > x0 - r && q.x < x1 + r && q.z > z0 - r && q.z < z1 + r;
      if (!S.doors[k] && (S.players.some(q => inWay(q, PLAYER_R)) || S.m.some(m => inWay(m, MASCOT_R)))) {
        emit(S, 'fumble', { k, by: p.id });
        return;
      }
      S.doors[k] = !S.doors[k];
      emit(S, 'door', S.doors[k]);
      return;
    }
    case 'bat': {
      const spot = i === undefined ? undefined : BATTERY_SPOTS[i];
      if (i === undefined || !spot || !S.bats.includes(i) || !near(spot) || p.bat >= 1) return;
      S.bats = S.bats.filter(j => j !== i);
      sim.batTimers.push(rnd(sim, 30, 50));
      p.bat = Math.min(1, p.bat + F.BAT_PICKUP);
      emit(S, 'bat', { by: p.id });
      return;
    }
    case 'toy': {
      // A Mini Biggs on the floor, anyone's, into empty hands. Not one still in the air.
      if (p.toy || hidden(p) || typeof a.id !== 'number') return;
      const t = S.toys.find(t => t.id === a.id);
      if (!t || S.t < t.land || !near(t)) return;
      S.toys = S.toys.filter(o => o !== t);
      p.toy = true;
      countReturned(S, p.id, t.by);
      emit(S, 'grab', { by: p.id, x: t.x, z: t.z });
      return;
    }
    case 'carton': {
      // A fresh one out of the booth's carton, into empty hands, while there are any left.
      if (p.toy || hidden(p) || S.toyBox <= 0 || !near(TOY_BOX)) return;
      S.toyBox--;
      p.toy = true;
      emit(S, 'grab', { by: p.id, x: TOY_BOX.x, z: TOY_BOX.z });
      return;
    }
    case 'hide': {
      const h = i === undefined ? undefined : HIDES[i];
      if (i === undefined || !h) return;
      if (p.hid === i) {
        p.hid = -1;
        emit(S, 'locker', { i, id: p.id, in: false, loud: false, x: h.x, z: h.z });
        noise(sim, S, h.at.x, h.at.z, ...LOCKER_NOISE);
      } else if (!hidden(p) && near(h.at) && !S.players.some(q => q.hid === i)) {
        // Biggs is in there.
        const lurker = S.m.find(q => q.st === 'lurk' && q.hid === i);
        if (lurker) {
          if (S.t < p.safe) return;
          const b = brainOf(sim, lurker.i);
          leaveLocker(S, lurker, b);
          catchOne(sim, S, p, lurker, b);
          return;
        }
        const loud = S.t < p.shaky;
        Object.assign(p, { hid: i, x: h.at.x, z: h.at.z, on: false, sp: false, act: '', inAt: S.t });
        emit(S, 'locker', { i, id: p.id, in: true, loud, x: h.x, z: h.z });
        seenHiding(sim, S, p);
        noise(sim, S, h.at.x, h.at.z, ...(loud ? LOCKER_DIN : LOCKER_NOISE), i);
      }
      return;
    }
    case 'page':
    case 'pin': {
      const done = usePaper(S, p, a.what, a.id, near);
      if (done) emit(S, a.what, done);
      return;
    }
    case 'peel': {
      if (typeof a.id !== 'string') return;
      const other = S.players.find(q => q.id === a.id);
      if (other?.flat && near(other)) {
        Object.assign(other, { flat: false, flatBy: -1, safe: S.t + 4 });
        emit(S, 'peel', { id: other.id, by: p.id, x: other.x, z: other.z });
      }
      return;
    }
  }
}
