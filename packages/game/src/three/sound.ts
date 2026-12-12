// Sound in the building. On the floor you hear things before you see them, so
// everything that makes a noise has a place: a mascot, another guard, a door,
// a breaker box. Each place is an emitter (a panner with a filter in front of it),
// the listener is this guard's head, and walls dull what is behind them.
//
// The sounds themselves are the pieces in ../audio.ts (recordings, tones,
// noise, the room reverb, the one limiter), played into an emitter with
// into(). Nothing here runs until the audio context is running, and events
// that happen before then are dropped, not queued.

import { boilAt, COMING, congaAt, crankFree, lightsF, OVERHEAT } from '@thick-shift/sim';
import { defined, isPlaced } from '@thick-shift/sim/check';
import { DOORS, GREG, perMascot } from '@thick-shift/sim/config';
import { angDiff, BOXES, CHARGER, DESK, DOORWAYS, DUCTS, dist, doorwayOf, EYE, GENERATOR, PANELS, ROOMS3, rectMid, roomAt, sees } from '@thick-shift/sim/map';
import type { DoorKey, Doors, EventData, EventType, Mascot, MascotState, NonEmpty, PerMascot, Point, State } from '@thick-shift/sim/types';
import {
  bang,
  bell,
  boom,
  congaFor,
  type Engine,
  into,
  live,
  muffle,
  noise,
  oneOf,
  pick,
  roomFor,
  sample,
  shriek,
  song,
  tone,
  voices,
  whiteFor,
} from '../audio';
import { game, myPlayer } from '../state';
import type { EventOf, Me } from '../types';
import { CUES } from './actors/scare';

const HEAR = 28; // metres past which a footstep is not worth a voice
const BUSY = 18; // with this many voices sounding, footsteps and other texture are skipped
const POOL = 8; // emitters shared by one-off sounds (a bang, a fixed fault)
const FIZZ: [number, number] = [1.6, 3.2]; // seconds between the crackles of an open fault, so it can be found by ear
const MAX_GUARDS = 5; // other guards whose footsteps are placed
const MUFFLED = 420; // Hz the whole mix is cut to while this guard is flat
const IN_LOCKER = 2600; // and while they stand in a locker, behind its doors
// What walls do to a sound, as [gain, low-pass Hz], by Occlusion: in sight, in the same room
// but round a corner, then one, two, and three or more doorways away.
type Occlusion = 0 | 1 | 2 | 3 | 4;
type Muffling = readonly [gain: number, hz: number];
const OCC: readonly [Muffling, Muffling, Muffling, Muffling, Muffling] = [
  [1, 18000],
  [0.8, 4500],
  [0.55, 1400],
  [0.36, 750],
  [0.24, 450],
];
const LOOK = 0.13; // seconds between line-of-sight checks for one emitter

// By MASC index. Each mascot has to be tellable from the others in the dark.
const STRIDE: PerMascot<number> = [1.5, 0.75, 1.7, 1.2]; // metres per footfall
// Breath: a band of noise that swells and falls. sharp: higher is more of a snort.
const BREATH: PerMascot<{ hz: number; q: number; rate: number; level: number; sharp: number }> = [
  { hz: 260, q: 1.2, rate: 0.28, level: 0.5, sharp: 2 }, // Biggs: slow and deep
  { hz: 900, q: 3, rate: 0.4, level: 0.16, sharp: 2 }, // Flan: a thin wheeze
  { hz: 420, q: 6, rate: 0.7, level: 0.3, sharp: 3 }, // Squish: quick, through something wet
  { hz: 180, q: 1, rate: 0.45, level: 0.6, sharp: 6 }, // Greg: snorts
];
const GROWL_RATE: PerMascot<number> = [0.7, 1.3, 1.1, 0.85]; // how each one's voice is pitched

// One footstep cut from the step recordings, which hold five each.
const STEPS: NonEmpty<readonly [name: string, from: number]> = [
  ['steps1', 0.08],
  ['steps1', 0.99],
  ['steps1', 1.59],
  ['steps1', 2.14],
  ['steps1', 2.75],
  ['steps2', 0.33],
  ['steps2', 0.95],
  ['steps2', 1.6],
  ['steps2', 2.2],
  ['steps2', 2.8],
];
function footfall(rate: number, gain: number, lowpass?: number): void {
  const [name, from] = oneOf(STEPS);
  sample(name, { from, len: 0.26, rate, gain, lowpass }) || tone(70, 0.1, 'sine', gain * 0.5, { to: 40 });
}
// Something soft and wet being pressed on.
const squelch = (level: number, at = 0): void => {
  noise(0.16 + rnd(0, 0.08), level, { band: rnd(1200, 1900), band2: 280, q: 1.6, at });
  tone(rnd(150, 210), 0.09, 'sine', level * 0.5, { to: 70, at });
};

// m: the mascot, for its rot (0 to 2) and state. Each is played into that mascot's emitter.
const MASCOT_STEP: PerMascot<(m: Mascot) => void> = [
  // Biggs: you feel it in the floor before you hear the foot.
  m => {
    boom({ from: 58 - m.rot * 6, to: 30, level: 0.4 + m.rot * 0.07 });
    footfall(0.5 - m.rot * 0.05, 0.55, 600);
  },
  // Flan: a hem dragging, and her pearls. The pearls are how you find her.
  () => {
    noise(0.16, 0.25, { band: 500, band2: 250, q: 0.8 });
    for (let k = 0, n = (2 + Math.random() * 2) | 0; k < n; k++) tone(rnd(3200, 5000), 0.035, 'sine', 0.2, { at: k * 0.045 + rnd(0, 0.02) });
  },
  // Squish: a slap on tile, or sheet metal booming when it is in the ducts.
  m => {
    if (roomAt(m.x, m.z) === DUCTS) {
      sample(pick('sheet1', 'sheet2', 'sheet3'), { rate: rnd(0.6, 0.8), gain: 0.5 }) || noise(0.2, 0.4, { band: 700 });
      tone(rnd(180, 230), 0.5, 'triangle', 0.12, { to: 170 });
    } else {
      noise(0.13, 0.45, { band: 1600, band2: 350, q: 1.5 });
      tone(170, 0.09, 'sine', 0.3, { to: 70 });
    }
  },
  // Greg: hooves. At a charge they come five a second and land like sledgehammers.
  m => {
    const charge = m.st === 'charge';
    sample('knock2', { rate: charge ? 0.45 : 0.55, gain: charge ? 1 : 0.5 }) || tone(120, 0.08, 'square', 0.3, { to: 60 });
    boom(charge ? { from: 70, to: 26, level: 0.85 } : { from: 80, to: 40, level: 0.35 });
    if (charge) sample('thud', { rate: rnd(0.45, 0.55), gain: 0.5, lowpass: 700 });
  },
];
// What each does the moment it sees a guard.
const SPOT: PerMascot<() => void> = [
  () => {
    sample('far_growl1', { rate: 0.6, gain: 0.5 }) || tone(60, 0.8, 'sawtooth', 0.3, { to: 40 });
    boom({ level: 0.35 });
  },
  () => {
    for (let k = 0; k < 9; k++) tone(rnd(3000, 5200), 0.04, 'sine', 0.2, { at: k * 0.035 + rnd(0, 0.015) });
    noise(0.5, 0.3, { band: 1500, band2: 3200, q: 3, attack: 0.35 });
  },
  () => {
    for (const at of [0, 0.22]) {
      tone(150, 0.18, 'sawtooth', 0.3, { to: 85, at });
      noise(0.15, 0.2, { band: 900, band2: 300, q: 2, at });
    }
  },
  () => {
    noise(0.4, 0.4, { band: 320, q: 1, attack: 0.04 });
    sample('far_growl3', { rate: 0.8, gain: 0.6, at: 0.1 });
  },
];

