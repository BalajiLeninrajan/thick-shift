// The headset. With a WebXR session running (a Meta Quest's browser, say), the picture goes to the headset in
// stereo, the guard's head is the player's own, and the two controllers are their hands.
//
// Nothing in the scene is parented to a rig. The session's reference space is offset instead (seat), so the camera
// and the controllers three.js updates are in the building's own coordinates, as the rest of the game expects of
// camera.position. three.js reads the poses for a frame before the game's tick runs, so a seat set in one frame is
// what the next is drawn from: a step with the stick is seen a frame late, and the head's own movement never is.
//
// What the controllers do is decided in player.ts; this file only reports them (pad) and where things are (head,
// left, right).

import { EYE } from '@thick-shift/sim/map';
import * as THREE from 'three';

// The xr-standard gamepad mapping, which a Touch controller follows: its buttons and its stick's axes.
const BTN = { trigger: 0, squeeze: 1, stick: 3, a: 4, b: 5 } as const;
export type VRButton = keyof typeof BTN;
export type Hand = 'left' | 'right';
const AXIS = { x: 2, y: 3 },
  DEAD = 0.15;
// Draw at this much of the headset's own resolution: the scene is lit per pixel and a Quest has few to spare.
const SCALE = 0.85;
// How far the floor may be moved to bring a player's eye to the guard's (EYE): up for someone sitting down.
const LIFT = { min: -0.35, max: 0.9 };
// How high off the floor a flat guard's eye is in a headset, where the view cannot be tipped up for them.
export const VR_FLAT_EYE = 0.4;
const FADE = 12; // per second: the blackout comes and goes in about a tenth of a second
// A hand's speed is read over the last this many milliseconds of its path (vel), long enough to smooth out tracking
// jitter and short enough to be the speed it let go at.
const TRAIL_MS = 90;

// A controller's rumble, where the browser has one: WebXR gives each a GamepadHapticActuator with pulse (a Quest's
// browser does), which lib.dom leaves out.
type Rumble = { pulse?: (value: number, ms: number) => Promise<boolean> };

interface HandState {
  aim: THREE.Group; // the pointing ray: -Z is where the controller points
  pad: Gamepad | null;
  now: boolean[];
  was: boolean[];
  trail: { t: number; x: number; y: number; z: number }[]; // where the hand has been, newest last, for vel
}

