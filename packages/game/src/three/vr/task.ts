// The fault minigames in a headset. HTML is not drawn in an immersive session, so while one runs the guard's
// hands-in-a-box panel is a canvas on a plane in the world instead of task.ts's DOM panel: hung between the
// player's head and the breaker box when it opens, upright and turned to face them, and left there while they lean
// and look about. It answers to the same calls as task.ts (the Task type), so player.ts drives either one.
//
// The rules are task-jobs.ts's, the same as the DOM panel's; only the drawing and the input are here. Two ways to
// choose a part, which work side by side:
//   - pointing: the right hand's ray, where it meets the panel, puts a cursor dot there and selects the switch or
//     socket under it; the trigger then acts on it.
//   - the left stick (player.ts hands it over as dir), stepping the selection as the gamepad does in task.ts.
// Whichever moved last owns the selection. B lets go.
//
// Nothing here runs while it is shut: the panel, cursor and ray are hidden, and player.ts only calls pad() and
// tick() while the guard's hands are in a box.

import { defined } from '@thick-shift/sim/check';
import { BOXES, ROOMS3 } from '@thick-shift/sim/map';
import * as THREE from 'three';
import type { Task } from '../../types';
import { faultName } from '../task';
import { JOBS, type Job, VALVE, WIRES } from '../task-jobs';
import type { VR } from '../vr';

// The canvas, in pixels, and the plane it is drawn on, in metres: 0.78 mm a pixel, so the 24 px help text is about
// 19 mm tall at 0.65 m, comfortably readable on a Quest 3S.
const CW = 768,
  CH = 512,
  PW = 0.6,
  PH = (PW * CH) / CW;
// Where it hangs: this far from the head toward the box (less if the box is nearer, so it never goes inside it),
// and this far below the eye, so the player looks slightly down at it as at a clipboard.
const NEAR = 0.65,
  NEAREST = 0.35,
  DROP = 0.22,
  Y = { min: 0.9, max: 1.6 };
const FRONT = 0.17; // usable.ts: how far the cabinet's open door stands out of the wall (its middle is 1.3 m up)
const FLASH = 0.3; // seconds the panel glows red after a wrong move
const RAY_MISS = 1.2; // metres of ray drawn when it points past the panel

// Palette: light on dark, the wire colours from task-jobs.ts. The panel is lit by nothing, so these are what is seen.
const C = {
  bg: '#15171d',
  edge: '#3a3f4b',
  wrongBg: '#4a1019',
  wrong: '#f38ba8',
  text: '#e6e9ef',
  dim: '#8a90a0',
  well: '#0b0c10',
  part: '#2a2e38',
  on: '#a6e3a1',
  tripped: '#fab387',
  high: '#f38ba8',
  sel: '#ffffff',
  ink: '#15171d',
};
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

// The help lines, rewritten for the controllers (task.ts's speak of keys). Two lines each, broken by hand.
const HELP = [
  ['Flip the tripped switches up in the order on their tags.', 'Point and pull the trigger, or choose with the left stick.'],
  ['Join the lit wire to its colour.', 'Point at its socket and pull the trigger, or choose with the left stick.'],
  ['Hold the trigger to open the valve. Keep the needle in the green', 'until the bar fills. Too far and it blows back.'],
] as const;

// Layout, in canvas pixels. Head band at the top, the job's body in the middle, the help at the bottom.
const HEAD = 64,
  BODY = { top: 76, bottom: 404 };
// Breaker: five switches in a row, each in a column 140 px wide.
const SW = { col: 140, x0: (CW - 5 * 140) / 2, w: 110, top: 84, h: 280 };
// Wires: four rows; the loose ends on the left, the sockets on the right.
const WR = { y0: 116, step: 78, left: 110, right: 650, sock: { w: 84, h: 56 }, hitFrom: 470 };
const wireY = (row: number): number => WR.y0 + row * WR.step;
// Valve: the dial on the left, the bar and the hold button on the right.
const DIAL = { x: 220, y: 248, r: 138 },
  BAR = { x: 420, y: 150, w: 300, h: 40 },
  HOLD = { x: 420, y: 236, w: 300, h: 100 };