// A Mini Biggs squeezed and thrown: the squeak of its belly, then the swish of it leaving the hand.
const squeeze = (level: number): void => {
  tone(900, 0.12, 'triangle', 0.06 * level, { to: 1500 });
  tone(1400, 0.08, 'triangle', 0.04 * level, { to: 1100, at: 0.1 });
  noise(0.22, 0.12 * level, { band: 900, band2: 2400, q: 1, at: 0.18 });
};
// Picked up again: the squeak of its belly in a hand.
const squeak = (level: number): void => tone(1100, 0.1, 'triangle', 0.07 * level, { to: 1500 });

const rnd = (a: number, b: number): number => a + Math.random() * (b - a);
// Doorways between two rooms by the shortest way, a shut door counting double. FAR is "a long way".
const FAR = 9;
function doorwaysBetween(a: number, b: number, doors: Doors): number {
  const d = ROOMS3.map(() => FAR); // one per room, and a, b, w.a and w.b are rooms, so no read below falls back to FAR
  d[a] = 0;
  for (let pass = 0; pass < 4; pass++)
    for (const w of DOORWAYS) {
      // A doorway with no door has no key, and costs 1.
      const cost = w.key && doors[w.key] ? 2 : 1;
      const toB = Math.min(d[w.b] ?? FAR, (d[w.a] ?? FAR) + cost);
      d[w.b] = toB;
      d[w.a] = Math.min(d[w.a] ?? FAR, toB + cost);
    }
  return d[b] ?? FAR;
}
// How muffled a sound n doorways away is: one step per doorway, three or more counting as three.
const throughDoorways = (n: number) => Math.min(n + 1, 4) as Occlusion;
// Bigger rooms have a lower, louder tone and more echo. 0 for the ducts, 1 for the stage.
const SIZE = ROOMS3.map(r => {
  const [x0, z0, x1, z1] = r.rects[0];
  return Math.max(0, Math.min(1, Math.log(((x1 - x0) * (z1 - z0) * r.h) / 69) / Math.log(14)));
});

// A place a sound comes from (emitter() in createSound).
interface Emitter {
  in: GainNode;
  lp: BiquadFilterNode;
  pan: PannerNode;
  send: GainNode;
  wet: number;
  occ: Occlusion;
  look: number; // the audio clock's time of the next line-of-sight check
}
// One mascot's emitter, breath and timers, by MASC index. x: null until mascot() first places it.
interface MascotVoice {
  e: Emitter;
  band: BiquadFilterNode;
  breath: GainNode;
  x: number | null;
  z: number;
  walked: number;
  phase: number;
  lit: boolean;
  creak: number;
  strain: number;
  glup: number;
  st: MascotState; // its state the last frame, to catch Greg leaving the wind-up
  far: number; // metres from this guard the last frame, to tell it closing in from going past
  passed: boolean; // Greg's charge has gone past this guard
  grunt: number; // seconds to Greg's next grunt in a charge
  held: number; // seconds its breath stays held, after a torch died on it (lastlight)
}
// Another guard's emitter and footstep count.
interface GuardVoice {
  e: Emitter;
  x: number;
  z: number;
  walked: number;
  on: boolean;
}