export function createVR(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, stage: HTMLElement) {
  const xr = renderer.xr;
  xr.enabled = true;
  xr.setReferenceSpaceType('local-floor');
  xr.setFramebufferScaleFactor(SCALE);
  xr.setFoveation(1);

  const hand = (): HandState => ({ aim: new THREE.Group(), pad: null, now: [], was: [], trail: [] });
  const hands: Record<Hand, HandState> = { left: hand(), right: hand() };
  hands.left.aim.name = 'left hand';
  hands.right.aim.name = 'right hand';
  hands.left.aim.userData.headset = hands.right.aim.userData.headset = true; // not for a security camera's picture (cams.ts)
  scene.add(hands.left.aim, hands.right.aim);
  hands.left.aim.visible = hands.right.aim.visible = false;
  // three.js numbers the controllers in the order they turn up, which is not by hand. Each says which it is as it
  // connects, and from then on its pose is copied to that hand's group.
  const sources: { ray: THREE.Object3D; hand: Hand | null }[] = [0, 1].map(i => {
    const ray = xr.getController(i),
      slot: { ray: THREE.Object3D; hand: Hand | null } = { ray, hand: null };
    scene.add(ray);
    ray.addEventListener('connected', e => {
      const src = e.data;
      slot.hand = src.handedness === 'left' || src.handedness === 'right' ? src.handedness : null;
      if (slot.hand) hands[slot.hand].pad = src.gamepad ?? null;
    });
    ray.addEventListener('disconnected', () => {
      if (slot.hand) {
        hands[slot.hand].pad = null;
        hands[slot.hand].aim.visible = false;
      }
      slot.hand = null;
    });
    return slot;
  });

  // The blackout: a small black ball round the head, drawn over everything. A cut from one place to another goes
  // through it, so the eye never sees the world jump.
  const shade = new THREE.Mesh(
    new THREE.SphereGeometry(0.3, 12, 8),
    new THREE.MeshBasicMaterial({ color: 0, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, depthWrite: false, fog: false })
  );
  shade.name = 'blackout';
  shade.renderOrder = 1000;
  shade.frustumCulled = false;
  shade.visible = false;
  camera.add(shade);
  let dark = 0,
    wantDark = 0,
    clock = 0; // seconds of session, for the hands' trails

  // The seat: where the reference space's origin (the middle of the player's floor) is in the building, and which
  // way it is turned. lift raises it so that a player's eye is at the guard's.
  const rig = { x: 0, y: 0, z: 0, yaw: 0 };
  let base: XRReferenceSpace | null = null,
    lift: number | null = null,
    seated: { x: number; z: number } | null = null, // null until the first seat of a session
    dirty = false;
  const head = { x: 0, y: EYE, z: 0, yaw: Math.PI, pitch: 0 },
    dir = new THREE.Vector3(),
    vel = new THREE.Vector3(),
    q = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0),
    listeners: ((on: boolean) => void)[] = [];

  // Tell three.js where the reference space now is. A point p in the player's room is at rig + turn(p) in the
  // building, so the offset space's origin, seen from the room, is the inverse of that.
  function apply(): void {
    if (!base || !dirty) return;
    dirty = false;
    const c = Math.cos(-rig.yaw),
      s = Math.sin(-rig.yaw);
    // turn(-yaw) of -rig
    const x = -(c * rig.x + s * rig.z),
      z = -(-s * rig.x + c * rig.z);
    q.setFromAxisAngle(up, -rig.yaw);
    xr.setReferenceSpace(base.getOffsetReferenceSpace(new XRRigidTransform({ x, y: -rig.y, z }, { x: q.x, y: q.y, z: q.z, w: q.w })));
  }

  xr.addEventListener('sessionstart', () => {
    base = xr.getReferenceSpace();
    lift = seated = null;
    Object.assign(rig, { x: 0, y: 0, z: 0, yaw: 0 });
    dark = wantDark = 0;
    button.hidden = true;
    for (const fn of listeners) fn(true);
  });
  xr.addEventListener('sessionend', () => {
    base = null;
    hands.left.aim.visible = hands.right.aim.visible = false;
    shade.visible = false;
    button.hidden = !supported;
    for (const fn of listeners) fn(false);
  });

  // The way in: a button on the stage, shown only where the browser can start a headset session.
  const button = document.createElement('button');
  button.className = 'btn btn-secondary ts-f-vr';
  button.type = 'button';
  button.textContent = 'Enter VR';
  button.hidden = true;
  stage.append(button);
  let supported = false;
  navigator.xr?.isSessionSupported('immersive-vr').then(
    ok => {
      supported = ok;
      button.hidden = !ok || xr.isPresenting;
    },
    () => {}
  );
  button.addEventListener('click', () => {
    navigator.xr?.requestSession('immersive-vr', { optionalFeatures: ['local-floor'] }).then(
      session => xr.setSession(session),
      err => console.warn('The headset session did not start:', err)
    );
  });

  const state = (h: Hand): HandState => hands[h];
  return {
    get active(): boolean {
      return xr.isPresenting;
    },
    // The player's head in the building, as of begin(). yaw 0 faces south (+z), as Me.yaw does; pitch is up.
    head,
    left: hands.left.aim,
    right: hands.right.aim,
    // Is this hand's controller being tracked this frame?
    tracked: (h: Hand): boolean => state(h).aim.visible,
    // fn(on) as a session starts and ends.
    onChange(fn: (on: boolean) => void): void {
      listeners.push(fn);
    },
    end(): void {
      xr.getSession()
        ?.end()
        .catch(() => {});
    },

    // First thing in a frame: bring the camera and the hands up to this frame's poses, and read the controllers.
    begin(dt: number): void {
      if (!xr.isPresenting) return;
      xr.updateCamera(camera);
      camera.getWorldDirection(dir);
      head.x = camera.position.x;
      head.y = camera.position.y;
      head.z = camera.position.z;
      head.yaw = Math.atan2(dir.x, dir.z);
      head.pitch = Math.asin(Math.max(-1, Math.min(1, dir.y)));
      // The first pose of a session: stand the player at the guard's height, whatever their own, sitting or not.
      if (lift === null && head.y > 0.2) {
        lift = Math.max(LIFT.min, Math.min(LIFT.max, EYE - head.y));
        rig.y = lift;
        head.y += lift;
        dirty = true;
      }
      clock += dt;
      for (const s of sources) {
        if (!s.hand) continue;
        const h = hands[s.hand];
        h.aim.visible = s.ray.visible;
        h.aim.position.copy(s.ray.position);
        h.aim.quaternion.copy(s.ray.quaternion);
        h.aim.updateMatrixWorld(true);
        const p = h.aim.position;
        if (!h.aim.visible) h.trail.length = 0;
        else h.trail.push({ t: clock, x: p.x, y: p.y, z: p.z });
        while (h.trail.length > 2 && (h.trail[0]?.t ?? clock) < clock - TRAIL_MS / 1000) h.trail.shift();
      }
      for (const h of [hands.left, hands.right]) {
        h.was = h.now;
        h.now = h.pad ? h.pad.buttons.map(b => b.pressed) : [];
      }
      dark += (wantDark - dark) * Math.min(1, dt * FADE);
      shade.visible = dark > 0.01;
      shade.material.opacity = dark;
    },

    // A hand's stick, each axis -1 to 1: x to the right, y toward the player (so pushing it away is negative).
    stick(h: Hand): [number, number] {
      const a = state(h).pad?.axes,
        f = (v: number | undefined): number => (v !== undefined && Math.abs(v) > DEAD ? v : 0);
      return [f(a?.[AXIS.x]), f(a?.[AXIS.y])];
    },
    down: (h: Hand, b: VRButton): boolean => !!state(h).now[BTN[b]],
    was: (h: Hand, b: VRButton): boolean => !!state(h).was[BTN[b]], // down in the frame before
    hit: (h: Hand, b: VRButton): boolean => !!state(h).now[BTN[b]] && !state(h).was[BTN[b]],
    // Which way a hand points, as { yaw, pitch } in the guard's terms, or the head's when it is not tracked.
    aim(h: Hand): { yaw: number; pitch: number } {
      if (!state(h).aim.visible) return head;
      state(h).aim.getWorldDirection(dir).negate(); // a group's "direction" is its +Z, and the ray is -Z
      return { yaw: Math.atan2(dir.x, dir.z), pitch: Math.asin(Math.max(-1, Math.min(1, dir.y))) };
    },

    // Where a hand is in the building: its controller's grip end (the pointing ray's origin).
    pos: (h: Hand): THREE.Vector3 => state(h).aim.position,
    // How fast a hand is going, in metres a second in the building, over the last TRAIL_MS. Zero while it is not
    // tracked, or just after a seat turned the player (the hands' whole path moved with them).
    vel(h: Hand): THREE.Vector3 {
      const tr = state(h).trail,
        a = tr[0],
        b = tr.at(-1);
      if (!a || !b || b.t - a.t < 0.02) return vel.set(0, 0, 0);
      return vel.set(b.x - a.x, b.y - a.y, b.z - a.z).divideScalar(b.t - a.t);
    },
    // A kick of the controller's rumble: strength 0 to 1, for ms milliseconds. Nothing where there is none.
    buzz(h: Hand | 'both', strength: number, ms: number): void {
      if (!xr.isPresenting) return;
      for (const k of h === 'both' ? (['left', 'right'] as const) : [h]) {
        const pad = state(k).pad as (Gamepad & { hapticActuators?: readonly Rumble[] }) | null;
        pad?.hapticActuators?.[0]?.pulse?.(Math.max(0, Math.min(1, strength)), ms).catch(() => {});
      }
    },

    // How far the head has moved over the floor since the last seat: the player's own steps and leaning.
    drift(): { dx: number; dz: number } {
      return seated ? { dx: head.x - seated.x, dz: head.z - seated.z } : { dx: 0, dz: 0 };
    },
    // Put the player's head over (x, z) in the building, whichever way they are facing, having first turned them
    // by turn radians (positive to their left). down: metres to lower them (a flat guard lies on the floor). y: the
    // height to hold the eye at instead, which stops the player's own height from counting (the catch).
    seat(x: number, z: number, opts: { turn?: number; down?: number; y?: number } = {}): void {
      if (!xr.isPresenting) return;
      // The head, in the player's room: turn(-yaw) of (head - rig).
      const c = Math.cos(rig.yaw),
        s = Math.sin(rig.yaw),
        ox = head.x - rig.x,
        oz = head.z - rig.z,
        hx = c * ox - s * oz,
        hz = s * ox + c * oz,
        hy = head.y - rig.y;
      const yaw = rig.yaw + (opts.turn ?? 0),
        c2 = Math.cos(yaw),
        s2 = Math.sin(yaw);
      const nx = x - (c2 * hx + s2 * hz),
        nz = z - (-s2 * hx + c2 * hz),
        ny = opts.y !== undefined ? opts.y - hy : (lift ?? 0) - (opts.down ?? 0);
      seated = { x, z };
      if (nx === rig.x && nz === rig.z && ny === rig.y && yaw === rig.yaw) return;
      // The head goes with the floor, so what the rest of this frame reads is where the next one is drawn from.
      head.x = x;
      head.z = z;
      head.y = hy + ny;
      head.yaw += opts.turn ?? 0;
      // A turn, or a jump of the floor (the catch, a flat guard put down), takes the hands' paths with it: start them
      // again, so their speed is the player's own.
      if (yaw !== rig.yaw || Math.hypot(nx - rig.x, nz - rig.z, ny - rig.y) > 0.3) hands.left.trail.length = hands.right.trail.length = 0;
      Object.assign(rig, { x: nx, y: ny, z: nz, yaw });
      dirty = true;
    },
    // Measure the player's height again, as at the start of the session (they sat down, or stood up).
    resetHeight(): void {
      lift = null;
    },
    // 0 to 1: how black the picture should be going. black(1, true) is black at once.
    black(v: number, now = false): void {
      wantDark = v;
      if (now) dark = v;
    },
    // Last thing before the frame is drawn.
    commit: apply,
  };
}
export type VR = ReturnType<typeof createVR>;
