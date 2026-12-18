// This guard: walking, looking, the torch, and using things. The browser
// owns its own position and tells the room about twelve times a second
// (a 'p' action); everything else about the guard comes back in S.
// Keyboard (WASD to walk, and arrow keys to look for anyone without a mouse), mouse and gamepad are read here. Touch is in touch.ts, which
// drives the same guard through pad, look(), toggleTorch(), togglePhone(), toggleZoom() and throwToy().
// At the camera desk the guard sits still and the keys change camera (cams.ts draws the feed and its buttons).

import { crankFree, F, TOY } from '@thick-shift/sim';
import { assert, defined, isNight, isPlaced } from '@thick-shift/sim/check';
import { DOORS, STAMINA } from '@thick-shift/sim/config';
import { paperAt } from '@thick-shift/sim/log';
import {
  angDiff,
  BATTERY_SPOTS,
  BOARD,
  BOXES,
  CAMS,
  CHARGER,
  camToward,
  DESK,
  dist,
  EYE,
  GENERATOR,
  HIDES,
  PANELS,
  PAPER_AT,
  PLAYER_R,
  slide,
  TOY_BOX,
  walkable,
} from '@thick-shift/sim/map';
import type { DoorKey, Guard, NightState, Player, State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { unlockAudio } from '../audio';
import { typing } from '../dom';
import { kind, PAPERS, paperName } from '../lore';
import { send } from '../net';
import { currentState, FLAT_EYE, game, myPlayer } from '../state';
import type { Grips, Me, Prefs, Target, Task } from '../types';
import { faultName } from './task';
import type { VR } from './vr';
import { VR_FLAT_EYE } from './vr';

// What drives the guard besides the keys: touch.ts (pad) and the gamepad (gp, which also keeps the stick's last
// direction for a breaker box). fwd and strafe: -1 to 1.
interface Pad {
  fwd: number;
  strafe: number;
  sprint: boolean;
  use: boolean;
  stick?: [number, number];
}

const SENS = 0.0022,
  SEND_MS = 80; // radians per pixel of mouse travel at sensitivity 1
const PITCH_MAX = 1.45;
// The arrow keys look: radians per second at sensitivity 1, reached after ARROW_RAMP seconds of holding (a tap nudges).
const ARROW = { turn: 2.2, tilt: 1.4 },
  ARROW_RAMP = 0.35;
const GAME_KEYS = /^(Key[WASDEFQCRG]|Arrow|Shift|Space)/;
// At the camera desk, a key's or a d-pad button's way on the plan, as (dx, dz): up is north, toward the Stage.
const CAM_WAYS: Partial<Record<string, [number, number]>> = {
  ArrowUp: [0, -1],
  KeyW: [0, -1],
  ArrowDown: [0, 1],
  KeyS: [0, 1],
  ArrowLeft: [-1, 0],
  KeyA: [-1, 0],
  ArrowRight: [1, 0],
  KeyD: [1, 0],
};
// A standard-mapping gamepad: left stick walks, right stick looks.
const GP = { use: 0, phone: 1, torch: 2, call: 3, sprint: 4, watch: 5, toss: 7, pause: 9, zoom: 12, dead: 0.18, look: 2.8 }; // look: radians per second at full tilt

// In a headset, with the body (pitch, glance, winding, gesture):
// A throw: the least speed across the floor that counts as one, metres a second; its angle up, held between low and
// high radians; how much further it carries than a ball thrown so would (a Mini Biggs is light, and the building is
// big); and the least it goes.
const THROWN = { min: 1.2, low: -0.1, high: 1.0, reach: 2.5, near: 1 };
// The wrist raised to look at the phone: at least ahead metres in front of the head, within near of it across the
// floor, no more than below metres under the eye (about the chin, above where hands rest holding the controllers),
// and the controller tipped up by tilt radians, as a phone is lifted to be read, held so for wait seconds.
const WRIST = { ahead: 0.12, near: 0.45, below: 0.28, tilt: 0.35, wait: 0.3 };
// Winding the crank: metres from the handle a gripping hand takes it, the least radius of a circle that counts, how
// fast the circle's middle follows the hand (per second), and the radians a second that keep the handle turning.
const WIND = { reach: 0.45, radius: 0.04, settle: 2.5, rate: 2 };
// Docking the torch: metres from the dock the right hand puts it in.
const DOCKED = 0.35;
// Peeling a friend: metres across the floor from them a hand grips, how far under the eye it has to be, and how far
// it has to come up at the end.
const PEEL = { reach: 0.8, low: 0.55, lift: 0.25 };
// Running: the arms pumped as a runner's are, while the stick walks. How fast the hands go up and down, on average,
// metres a second, smoothed over about a fifth of a second (ease, per second): over `on` starts the run, and it keeps
// up until under `off`.
const SWING = { on: 0.9, off: 0.6, ease: 5 };
// The d-pad at a breaker box and at the camera desk: its buttons (left, right, up, down), and the [dx, dy] each
// chooses by.
const DPAD: [button: number, dir: [number, number]][] = [
  [14, [-1, 0]],
  [15, [1, 0]],
  [12, [0, -1]],
  [13, [0, 1]],
];
export const TORCH_FULL = 105; // the torch's intensity on a full battery

// Look settings, kept between visits. sens multiplies SENS. outline: a gold edge round usable things (outline.ts).
// third: a flat guard watches teammates from behind them, not through their eyes (app.ts spectate).
export const prefs: Prefs = { sens: 1, invert: false, outline: true, third: false };
try {
  // Whatever an earlier visit saved, read field by field.
  const saved = JSON.parse(localStorage.getItem('tsFloor') || '{}') as Partial<Prefs>;
  // Number(undefined) is NaN, and NaN > 0 is false, so a missing sens keeps the default.
  const sens = Number(saved.sens);
  if (sens > 0) prefs.sens = Math.min(2.5, Math.max(0.3, sens));
  prefs.invert = !!saved.invert;
  if (saved.outline === false) prefs.outline = false;
  prefs.third = !!saved.third;
} catch {
  /* storage blocked */
}
export function savePrefs(): void {
  try {
    localStorage.setItem('tsFloor', JSON.stringify(prefs));
  } catch {
    /* storage blocked */
  }
}
const DOOR_NAME: Record<DoorKey, string> = { L: 'left door', R: 'right door', V: 'vent' };
// In a locker: how far the view turns either side of straight out through the doors, and up or down (radians),
// and how far in front of the locker's middle the eye is: just past the doors, so their insides are behind it.
const LOCKER_LOOK = { yaw: 0.85, pitch: 0.5, eye: 0.34 };
// In a headset: the right stick turns the guard by this much at a push, and a guard who cannot walk (in a locker,
// or flat) can still lean this far from where they are.
const SNAP = Math.PI / 6,
  LEAN = 0.3;
const THROW_MS = 1000; // a second throw is not sent before the room has had time to take the first

// firstTask: the minigame panel (task.ts). vr: the headset (vr.ts). grips: where the generator's handle and the torch's
// dock are in the building (world/usable.ts), for doing those with the hands in a headset.
export function createPlayer(camera: THREE.PerspectiveCamera, canvas: HTMLCanvasElement, firstTask: Task, vr: VR, grips: Grips) {
  let task = firstTask; // app.ts swaps in the headset's panel while a session runs (setTask)
  // Local view of this guard. yaw 0 faces south (+z); forward is (sin yaw, cos yaw).
  const me: Me = {
    x: 0,
    z: 0,
    yaw: Math.PI,
    pitch: 0,
    on: false,
    stam: 1,
    sp: false,
    act: '',
    bob: 0,
    target: null,
    hold: 0,
    moving: 0,
    locked: false,
    flat: false,
    paused: false,
    touch: false,
    pad: false,
    watch: null,
    ph: false,
    task: null,
    zoom: true, // the phone starts on the whole building
    threw: 0,
    dry: 0,
    empty: 0,
    hid: -1,
    cam: -1,
    camAt: 0,
    read: null,
    vr: false,
    toyUp: false,
  };
  const keys = new Set<string>();
  // Keys a breaker box took, each until it comes up. Their repeats never reach keys, even once the box has shut.
  const boxKeys = new Set<string>();
  // Touch and gamepad code can drive the guard through these instead of keys.
  const pad: Pad = { fwd: 0, strafe: 0, sprint: false, use: false };
  const gp: Pad = { fwd: 0, strafe: 0, sprint: false, use: false };
  let lastThrow = -1e9,
    sinceSprint = 0,
    lastSend = 0,
    usedTap = false,
    lastCall = -1e9,
    drop = 0;
  // me.pad goes up with gpLive and comes down sooner: a game key clears it as well as a locked pointer. gpLive has to
  // outlast a key press, because it is what lets the sticks through and only a button sets it again.
  let mouseLocked = false,
    gpLive = false,
    gpWas: boolean[] = [];
  let keysLive = false,
    arrowHeld = 0; // keysLive: playing on the keyboard alone, so there is no pointer to lock
  // The camera last watched, to come back to, and whether the pointer was locked when the guard sat down.
  let lastCam = 0,
    relock = false;
  // In a headset the torch points where the right hand does, not where the head looks; out of one they are the same.
  const aim = { yaw: Math.PI, pitch: 0 },
    lean = { x: 0, z: 0 };
  let swing = 0, // how hard the arms are pumping (SWING), and whether that is a run
    swingRun = false;
  let turned = false, // the right stick is still over from the last snap turn
    snap = 0, // radians to turn the player by at the end of this frame
    stickWas: [number, number] = [0, 0];
  function letGo(): void {
    if (me.task) {
      me.task = null;
      task.close();
    }
  }
  // Not running: after STAMINA.rest seconds the breath comes back.
  function rest(dt: number): void {
    sinceSprint += dt;
    if (sinceSprint > STAMINA.rest) me.stam = Math.min(1, me.stam + STAMINA.gain * dt);
  }

  const torch = new THREE.SpotLight(0xfff0d0, 0, 26, 0.5, 0.55, 1.5);
  torch.castShadow = true;
  torch.shadow.mapSize.set(1024, 1024);
  torch.shadow.camera.near = 0.2;
  torch.shadow.camera.far = 26;
  torch.shadow.bias = -0.002;
  camera.add(torch, torch.target);

  const playing = (): boolean => game.S?.phase === 'play';
  function toggleTorch(): void {
    if (playing() && !me.flat && me.hid < 0 && me.cam < 0) {
      me.on = !me.on;
      unlockAudio();
    }
  }
  // The phone runs on the torch's battery, so a dead battery will not raise it.
  const charged = (): boolean => (myPlayer(currentState())?.bat ?? 1) > 0; // only after playing()
  function togglePhone(): void {
    if (playing() && !me.flat && !me.paused && me.cam < 0 && (me.ph || charged())) me.ph = !me.ph;
  }
  // The minimap between what is round the guard and the whole building. Only with the phone up.
  function toggleZoom(): void {
    if (me.ph) me.zoom = !me.zoom;
  }
  // The guard's Mini Biggs, thrown where they are looking: as far as the floor the view meets, or as far as one goes
  // when looking level or up. It sings on a bar of the torch's battery, so it needs that much, and it has to be picked
  // up again before the next throw. The room works out where it comes down (landing in sim.ts) and takes the
  // battery. Not from a locker, and not with both hands in a breaker box.
  function throwToy(): void {
    const d = aim.pitch < -0.05 ? Math.min(TOY.range, (EYE - 0.2) / Math.tan(-aim.pitch)) : TOY.range;
    throwAt(aim.yaw, d);
  }
  // A Mini Biggs thrown along yaw, d metres, if the guard can throw one now.
  function throwAt(yaw: number, d: number): void {
    if (!playing() || me.flat || me.paused || me.hid >= 0 || me.task || me.cam >= 0) return;
    const now = performance.now(),
      mine = myPlayer(currentState()); // playing() checked game.S
    if (!mine?.toy) {
      me.empty = now;
      return;
    }
    assert(isPlaced(mine), 'a guard holding a Mini Biggs has no place on the floor');
    if (mine.bat < TOY.cost) {
      me.dry = now;
      return;
    }
    if (now - lastThrow < THROW_MS) return; // the room has not said it has gone yet
    lastThrow = me.threw = now;
    send({ t: 'throw', yaw, d });
  }

  // Turn the view right and down by this many radians at sensitivity 1.
  function turn(right: number, down: number): void {
    if (me.paused || me.cam >= 0) return;
    me.yaw -= right * prefs.sens;
    me.pitch = Math.max(-PITCH_MAX, Math.min(PITCH_MAX, me.pitch - down * prefs.sens * (prefs.invert ? -1 : 1)));
  }
  // The same by a mouse's worth of pixels.
  const look = (dx: number, dy: number): void => turn(dx * SENS, dy * SENS);
  // Chrome refuses to lock again for a second after Esc. Then the click-to-play state is what shows.
  function resume(): void {
    me.paused = false;
    if (!me.touch && !mouseLocked && me.cam < 0) canvas.requestPointerLock?.()?.catch?.(() => {});
  }

  // Down at the camera desk, on the camera watched last. The mouse comes free to click the cameras, the torch goes
  // off and the phone down: both hands are on the desk.
  function sit(): void {
    me.cam = lastCam;
    me.camAt = performance.now();
    me.on = me.ph = false;
    me.sp = false;
    relock = mouseLocked;
    if (mouseLocked) document.exitPointerLock();
  }
  // Up from the desk, taking the mouse back if it was locked before they sat down.
  function stand(): void {
    if (me.cam < 0) return;
    me.cam = -1;
    if (relock && !me.touch && !mouseLocked) canvas.requestPointerLock?.()?.catch?.(() => {});
  }
  // Camera i of CAMS, while at the desk. A change of picture brings a burst of static.
  function pickCam(i: number): void {
    if (me.cam < 0 || me.paused || !Number.isInteger(i) || i < 0 || i >= CAMS.length || i === me.cam) return;
    me.cam = lastCam = i;
    me.camAt = performance.now();
  }
  const stepCam = (d: number): void => pickCam((me.cam + d + CAMS.length) % CAMS.length);
  // The camera whose room lies that way on the plan (up is north, -z), if there is one.
  const moveCam = (dx: number, dz: number): void => pickCam(camToward(me.cam, dx, dz));
  // At the desk: the number keys pick a camera, the arrows or WASD move to the next room that way on the plan, and Esc
  // or X gets up. Returns whether the key was one of those.
  function camKey(code: string): boolean {
    const n = /^(?:Digit|Numpad)(\d)$/.exec(code)?.[1],
      way = CAM_WAYS[code];
    if (n !== undefined) pickCam(Number(n) - 1);
    else if (way) moveCam(...way);
    else if (code === 'Escape' || code === 'KeyX') stand();
    else return false;
    return true;
  }
  function pause(): void {
    me.paused = true;
    keys.clear();
    if (mouseLocked) document.exitPointerLock();
  }
  // A flat guard shouts. The room rate-limits it too.
  function call(): void {
    if (!playing() || !me.flat || performance.now() - lastCall < F.CALL_GAP * 1000) return;
    lastCall = performance.now();
    send({ t: 'call' });
  }
  // A flat guard steps through the standing teammates' views, then back to their own.
  function watchNext(): void {
    if (!playing() || !me.flat) return;
    const ids = currentState()
      .players.filter(p => !p.flat && p.id !== game.myId && isPlaced(p))
      .map(p => p.id);
    // Watching nobody starts at the first teammate, and after the last comes their own view again.
    const at = me.watch === null ? -1 : ids.indexOf(me.watch);
    me.watch = ids[at + 1] ?? null;
  }

  // Keys that do one thing when pressed, by KeyboardEvent.code.
  const PRESS: Record<string, () => void> = { KeyF: toggleTorch, KeyQ: call, Space: watchNext, KeyC: togglePhone, KeyR: toggleZoom, KeyG: throwToy };
  addEventListener('keydown', e => {
    if (typing(e) || !playing()) return;
    // Without a locked pointer the browser does not turn Esc into a pause, so do it here; Enter comes back.
    if (me.paused) {
      if (e.code === 'Enter' || e.code === 'NumpadEnter') {
        e.preventDefault();
        keysLive = true;
        me.pad = false;
        resume();
      }
      return;
    }
    // Hands in a box: the box gets first go at the key, and what it takes goes no further. So W A S D choose and do
    // not walk, Space is not a flat guard's key, and Esc or X lets go of the box and does not pause. With the pointer
    // locked Esc is the browser's: it gives the mouse back, and pointerlockchange lets go of the box.
    // The box keeps a key it took until the key comes up. Otherwise the repeats of a held W would walk the guard off
    // when the box shut, and those of E would open the box again before the room had cleared the fault.
    const taken = boxKeys.has(e.code);
    if (taken || (me.task && !(e.code === 'Escape' && mouseLocked) && task.key(e.code, e.repeat))) {
      boxKeys.add(e.code);
      e.preventDefault();
      me.pad = false;
      return;
    }
    if (me.cam >= 0 && camKey(e.code)) {
      e.preventDefault();
      keysLive = true;
      me.pad = false;
      return;
    }
    if (e.code === 'Escape' && !mouseLocked) {
      pause();
      return;
    }
    if (GAME_KEYS.test(e.code)) {
      keysLive = true;
      me.pad = false;
    }
    if (!e.repeat) PRESS[e.code]?.();
    if (e.code === 'Space' || e.code === 'Tab' || e.code.startsWith('Arrow')) e.preventDefault();
    keys.add(e.code);
  });
  addEventListener('keyup', e => {
    if (me.task) task.keyUp(e.code); // the valve is held open only as long as its key
    boxKeys.delete(e.code);
    keys.delete(e.code);
  });
  // No keyup arrives for a key let go while the window is away.
  addEventListener('blur', () => {
    keys.clear();
    boxKeys.clear();
  });
  canvas.addEventListener('click', () => {
    unlockAudio();
    if (me.cam >= 0) return; // the feed is under the cursor: cams.ts has the buttons
    if (!mouseLocked) resume();
    else toggleTorch();
  });
  // The right button throws a Mini Biggs, and must not open the browser's menu.
  canvas.addEventListener('mousedown', e => {
    if (e.button === 2 && mouseLocked) throwToy();
  });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  document.addEventListener('pointerlockchange', () => {
    const was = mouseLocked;
    mouseLocked = document.pointerLockElement === canvas;
    if (mouseLocked) gpLive = me.pad = false;
    // Esc, or the browser, took the mouse away in the middle of a night: that is a pause.
    // Esc with hands in a box lets go of the box, not the night.
    if (was && !mouseLocked) {
      keys.clear();
      if (me.task) letGo();
      else if (playing() && me.cam < 0) me.paused = true; // sitting down at the desk lets the mouse go on purpose
    }
  });
  addEventListener('mousemove', e => {
    if (mouseLocked) look(e.movementX, e.movementY);
  });

  // Arrow keys: left and right turn, up and down look up and down, easing in so a tap is a small nudge.
  function arrowLook(dt: number): void {
    const right = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0),
      down = (keys.has('ArrowDown') ? 1 : 0) - (keys.has('ArrowUp') ? 1 : 0);
    if (!right && !down) {
      arrowHeld = 0;
      return;
    }
    arrowHeld += dt;
    const k = Math.min(1, 0.3 + (0.7 * arrowHeld) / ARROW_RAMP) * dt;
    turn(right * ARROW.turn * k, down * ARROW.tilt * k);
  }

  function pollPad(dt: number): void {
    const g = [...(navigator.getGamepads?.() || [])].find(g => g?.connected && g.mapping === 'standard');
    Object.assign(gp, { fwd: 0, strafe: 0, sprint: false, use: false });
    if (!g) return;
    // The standard mapping has four axes, and axis() is only asked for 0 to 3. One that is not there is centred.
    const axis = (i: number): number => {
        const v = g.axes[i] ?? 0;
        return Math.abs(v) > GP.dead ? v : 0;
      },
      down = (i: number): boolean => !!g.buttons[i]?.pressed,
      hit = (i: number): boolean => down(i) && !gpWas[i];
    if (hit(GP.pause)) {
      if (me.paused || !me.locked) {
        gpLive = me.pad = true;
        me.paused = false;
      } else pause();
    } else if (!me.paused && g.buttons.some((b, i) => b.pressed && !gpWas[i])) gpLive = me.pad = true; // any button takes over from the mouse
    if (gpLive && !me.paused && me.task) {
      // Hands in a box: the stick and d-pad choose, A works it, B lets go.
      const sx = axis(0),
        sy = axis(1),
        was = gp.stick || [0, 0];
      const stick: [number, number] = [Math.abs(sx) > 0.6 ? Math.sign(sx) : 0, Math.abs(sy) > 0.6 ? Math.sign(sy) : 0];
      const flick: [number, number] | null = stick[0] !== was[0] && stick[0] ? [stick[0], 0] : stick[1] !== was[1] && stick[1] ? [0, stick[1]] : null;
      gp.stick = stick;
      turn(axis(2) * GP.look * dt, axis(3) * GP.look * dt);
      task.pad(DPAD.find(([b]) => hit(b))?.[1] ?? flick, down(GP.use), !!gpWas[GP.use], hit(GP.phone));
    } else if (gpLive && !me.paused && me.cam >= 0) {
      // At the desk: the d-pad moves round the plan as the arrows do, the shoulders step through the cameras in
      // order, and A or B gets up.
      for (const [b, way] of DPAD) if (hit(b)) moveCam(...way);
      if (hit(GP.sprint)) stepCam(-1);
      if (hit(GP.watch)) stepCam(1);
      if (hit(GP.phone)) stand();
      gp.use = down(GP.use);
    } else if (gpLive && !me.paused) {
      Object.assign(gp, { fwd: -axis(1), strafe: axis(0), sprint: down(GP.sprint), use: down(GP.use) });
      turn(axis(2) * GP.look * dt, axis(3) * GP.look * dt);
      if (hit(GP.torch)) toggleTorch();
      if (hit(GP.call)) call();
      if (hit(GP.watch)) watchNext();
      if (hit(GP.phone)) togglePhone();
      if (hit(GP.zoom)) toggleZoom();
      if (hit(GP.toss)) throwToy();
    }
    gpWas = g.buttons.map(b => b.pressed);
  }

  // A headset. The head looks and the player's own steps walk the guard (as far as the walls allow). Left stick:
  // walk, where the head faces. Left grip (or the stick pressed): run. X: the phone. Y: the map's zoom. Right stick:
  // turn, a snap at a time; pressed, it measures the player's height again. Right trigger: use. A: the torch.
  // B: throw the Mini Biggs. Flat on the floor, A calls out and B looks through the next teammate. At the camera
  // desk the left stick changes camera and B gets up.
  function pollVR(S: State, dt: number): void {
    Object.assign(gp, { fwd: 0, strafe: 0, sprint: false, use: false });
    me.paused = false;
    const { dx, dz } = vr.drift(),
      standing = S.phase === 'play' && !me.flat && me.hid < 0 && me.cam < 0;
    if (standing) {
      lean.x = lean.z = 0;
      if (Math.hypot(dx, dz) < 1) slide(me, dx, dz, PLAYER_R, S.doors);
    } else {
      lean.x += dx;
      lean.z += dz;
      const far = Math.hypot(lean.x, lean.z);
      if (far > LEAN) {
        lean.x *= LEAN / far;
        lean.z *= LEAN / far;
      }
    }
    me.yaw = vr.head.yaw;
    me.pitch = vr.head.pitch;
    const [lx, ly] = vr.stick('left'),
      [rx] = vr.stick('right');
    if (Math.abs(rx) < 0.3) turned = false;
    else if (Math.abs(rx) > 0.6 && !turned) {
      turned = true;
      snap = -Math.sign(rx) * SNAP;
    }
    if (vr.hit('right', 'stick')) vr.resetHeight();
    // A push of the left stick, for choosing with: [dx, dy] as it goes over, up being away from the player.
    const stick: [number, number] = [Math.abs(lx) > 0.6 ? Math.sign(lx) : 0, Math.abs(ly) > 0.6 ? Math.sign(ly) : 0];
    const dir: [number, number] | null = stick[0] !== stickWas[0] && stick[0] ? [stick[0], 0] : stick[1] !== stickWas[1] && stick[1] ? [0, stick[1]] : null;
    stickWas = stick;
    if (me.task) {
      // Hands in a box: the left stick chooses, the trigger works it, B lets go.
      task?.pad(dir, vr.down('right', 'trigger'), vr.was('right', 'trigger'), vr.hit('right', 'b'));
    } else if (me.cam >= 0) {
      // At the desk: the left stick moves round the plan as the arrows do, and the trigger or B gets up.
      if (dir) moveCam(...dir);
      if (vr.hit('right', 'b')) stand();
      gp.use = vr.down('right', 'trigger');
    } else {
      // The arms pumping runs, as they would: each hand's speed up or down, both tracked.
      const pump = vr.tracked('left') && vr.tracked('right') ? (Math.abs(vr.vel('left').y) + Math.abs(vr.vel('right').y)) / 2 : 0;
      swing += (pump - swing) * Math.min(1, dt * SWING.ease);
      swingRun = swing > (swingRun ? SWING.off : SWING.on);
      Object.assign(gp, { fwd: -ly, strafe: lx, sprint: swingRun, use: vr.down('right', 'trigger') });
      if (me.flat) {
        if (vr.hit('right', 'a')) call();
        if (vr.hit('right', 'b')) watchNext();
      } else {
        if (vr.hit('right', 'a')) toggleTorch();
        // A throw where the torch points, for a room too small to swing an arm in.
        if (vr.hit('right', 'b')) throwToy();
        if (vr.hit('left', 'a')) {
          togglePhone();
          wrist.up = false; // the phone is the button's now, not the wrist's
        }
        if (vr.hit('left', 'b')) toggleZoom();
        pitch(S);
        glance(dt);
      }
    }
    if (me.flat || me.hid >= 0 || me.task || me.cam >= 0) me.toyUp = false;
    Object.assign(aim, vr.aim('right'));
  }

  /* ---------- in a headset, with the body ---------- */
  // Some things are done with the hands and arms instead of the trigger: the Mini Biggs is thrown by throwing it
  // (pitch), the phone comes up when the left wrist is raised to be looked at (glance), and the crank, the charger and
  // a flat friend each have their own (gesture, from use). Each gives the hand a kick of rumble as it takes.

  // The Mini Biggs: gripped in the left hand (left grip), then let go of mid-throw. Where it goes is the hand's speed
  // as it let go: its heading, and how far, as a ball thrown at that speed and angle would carry, times THROWN.reach, so a
  // good overarm throw goes a room or two. A hand let go of without a throw puts it back in the pocket.
  function pitch(S: State): void {
    const mine = myPlayer(S),
      grip = vr.down('left', 'squeeze') && vr.tracked('left');
    if (me.toyUp && !grip) {
      me.toyUp = false;
      const v = vr.vel('left'),
        flat = Math.hypot(v.x, v.z);
      if (flat < THROWN.min) return;
      const up = Math.max(THROWN.low, Math.min(THROWN.high, Math.atan2(v.y, flat))),
        speed = Math.hypot(flat, v.y),
        carry = (THROWN.reach * speed * speed * Math.sin(2 * up)) / 9.8;
      throwAt(Math.atan2(v.x, v.z), Math.max(THROWN.near, Math.min(TOY.range, carry)));
      vr.buzz('left', 0.5, 40);
      return;
    }
    // Only a hand that has one, not with the phone in it, and not when the grip is for the crank or a friend in reach.
    const busy = me.target?.grip !== undefined && me.target.what !== 'charge';
    if (grip && !me.toyUp && vr.hit('left', 'squeeze') && mine?.toy && !me.ph && !busy) {
      me.toyUp = true;
      vr.buzz('left', 0.2, 20);
    }
  }

  // The left wrist raised in front of the face, as to read a watch, brings the phone up; lowered, it goes down
  // again. A phone put up with the button stays up until the button.
  const wrist = { up: false, for: 0 };
  function glance(dt: number): void {
    const h = vr.head,
      p = vr.pos('left'),
      ahead = (p.x - h.x) * Math.sin(h.yaw) + (p.z - h.z) * Math.cos(h.yaw),
      raised =
        vr.tracked('left') &&
        !me.toyUp &&
        ahead > WRIST.ahead &&
        Math.hypot(p.x - h.x, p.z - h.z) < WRIST.near &&
        p.y > h.y - WRIST.below &&
        vr.aim('left').pitch > WRIST.tilt;
    wrist.for = raised === (me.ph && wrist.up) ? 0 : wrist.for + dt;
    if (raised && !me.ph && wrist.for > WRIST.wait) {
      togglePhone();
      wrist.up = me.ph;
      wrist.for = 0;
    } else if (!raised && me.ph && wrist.up && wrist.for > WRIST.wait * 1.5) {
      me.ph = wrist.up = false;
      wrist.for = 0;
    }
  }

  // The crank: a hand gripping near the handle and going round it. Its turn is measured round where the hand has
  // been lately (the middle of its circle), in the upright plane across the generator, and the handle turns while it
  // keeps up WIND.rate radians a second.
  // A hand that can take hold of something: not the left while it holds a Mini Biggs.
  const free = (k: 'left' | 'right'): boolean => vr.tracked(k) && !(k === 'left' && me.toyUp);
  const wind = { u: 0, v: 0, angle: null as number | null, rate: 0, turned: 0, hand: null as 'left' | 'right' | null };
  const handle = new THREE.Vector3(),
    dock = new THREE.Vector3();
  function winding(dt: number): boolean {
    grips.crank().getWorldPosition(handle);
    const across = GENERATOR.face + Math.PI / 2,
      hand =
        (['left', 'right'] as const).find(k => k === wind.hand && vr.down(k, 'squeeze')) ??
        (['left', 'right'] as const).find(k => free(k) && vr.down(k, 'squeeze') && vr.pos(k).distanceTo(handle) < WIND.reach);
    if (!hand || vr.pos(hand).distanceTo(handle) > WIND.reach * 1.5) {
      Object.assign(wind, { angle: null, rate: 0, hand: null });
      return false;
    }
    const p = vr.pos(hand),
      u = (p.x - handle.x) * Math.sin(across) + (p.z - handle.z) * Math.cos(across),
      v = p.y - handle.y;
    if (wind.hand !== hand) Object.assign(wind, { u, v, angle: null, rate: 0, hand });
    // The circle's middle follows the hand slowly, so it settles where the hand goes round.
    const k = Math.min(1, dt * WIND.settle);
    wind.u += (u - wind.u) * k;
    wind.v += (v - wind.v) * k;
    const a = Math.atan2(v - wind.v, u - wind.u),
      r = Math.hypot(u - wind.u, v - wind.v);
    const step = wind.angle === null || r < WIND.radius ? 0 : Math.abs(angDiff(a, wind.angle));
    wind.angle = a;
    wind.rate += (step / Math.max(dt, 1e-3) - wind.rate) * Math.min(1, dt * 6);
    wind.turned += step;
    if (wind.turned > Math.PI / 2) {
      wind.turned = 0;
      vr.buzz(hand, 0.3, 15); // the ratchet's click each quarter turn
    }
    return wind.rate > WIND.rate;
  }

  // The headset's ways for the targets that have one (Target.grip), in place of the trigger. Peeling a friend is a
  // hold, as the use key is, but with a hand on them, and finishes with the hand pulled up.
  const peelHold = { hand: null as 'left' | 'right' | null, y: 0, beat: 0 };
  function gesture(S: NightState, t: Target, dt: number): void {
    if (t.what === 'crank') {
      if (crankFree(S) && S.power < 100 && winding(dt)) me.act = 'crank';
      return;
    }
    if (t.what === 'charge') {
      grips.dock.getWorldPosition(dock);
      if (vr.tracked('right') && vr.pos('right').distanceTo(dock) < DOCKED) {
        if (!docked) vr.buzz('right', 0.5, 30); // it clicks into the dock
        docked = true;
        me.act = 'charge';
      } else docked = false;
      return;
    }
    if (t.what !== 'peel') return;
    const hand =
      (['left', 'right'] as const).find(k => k === peelHold.hand && vr.down(k, 'squeeze')) ??
      (['left', 'right'] as const).find(k => {
        const p = vr.pos(k);
        return free(k) && vr.down(k, 'squeeze') && Math.hypot(p.x - t.at.x, p.z - t.at.z) < PEEL.reach && p.y < EYE - PEEL.low;
      });
    if (!hand) {
      peelHold.hand = null;
      me.hold = 0;
      return;
    }
    if (peelHold.hand !== hand) Object.assign(peelHold, { hand, y: vr.pos(hand).y, beat: 0 });
    me.hold = Math.min(t.hold, me.hold + dt);
    peelHold.beat += dt;
    if (peelHold.beat > 0.5) {
      peelHold.beat = 0;
      vr.buzz(hand, 0.25, 25);
    }
    if (me.hold >= t.hold && vr.pos(hand).y > peelHold.y + PEEL.lift) {
      send({ t: 'use', what: 'peel', id: t.id });
      vr.buzz(hand, 0.8, 80);
      Object.assign(peelHold, { hand: null });
      me.hold = 0;
    }
  }
  let docked = false;

  // The nearest thing in reach and roughly in front, except that a flat friend in reach always wins. { what, label, hold, ... }
  // hold: seconds to hold the use key, 0 for a tap, -1 for as long as you hold it.
  function findTarget(S: NightState, mine: Guard): Target | null {
    // In a locker the one thing in reach is the way out.
    if (mine.hid >= 0) return { what: 'hide', i: mine.hid, at: defined(HIDES[mine.hid], `locker ${mine.hid}`).at, label: 'Step out of the locker', hold: 0 };
    // At the desk, the same: getting up.
    if (me.cam >= 0) return { what: 'cams', at: DESK, label: 'Get up from the cameras', hold: 0 };
    const list: Target[] = [];
    // S.faults has one entry per box.
    for (const [i, at] of BOXES.entries()) {
      const f = S.faults[i];
      if (f) list.push({ what: 'fix', i, at, label: faultName(f.k), hold: 0 });
    }
    if (S.power > 0)
      for (const k of DOORS) list.push({ what: 'door', k, at: PANELS[k], label: `${S.doors[k] ? 'Open' : 'Shut'} the ${DOOR_NAME[k]}`, hold: 0 });
    // S.bats holds BATTERY_SPOTS indices.
    if (mine.bat < 1)
      for (const i of S.bats) list.push({ what: 'bat', i, at: defined(BATTERY_SPOTS[i], `battery spot ${i}`), label: 'Take the battery', hold: 0 });
    for (const p of S.players)
      if (p.flat && p.id !== game.myId)
        list.push({
          what: 'peel',
          id: p.id,
          at: p,
          label: `Peel ${p.name} off the floor`,
          hold: F.PEEL_HOLD,
          grip: me.hold >= F.PEEL_HOLD ? `Pull ${p.name} up` : `Reach down, grip ${p.name} and hold on`,
        });
    // An overheated generator's handle will not turn for a while: a tap target that does nothing, like a full one.
    const stuck = !crankFree(S);
    list.push({
      what: 'crank',
      at: GENERATOR,
      label: stuck ? 'The handle is locked' : S.power >= 100 ? 'The generator is full' : 'Crank the generator',
      hold: stuck || S.power >= 100 ? 0 : -1,
      ...(stuck || S.power >= 100 ? {} : { grip: 'Grip the handle and wind it round' }),
    });
    if (S.power > 0 && mine.bat < 1) list.push({ what: 'charge', at: CHARGER, label: 'Charge the torch', hold: -1, grip: 'Hold the torch in the dock' });
    // Sitting down at the desk while the booth phone rings answers it (the sim's encounters.ts).
    if (S.power > 0) list.push({ what: 'cams', at: DESK, label: S.ring >= 0 ? 'Answer the phone' : 'Watch the cameras', hold: 0 });
    // With empty hands the board is for reading, and with a page in them for pinning it (below).
    for (const id of mine.paper === undefined ? (['log', 'fax', 'board'] as const) : (['log', 'fax'] as const))
      list.push({ what: 'read', id, at: id === 'board' ? BOARD : PAPER_AT[id], label: me.read === id ? 'Stop reading' : `Read ${PAPERS[id].name}`, hold: 0 });
    // Any Mini Biggs on the floor, into empty hands.
    if (!mine.toy) for (const t of S.toys) if (S.t >= t.land) list.push({ what: 'toy', id: t.id, at: t, label: 'Pick up the Mini Biggs', hold: 0 });
    // The log's pages on the floor, into empty hands, and the one in hand onto the board.
    if (mine.paper === undefined)
      for (const q of S.papers) list.push({ what: 'page', id: q.id, at: paperAt(S, q), label: `Pick up the ${kind(q.id)}`, hold: 0 });
    else list.push({ what: 'pin', at: BOARD, label: `Pin ${paperName(mine.paper, 'the')} to the board`, hold: 0 });
    // The booth's carton, while it has any left.
    if (!mine.toy && S.toyBox > 0) list.push({ what: 'carton', at: TOY_BOX, label: `Take a Mini Biggs from the box (${S.toyBox} left)`, hold: 0 });
    HIDES.forEach((h, i) => {
      if (!S.players.some(p => p.hid === i)) list.push({ what: 'hide', i, at: h.at, label: 'Hide in the locker', hold: F.HIDE_HOLD });
    });
    // A flat friend in reach beats anything else in reach, however close the other thing is.
    let best: Target | null = null,
      bd = F.REACH - 0.2,
      peel: Target | null = null,
      pd = bd;
    for (const t of list) {
      const dx = t.at.x - me.x,
        dz = t.at.z - me.z,
        d = Math.hypot(dx, dz);
      // In front of the guard: where they look, or in a headset where the right hand points as well.
      const ahead = (yaw: number): boolean => (dx * Math.sin(yaw) + dz * Math.cos(yaw)) / d > 0.45;
      if (!(d < 0.9 || ahead(me.yaw) || (me.vr && ahead(aim.yaw)))) continue;
      if (t.what === 'peel' && d < pd) {
        pd = d;
        peel = t;
      }
      if (d < bd) {
        bd = d;
        best = t;
      }
    }
    return peel || best;
  }

  function use(S: NightState, dt: number): void {
    const t = me.target,
      held = keys.has('KeyE') || pad.use || gp.use;
    me.act = '';
    if (me.task) {
      // Hands in the box until the job is done or let go. Fixed by someone else, or out of reach: let go.
      const f = S.faults[me.task.i],
        box = defined(BOXES[me.task.i], `box ${me.task.i}`);
      if (!f || f.at !== me.task.at || dist(box, me) > F.REACH) letGo();
      else {
        me.act = 'fix';
        return;
      }
    }
    if (!held) usedTap = false;
    if (t?.what === 'fix' && held && !usedTap) {
      // A fault is a minigame, not a hold: open the panel.
      usedTap = true;
      me.hold = 0;
      // findTarget built t this frame (with hands in a box it is stale, but then usedTap is still set from opening
      // the box and this branch is skipped), and it makes a fix target only from an open fault in S.faults.
      const f = defined(S.faults[t.i], `fault ${t.i}`);
      me.task = { i: t.i, at: f.at };
      task.open(
        t.i,
        f.k,
        () => {
          send({ t: 'use', what: 'fix', i: t.i });
          me.task = null;
        },
        () => {
          me.task = null;
        }
      );
      me.act = 'fix';
      return;
    }
    if (me.vr && t?.grip) {
      gesture(S, t, dt);
      return;
    }
    if (!t || !held) {
      me.hold = 0;
      return;
    }
    // Held for as long as the key is down: the crank and the charger, the only targets with hold -1.
    if (t.hold < 0) {
      if (t.what === 'crank' || t.what === 'charge') me.act = t.what;
      return;
    }
    if (usedTap) return;
    me.hold += dt;
    if (me.hold >= t.hold) {
      // The desk is this browser's alone. A full generator is a tap target that does nothing, so it sends nothing.
      if (t.what === 'cams') {
        if (me.cam >= 0) stand();
        else sit();
      } else if (t.what === 'read') me.read = me.read === t.id ? null : t.id;
      else if (t.what !== 'crank' && t.what !== 'charge') send({ t: 'use', what: t.what, i: t.i, k: t.k, id: t.id });
      me.hold = 0;
      usedTap = true;
    }
  }

  function walk(S: State, dt: number): void {
    const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0) + pad.fwd + gp.fwd;
    const s = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0) + pad.strafe + gp.strafe;
    const len = Math.hypot(f, s);
    // With the phone up: no running, and a slower walk (F.PHONE_WALK).
    const wantSprint = (keys.has('ShiftLeft') || keys.has('ShiftRight') || pad.sprint || gp.sprint) && f > 0 && me.act === '' && !me.ph;
    me.sp = wantSprint && me.stam > 0 && len > 0;
    if (me.sp) {
      me.stam = Math.max(0, me.stam - STAMINA.drain * dt);
      sinceSprint = 0;
    } else rest(dt);
    me.moving = 0;
    if (!len || me.act === 'crank' || me.task || me.cam >= 0) return;
    const speed = ((me.sp ? F.SPRINT : F.WALK * (me.ph ? F.PHONE_WALK : 1)) * Math.min(1, len) * dt) / len;
    const sin = Math.sin(me.yaw),
      cos = Math.cos(me.yaw);
    // right of forward (sin, cos) is (-cos, sin)
    me.moving = slide(me, (f * sin - s * cos) * speed, (f * cos + s * sin) * speed, PLAYER_R, S.doors);
    me.bob += dt * (me.sp ? 13 : 8.5) * me.moving;
  }

  return {
    me,
    pad,
    torch,
    // The minigame panel to open from here on: the page's, or the headset's (app.ts).
    setTask(t: Task): void {
      task = t;
    },
    toggleTorch,
    togglePhone,
    toggleZoom,
    throwToy,
    look,
    pause,
    resume,
    call,
    watchNext,
    letGo,
    pickCam,
    stand,
    // Put the guard where the room says they are: the start of a night, or after joining.
    reset(mine: Player): void {
      letGo();
      Object.assign(me, {
        x: mine.x,
        z: mine.z,
        yaw: mine.yaw ?? Math.PI,
        pitch: 0,
        on: false,
        ph: false,
        stam: 1,
        bob: 0,
        hold: 0,
        paused: false,
        watch: null,
        hid: -1,
        cam: -1,
      });
    },
    update(S: State, dt: number, now: number): void {
      const mine = myPlayer(S);
      if (!mine || !isPlaced(mine)) return;
      // Peeled up: stand looking ahead, not at the ceiling the catch left the camera facing.
      if (me.flat && !mine.flat) me.pitch = 0;
      me.flat = mine.flat;
      // Into a locker, or out of one: the room has moved us to the floor in front of its doors.
      const hid = mine.hid,
        locker = HIDES[hid];
      if (hid !== me.hid) {
        me.hid = hid;
        if (locker) Object.assign(me, { x: locker.at.x, z: locker.at.z, yaw: locker.face, pitch: 0, on: false, sp: false, moving: 0 });
        else if (!me.flat) {
          me.x = mine.x;
          me.z = mine.z;
        }
      }
      me.vr = vr.active;
      snap = 0;
      if (me.vr) pollVR(S, dt);
      else {
        pollPad(dt);
        arrowLook(dt);
      }
      if (locker && !me.vr) {
        // Looking out through the slats: only so far round, up or down.
        me.yaw = locker.face + Math.max(-LOCKER_LOOK.yaw, Math.min(LOCKER_LOOK.yaw, angDiff(me.yaw, locker.face)));
        me.pitch = Math.max(-LOCKER_LOOK.pitch, Math.min(LOCKER_LOOK.pitch, me.pitch));
      }
      // The screens between nights need the mouse back.
      if (S.phase !== 'play') {
        me.paused = false;
        me.cam = -1;
        me.read = null;
        letGo();
        if (mouseLocked) document.exitPointerLock();
      }
      me.locked = me.vr || ((mouseLocked || me.touch || gpLive || keysLive || me.cam >= 0) && !me.paused);
      if (!me.vr) Object.assign(aim, { yaw: me.yaw, pitch: me.pitch });
      if (!S.players.some(p => p.id === me.watch && !p.flat) || !me.flat) me.watch = null;
      if (S.phase === 'play' && isNight(S)) {
        if (me.flat || me.paused) {
          me.act = '';
          me.target = null;
          me.sp = false;
          me.hold = 0;
          me.moving = 0;
          if (me.flat) {
            me.on = me.ph = false;
            me.cam = -1;
            letGo();
          }
        } else {
          // A door shut on top of us, or the room put us somewhere else.
          if (!walkable(me.x, me.z, PLAYER_R * 0.5, S.doors)) {
            me.x = mine.x;
            me.z = mine.z;
          }
          if (!me.task) me.target = findTarget(S, mine);
          use(S, dt);
          if (me.cam >= 0) me.act = 'cams'; // the room gives a guard caught at the desk a start, as at a breaker box
          if (locker) {
            // Standing still in the dark: the torch is off and the breath comes back.
            me.on = me.sp = false;
            me.act = '';
            me.moving = 0;
            me.x = locker.at.x;
            me.z = locker.at.z;
            rest(dt);
          } else walk(S, dt);
          if (me.task) task.tick(dt);
          if (mine.bat <= 0) me.on = me.ph = false;
        }
        // Walked off, or looking at something else: the paper goes down.
        if (me.target?.what !== 'read' || me.target.id !== me.read) me.read = null;
        if (now - lastSend > SEND_MS) {
          lastSend = now;
          // What the host and the other guards know of a guard is one direction. With the torch on it is the beam's,
          // which is what the mascots answer to (sim.ts beamOn); in a headset that is the hand's, not the head's.
          const facing = me.on ? aim : me;
          send({ t: 'p', x: me.x, z: me.z, yaw: facing.yaw, pitch: facing.pitch, on: me.on, ph: me.ph, sp: me.sp, act: me.act });
        }
      }
      // Low battery: the beam dims and stutters.
      const bat = mine.bat,
        weak = bat < 0.15 ? (Math.sin(now * 0.05) > -0.2 ? 0.5 : 0.1) : 1;
      torch.intensity = me.on && bat > 0 ? TORCH_FULL * weak * (0.55 + 0.45 * Math.min(1, bat * 3)) : 0;
      // With the phone up, or hands in a box, the torch hangs, lighting the floor a step ahead (and holding nothing: sim.ts beamOn).
      drop += ((me.ph || me.task ? 1 : 0) - drop) * Math.min(1, dt * 8);
      // The beam leaves from beside the eye, or in a headset from the right hand, along the way it points.
      const hand = me.vr && vr.tracked('right') ? vr.right : camera;
      if (torch.parent !== hand) hand.add(torch, torch.target);
      if (hand === camera) {
        torch.position.set(0.22, -0.18, 0);
        torch.target.position.set(0.05, -0.05 - 2.4 * drop, -3 + 1.2 * drop);
      } else {
        torch.position.set(0, 0, -0.06);
        torch.target.position.set(0, 0, -3);
      }
      const y = me.flat ? FLAT_EYE : EYE + Math.sin(me.bob) * 0.045,
        eyeX = locker ? locker.x + Math.sin(locker.face) * LOCKER_LOOK.eye : me.x,
        eyeZ = locker ? locker.z + Math.cos(locker.face) * LOCKER_LOOK.eye : me.z;
      if (me.vr) {
        // The headset has the camera. What is set here is where in the building the player's head is.
        if (locker && !me.flat) vr.seat(eyeX + lean.x, eyeZ + lean.z, { turn: snap });
        else if (me.flat) vr.seat(me.x + lean.x, me.z + lean.z, { turn: snap, down: EYE - VR_FLAT_EYE });
        else vr.seat(me.x, me.z, { turn: snap });
        return;
      }
      if (locker && !me.flat) camera.position.set(eyeX, EYE - 0.05, eyeZ);
      else camera.position.set(me.x, y, me.z);
      camera.rotation.set(me.flat ? Math.max(0.3, me.pitch) : me.pitch, me.yaw + Math.PI, 0, 'YXZ');
    },
  };
}