export function createSound() {
  // rig is the audio graph, which update() builds the first time the context is running. Everything that plays into
  // it is handed it as r, so nothing here can reach for it before it exists.
  let now = 0,
    rig: Rig | null = null,
    lastEv = -1,
    stingAt = -9,
    sting: GainNode | null = null,
    wasPlay = false,
    under = 0,
    echo = 1;
  let head = { x: 0, z: 0, fx: 0, fz: 1 },
    doors: Doors | null = null,
    torchOn = false,
    sources = 0,
    steps = 0,
    pant = 0,
    gasp = false,
    crank = 0,
    holdTick = 0,
    dim = false,
    paOn = false,
    tune: AudioBufferSourceNode | null = null;

  /* ---------- the graph ---------- */

  const chain = (...nodes: AudioNode[]): AudioNode =>
    nodes.reduce((a, b) => {
      a.connect(b);
      return b;
    });
  // Glide a parameter to a value. Asking for the value it already has queues nothing.
  const aimed = new WeakMap<AudioParam, number>();
  function aim(param: AudioParam, v: number, over = 0.08): void {
    const was = aimed.get(param);
    if (was !== undefined && Math.abs(was - v) < 1e-4 * (1 + Math.abs(v))) return;
    aimed.set(param, v);
    param.setTargetAtTime(v, now, over);
  }
  // Older Safari and Firefox have the methods but not the parameters.
  const put = (node: PannerNode, x: number, z: number): void => {
    if (node.positionX) {
      node.positionX.value = x;
      node.positionY.value = EYE;
      node.positionZ.value = z;
    } else node.setPosition(x, EYE, z);
  };

  function occlusion(S: State, x: number, z: number): Occlusion {
    if (sees(head.x, head.z, x, z, S.doors)) return 0;
    const a = roomAt(head.x, head.z),
      b = roomAt(x, z);
    return a < 0 || b < 0 ? 2 : throughDoorways(doorwaysBetween(a, b, S.doors));
  }
  // Put an emitter somewhere and work out how it sounds from here. snap: it
  // was somewhere else a moment ago, so set the filter and levels outright.
  function place(e: Emitter, S: State, x: number, z: number, snap?: boolean): void {
    if (!Number.isFinite(x + z)) return; // a parameter set to NaN throws
    put(e.pan, x, z);
    if (snap || now > e.look) {
      e.look = now + LOOK + Math.random() * 0.05;
      e.occ = occlusion(S, x, z);
    }
    const dx = x - head.x,
      dz = z - head.z,
      d = Math.hypot(dx, dz) || 1;
    let [g, hz] = OCC[e.occ];
    // Left-right panning cannot say "behind you", so sounds behind lose their top end.
    hz *= 1 + Math.min(0, (dx * head.fx + dz * head.fz) / d) * 0.7;
    // The echo falls off more slowly than the sound, so far things are more room
    // than source. Kept low all the same: the reverb is random noise and leans
    // left or right by chance, and it must not outvote the panner.
    const send = (e.wet * echo) / (1 + d * 0.1);
    if (snap) {
      for (const [p, v] of [
        [e.in.gain, g],
        [e.lp.frequency, hz],
        [e.send.gain, send],
      ] satisfies [AudioParam, number][]) {
        aimed.set(p, v);
        p.cancelScheduledValues(now);
        p.setValueAtTime(v, now);
      }
    } else {
      aim(e.in.gain, g);
      aim(e.lp.frequency, hz);
      aim(e.send.gain, send, 0.1);
    }
  }

  // The graph of a running context: the loops that go on sounding behind gains update() rides, an emitter for each
  // mascot, the generator and the charger, a pool for one-off sounds, and the makers of more.
  function wire(e: Engine) {
    const { ac, master: out } = e,
      room = roomFor(e);
    const gain = (v = 0): GainNode => {
      const g = ac.createGain();
      g.gain.value = v;
      return g;
    };
    const filter = (type: BiquadFilterType, hz: number, q = 1): BiquadFilterNode => {
      const f = ac.createBiquadFilter();
      f.type = type;
      f.frequency.value = hz;
      f.Q.value = q;
      return f;
    };
    const osc = (type: OscillatorType, hz: number): OscillatorNode => {
      const o = ac.createOscillator();
      o.type = type;
      o.frequency.value = hz;
      o.start();
      sources++;
      return o;
    };
    // A place a sound comes from. Play into `in`. wet: how much reverb it gets.
    // The panning is the cheap left-right kind. The head-shaped kind (HRTF)
    // measured about twenty times the cost per source, sounding or not.
    const emitter = (wet: number): Emitter => {
      const e: Emitter = { in: gain(1), lp: filter('lowpass', OCC[0][1], 0.5), pan: ac.createPanner(), send: gain(0), wet, occ: 0, look: 0 };
      e.pan.panningModel = 'equalpower';
      e.pan.distanceModel = 'inverse';
      e.pan.refDistance = 2.5;
      e.pan.rolloffFactor = 1.2;
      chain(e.in, e.lp, e.pan, out);
      chain(e.lp, e.send, room);
      return e;
    };

    const hiss = ac.createBufferSource(),
      loops: GainNode[] = [];
    hiss.buffer = whiteFor(ac);
    hiss.loop = true;
    hiss.start();
    sources++;
    // A loop is a source that never stops behind a gain that update() rides. loops: every such gain.
    const loop = (to: AudioNode, ...nodes: AudioNode[]): GainNode => {
      const g = gain();
      chain(...nodes, g, to);
      loops.push(g);
      return g;
    };
    const mascots = perMascot((i): MascotVoice => {
      const e = emitter(0.2),
        band = filter('bandpass', BREATH[i].hz, BREATH[i].q);
      return {
        e,
        band,
        breath: loop(e.in, hiss, band),
        x: null,
        z: 0,
        walked: 0,
        phase: Math.random() * 6,
        lit: false,
        creak: 0,
        strain: 0,
        glup: 2,
        st: 'rest',
        far: FAR,
        passed: false,
        grunt: 0,
        held: 0,
      };
    });
    // Greg's bellow, from the wind-up to the end of a charge. Two saws 3.5 Hz apart beat against each other through
    // a resonant low-pass, over a sine you feel in the chest. The hiss through a band is the air: it rises as Greg
    // rears and drops to a roar when it goes. rush() rides all of it.
    const growl = osc('sawtooth', 41),
      growl2 = osc('sawtooth', 44.5),
      sub = osc('sine', 29),
      throat = filter('lowpass', 260, 5),
      snout = filter('bandpass', 180, 2.5),
      gregIn = mascots[GREG].e.in;
    growl2.connect(throat);
    sub.connect(throat);
    const gen = emitter(0.25),
      charger = emitter(0.15);
    // The generator's whistle as it overheats, and the steam off it (OVERHEAT).
    const whistle = osc('sine', 1500),
      steam = filter('highpass', 2600);
    // The building's PA (conga in the sim's encounters.ts). There is one, and no speaker in any room to place it at, so
    // it is everywhere at once at the same level: through a band like a ceiling speaker's, clipped a little, and
    // into the reverb. Play into pa.
    const pa = gain(1),
      clip = ac.createWaveShaper();
    clip.curve = Float32Array.from({ length: 256 }, (_, k) => Math.tanh(2.5 * (k / 127.5 - 1)));
    chain(pa, filter('highpass', 420, 0.7), filter('lowpass', 3000, 0.9), clip, gain(0.5), out);
    chain(clip, gain(0.15), room);
    const whine = osc('sawtooth', 45),
      buzz = osc('triangle', 100),
      mains = osc('sine', 100),
      tube = osc('triangle', 200.7),
      air = filter('lowpass', 500, 0.5);
    return {
      gain,
      emitter,
      out,
      room,
      mascots,
      gen,
      charger,
      growl,
      growl2,
      throat,
      snout,
      bellow: loop(gregIn, growl, throat),
      gust: loop(gregIn, hiss, snout),
      whine,
      buzz,
      mains,
      air,
      loops,
      pool: Array.from({ length: POOL }, () => emitter(0.3)),
      next: 0,
      guards: new Map<string, GuardVoice>(),
      whineG: loop(gen.in, whine, filter('lowpass', 420)),
      whistle,
      whistleG: loop(gen.in, whistle),
      steamG: loop(gen.in, hiss, steam),
      buzzG: loop(charger.in, buzz),
      roomTone: loop(out, hiss, air),
      pa,
      paHum: loop(pa, osc('sawtooth', 50)),
      // Mains hum from the lights: two notes a hair apart, so it beats slowly.
      hum: loop(out, mains),
      humHigh: loop(out, tube),
    };
  }
  type Rig = ReturnType<typeof wire>;
  const unplug = (e: Emitter): void => {
    e.pan.disconnect();
    e.send.disconnect();
  };

  // Play a one-off sound at a point.
  function at(r: Rig, S: State, p: Point, fn: () => void): void {
    const e = defined(r.pool[r.next++ % POOL], 'a pooled emitter');
    place(e, S, p.x, p.z, true);
    into(e.in, fn);
  }
  // Where a sound made on a booth door is heard from. The door is part of the wall between its two rooms, so from
  // either of them it is in the room with you: half a metre out of the doorway on your side. From its middle, a shut
  // door counted as two doorways and muffled a bang to a thump under 100 Hz that most speakers do not play.
  function onDoor(key: DoorKey): Point {
    const d = doorwayOf(key),
      p = rectMid(d.rect),
      here = roomAt(head.x, head.z);
    if (here !== d.a && here !== d.b) return p;
    const side = Math.sign(d.axis === 'x' ? head.x - p.x : head.z - p.z) || 1;
    return d.axis === 'x' ? { x: p.x + side * 0.5, z: p.z } : { x: p.x, z: p.z + side * 0.5 };
  }
  const mine = (id: string): boolean => id === game.myId;
  // Stop this guard's stinger, sounding or still to come. Its parts are
  // scheduled ahead and cannot be stopped one by one, so it plays through one gain.
  function cut(over = 0.04): void {
    if (!sting) return;
    const g = sting;
    sting = null;
    g.gain.cancelScheduledValues(now);
    g.gain.setTargetAtTime(0, now, over);
    setTimeout(() => g.disconnect(), 500);
  }

  /* ---------- events ---------- */

  const chime = (f: number, level: number, at: number): void => {
    tone(f, 0.9, 'sine', level, { at });
    tone(f * 2.4, 0.35, 'sine', level * 0.35, { at });
  };
  // The jumpscare, played through one gain so cut() can stop it. The growl leads. The shriek is quieter than it
  // sounds like it should be, because everything shares one limiter and a loud shriek ducks the growl.
  // rate: how the growl is pitched. grab, face, bite: seconds from now to each part of the catch.
  function stinger(r: Rig, rate: number, { grab, face, bite }: { grab: number; face: number; bite: number }, more?: () => void): GainNode {
    cut();
    const g = r.gain(1);
    sting = g;
    g.connect(r.out);
    into(g, () => {
      sample('hit_low', { gain: 0.8, at: grab });
      sample('scare_growl', { gain: 1.7, rate, at: face }) || noise(1.2, 0.6, { at: face });
      shriek(0.42, face);
      sample('scare_growl', { gain: 0.9, rate: rate * 0.5, lowpass: 900, at: bite }); // the same growl an octave down, for body
      more?.();
    });
    return g;
  }
  // Each event type's sound, given the data of that type. r: the graph, for an emitter.
  type Handlers = { [K in EventType]?: (x: EventData[K], S: State, r: Rig) => void };
  const ON = {
    // A breaker going: a pop and a thud where it is, and the hum of the building catching for a moment.
    fault(x: EventData['fault'], S: State, r: Rig): void {
      at(r, S, x, () => {
        noise(0.06, 0.5, { band: 3200, q: 1 });
        sample('hit_low', { gain: 0.4, rate: 1.3, at: 0.03 });
        fizz();
      });
      tone(60, 0.5, 'sawtooth', 0.05, { to: 45, at: 0.1 });
    },
    // A fault burning: a low warning everyone hears.
    burn(): void {
      tone(196, 0.5, 'sawtooth', 0.1, { to: 98, at: 0.2 });
      tone(185, 0.6, 'square', 0.05, { to: 92, at: 0.25 });
      sample('hit_low', { gain: 0.35, rate: 0.8, at: 0.2 });
    },
    // The hour, from a clock nobody can see. Dry, and again through the reverb alone.
    hour(_x: EventData['hour'], _S: State, r: Rig): void {
      const bell = (v: number): void => {
        tone(392, 2.6, 'sine', v);
        tone(1082, 1.4, 'sine', v * 0.4);
        tone(2117, 0.7, 'sine', v * 0.2);
      };
      bell(0.1);
      into(r.room, () => bell(0.14));
    },
    out(): void {
      sample('hit_low', { gain: 0.9, rate: 0.7 });
      tone(200, 1.2, 'sawtooth', 0.12, { to: 30 });
      sample('door_shut', { rate: 0.6, gain: 0.6, at: 0.1 });
    },
    // A relay, then the tubes catching one at a time.
    on(): void {
      sample('door_shut', { rate: 1.5, gain: 0.5 }) || tone(120, 0.08, 'square', 0.2, { to: 60 });
      for (let k = 0; k < 4; k++) tone(rnd(2400, 4200), 0.05, 'sine', 0.04, { at: 0.15 + k * rnd(0.1, 0.2) });
    },
    // Fixed: the breaker's clunk, then the relay and the lights catching.
    fix(x: EventData['fix'], S: State, r: Rig): void {
      at(r, S, x, () => {
        sample('knock1', { rate: 0.9, gain: 0.7 }) || tone(90, 0.1, 'square', 0.25, { to: 50 });
        tone(120, 0.08, 'square', 0.12, { to: 60, at: 0.08 });
        for (let k = 0; k < 3; k++) tone(rnd(2400, 4200), 0.05, 'sine', 0.04, { at: 0.2 + k * rnd(0.08, 0.16) });
        chime(1568, 0.15, 0.45);
      });
    },
    bat(x: EventData['bat'], S: State, r: Rig): void {
      const pickUp = () => {
        sample('knock1', { rate: 2, gain: 0.4 }) || tone(300, 0.03, 'square', 0.1);
        tone(660, 0.08, 'square', 0.06, { at: 0.09 });
        tone(990, 0.12, 'square', 0.06, { at: 0.17 });
      };
      const who = S.players.find(p => p.id === x.by);
      if (mine(x.by)) pickUp();
      else if (who && isPlaced(who)) at(r, S, who, pickUp);
    },
    spot(x: EventData['spot'], _S: State, r: Rig): void {
      into(r.mascots[x.i].e.in, SPOT[x.i]);
      if (mine(x.id)) sample('hit_long', { gain: 0.3, rate: 1.2 }); // it is you it has seen
    },
    // Caught at a breaker box: its own noise, and the same hit as when it first sees you.
    startle(x: EventData['startle'], _S: State, r: Rig): void {
      into(r.mascots[x.i].e.in, SPOT[x.i]);
      if (mine(x.id)) sample('hit_long', { gain: 0.3, rate: 1.2 });
    },
    // Greg rearing for a charge. It paws the floor twice and snorts, and roars over the top with the same roar an
    // octave down under it. rush() takes over from here: the air rising, the launch, the run.
    roar(x: EventData['roar'], S: State, r: Rig): void {
      into(r.mascots[x.i].e.in, () => {
        for (const at of [0, 0.55]) {
          noise(0.3, 0.5, { band: 1100, band2: 160, q: 1.4, at }); // a hoof scraped back over the floor
          sample('knock2', { rate: 0.4, gain: 0.6, at: at + 0.24 });
          noise(0.2, 0.6, { band: 340, band2: 170, q: 1.2, attack: 0.02, at: at + 0.1 }); // the snort
        }
        sample('scare_growl', { rate: 0.7, gain: 1.2 }) || noise(1, 0.6, { band: 300 });
        sample('scare_growl', { rate: 0.38, len: 0.8, gain: 0.9, lowpass: 600 });
        boom({ from: 50, to: 25, level: 0.7 });
      });
      // It is you it has lined up on.
      if (inLine(S, x.i, 17)) sample('hit_long', { gain: 0.5, rate: 0.75 });
    },
    crash(x: EventData['crash'], S: State, r: Rig): void {
      at(r, S, x, () => {
        boom({ level: 1 });
        sample('slam2', { rate: 0.45 }) || noise(0.4, 0.6);
        sample('sheet3', { rate: 0.5, gain: 0.8, at: 0.02 });
        sample('hit_long', { gain: 0.5 });
      });
    },
    // A thrown Mini Biggs hitting a mascot: its squeak, and a soft thump off the costume. The song follows (toy).
    bonk(x: EventData['bonk'], S: State, r: Rig): void {
      at(r, S, x, () => {
        squeak(1.5);
        boom({ level: 0.4 });
        sample('slam2', { rate: 0.9, gain: 0.4 }) || noise(0.2, 0.4);
      });
    },
    bang(key: EventData['bang'], S: State, r: Rig): void {
      at(r, S, onDoor(key), bang);
    },
    arrive(key: EventData['arrive'], S: State, r: Rig): void {
      at(r, S, onDoor(key), () => {
        sample(pick('creak1', 'creak2'), { gain: 1.2, rate: 0.8 });
        tone(70, 0.6, 'sawtooth', 0.05, { to: 50 });
      });
    },
    fumble(x: EventData['fumble'], S: State, r: Rig): void {
      at(r, S, PANELS[x.k], () => {
        tone(180, 0.08, 'square', 0.12);
        tone(140, 0.1, 'square', 0.1, { at: 0.09 });
      });
    },
    flat(x: EventData['flat'], S: State, r: Rig): void {
      if (!mine(x.id)) {
        // Awful, and a bit funny: a splat, the air going out, bubbles.
        at(r, S, x, () => {
          boom({ from: 90, to: 28, level: 0.7 });
          sample('thud', { rate: 0.6, gain: 0.7 });
          noise(0.4, 0.45, { band: 2600, band2: 260, q: 1.2 });
          tone(620, 0.38, 'sine', 0.14, { to: 80 });
          for (let k = 0; k < 3; k++) tone(240 - k * 40, 0.07, 'sine', 0.12, { to: 120, at: 0.45 + k * 0.11 });
        });
        return;
      }
      // The jumpscare and more, hung on the catch's own timings (actors/scare.ts): a hit as the camera is taken,
      // its voice and the shriek as the face arrives, lower at the bite, then the floor. It has to be louder than
      // everything else on the floor, so the limiter ducks the rest.
      const c = CUES;
      stingAt = now;
      const g = stinger(r, GROWL_RATE[x.by], c, () => {
        boom({ level: 0.6, at: c.grab });
        boom({ from: 110, to: 40, level: 0.5, at: c.bite });
        boom({ from: 90, to: 26, level: 0.6, at: c.floor });
        sample('thud', { rate: 0.5, gain: 0.6, at: c.floor });
        noise(0.35, 0.3, { band: 2200, band2: 240, at: c.floor });
      });
      // The growls run on for seconds after the catch. A guard still in the
      // night lets them go, or their tail holds the limiter down over the
      // teammates and the peel this guard is waiting to hear.
      if (S.phase === 'play') g.gain.setTargetAtTime(0, now + c.end, 0.3);
    },
    // A flat guard calling for help: two notes from where they lie.
    call(x: EventData['call'], S: State, r: Rig): void {
      const notes = (v: number): void => {
        tone(880, 0.12, 'triangle', v);
        tone(660, 0.2, 'triangle', v, { at: 0.13 });
      };
      if (mine(x.id)) notes(0.08);
      else at(r, S, x, () => notes(0.3));
    },
    // The mascots stirring, and settling again. Nothing on screen says so; this is the only tell.
    // Both come through the reverb alone, so they are in the building and nowhere in it.
    stir(_x: EventData['stir'], _S: State, r: Rig): void {
      into(r.room, () => {
        sample(pick('far_growl2', 'far_growl3', 'far_growl4'), { rate: 0.5, gain: 0.2 }) || tone(60, 2, 'sawtooth', 0.05, { to: 40 });
        tone(55, 2.5, 'sine', 0.05, { to: 38 });
      });
    },
    calm(_x: EventData['calm'], _S: State, r: Rig): void {
      into(r.room, () => sample(pick('creak1', 'creak2'), { rate: 0.5, gain: 0.5 }));
    },
    // A locker door: a sheet-metal clank and the latch. Pulled open, it is wrenched. Banged shut by shaking hands, it slams.
    locker(x: EventData['locker'], S: State, r: Rig): void {
      const clank = () => {
        sample('sheet3', { rate: x.in ? 1.7 : 1.5, gain: x.loud ? 0.9 : 0.45 }) || noise(0.18, 0.35, { band: 2400, q: 3 });
        tone(x.in ? 1400 : 1200, 0.03, 'square', 0.05, { at: 0.12 });
        if (x.loud) sample('slam2', { rate: 1.2, gain: 0.9 }) || noise(0.3, 0.6, { band: 1500 });
      };
      if (mine(x.id)) clank();
      else at(r, S, x, clank);
    },
    // Biggs pulling a locker shut on himself, or shoving his way out: the same clank, slower and heavier.
    lurk(x: EventData['lurk'], S: State, r: Rig): void {
      at(r, S, x, () => {
        sample('sheet3', { rate: x.in ? 1.1 : 0.9, gain: x.in ? 0.35 : 0.7 }) || noise(0.25, 0.4, { band: 1600, q: 3 });
        if (!x.in) sample('slam2', { rate: 0.9, gain: 0.6 }) || noise(0.3, 0.5, { band: 1200 });
      });
    },
    // A mascot yanking open a locker that turned out empty.
    check(x: EventData['check'], S: State, r: Rig): void {
      at(r, S, x, () => {
        sample('sheet3', { rate: 1.2, gain: 0.6 }) || noise(0.25, 0.45, { band: 1800, q: 2 });
        sample('knock1', { rate: 0.9, gain: 0.4, at: 0.35 });
      });
    },
    found(x: EventData['found'], S: State, r: Rig): void {
      at(r, S, x, () => {
        sample('slam2', { rate: 1.3, gain: 0.8 }) || noise(0.3, 0.6, { band: 1500 });
        sample('sheet3', { rate: 1.1, gain: 0.7, at: 0.02 });
      });
    },
    // A Mini Biggs coming down and singing, from where it landed, so it can be found by ear as the mascots find it.
    toy(x: EventData['toy'], S: State, r: Rig): void {
      at(r, S, x, song);
    },
    grab(x: EventData['grab'], S: State, r: Rig): void {
      if (mine(x.by)) squeak(1);
      else at(r, S, x, () => squeak(1));
    },
    // The encounters (the sim's encounters.ts).
    // The generator overheating: a bang through the casing and a burst of steam.
    overheat(_x: EventData['overheat'], S: State, r: Rig): void {
      at(r, S, GENERATOR, () => {
        boom({ from: 80, to: 30, level: 0.9 });
        sample('slam2', { rate: 0.6, gain: 0.9 }) || noise(0.3, 0.6, { band: 900 });
        noise(1.6, 0.5, { band: 4200, q: 0.7, attack: 0.02 });
      });
    },
    // Greg shorting a box: the crash already sounded, so this is the box going, loud.
    short(x: EventData['short'], S: State, r: Rig): void {
      at(r, S, x, () => {
        noise(0.12, 0.7, { band: 3000, q: 0.8 });
        noise(0.5, 0.35, { band: 6000, q: 1.5, at: 0.05 });
        tone(50, 0.7, 'sawtooth', 0.12, { to: 30 });
        fizz();
      });
    },
    // The booth phone's bell. The first ring is a short one.
    phone(x: EventData['phone'], S: State, r: Rig): void {
      at(r, S, DESK, () => bell(1180, x.n === 1 ? 0.3 : 1.2, 0.09));
    },
    // Someone picking up: the handset off its cradle.
    answer(_x: EventData['answer'], S: State, r: Rig): void {
      at(r, S, DESK, () => {
        sample('knock1', { rate: 1.6, gain: 0.5 }) || tone(300, 0.04, 'square', 0.1);
        tone(900, 0.03, 'square', 0.05, { at: 0.08 });
      });
    },
    // A mascot stepping on a Mini Biggs: a squashed squeak and a line of the song cut off.
    squeak(x: EventData['squeak'], S: State, r: Rig): void {
      at(r, S, x, () => {
        squeeze(3);
        for (let k = 0; k < 4; k++) tone([523, 523, 587, 523][k] ?? 523, 0.14, 'square', 0.03, { at: 0.35 + k * 0.16 });
      });
    },
    // Greg's charge into the vending machine: the crash already sounded, so this is what it shook loose. A thunk inside,
    // the can clunking into the metal tray, and a short roll as it comes out over the flap and across the floor, its
    // seam ticking slower as it stops (actors/can.ts keeps time).
    snack(x: EventData['snack'], S: State, r: Rig): void {
      at(r, S, { x: x.x0, z: x.z0 }, () => {
        sample('knock1', { rate: 0.7, gain: 0.6, at: 0.05 }) || tone(90, 0.1, 'square', 0.2, { to: 50, at: 0.05 });
        sample('sheet3', { rate: 0.8, gain: 0.55, at: 0.25 }) || noise(0.15, 0.4, { band: 1400, q: 3, at: 0.25 });
        tone(140, 0.12, 'square', 0.12, { to: 70, at: 0.25 });
        tone(1900, 0.2, 'triangle', 0.04, { at: 0.26 });
        clank(0.8, 0.78);
        noise(0.4, 0.06, { band: 1600, band2: 700, q: 3, at: 0.8 });
        for (let k = 1; k <= 5; k++) tone(rnd(2200, 2800), 0.03, 'triangle', 0.015, { at: 0.8 + 0.4 * (1 - Math.sqrt(1 - k / 6)) });
      });
    },
    // Greg wedged in a doorway: the frame groaning, then his hooves scrabbling at the floor while he is stuck (STUCK.time).
    stuck(x: EventData['stuck'], S: State, r: Rig): void {
      at(r, S, x, () => {
        sample(pick('creak1', 'creak2'), { rate: 0.6, gain: 1 }) || tone(70, 0.6, 'sawtooth', 0.1, { to: 50 });
        for (let k = 0; k < 14; k++) sample('knock2', { rate: rnd(0.5, 0.7), gain: 0.35, at: 0.3 + k * 0.26 + rnd(0, 0.08) });
      });
    },
    // And popping back out of it: a thud and the frame letting go.
    free(x: EventData['free'], S: State, r: Rig): void {
      at(r, S, x, () => {
        boom({ from: 70, to: 30, level: 0.7 });
        sample('slam2', { rate: 0.6, gain: 0.6 }) || noise(0.3, 0.5, { band: 800 });
      });
    },
    // A torch dying on a mascot. Its breath stops dead, and the guard whose torch it was gets a hit.
    lastlight(x: EventData['lastlight'], _S: State, r: Rig): void {
      r.mascots[x.i].held = 1.2;
      if (mine(x.id)) sample('hit_long', { gain: 0.4, rate: 0.8 });
    },
    peel(x: EventData['peel'], S: State, r: Rig): void {
      const rip = () => {
        noise(0.5, 0.6, { band: 600, band2: 3600, q: 2.5, attack: 0.3 });
        tone(300, 0.08, 'sine', 0.4, { to: 900, at: 0.46 });
      };
      if (mine(x.id)) rip();
      else at(r, S, x, rip);
    },
  } satisfies Handlers;
  // Play an event's sound. play is generic in the event type so that TS can match ON's handler for that type to its
  // data; indexing ON with a plain EventType could not.
  function play<K extends EventType>(type: K, x: EventData[K], S: State, r: Rig): void {
    const on: Handlers = ON;
    on[type]?.(x, S, r);
  }

  /* ---------- things that go on sounding ---------- */

  function mascot(S: State, m: Mascot, v: MascotVoice, dt: number): void {
    const b = BREATH[m.i],
      awake = m.st !== 'rest',
      far = dist(m, head),
      busy = voices() >= BUSY;
    const moved = v.x == null ? 0 : Math.hypot(m.x - v.x, m.z - v.z);
    v.x = m.x;
    v.z = m.z;
    place(v.e, S, m.x, m.z);
    // Footsteps by distance covered, so they keep time with how fast it is really going.
    if (awake && moved < 3) v.walked += moved;
    if (v.walked >= STRIDE[m.i] * (m.st === 'charge' ? 1.3 : 1)) {
      v.walked = 0;
      if (far < HEAR && !busy)
        into(v.e.in, () => {
          MASCOT_STEP[m.i](m);
          if (m.rot) squelch(0.1 * m.rot, 0.03);
        });
    }
    // Breath: faster when it is after someone, lower and louder as it rots, and slow and held behind a locker's doors.
    const shut = m.st === 'lurk',
      keen = COMING.includes(m.st) ? 1.7 : m.lit ? 1.4 : shut ? 0.6 : 1;
    v.phase += dt * b.rate * keen * Math.PI * 2;
    v.held = Math.max(0, v.held - dt);
    aim(v.breath.gain, awake && !v.held ? b.level * (shut ? 0.5 : 1) * (1 + m.rot * 0.35) * Math.max(0, Math.sin(v.phase)) ** b.sharp : 0, 0.05);
    aim(v.band.frequency, b.hz * (1 - m.rot * 0.15));
    // Held in a beam it strains against it: its own growl in short overlapping
    // pulls, louder and lower the less the light can hold it.
    if (m.lit) {
      v.strain -= dt;
      if (v.strain <= 0 && far < HEAR) {
        v.strain = rnd(0.3, 0.45);
        const growl = GROWL_RATE[m.i];
        into(
          v.e.in,
          () =>
            sample('far_growl1', { from: rnd(0.15, 0.4), len: 0.5, rate: growl * (0.9 - m.rot * 0.1), gain: 0.2 + m.rot * 0.08 }) ||
            tone(60 * growl, 0.4, 'sawtooth', 0.15, { to: 50 * growl })
        );
      }
    }
    v.creak -= dt;
    if (far < 10 && !busy && v.creak <= 0 && (m.lit !== v.lit || (moved > 0 && Math.random() < dt * 0.4))) {
      // The costume: seams and foam, when it moves near you or a beam first catches it.
      v.creak = 2;
      into(v.e.in, () => sample(pick('creak1', 'creak2'), { from: rnd(0, 0.4), len: 0.5, rate: rnd(1.2, 1.6), gain: m.lit ? 0.5 : 0.25 }));
    }
    v.lit = m.lit;
    // Squish gulps now and then, wherever it is.
    if (m.i === 2 && awake) {
      v.glup -= dt;
      if (v.glup <= 0) {
        v.glup = rnd(1.5, 3.5);
        if (far < 14 && !busy) into(v.e.in, () => tone(300, 0.09, 'sine', 0.2, { to: 140 }));
      }
    }
  }

  // Whether mascot i is facing this guard, within `range` metres, with nothing in the way. For Greg that is a guard
  // in the line of its charge.
  function inLine(S: State, i: number, range: number): boolean {
    const m = S.m[i];
    if (!m) return false;
    const far = dist(m, head);
    return (
      far < range && Math.abs(angDiff(Math.atan2(head.x - m.x, head.z - m.z), m.yaw)) < Math.atan2(1.2, far) + 0.08 && sees(m.x, m.z, head.x, head.z, S.doors)
    );
  }

  // Greg's charge, as it sounds from here. Through the wind-up the bellow swells and the air rises to a shriek of
  // breath. On the launch it bellows and slams down, and through the run the bellow is pitched by how fast it is
  // closing on you, grunts every half second, and opens up and gets louder the nearer it is, more so if you are in
  // its line. If it goes past you, it goes past with a rush of air. A wall, a toy or a catch cuts it dead.
  function rush(S: State, r: Rig, dt: number): void {
    const m = S.m[GREG],
      v = r.mascots[GREG];
    if (!m) return;
    const far = dist(m, head),
      closing = dt > 0 ? (v.far - far) / dt : 0,
      mine = inLine(S, GREG, 20);
    if (m.st === 'windup') {
      if (v.st !== 'windup') v.passed = false;
      aim(r.bellow.gain, 0.4, 0.5);
      aim(r.growl.frequency, 34, 0.6);
      aim(r.growl2.frequency, 37.5, 0.6);
      aim(r.throat.frequency, 320, 0.4);
      aim(r.gust.gain, 0.5, 0.5);
      aim(r.snout.frequency, 1700, 0.5);
    } else if (m.st === 'charge') {
      if (v.st === 'windup')
        into(v.e.in, () => {
          sample('scare_growl', { rate: 0.55, len: 1.6, gain: 1.4 }) || noise(1, 0.7, { band: 260 });
          boom({ from: 55, to: 22, level: 1 });
          sample('slam2', { rate: 0.4, gain: 0.7 });
        });
      // Doppler, more or less: up to a fifth higher while it closes at full tilt, lower once it is past.
      const shift = 1 + Math.max(-0.15, Math.min(0.2, closing / 40)),
        near = Math.max(0, 14 - far) / 14;
      aim(r.bellow.gain, 0.7 + near * 0.5 + (mine ? 0.3 : 0), 0.06);
      aim(r.growl.frequency, 46 * shift, 0.1);
      aim(r.growl2.frequency, 49.5 * shift, 0.1);
      aim(r.throat.frequency, 300 + near * 900, 0.08);
      aim(r.gust.gain, 0.45 + near * 0.4, 0.08);
      aim(r.snout.frequency, 480 * shift, 0.1);
      v.grunt -= dt;
      if (v.grunt <= 0 && far < HEAR) {
        v.grunt = rnd(0.4, 0.55);
        into(v.e.in, () => sample('far_growl1', { from: rnd(0, 0.3), len: 0.45, rate: rnd(0.42, 0.5) * shift, gain: 0.6 + near * 0.4 }));
      }
      if (!v.passed && v.far < 3.5 && far > v.far) {
        v.passed = true;
        into(v.e.in, () => {
          noise(0.7, 0.8, { band: 2200, band2: 260, q: 0.9, attack: 0.05 });
          boom({ from: 70, to: 30, level: 0.6 });
        });
      }
    } else if (v.st === 'windup' || v.st === 'charge') {
      // Over: cut, not faded, so the silence after a crash is part of it.
      aim(r.bellow.gain, 0, 0.03);
      aim(r.gust.gain, 0, 0.03);
    }
    v.st = m.st;
    v.far = far;
  }

  function otherGuards(S: State, r: Rig): void {
    const here = new Set<string>();
    for (const p of S.players) {
      if (mine(p.id) || !isPlaced(p)) continue;
      let g = r.guards.get(p.id);
      if (!g) {
        if (r.guards.size >= MAX_GUARDS) continue;
        g = { e: r.emitter(0.2), x: p.x, z: p.z, walked: 0, on: p.on };
        r.guards.set(p.id, g);
      }
      here.add(p.id);
      const moved = dist(p, g);
      g.x = p.x;
      g.z = p.z;
      place(g.e, S, p.x, p.z);
      if (moved < 3 && !p.flat) g.walked += moved;
      if (g.walked >= (p.sp ? 1.25 : 0.9)) {
        g.walked = 0;
        if (voices() < BUSY) into(g.e.in, () => footfall(rnd(1.05, 1.25), p.sp ? 1 : 0.6));
      }
      if (p.on !== g.on) {
        g.on = p.on;
        into(g.e.in, () => tone(p.on ? 1400 : 900, 0.04, 'square', 0.12));
      }
    }
    for (const [id, g] of r.guards)
      if (!here.has(id)) {
        unplug(g.e);
        r.guards.delete(id);
      }
  }

  // This guard's own body and kit. None of it is placed: it is all at your ears.
  function self(me: Me, bat: number, dt: number): void {
    const step = Math.floor(me.bob / Math.PI); // the same wave that bobs the camera
    if (step !== steps) {
      steps = step;
      if (me.moving > 0.2) footfall(rnd(1.1, 1.3), me.sp ? 0.34 : 0.2, 2400);
    }
    // Out of breath below 40% stamina, in and out, quicker the emptier you are.
    if (me.stam < 0.4 && !me.flat) {
      pant -= dt;
      if (pant <= 0) {
        pant = 0.3 + me.stam * 0.6;
        gasp = !gasp;
        noise(0.24, 0.05 + (0.4 - me.stam) * 0.22, { band: gasp ? 1900 : 1100, q: 1.2, attack: 0.07 });
      }
    }
    if (me.on !== torchOn) {
      torchOn = me.on;
      tone(me.on ? 1400 : 900, 0.04, 'square', 0.07);
    }
    // A dying torch buzzes each time its flicker dips (player.ts dims the beam on the same wave).
    const dip = me.on && bat < 0.15 && bat > 0 && Math.sin(performance.now() * 0.05) < -0.2;
    if (dip && !dim) {
      tone(110, 0.05, 'square', 0.035);
      noise(0.03, 0.05, { band: 3000, q: 2 });
    }
    dim = dip;
    // Holding the use key: a friend coming unstuck, or the hum of something being held.
    const tick = me.hold > 0 ? Math.floor(me.hold / 0.2) + 1 : 0;
    if (tick > holdTick)
      me.target?.what === 'peel' ? noise(0.12, 0.12, { band: rnd(1800, 3000), q: 3, attack: 0.05 }) : tone(700 + tick * 70, 0.025, 'square', 0.05);
    holdTick = tick;
  }

  // A Mini Biggs just thrown (a new entry in S.toys): squeezed and let go, from whoever threw it. Yours is at your ears.
  // The first look only counts what is already there: those were thrown before this guard could hear them.
  let thrown: Set<number> | null = null;
  function throws(S: State, r: Rig): void {
    const list = S.toys || [],
      fresh = !thrown;
    thrown ||= new Set();
    for (const t of list) {
      if (thrown.has(t.id)) continue;
      thrown.add(t.id);
      if (fresh) continue;
      if (mine(t.by)) squeeze(1);
      else at(r, S, { x: t.x0, z: t.z0 }, () => squeeze(2));
    }
    // Forget the ones picked up since, so the set stays small through a long night.
    if (thrown.size > 32) thrown = new Set(list.map(t => t.id));
  }

  // A guard treading on a can Greg knocked out of the vending machine (snack): a tinny clank, once each time a foot
  // comes onto it. Yours is at your ears. underfoot: `${guard id} ${can}` for each guard on one.
  const STEP_ON = 0.25; // metres from a guard's middle to a can's that counts as on it
  let underfoot = new Set<string>();
  // An empty-sounding can knocked against the floor. at: seconds from now.
  const clank = (level: number, at = 0): void => {
    tone(rnd(1700, 2100), 0.12, 'triangle', 0.04 * level, { at });
    tone(rnd(3300, 3900), 0.07, 'sine', 0.025 * level, { at: at + 0.005 });
    noise(0.05, 0.1 * level, { band: rnd(3000, 4500), q: 2, at });
  };
  function cans(S: State, me: Me, r: Rig): void {
    const list = S.cans;
    if (!list?.length) {
      underfoot.clear();
      return;
    }
    const now = new Set<string>();
    for (const p of S.players) {
      if (!isPlaced(p) || p.flat || (p.hid ?? -1) >= 0) continue;
      const foot = mine(p.id) ? me : p;
      for (const [i, c] of list.entries()) {
        if (S.t < c.at + 1 || dist(foot, c) > STEP_ON) continue; // still on its way out of the machine
        const key = `${p.id} ${i}`;
        now.add(key);
        if (underfoot.has(key)) continue;
        if (mine(p.id)) clank(1);
        else if (voices() < BUSY) at(r, S, c, () => clank(2));
      }
    }
    underfoot = now;
  }

  // An open fault spits and crackles, now and then, from its box.
  // wait: seconds to its box's next crackle.
  const crackles = BOXES.map(box => ({ box, wait: 0 }));
  function fizz(): void {
    for (let k = 0; k < 4; k++) noise(0.02 + Math.random() * 0.03, 0.22, { band: rnd(2500, 6000), q: 2, at: k * rnd(0.04, 0.12) });
  }
  function faults(S: State, dt: number, r: Rig): void {
    const open = S.faults;
    if (!open) return;
    // S.faults has one entry per box.
    for (const [i, c] of crackles.entries()) {
      if (!open[i]) {
        c.wait = 0;
        continue;
      }
      c.wait -= dt;
      if (c.wait > 0) continue;
      c.wait = rnd(...FIZZ);
      if (dist(c.box, head) < HEAR) at(r, S, c.box, fizz);
    }
  }

  function building(S: State, dt: number, r: Rig): void {
    const lit = lightsF(S),
      here = roomAt(head.x, head.z),
      size = SIZE[here] ?? 0.5;
    echo = 0.4 + size * 0.6;
    aim(r.roomTone.gain, 0.09 + size * 0.09, 0.6);
    aim(r.air.frequency, 700 - size * 450, 0.6);
    // With the power out the hum sags and stops, and the building is only its own air.
    aim(r.hum.gain, lit ? 0.022 : 0, 0.35);
    aim(r.humHigh.gain, lit ? 0.012 : 0, 0.35);
    aim(r.mains.frequency, lit ? 100 : 35, 0.5);
    // The generator: a handle on a ratchet, and a dynamo that spins up while someone keeps at it.
    place(r.gen, S, GENERATOR.x, GENERATOR.z);
    place(r.charger, S, CHARGER.x, CHARGER.z);
    aim(r.whineG.gain, S.crank ? 0.14 : 0, 0.3);
    aim(r.whine.frequency, S.crank ? 95 : 45, 0.8);
    // Cranking: a whistle from the first second, rising as the handle nears locking (boilAt), and steam for the last
    // OVERHEAT.steam seconds. A locked handle goes on hissing.
    const boil = S.boil ?? 0,
      lockAt = boilAt(S),
      locked = !crankFree(S);
    aim(r.whistleG.gain, boil > 0 ? 0.012 + 0.035 * Math.min(1, boil / lockAt) : 0, 0.15);
    aim(r.whistle.frequency, 1400 + 1400 * Math.min(1, boil / lockAt), 0.3);
    aim(r.steamG.gain, boil > 0 && lockAt - boil <= OVERHEAT.steam ? 0.1 : locked ? 0.05 : 0, 0.3);
    if (S.crank) {
      crank -= dt;
      if (crank <= 0) {
        crank = 0.17;
        into(r.gen.in, () => {
          noise(0.04, 0.3, { band: 1100, q: 3 });
          if (Math.random() < 0.25) sample('knock1', { rate: 0.7, gain: 0.5 });
        });
      }
    }
    // The charger ticks over while there is power and whines with a torch on it.
    const charging = lit && S.players.some(p => p.act === 'charge' && !p.flat);
    aim(r.buzzG.gain, charging ? 0.1 : lit ? 0.02 : 0, 0.2);
    aim(r.buzz.frequency, charging ? 150 : 100, 0.3);
    // A door that changed since the last frame: its motor, at the door.
    if (doors)
      for (const k of DOORS)
        if (S.doors[k] !== doors[k])
          at(r, S, onDoor(k), () => {
            sample(S.doors[k] ? 'door_shut' : 'door_open', { gain: 1.8, rate: 0.9 }) || tone(90, 0.25, 'square', 0.3, { to: 40 });
            tone(64, 0.5, 'sawtooth', 0.15, { to: 44 });
          });
    doors = { ...S.doors };
  }

  // The PA: it clunks on when three mascots fall into single file and hums, plays the conga from the start of the
  // tune (congaAt), and clunks off when the room says it is over. A guard who comes in part way hears it from there.
  function pa(S: State, r: Rig, ac: AudioContext): void {
    const at = congaAt(S),
      on = at !== null;
    if (on !== paOn) {
      paOn = on;
      into(r.pa, () => {
        noise(0.05, 0.5, { band: 1600, q: 0.8 });
        tone(on ? 140 : 110, 0.08, 'square', 0.2, { to: 60 });
      });
    }
    aim(r.paHum.gain, on ? 0.03 : 0, 0.05);
    if (at !== null && at >= 0 && !tune) {
      tune = ac.createBufferSource();
      tune.buffer = congaFor(ac);
      tune.loop = true;
      const src = tune;
      src.onended = () => src.disconnect();
      src.connect(r.pa);
      tune.start(now, at % tune.buffer.duration);
    } else if ((at === null || at < 0) && tune) stopTune();
  }
  function stopTune(): void {
    if (!tune) return;
    tune.stop(now + 0.02);
    tune = null;
  }

  // The loops fall silent. A stinger plays on (cut() stops that).
  function hush(): void {
    const e = live();
    if (!e || !rig) return;
    now = e.ac.currentTime;
    stopTune();
    paOn = false;
    for (const g of rig.loops) aim(g.gain, 0, 0.1);
    doors = null;
    if (under) {
      under = 0;
      muffle();
    }
  }

  return {
    // The floor is put away: nothing of it goes on sounding.
    quiet(): void {
      hush();
      cut();
    },
    // Call once per frame while a night on the floor is drawn. me: player.me.
    update(S: State, me: Me, dt: number): void {
      const engine = live();
      // A night already under way: what has happened has happened.
      if (lastEv < 0) lastEv = S.evId;
      const fresh = S.evs.filter(e => e.id > lastEv);
      const newest = fresh.at(-1);
      if (newest) lastEv = newest.id;
      if (!engine) return;
      const { ac } = engine;
      now = ac.currentTime;
      rig ??= wire(engine);
      const r = rig;
      if (S.phase !== 'play') {
        // The night is over and the screens take it from here. A guard caught
        // last gets the night's end in the same tick as their catch, so their
        // stinger is played here, still on the catch's timings. A guard already
        // flat hears the plain jumpscare, unless their own is still sounding.
        hush();
        wasPlay = false;
        const caught = fresh.find((e): e is EventOf<'flat'> => e.type === 'flat' && mine(e.x.id));
        if (caught) ON.flat(caught.x, S, r);
        else if (fresh.some(e => e.type === 'scare') && now - stingAt > CUES.end) stinger(r, 1, { grab: 0, face: 0, bite: 0 });
        return;
      }
      // A night began: what is left of the last one's stinger does not carry into it.
      if (!wasPlay) {
        wasPlay = true;
        cut();
      }
      const l = ac.listener;
      if (Number.isFinite(me.x + me.z + me.yaw)) head = { x: me.x, z: me.z, fx: Math.sin(me.yaw), fz: Math.cos(me.yaw) };
      if (l.positionX) {
        l.positionX.value = head.x;
        l.positionY.value = EYE;
        l.positionZ.value = head.z;
        l.forwardX.value = head.fx;
        l.forwardY.value = 0;
        l.forwardZ.value = head.fz;
      } else {
        l.setPosition(head.x, EYE, head.z);
        l.setOrientation(head.fx, 0, head.fz, 0, 1, 0);
      }
      building(S, dt, r);
      pa(S, r, ac);
      faults(S, dt, r);
      throws(S, r);
      cans(S, me, r);
      for (const m of S.m) mascot(S, m, r.mascots[m.i], dt);
      rush(S, r, dt);
      otherGuards(S, r);
      self(me, myPlayer(S)?.bat ?? 1, dt);
      for (const e of fresh) play(e.type, e.x, S, r);
      // Flat on the floor the world is somewhere above you, from the moment the catch drops you there.
      const down = me.flat && now - stingAt > CUES.floor,
        shut = !me.flat && me.hid >= 0;
      const want = down ? MUFFLED : shut ? IN_LOCKER : 0;
      if (want !== under) {
        under = want;
        muffle(want || undefined);
      }
    },
    // For ?debug (see docs/internals.md): what is sounding.
    stats: () => ({ voices: voices(), loops: sources, emitters: rig ? rig.mascots.length + POOL + 2 + rig.guards.size : 0 }),
  };
}