// The needle's sweep, as task.ts's CSS turns it: -120 to 120 degrees from straight up, clockwise.
const needleAngle = (p: number): number => ((-120 + p * 240 - 90) * Math.PI) / 180;

export function createVRTask(scene: THREE.Scene, vr: VR): Task {
  const canvas = document.createElement('canvas');
  canvas.width = CW;
  canvas.height = CH;
  const ctx = defined(canvas.getContext('2d'), 'a 2D canvas');
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  // Seen from about its own width away, it is magnified more than shrunk: no mipmaps to rebuild on every redraw.
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  const mat = new THREE.MeshBasicMaterial({ map: tex, fog: false, toneMapped: false });
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(PW, PH), mat);
  panel.name = 'fault panel';
  panel.visible = false;
  panel.userData.headset = true; // not for a security camera's picture (cams.ts)
  scene.add(panel);

  // The cursor: a ring a hair in front of the panel, moved over it rather than drawn into the canvas.
  const cursor = new THREE.Mesh(
    new THREE.RingGeometry(0.004, 0.008, 20),
    new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false, toneMapped: false, depthTest: false, transparent: true })
  );
  cursor.name = 'fault cursor';
  cursor.renderOrder = 10;
  cursor.position.z = 0.002;
  cursor.visible = false;
  panel.add(cursor);
  // The ray: a thin bar out of the right hand along its -Z, stretched to wherever it meets the panel.
  const rayGeo = new THREE.BoxGeometry(0.002, 0.002, 1);
  rayGeo.translate(0, 0, -0.5);
  const ray = new THREE.Mesh(
    rayGeo,
    new THREE.MeshBasicMaterial({ color: 0xcfe3ff, fog: false, toneMapped: false, transparent: true, opacity: 0.55, depthWrite: false })
  );
  ray.name = 'fault ray';
  ray.visible = false;
  vr.right.add(ray);

  let job: Job | null = null,
    kind = 0,
    title = '',
    room = '',
    onDone: (() => void) | null = null,
    onQuit: (() => void) | null = null,
    dirty = false, // the canvas wants redrawing before the frame
    flash = 0; // seconds left of the red glow
  // The part under the cursor (-1: none, or off the panel), and which input chose the selection last. A ray resting
  // where it was does not take the selection back from the stick; it has to move onto a part.
  let hover = -1,
    owner: 'ray' | 'stick' = 'ray';
  // Scratch for the aim, kept so a frame allocates nothing.
  const toLocal = new THREE.Matrix4(),
    o = new THREE.Vector3(),
    d = new THREE.Vector3(),
    up = new THREE.Vector3(0, 1, 0);

  const hooks = {
    buzz(): void {
      flash = FLASH;
      dirty = true;
    },
    draw(): void {
      dirty = true;
    },
  };

  /* ---------- drawing ---------- */

  // The selection is shown only while the trigger would act on it: always for the stick, and for the ray only
  // while it is on a part.
  const showSel = (): boolean => owner === 'stick' || hover >= 0;

  function text(s: string, x: number, y: number, size: number, color: string, align: CanvasTextAlign = 'left', weight = 600): void {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  }
  function box(x: number, y: number, w: number, h: number, r: number, fill: string): void {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
  }
  function outline(x: number, y: number, w: number, h: number, r: number, color: string, width: number): void {
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  function drawBreaker(j: Extract<Job, { kind: 0 }>): void {
    for (let i = 0; i < j.n; i++) {
      const x = SW.x0 + i * SW.col + (SW.col - SW.w) / 2,
        on = !!j.up[i];
      box(x, SW.top, SW.w, SW.h, 14, C.part);
      box(x + 40, SW.top + 24, SW.w - 80, SW.h - 48, 8, C.well);
      // The lever: up and green when on, down and amber with its tag when tripped.
      const ly = on ? SW.top + 24 : SW.top + SW.h - 24 - 80;
      box(x + 14, ly, SW.w - 28, 80, 10, on ? C.on : C.tripped);
      if (!on) text(String(j.order.indexOf(i) + 1), x + SW.w / 2, ly + 58, 52, C.ink, 'center', 800);
      if (i === j.sel && showSel()) outline(x - 6, SW.top - 6, SW.w + 12, SW.h + 12, 18, C.sel, 6);
      text(String(i + 1), x + SW.w / 2, SW.top + SW.h + 34, 24, C.dim, 'center');
    }
  }

  function drawWires(j: Extract<Job, { kind: 1 }>): void {
    const now = j.live();
    // Joined wires first, so the ends and sockets sit over them.
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    for (const { w, c } of WIRES) {
      if (!j.joined.has(w)) continue;
      const y0 = wireY(w),
        y1 = wireY(j.socket(w)),
        x0 = WR.left,
        x1 = WR.right - WR.sock.w / 2,
        mid = (x0 + x1) / 2;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.bezierCurveTo(mid, y0, mid, y1, x1, y1);
      ctx.strokeStyle = c;
      ctx.stroke();
    }
    for (const { w, c } of WIRES) {
      const y = wireY(w),
        live = w === now;
      ctx.globalAlpha = j.joined.has(w) || live ? 1 : 0.4;
      ctx.beginPath();
      ctx.arc(WR.left, y, 24, 0, Math.PI * 2);
      ctx.fillStyle = c;
      ctx.fill();
      ctx.globalAlpha = 1;
      if (live) {
        // The one to join next: ringed, with a loose end pointing across.
        ctx.beginPath();
        ctx.arc(WR.left, y, 33, 0, Math.PI * 2);
        ctx.strokeStyle = C.sel;
        ctx.lineWidth = 5;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(WR.left + 44, y - 14);
        ctx.lineTo(WR.left + 66, y);
        ctx.lineTo(WR.left + 44, y + 14);
        ctx.fillStyle = C.sel;
        ctx.fill();
      }
    }
    j.right.forEach(({ w, c }, s) => {
      const x = WR.right - WR.sock.w / 2,
        y = wireY(s) - WR.sock.h / 2;
      ctx.globalAlpha = j.joined.has(w) ? 0.45 : 1;
      box(x, y, WR.sock.w, WR.sock.h, 12, c);
      ctx.globalAlpha = 1;
      text(String(s + 1), x + WR.sock.w / 2, y + 40, 30, C.ink, 'center', 800);
      if (s === j.sel && showSel()) outline(x - 7, y - 7, WR.sock.w + 14, WR.sock.h + 14, 16, C.sel, 6);
    });
  }

  function drawValve(j: Extract<Job, { kind: 2 }>): void {
    const start = needleAngle(0),
      end = needleAngle(1);
    ctx.beginPath();
    ctx.arc(DIAL.x, DIAL.y, DIAL.r, 0, Math.PI * 2);
    ctx.fillStyle = C.part;
    ctx.fill();
    ctx.lineCap = 'butt';
    ctx.lineWidth = 26;
    ctx.beginPath();
    ctx.arc(DIAL.x, DIAL.y, DIAL.r - 26, start, end);
    ctx.strokeStyle = C.well;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(DIAL.x, DIAL.y, DIAL.r - 26, needleAngle(VALVE.band[0]), needleAngle(VALVE.band[1]));
    ctx.strokeStyle = C.on;
    ctx.stroke();
    // The needle: green in the band, red past it.
    const a = needleAngle(j.p),
      r = DIAL.r - 14;
    ctx.beginPath();
    ctx.moveTo(DIAL.x, DIAL.y);
    ctx.lineTo(DIAL.x + Math.cos(a) * r, DIAL.y + Math.sin(a) * r);
    ctx.lineWidth = 10;
    ctx.lineCap = 'round';
    ctx.strokeStyle = j.zone === 'ok' ? C.on : j.zone === 'high' ? C.high : C.text;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(DIAL.x, DIAL.y, 16, 0, Math.PI * 2);
    ctx.fillStyle = C.text;
    ctx.fill();
    // How long the needle has been held in the green, out of what the job needs.
    box(BAR.x, BAR.y, BAR.w, BAR.h, 10, C.well);
    const f = Math.min(1, j.inBand / VALVE.need);
    if (f > 0) box(BAR.x, BAR.y, Math.max(20, BAR.w * f), BAR.h, 10, C.on);
    box(HOLD.x, HOLD.y, HOLD.w, HOLD.h, 16, j.held ? C.on : C.part);
    text('Hold', HOLD.x + HOLD.w / 2, HOLD.y + 64, 44, j.held ? C.ink : C.text, 'center', 800);
  }

  function redraw(): void {
    if (!job) return;
    dirty = false;
    // A wrong move turns the panel red for a moment, frame and ground, as task.ts's is-wrong does.
    const wrong = flash > 0;
    ctx.fillStyle = wrong ? C.wrongBg : C.bg;
    ctx.fillRect(0, 0, CW, CH);
    ctx.strokeStyle = wrong ? C.wrong : C.edge;
    ctx.lineWidth = wrong ? 14 : 6;
    ctx.strokeRect(7, 7, CW - 14, CH - 14);
    ctx.textBaseline = 'alphabetic';
    // Head: what the job is and where, and how to let go.
    text(title, 24, 46, 36, C.text, 'left', 800);
    const tw = ctx.measureText(title).width;
    text(room, 24 + tw + 18, 46, 24, C.dim);
    box(CW - 150, 16, 34, 34, 17, C.part);
    text('B', CW - 133, 42, 22, C.text, 'center', 800);
    text('Let go', CW - 24, 42, 24, C.dim, 'right');
    ctx.fillStyle = C.edge;
    ctx.fillRect(16, HEAD, CW - 32, 2);
    if (job.kind === 0) drawBreaker(job);
    else if (job.kind === 1) drawWires(job);
    else drawValve(job);
    const help = defined(HELP[kind], `fault kind ${kind}`);
    text(help[0], CW / 2, BODY.bottom + 50, 23, C.dim, 'center', 500);
    text(help[1], CW / 2, BODY.bottom + 82, 23, C.dim, 'center', 500);
    tex.needsUpdate = true;
  }

  /* ---------- pointing ---------- */

  // The part at canvas pixel (u, v): a switch or a socket, or -1. The hit areas are the whole column or row, more
  // generous than what is drawn, as a hand-held ray wavers. The valve's trigger works wherever it points.
  function partAt(u: number, v: number): number {
    if (!job || v < BODY.top || v > BODY.bottom) return -1;
    if (job.kind === 0) {
      const i = Math.floor((u - SW.x0) / SW.col);
      return i >= 0 && i < job.n ? i : -1;
    }
    if (job.kind === 1) {
      if (u < WR.hitFrom) return -1;
      const s = Math.round((v - WR.y0) / WR.step);
      return s >= 0 && s < 4 ? s : -1;
    }
    return -1;
  }

  // Follow the right hand's ray onto the panel: the cursor, the ray's length, and the part under it.
  function aim(): void {
    let at = -1;
    if (vr.tracked('right')) {
      o.setFromMatrixPosition(vr.right.matrixWorld);
      d.set(0, 0, -1).transformDirection(vr.right.matrixWorld);
      // Into the panel's own space, where it is the z = 0 plane facing +z. Its matrix is rigid, so lengths hold.
      d.add(o).applyMatrix4(toLocal);
      o.applyMatrix4(toLocal);
      d.sub(o);
      const t = d.z < -1e-4 && o.z > 0 ? -o.z / d.z : -1,
        x = o.x + d.x * t,
        y = o.y + d.y * t;
      if (t > 0 && Math.abs(x) <= PW / 2 && Math.abs(y) <= PH / 2) {
        cursor.position.x = x;
        cursor.position.y = y;
        cursor.visible = true;
        ray.scale.z = Math.max(0.01, t);
        at = partAt((x / PW + 0.5) * CW, (0.5 - y / PH) * CH);
      } else {
        cursor.visible = false;
        ray.scale.z = t > 0 ? Math.min(t, RAY_MISS) : RAY_MISS;
      }
      ray.visible = true;
    } else cursor.visible = ray.visible = false;
    if (at === hover) return;
    hover = at;
    if (at >= 0 && job && job.kind !== 2) {
      job.sel = at;
      owner = 'ray';
    }
    dirty = true;
  }

  /* ---------- open and shut ---------- */

  function check(): void {
    if (job?.done) {
      const done = onDone;
      close();
      done?.();
    }
  }
  function quit(): void {
    const q = onQuit;
    close();
    q?.();
  }
  function close(): void {
    job = null;
    onDone = onQuit = null;
    panel.visible = cursor.visible = ray.visible = false;
    flash = 0;
  }

  // Hang the panel between the head and box i, facing the head.
  function place(i: number): void {
    const b = defined(BOXES[i], `box ${i}`),
      h = vr.head,
      bx = b.x + Math.sin(b.face) * FRONT,
      bz = b.z + Math.cos(b.face) * FRONT;
    let dx = bx - h.x,
      dz = bz - h.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1e-3) {
      // Head right at the box: hang it where they look.
      dx = Math.sin(h.yaw);
      dz = Math.cos(h.yaw);
    } else {
      dx /= dist;
      dz /= dist;
    }
    const r = Math.max(NEAREST, Math.min(NEAR, dist - 0.08));
    panel.position.set(h.x + dx * r, Math.max(Y.min, Math.min(Y.max, h.y - DROP)), h.z + dz * r);
    // Its face (+z) toward the head over the floor, upright whatever the head's tilt.
    panel.quaternion.setFromAxisAngle(up, Math.atan2(-dx, -dz));
    panel.updateMatrixWorld(true);
    toLocal.copy(panel.matrixWorld).invert();
  }

  return {
    // The page's panel takes keys (task.ts). A headset has no keyboard.
    key: (): boolean => false,
    keyUp(): void {},
    // i: the box; k: the kind. done: called once the job is finished; quit: when the guard lets go.
    open(i: number, k: number, done: () => void, quit_: () => void): void {
      job = defined(JOBS[k], `fault kind ${k}`)(hooks);
      kind = k;
      onDone = done;
      onQuit = quit_;
      title = faultName(k);
      room = ROOMS3[defined(BOXES[i], `box ${i}`).room]?.name || '';
      hover = -1;
      owner = 'ray';
      flash = 0;
      place(i);
      panel.visible = true;
      redraw();
    },
    close,
    // Every frame while open (player.ts pollVR). dir: a fresh left-stick push; a: the right trigger held;
    // b: B pressed this frame.
    pad(dir: [number, number] | null, a: boolean, aWas: boolean, b: boolean): void {
      if (!job) return;
      if (b) {
        quit();
        return;
      }
      aim();
      if (dir) {
        owner = 'stick';
        dirty = true;
        job.move(...dir);
      }
      // A pull with the ray on nothing does nothing (but the valve opens wherever it points); letting go always
      // reaches the job, so the valve never sticks open.
      if (a !== aWas && (!a || job.kind === 2 || showSel())) job.act(a);
      check();
      if (dirty) redraw();
    },
    tick(dt: number): void {
      if (!job) return;
      if (flash > 0) {
        flash = Math.max(0, flash - dt);
        if (flash === 0) dirty = true; // back to the plain panel
      }
      if (job.kind === 2) {
        job.tick(dt);
        check();
        dirty = true;
      }
      if (dirty) redraw();
    },
  };
}
