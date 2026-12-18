// The heads-up display in a headset. The page's HUD (../hud.ts) and the cards between nights (../../ui.ts) are HTML
// over the canvas, which an immersive session does not show, so this draws the same things on canvas textures in the
// building itself:
//
//   - a wrist panel on the left hand, like a big watch: the hour, the power, the torch, the Mini Biggs, the breath
//     while winded, the open faults and the other guards. It steps out of the way while the phone is up.
//   - a floating panel a little over a metre ahead and a little below the eyes, which turns after the head lazily
//     (never with its pitch or roll, and not at all for a glance): the toasts, the use prompt, the flat panel, a note
//     while the torch is low, the controls for the first seconds of a session, and the card between nights.
//
// What it says, and at which levels, comes from hud.ts and ui.ts, through the helpers they export, so the two HUDs
// agree. A canvas is drawn again only when what it shows changes (each keeps a key string of it), and the hold bar is
// a mesh of its own, so holding the trigger does not redraw anything. Nothing is drawn, or updated, outside a session.

import { clockF, F, faultLeft, runResult, TOY } from '@thick-shift/sim';
import { isNight, isPlaced } from '@thick-shift/sim/check';
import { FINAL_NIGHT, MASC } from '@thick-shift/sim/config';
import { BOXES, ROOMS3 } from '@thick-shift/sim/map';
import type { Guard, State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { send } from '../../net';
import { client, game } from '../../state';
import { awardTitle, lineSays, money, nightGradedOn, runGradedOn } from '../../stub';
import type { Me, Target } from '../../types';
import { CELLS, flatWords, HURRY, LOW_BAT, LOW_POWER, powerLevel, promptWords, torchState, torchWords } from '../hud';
import { faultName } from '../task';
import type { VR } from '../vr';
import { canvas } from '../world/tex';

type Ctx = CanvasRenderingContext2D;
// A rectangle on a canvas, in pixels.
interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
// A toast while it is up. id: for the floating panel's key, so two toasts with the same words are two.
interface Toast {
  id: number;
  text: string;
  kind: string;
  until: number;
}

const FONT = 'system-ui, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
// The palette the page's stylesheet uses for the same things, on a dark plate that lets a little of the room through.
const INK = {
  text: '#f2f4fb',
  dim: '#a6adc8',
  faint: 'rgba(255, 255, 255, 0.16)',
  plate: 'rgba(14, 15, 22, 0.86)',
  edge: 'rgba(255, 255, 255, 0.14)',
  redPlate: 'rgba(72, 20, 32, 0.9)',
  busyPlate: 'rgba(42, 38, 20, 0.9)',
  key: '#1e1e2e',
  red: '#f38ba8',
  yellow: '#f9e2af',
  green: '#a6e3a1',
  peach: '#fab387',
  sky: '#89dceb',
  teal: '#94e2d5',
  mauve: '#cba6f7',
};
// Each kind of toast has its colour, as in styles.css; a fault burning and a guard going down also tint the plate.
const TOAST_INK: Record<string, string> = {
  info: INK.text,
  fault: INK.yellow,
  power: INK.yellow,
  fixed: INK.green,
  burnt: INK.red,
  out: INK.red,
  down: INK.red,
  torch: INK.peach,
  back: INK.green,
  up: INK.green,
  call: INK.sky,
  hide: INK.teal,
  toy: INK.mauve,
};
const RED_TOASTS = new Set(['burnt', 'down']);
const POWER_INK: Record<ReturnType<typeof powerLevel>, string> = { out: INK.red, crit: INK.red, low: INK.peach, crank: INK.green, ok: INK.yellow };
const MAX_TOASTS = 3;

// Render orders: after the locker's slats and the hands held in front of them (slats.ts: 100 and 101).
const ORDER = { wrist: 200, panel: 300, bar: 301 };
// With hands in a breaker box the minigame's panel (vr/task.ts) hangs where the prompt would, from just under the eye
// down. The toasts then go above it: the panel's anchor is this far below the eye, which is to say above it.
const TASK_DROP = -0.1;
// The wrist panel: canvas pixels, its width in metres, where it sits on the left hand's pointing ray (behind the
// controller, over the wrist; -Z is along the ray), and how far it is tipped up and back toward the eye.
const WRIST = { w: 512, h: 400, m: 0.14, x: 0, y: 0.035, z: 0.11, tilt: -1.0 };
// The floating panel: canvas pixels, how far ahead it floats, its width in metres, how far below the eye the prompt
// line (canvas row line) sits, and the slight tip back toward the eye. The toasts stack up from the line and the
// rest hangs below it, so the prompt stays in one place whether there are toasts or not.
const FLOAT = { w: 512, h: 768, at: 1.1, width: 0.5, drop: 0.22, line: 320, tilt: -0.15 };
// The card between nights: wider, and centred a little below the eye.
const CARD = { width: 0.68, drop: 0.06 };
// The floating panel starts to turn after the head once it is this far off (radians), stops when nearly there, and
// closes the gap at this rate per second.
const FOLLOW = { start: 0.45, stop: 0.06, rate: 4 };
const INTRO = 12000; // milliseconds the controls card shows at the start of a session
const ABANDON_MS = 1000; // how long B is held on a card to abandon the run
const ARM = 1000; // milliseconds a card is up before A starts the night, so an A meant for the torch does not
const CONTROLS: [key: string, what: string][] = [
  ['Left stick', 'walk; swing your arms to run'],
  ['Right stick', 'snap turn'],
  ['Trigger', 'use'],
  ['A', 'torch'],
  ['Left grip', 'hold a Mini Biggs, then throw (or B)'],
  ['Grip', 'wind the crank, peel'],
  ['Raise wrist', 'phone map (or X)'],
  ['Y', 'map zoom'],
];

const angDiff = (a: number, b: number): number => Math.atan2(Math.sin(a - b), Math.cos(a - b));

/* ---------- drawing ---------- */

const font = (c: Ctx, size: number, weight = 600): void => {
  c.font = `${weight} ${size}px ${FONT}`;
};
// text cut short with an ellipsis to fit maxW, in the font already set.
function clip(c: Ctx, text: string, maxW: number): string {
  if (c.measureText(text).width <= maxW) return text;
  let t = text;
  while (t.length > 1 && c.measureText(`${t}…`).width > maxW) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}
// Sets the font, smaller (down to min) until text fits maxW, and cuts it short if even that does not.
function fitted(c: Ctx, text: string, maxW: number, size: number, weight = 600, min = 22): string {
  let s = size;
  font(c, s, weight);
  while (s > min && c.measureText(text).width > maxW) {
    s -= 2;
    font(c, s, weight);
  }
  return clip(c, text, maxW);
}
// text broken into lines of at most maxW, in the font already set; past maxLines the last is cut short.
function wrap(c: Ctx, text: string, maxW: number, maxLines: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const w of text.split(' ')) {
    const longer = line ? `${line} ${w}` : w;
    if (line && c.measureText(longer).width > maxW) {
      lines.push(line);
      line = w;
    } else line = longer;
  }
  if (line) lines.push(line);
  if (lines.length <= maxLines) return lines;
  return [...lines.slice(0, maxLines - 1), clip(c, lines.slice(maxLines - 1).join(' '), maxW)];
}
function plate(c: Ctx, x: number, y: number, w: number, h: number, fill = INK.plate, r = 18): void {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fillStyle = fill;
  c.fill();
  c.lineWidth = 2;
  c.strokeStyle = INK.edge;
  c.stroke();
}
function bar(c: Ctx, x: number, y: number, w: number, h: number, p: number, col: string): void {
  c.fillStyle = INK.faint;
  c.beginPath();
  c.roundRect(x, y, w, h, h / 2);
  c.fill();
  if (p <= 0) return;
  c.fillStyle = col;
  c.beginPath();
  c.roundRect(x, y, Math.max(h, w * Math.min(1, p)), h, h / 2);
  c.fill();
}
// A button's name as a keycap, its left edge at x and centred on cy. Returns its width.
function keycap(c: Ctx, label: string, x: number, cy: number): number {
  font(c, 26, 700);
  const w = c.measureText(label).width + 24,
    h = 40;
  c.fillStyle = INK.yellow;
  c.beginPath();
  c.roundRect(x, cy - h / 2, w, h, 8);
  c.fill();
  c.fillStyle = INK.key;
  c.textAlign = 'center';
  c.fillText(label, x + w / 2, cy + 1);
  c.textAlign = 'left';
  return w;
}
// A small coloured tag (flat, locker), its left edge at x. Returns its width.
function tag(c: Ctx, label: string, x: number, cy: number, col: string): number {
  font(c, 22, 700);
  const w = c.measureText(label).width + 18;
  c.fillStyle = col;
  c.beginPath();
  c.roundRect(x, cy - 15, w, 30, 15);
  c.fill();
  c.fillStyle = INK.key;
  c.fillText(label, x + 9, cy + 1);
  return w;
}
// A canvas and its texture. The wrist panel is seen small and at an angle, so it has mipmaps; the floating one is
// seen at about a texel a pixel and is redrawn more often, so it does without.
function surface(w: number, h: number, mips: boolean): { c: Ctx; tex: THREE.CanvasTexture } {
  const c = canvas(w, h),
    tex = new THREE.CanvasTexture(c.canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = mips;
  tex.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  return { c, tex };
}
// UI is drawn as it is on the canvas: no fog, no tone mapping (the headset's picture is ACES tone mapped), no lights.
const uiMaterial = (depthTest: boolean, map: THREE.Texture | null, color = '#ffffff'): THREE.MeshBasicMaterial =>
  new THREE.MeshBasicMaterial({ map, color, transparent: true, depthWrite: false, depthTest, fog: false, toneMapped: false });

// _camera: unused, since the floating panel goes by vr.head (the camera's own pose in a session); taken so this is
// built from what app.ts builds the phone and the slats from.
export function createVRHud(scene: THREE.Scene, _camera: THREE.PerspectiveCamera, vr: VR) {
  /* ---------- the wrist ---------- */

  const wrist = surface(WRIST.w, WRIST.h, true);
  const wristMesh = new THREE.Mesh(new THREE.PlaneGeometry(WRIST.m, (WRIST.m * WRIST.h) / WRIST.w), uiMaterial(true, wrist.tex));
  wristMesh.name = 'wrist hud';
  wristMesh.renderOrder = ORDER.wrist;
  wristMesh.position.set(WRIST.x, WRIST.y, WRIST.z);
  wristMesh.rotation.x = WRIST.tilt;
  wristMesh.visible = false;
  vr.left.add(wristMesh);
  let wristKey = '';

  function wristKeyOf(S: State, me: Me, bat: number, toy: boolean): string {
    let k = `${clockF(S)}|${S.night}|${Math.ceil(S.power)}|${powerLevel(S)}|${Math.ceil(bat * CELLS - 0.001)}|${torchState(bat, me)}|${+me.on}|${+me.flat}|${+toy}|${+(bat >= TOY.cost)}|${me.stam >= 1 ? '-' : Math.round(me.stam * 20)}|${me.task?.i ?? -1}`;
    if (isNight(S))
      for (let i = 0; i < S.faults.length; i++) {
        const f = S.faults[i];
        if (f) k += `|f${i}:${Math.ceil(faultLeft(S, f))}`;
      }
    for (const p of S.players) if (p.id !== game.myId && isPlaced(p)) k += `|${p.name}:${+p.flat}:${+(p.hid >= 0)}`;
    return k;
  }

  function drawWrist(S: State, me: Me, bat: number, toy: boolean): void {
    const c = wrist.c,
      W = WRIST.w,
      H = WRIST.h;
    c.clearRect(0, 0, W, H);
    plate(c, 4, 4, W - 8, H - 8, INK.plate, 26);
    c.textBaseline = 'middle';
    c.textAlign = 'left';

    // The hour and the night.
    c.fillStyle = INK.text;
    font(c, 56, 700);
    c.fillText(clockF(S), 26, 46);
    c.textAlign = 'right';
    c.fillStyle = INK.dim;
    font(c, 28);
    c.fillText(`Night ${S.night}`, W - 26, 50);
    c.textAlign = 'left';

    // The building's power.
    const pcol = POWER_INK[powerLevel(S)];
    c.fillStyle = INK.dim;
    font(c, 26);
    c.fillText('Power', 26, 102);
    c.fillStyle = pcol;
    font(c, 28, 700);
    if (S.power > 0) {
      bar(c, 130, 90, 230, 24, S.power / 100, pcol);
      c.textAlign = 'right';
      c.fillText(`${Math.ceil(S.power)}%`, W - 26, 102);
      c.textAlign = 'left';
    } else c.fillText('Power out', 130, 102);

    if (me.flat) {
      c.fillStyle = INK.red;
      font(c, 28, 700);
      c.fillText('You are flat', 26, 146);
    } else {
      // The torch: lit bars for charge, yellow while it is on, red when nearly out, green while charging.
      const state = torchState(bat, me),
        lit = Math.ceil(bat * CELLS - 0.001),
        on = state === 'charging' ? INK.green : state === 'low' ? INK.red : me.on ? INK.yellow : '#cdd6f4';
      c.fillStyle = INK.dim;
      font(c, 26);
      c.fillText('Torch', 26, 146);
      for (let i = 0; i < CELLS; i++) {
        c.fillStyle = i < lit ? on : INK.faint;
        c.beginPath();
        c.roundRect(130 + i * 44, 134, 36, 24, 5);
        c.fill();
      }
      const words = torchWords(state, me);
      if (words) {
        c.fillStyle = state === 'dead' || state === 'low' ? INK.red : state === 'charging' ? INK.green : INK.dim;
        c.fillText(fitted(c, words, W - 26 - 360, 26), 360, 146);
      }
      // The Mini Biggs, greyed out without it or the bar a throw costs; the breath while winded.
      c.fillStyle = toy && bat >= TOY.cost ? INK.mauve : INK.dim;
      c.fillText(fitted(c, toy ? 'Mini Biggs, 1 bar' : 'Mini Biggs on the floor', 260, 26), 26, 190);
      if (me.stam < 1) {
        c.fillStyle = INK.dim;
        font(c, 26);
        c.fillText('Breath', 300, 190);
        bar(c, 392, 180, W - 26 - 392, 20, me.stam, me.stam < 0.3 ? INK.peach : INK.sky);
      }
    }

    c.fillStyle = INK.faint;
    c.fillRect(22, 216, W - 44, 2);

    // The open faults, nearest first: the room, the job, the seconds before it burns.
    const list: { i: number; left: number; room: string; kind: string; d: number }[] = [];
    if (isNight(S))
      for (let i = 0; i < BOXES.length; i++) {
        const f = S.faults[i],
          box = BOXES[i];
        if (f && box)
          list.push({ i, left: faultLeft(S, f), room: ROOMS3[box.room]?.name || '', kind: faultName(f.k), d: Math.hypot(box.x - me.x, box.z - me.z) });
      }
    list.sort((a, b) => a.d - b.d);
    const max = list.length <= 3 ? list.length : 2; // the rest counted on one more row
    let y = 246;
    for (const f of list.slice(0, max)) {
      const hot = f.left < HURRY,
        here = me.task?.i === f.i;
      c.fillStyle = here ? INK.yellow : hot ? INK.red : INK.text;
      c.fillText(fitted(c, f.room, 150, 28, 700), 26, y);
      c.fillStyle = hot ? INK.red : INK.dim;
      c.fillText(fitted(c, f.kind, 200, 26), 186, y);
      c.fillStyle = hot ? INK.red : INK.text;
      font(c, 28, 700);
      c.textAlign = 'right';
      c.fillText(f.left <= 0 ? 'burning' : `${Math.ceil(f.left)}s`, W - 26, y);
      c.textAlign = 'left';
      y += 36;
    }
    c.fillStyle = INK.dim;
    if (list.length > max) {
      font(c, 26);
      c.fillText(`${list.length - max} more`, 26, y);
    } else if (!list.length) c.fillText(fitted(c, 'No faults. Listen for the next one.', W - 52, 26), 26, y);

    // The other guards: who is up, who is flat, who is in a locker.
    const mates: Guard[] = S.players.filter(isPlaced).filter(p => p.id !== game.myId);
    if (mates.length) {
      c.fillStyle = INK.faint;
      c.fillRect(22, 350, W - 44, 2);
      let x = 26;
      for (const [n, p] of mates.entries()) {
        font(c, 26, 700);
        const need = c.measureText(p.name).width + (p.flat || p.hid >= 0 ? 90 : 0);
        if (x + need > W - 26 && n) {
          c.fillStyle = INK.dim;
          c.fillText(`+${mates.length - n}`, x, 372);
          break;
        }
        if (p.flat) x += tag(c, 'flat', x, 372, INK.red) + 8;
        else if (p.hid >= 0) x += tag(c, 'locker', x, 372, INK.teal) + 8;
        c.fillStyle = p.flat ? INK.red : INK.text;
        const name = fitted(c, p.name, W - 26 - x, 26, 700);
        c.fillText(name, x, 372);
        x += c.measureText(name).width + 24;
      }
    }
    wrist.tex.needsUpdate = true;
  }

  /* ---------- the floating panel ---------- */

  const float = surface(FLOAT.w, FLOAT.h, false);
  const anchor = new THREE.Group();
  anchor.name = 'floating hud';
  anchor.rotation.order = 'YXZ'; // turned by yaw, then tipped back: never rolled
  anchor.visible = false;
  anchor.userData.headset = true; // not for a security camera's picture (cams.ts)
  scene.add(anchor);
  const panel = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), uiMaterial(false, float.tex));
  panel.renderOrder = ORDER.panel;
  const fill = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), uiMaterial(false, null, INK.yellow));
  fill.renderOrder = ORDER.bar;
  fill.visible = false;
  anchor.add(panel, fill);
  // What the canvas last drew: its key, the rows in use, the row at the anchor, metres a pixel, and the hold bar's
  // track (null: none).
  let floatKey = '',
    used = false,
    ref = 0,
    k = FLOAT.width / FLOAT.w,
    track: Rect | null = null;

  // Show canvas rows y0 to y1, width metres wide, with row at at the anchor. Only those rows are drawn: the texture
  // is cropped to them, so empty canvas costs nothing to fill.
  function crop(y0: number, y1: number, width: number, at: number): void {
    const H = FLOAT.h;
    k = width / FLOAT.w;
    ref = at;
    float.tex.repeat.set(1, (y1 - y0) / H);
    float.tex.offset.set(0, 1 - y1 / H);
    panel.scale.set(width, (y1 - y0) * k, 1);
    panel.position.set(0, (at - (y0 + y1) / 2) * k, 0);
  }

  // Toasts, the prompt, the flat panel, the torch note and the controls. Returns whether anything was drawn.
  function drawPlay(me: Me, t: Target | null, flat: ReturnType<typeof flatWords> | null, called: boolean, note: string, intro: boolean): boolean {
    const c = float.c,
      W = FLOAT.w,
      X = 8,
      PW = W - 16,
      R = FLOAT.line;
    c.clearRect(0, 0, W, FLOAT.h);
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    track = null;

    // The toasts, newest nearest the line.
    let y = R - 10;
    for (let i = live.length - 1; i >= 0; i--) {
      const toast = live[i];
      if (!toast) continue;
      font(c, 30);
      const lines = wrap(c, toast.text, PW - 64, 2),
        h = 24 + lines.length * 38;
      y -= h;
      plate(c, X, y, PW, h, RED_TOASTS.has(toast.kind) ? INK.redPlate : INK.plate);
      c.fillStyle = TOAST_INK[toast.kind] ?? INK.text;
      c.beginPath();
      c.roundRect(X + 14, y + 14, 8, h - 28, 4);
      c.fill();
      c.fillStyle = INK.text;
      font(c, 30);
      for (const [j, l] of lines.entries()) c.fillText(l, X + 40, y + 31 + j * 38);
      y -= 10;
    }
    const top = Math.max(0, y);

    y = R;
    if (t) {
      // The use prompt: the trigger as the key, or for something done with the body (Target.grip) the hand that does
      // it, the words, and a bar for a timed hold.
      const held = t.hold > 0,
        busy = me.hold > 0 || !!me.act,
        key = !t.grip ? 'Trigger' : t.what === 'charge' ? 'Torch' : 'Grip';
      font(c, 26, 700);
      const keyW = c.measureText(key).width + 24;
      font(c, 30);
      const lines = wrap(c, t.grip ?? promptWords(t), PW - 56 - keyW, 2),
        h = 28 + lines.length * 38 + (held ? 30 : 0);
      plate(c, X, y, PW, h, busy ? INK.busyPlate : INK.plate);
      keycap(c, key, X + 20, y + 33);
      c.fillStyle = INK.text;
      font(c, 30);
      for (const [j, l] of lines.entries()) c.fillText(l, X + 36 + keyW, y + 33 + j * 38);
      if (held) {
        track = { x: X + 20, y: y + h - 30, w: PW - 40, h: 12 };
        bar(c, track.x, track.y, track.w, track.h, 0, INK.yellow);
      }
      y += h + 10;
    }
    if (flat) {
      // The flat panel, with the headset's buttons.
      font(c, 32, 700);
      const how = wrap(c, flat.how, PW - 40, 2);
      font(c, 28);
      const sub = wrap(c, flat.sub, PW - 40, 3),
        h = 20 + 40 + how.length * 40 + sub.length * 36 + 12 + 44 + 18;
      plate(c, X, y, PW, h, INK.redPlate);
      let row = y + 40;
      tag(c, 'FLAT', X + 20, row, INK.red);
      row += 40;
      c.fillStyle = INK.text;
      font(c, 32, 700);
      for (const l of how) {
        c.fillText(l, X + 20, row);
        row += 40;
      }
      c.fillStyle = INK.dim;
      font(c, 28);
      for (const l of sub) {
        c.fillText(l, X + 20, row - 2);
        row += 36;
      }
      row += 12;
      let x = X + 20;
      x += keycap(c, 'A', x, row) + 10;
      c.fillStyle = INK.text;
      font(c, 28);
      const callWords = called ? 'Called' : 'Call out';
      c.fillText(callWords, x, row);
      x += c.measureText(callWords).width + 30;
      if (flat.up) {
        x += keycap(c, 'B', x, row) + 10;
        c.fillStyle = INK.text;
        c.fillText(fitted(c, flat.next ? `Watch ${flat.next.name}` : 'Back to the floor', X + PW - 20 - x, 28), x, row);
      }
      y += h + 10;
    }
    if (note) {
      plate(c, X, y, PW, 64);
      c.fillStyle = note.startsWith('Torch dead') ? INK.red : INK.peach;
      c.fillText(fitted(c, note, PW - 40, 30), X + 20, y + 32);
      y += 74;
    }
    if (intro) {
      // The controls, one to a row, the key in a column of its own.
      font(c, 26, 700);
      const h = 20 + 36 + CONTROLS.length * 38 + 16,
        keyW = Math.max(...CONTROLS.map(([key]) => c.measureText(key).width)) + 14;
      plate(c, X, y, PW, h);
      c.fillStyle = INK.dim;
      font(c, 26);
      c.fillText('Controls', X + 20, y + 36);
      for (const [n, [key, what]] of CONTROLS.entries()) {
        const cx = X + 20,
          cy = y + 76 + n * 38;
        c.fillStyle = INK.yellow;
        font(c, 26, 700);
        c.fillText(key, cx, cy);
        c.fillStyle = INK.text;
        c.fillText(fitted(c, what, PW - 40 - keyW, 26, 600, 20), cx + keyW, cy);
      }
      y += h + 10;
    }
    if (top >= R && y <= R) return false;
    crop(top, Math.min(FLOAT.h, y), FLOAT.width, R);
    float.tex.needsUpdate = true;
    return true;
  }

  // The card between nights: what ui.ts's card for the phase says, and the host's way on.
  function drawCard(S: State): void {
    const c = float.c,
      W = FLOAT.w,
      PAD = 32,
      TW = W - PAD * 2;
    c.clearRect(0, 0, W, FLOAT.h);
    c.textBaseline = 'middle';
    c.textAlign = 'left';
    track = null;
    // The pay stub on ui.ts's card, as text: the last night's (S.run, packages/sim/src/pay.ts), or on Shift over the
    // run's added up when it has one. The room sends S.run as a night ends, so any card has it.
    const nights = isNight(S) ? S.run : [],
      over = S.phase === 'won',
      run = over ? runResult(nights) : undefined,
      stub = nights.at(-1),
      who = S.players.map(p => p.name).join(', ') || game.myName,
      won = over || S.phase === 'win',
      crew = S.players.length > 1,
      mine = S.players.find(p => p.id === game.myId)?.ready;
    let y = PAD + 30;
    c.fillStyle = won ? INK.text : INK.red;
    font(c, 60, 800);
    c.fillText(over ? 'Shift over' : won ? '6 AM' : 'Flattened', PAD, y);
    y += 50;
    const para = (text: string, size: number, col: string, lines: number): void => {
      font(c, size, size > 26 ? 600 : 500);
      c.fillStyle = col;
      for (const l of wrap(c, text, TW, lines)) {
        c.fillText(l, PAD, y);
        y += size + 8;
      }
      y += 6;
    };
    para(
      won
        ? `Night ${S.night} of ${FINAL_NIGHT} survived. Guards: ${who}`
        : `Everyone is on the floor. ${S.killer === -1 ? 'Something' : MASC[S.killer].name} got the last of you. Night ${S.night}, ${clockF(S)}.`,
      26,
      INK.text,
      3
    );
    // A label on the left and an amount on the right, the amount red when it is a deduction.
    const row = (label: string, amount: string, size: number, col: string = INK.text): void => {
      font(c, size, 700);
      const aw = c.measureText(amount).width;
      c.fillStyle = INK.dim;
      c.fillText(fitted(c, label, TW - aw - 16, size, 500, 16), PAD, y);
      font(c, size, 700);
      c.fillStyle = col;
      c.textAlign = 'right';
      c.fillText(amount, W - PAD, y);
      c.textAlign = 'left';
      y += size + 8;
    };
    // The night's lines, as the slip prints them, payments then deductions. The run's card has only its total.
    if (stub && !run) {
      for (const l of stub.lines.toSorted((p, q) => +(p.cents < 0) - +(q.cents < 0))) row(lineSays(l), money(l.cents), 20, l.cents < 0 ? INK.red : INK.text);
      y += 6;
    }
    // Net pay, what the grade went by (stub.ts: the share of base pay docked, or when an unfinished night ended), and
    // the grade.
    const pay = run ?? stub;
    if (pay) {
      row(run ? 'Net pay, the whole run' : 'Net pay', money(pay.net), 28, pay.net < 0 ? INK.red : INK.text);
      if (run) row(...runGradedOn(run), 22, INK.dim);
      else if (stub) row(...nightGradedOn(stub), 22, INK.dim);
      row('Grade', (run ? run.nights.some(n => n.dev) : stub?.dev) ? 'Not graded' : pay.grade, 28, INK.yellow);
    }
    // The awards, a line a guard: on Shift over each guard's from the whole run, once each.
    const awards = (pay?.awards ?? []).reduce<Map<string, string[]>>((by, w) => {
      const list = by.get(w.name) ?? [],
        title = awardTitle(w);
      if (!list.includes(title)) list.push(title);
      return by.set(w.name, list);
    }, new Map());
    if (awards.size) {
      y += 4;
      for (const [name, titles] of awards) para(`${name}: ${titles.join(', ')}.`, 20, INK.dim, 2);
    }
    y += 18;
    // With a crew, the next night starts when everyone is ready (ui.ts's goButton), and A is this guard's vote. B votes
    // to abandon the run from the 6 AM and Flattened cards, or takes a vote back.
    const press = (key: string, what: string): void => {
      font(c, 26, 700);
      c.fillStyle = INK.text;
      c.fillText('Press', PAD, y);
      let x = PAD + c.measureText('Press').width + 10;
      x += keycap(c, key, x, y) + 10;
      c.fillStyle = INK.text;
      c.fillText(fitted(c, what, W - PAD - x, 26, 700), x, y);
      y += 50;
    };
    if (crew && mine) {
      const quit = S.players.filter(p => p.ready === 'abandon'),
        left = S.players.filter(p => !p.ready).map(p => (p.id === game.myId ? 'you' : p.name));
      para(
        quit.length
          ? 'Voted to abandon the run. It goes back to the lobby when everyone does.'
          : left.length
            ? `Ready. Waiting on ${left.join(', ')}.`
            : 'Ready.',
        24,
        INK.text,
        2
      );
      y += 10;
      press('B', mine === 'abandon' ? 'to take back the vote' : 'when not ready after all');
    } else {
      const next = over ? 'start over from night 1' : won ? `start night ${S.night + 1}` : `retry night ${S.night}`;
      press('A', crew ? `when ready to ${next}` : `to ${next}`);
      if (!over) press('B', crew ? 'held, to vote to abandon the run' : 'held, to abandon the run');
    }
    y -= 26;
    y += 24 + PAD;
    // The plate goes behind what is drawn, now that its height is known.
    c.globalCompositeOperation = 'destination-over';
    plate(c, 4, 4, W - 8, y - 8, 'rgba(14, 15, 22, 0.92)', 28);
    c.globalCompositeOperation = 'source-over';
    crop(0, Math.min(FLOAT.h, y), CARD.width, y / 2);
    float.tex.needsUpdate = true;
  }

  /* ---------- toasts and state ---------- */

  const live: Toast[] = [];
  let toastId = 0;
  function say(text: string, kind: string, secs: number): void {
    if (!vr.active) return;
    live.push({ id: ++toastId, text, kind, until: performance.now() + secs * 1000 });
    // Past the most there is room for, the oldest go.
    while (live.length > MAX_TOASTS) live.shift();
  }

  let on = false, // a session was running at the last update
    sessionAt = 0,
    yawF = 0, // which way the floating panel faces from the head
    following = false,
    lastT = 1e9,
    evSeen = 0,
    calledAt = -1e9,
    cardAt = -1,
    abandonFor = 0; // milliseconds B has been held on a card
  // What hud.ts warns about, as it was last frame, to warn once as each line is crossed.
  const was = { bat: 1, power: 100, dry: 0, empty: 0 };

  return {
    say,
    update(S: State, me: Me, dt: number, now: number, scared: boolean): void {
      if (!vr.active) {
        if (on) {
          on = false;
          wristMesh.visible = anchor.visible = false;
          live.length = 0;
        }
        return;
      }
      const mine = S.players.find(p => p.id === game.myId),
        bat = mine?.bat ?? 1,
        toy = !!mine?.toy;
      if (!on) {
        // A session began: face the panel ahead, and take the warnings and calls as they stand, so nothing from
        // before the headset went on is announced now.
        on = true;
        sessionAt = now;
        yawF = vr.head.yaw;
        following = false;
        Object.assign(was, { bat, power: S.power, dry: me.dry, empty: me.empty });
        lastT = S.t;
        evSeen = S.evId;
        wristKey = floatKey = '';
      }
      if (S.t < lastT) Object.assign(was, { bat: 1, power: 100, dry: me.dry, empty: me.empty }); // a night began
      lastT = S.t;
      for (let i = live.length - 1; i >= 0; i--) if ((live[i]?.until ?? 0) <= now) live.splice(i, 1);
      // This guard's own calls from the floor, for the flat panel's "Called" (hud.ts has them through its ping).
      if (S.evId < evSeen) evSeen = 0;
      for (const e of S.evs)
        if (e.id > evSeen) {
          evSeen = e.id;
          if (e.type === 'call' && e.x.id === game.myId) calledAt = now;
        }

      const play = S.phase === 'play' && !scared;
      if (play) {
        // The same warnings, at the same lines, as hud.ts gives.
        if (S.power > 0 && S.power < LOW_POWER && was.power >= LOW_POWER) say('Power below 25%.', 'power', 7);
        was.power = S.power;
        if (bat < LOW_BAT && was.bat >= LOW_BAT) say('Torch low.', 'torch', 7);
        if (bat <= 0 && was.bat > 0) say('Torch dead.', 'torch', 6);
        was.bat = bat;
        if (me.dry > was.dry) say('Not enough battery to throw.', 'toy', 4);
        if (me.empty > was.empty) say('No Mini Biggs in hand.', 'toy', 4);
        was.empty = me.empty;
        was.dry = me.dry;
      }

      // The wrist, while the hand is tracked and the phone is not up in it.
      wristMesh.visible = play && vr.tracked('left') && !me.ph;
      if (wristMesh.visible) {
        const key = wristKeyOf(S, me, bat, toy);
        if (key !== wristKey) {
          wristKey = key;
          drawWrist(S, me, bat, toy);
        }
      }

      // The floating panel turns after the head once it is well off to one side, and stops when nearly there.
      const h = vr.head,
        off = angDiff(h.yaw, yawF);
      if (Math.abs(off) > FOLLOW.start) following = true;
      else if (Math.abs(off) < FOLLOW.stop) following = false;
      if (following) yawF += off * Math.min(1, dt * FOLLOW.rate);

      const card = !scared && (S.phase === 'win' || S.phase === 'won' || S.phase === 'dead') && performance.now() >= client.holdUntil;
      if (!card) {
        cardAt = -1;
        abandonFor = 0;
      } else if (cardAt < 0) cardAt = now;
      if (card) {
        const key = `card|${S.phase}|${S.night}|${S.players.map(p => `${p.name}:${p.ready ?? ''}`).join(',')}|${isNight(S) ? S.run.length : 0}`;
        if (key !== floatKey) {
          floatKey = key;
          drawCard(S);
          used = true;
        }
        if (now - cardAt > ARM) {
          const mine = S.players.find(p => p.id === game.myId)?.ready;
          if (vr.hit('right', 'a') && !mine) send({ t: 'go' });
          if (mine && S.players.length > 1 && vr.hit('right', 'b')) send({ t: 'wait' });
          // Abandoning takes B held for ABANDON_MS, so a B meant to throw a Mini Biggs as the night ended does not.
          abandonFor = !mine && S.phase !== 'won' && vr.down('right', 'b') ? abandonFor + dt * 1000 : 0;
          if (abandonFor >= ABANDON_MS) {
            abandonFor = -Infinity;
            send({ t: 'abandon' });
          }
        }
      } else if (play) {
        const t = me.target && !me.task && !me.flat ? me.target : null,
          flat = me.flat
            ? flatWords(
                me,
                S.players.filter(isPlaced).filter(p => p.id !== game.myId),
                mine?.flatBy ?? -1
              )
            : null,
          called = now - calledAt < F.CALL_GAP * 1000,
          state = torchState(bat, me),
          dock = S.power > 0 ? ' Charge it at the dock.' : '',
          note = me.flat ? '' : state === 'dead' ? `Torch dead.${dock}` : state === 'low' ? `Torch low.${dock}` : '',
          intro = now - sessionAt < INTRO && !me.flat && !me.task;
        let key = 'play';
        for (const toast of live) key += `|t${toast.id}`;
        if (t) key += `|p${t.label}:${t.grip ?? ''}:${t.hold}:${+(me.hold > 0 || !!me.act)}`;
        if (flat) key += `|f${flat.how}|${flat.sub}|${+called}|${flat.up}|${flat.next?.name ?? ''}`;
        key += `|${note}|${+intro}`;
        if (key !== floatKey) {
          floatKey = key;
          used = drawPlay(me, t, flat, called, note, intro);
        }
        // The hold bar: a mesh over the track the canvas drew, so the canvas is not redrawn as it fills.
        const p = t && track && t.hold > 0 ? Math.min(1, me.hold / t.hold) : 0;
        fill.visible = !!track && p > 0;
        if (track && fill.visible) {
          fill.scale.set(track.w * k * p, track.h * k, 1);
          fill.position.set((track.x + (track.w * p) / 2 - FLOAT.w / 2) * k, (ref - (track.y + track.h / 2)) * k, 0.001);
        }
      }
      anchor.visible = (card || play) && used;
      if (!card) fill.visible &&= anchor.visible;
      else fill.visible = false;
      if (!anchor.visible) return;
      anchor.position.set(h.x + Math.sin(yawF) * FLOAT.at, h.y - (card ? CARD.drop : me.task ? TASK_DROP : FLOAT.drop), h.z + Math.cos(yawF) * FLOAT.at);
      anchor.rotation.set(FLOAT.tilt, yawF + Math.PI, 0);
    },
  };
}
export type VRHud = ReturnType<typeof createVRHud>;
