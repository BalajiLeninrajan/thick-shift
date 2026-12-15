// How the run ended (the sim's ending.ts), as a film in place of the game: the same renderer and the same last pass
// (post.ts), so it has the game's grain and colour, but drawn at FPS frames a second behind black bars, as the cut
// scenes of the turn of the century were. Each ending is a reel: film/fire.ts in the burning building, film/yard.ts in
// the churchyard. There are no words in either. Holding Space for HOLD seconds ends it early, or on a touch screen
// holding a finger down, so a stray key or tap does not. Any key or press shows how, and a hold only starts once DEAF
// seconds have gone, so a key still held from the night does not count.

import type { Ending, State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { client } from '../state';
import type { Actors, PlayerHandle } from '../types';
import { fireReel } from './film/fire';
import { yardReel } from './film/yard';
import type { Post } from './post';
import type { World } from './world';
import { canvas, rand } from './world/tex';

export const FPS = 15,
  DT = 1 / FPS; // a frame's worth: a reel moves only on its own frames
const DEAF = 1.5,
  HOLD = 1.5,
  HINT = 2.5; // seconds the hint stays after the last key or press, unless something is held

// What a reel is given: the game's scene and parts, for a reel shot in the building, and eye, the film's own camera.
// The game's camera stays put and out of sight while a reel plays.
export interface Shoot {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  eye: THREE.PerspectiveCamera;
  world: World;
  actors: Actors;
  player: PlayerHandle;
  S: State;
}
// A shot runs until `to` seconds into the reel. pose puts the camera at `at` looking at `look`, k of the way through.
// scene: where it is shot, if not in the reel's own.
export interface Shot {
  to: number;
  fov: number;
  scene?: THREE.Scene;
  pose(k: number, t: number, at: THREE.Vector3, look: THREE.Vector3): void;
}
// One ending: its shots, in order, and frame, which poses everything else for t seconds in, `shot` being the index of
// the one it is in, and returns how far faded to black it is, 0 to 1. The reel ends with its last shot.
export interface Reel {
  scene: THREE.Scene;
  shots: Shot[];
  frame(t: number, shot: number): number;
  dispose(): void;
}
const REELS: Record<Ending, (set: Shoot) => Reel> = { fire: fireReel, flowers: yardReel };

export function createFilm(post: Post, root: HTMLElement) {
  const bars = document.createElement('div'),
    black = document.createElement('div'),
    eye = new THREE.PerspectiveCamera(50, 16 / 9, 0.06, 90),
    look = new THREE.Vector3();
  const hint = document.createElement('div');
  bars.className = 'ts-bars';
  black.className = 'ts-black';
  hint.className = 'ts-skip';
  bars.append(black, hint);
  let reel: Reel | null = null,
    game: THREE.PerspectiveCamera | null = null,
    start = 0,
    drawn = -1,
    held = 0, // performance.now() when the hold began, 0 when nothing is held
    seen = 0; // performance.now() of the last key or press, for the hint

  // Something was pressed: show how to skip, worded for a finger if it was one.
  function prompt(touch: boolean): void {
    seen = performance.now();
    hint.innerHTML = touch ? 'Hold to skip' : 'Hold <kbd class="ts-key">Space</kbd> to skip';
    hint.classList.add('is-on');
  }
  const ready = (): boolean => performance.now() - start > DEAF * 1000;
  function onKey(e: KeyboardEvent): void {
    prompt(false);
    if (e.code !== 'Space') return;
    e.preventDefault(); // or the page scrolls, or a focused button is pressed
    if (!e.repeat && ready()) held = performance.now();
  }
  function onKeyUp(e: KeyboardEvent): void {
    if (e.code === 'Space') held = 0;
  }
  function onPress(e: PointerEvent): void {
    const touch = e.pointerType === 'touch';
    prompt(touch);
    if (touch && ready()) held = performance.now();
  }
  const release = (): void => {
    held = 0;
  };
  const LISTEN = [
    ['keydown', onKey],
    ['keyup', onKeyUp],
    ['pointerdown', onPress],
    ['pointerup', release],
    ['pointercancel', release],
    ['blur', release],
  ] as const;

  function stop(): void {
    if (!reel) return;
    reel.dispose();
    reel = null;
    if (game) game.visible = true;
    bars.remove();
    root.hidden = false;
    client.holdUntil = 0;
    for (const [type, fn] of LISTEN) removeEventListener(type, fn as EventListener);
  }
  // Every animation frame: fill the hint as the hold goes on, end the film when it is full, and fade the hint once
  // nothing has been pressed for a while.
  function hold(now: number): void {
    const k = held ? (now - held) / (HOLD * 1000) : 0;
    hint.style.setProperty('--k', String(Math.min(1, k)));
    if (!held && now - seen > HINT * 1000) hint.classList.remove('is-on');
    if (k >= 1) stop();
  }
  // The camera for t seconds in, and the rest of the reel; false once it is over.
  function draw(r: Reel, t: number, now: number): boolean {
    const at = r.shots.findIndex(s => t < s.to),
      shot = r.shots[at];
    if (!shot || !game) return false;
    shot.pose(span(t, r.shots[at - 1]?.to ?? 0, shot.to), t, eye.position, look);
    eye.lookAt(look);
    eye.fov = shot.fov;
    eye.aspect = game.aspect;
    eye.updateProjectionMatrix();
    black.style.opacity = String(r.frame(t, at));
    post.render(shot.scene ?? r.scene, eye, now, 0, 0, 1);
    return true;
  }

  return {
    get active(): boolean {
      return reel !== null;
    },
    // set.camera is the game's: hidden while it plays, with the hands, phone and torch on it.
    play(how: Ending, set: Omit<Shoot, 'eye'>): void {
      stop();
      game = set.camera;
      game.visible = false;
      reel = REELS[how]({ ...set, eye });
      drawn = -1;
      root.hidden = true; // the HUD
      client.holdUntil = Infinity; // the end card waits for the film, however long a slow machine takes over it
      held = seen = 0;
      start = performance.now(); // for ready() while the reel compiles; tick() starts the clock again at the first frame
      hint.classList.remove('is-on');
      document.body.append(bars);
      for (const [type, fn] of LISTEN) addEventListener(type, fn as EventListener);
    },
    // Every animation frame while it plays. The picture changes only on the reel's own frames.
    tick(now: number): void {
      if (!reel) return;
      hold(performance.now());
      if (!reel) return;
      // Everything the reel will show compiles first, as built, before frame hides any of it: that takes seconds, and
      // it would otherwise come at the cut to whatever was hidden. The clock starts after.
      const r = reel;
      if (drawn < 0) for (const s of new Set([r.scene, ...r.shots.map(s => s.scene ?? r.scene)])) post.compile(s, eye);
      const t = drawn < 0 ? 0 : (now - start) / 1000,
        f = Math.floor(t * FPS);
      if (f === drawn) return;
      if (!draw(reel, f / FPS, now)) {
        stop();
        return;
      }
      if (drawn < 0) start = performance.now();
      drawn = f;
    },
  };
}

// Camera moves. A path through points, eased at both ends, and the same for where it looks.
export const path = (...pts: [number, number, number][]): THREE.CatmullRomCurve3 =>
  new THREE.CatmullRomCurve3(pts.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
export const ease = (k: number): number => k * k * (3 - 2 * k);
// How far t is through [a, b], 0 to 1.
export const span = (t: number, a: number, b: number): number => THREE.MathUtils.clamp((t - a) / (b - a), 0, 1);

// A soft clump of smoke or mist: overlapping round puffs of one colour, "r,g,b".
export function puffTex(rgb: string, alpha: number, seed: number): THREE.CanvasTexture {
  const c = canvas(64),
    r = rand(seed);
  for (let i = 0; i < 10; i++) {
    const x = 18 + r() * 28,
      y = 18 + r() * 28,
      g = c.createRadialGradient(x, y, 0, x, y, 12 + r() * 14);
    g.addColorStop(0, `rgba(${rgb},${alpha})`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    c.fillStyle = g;
    c.fillRect(0, 0, 64, 64);
  }
  return new THREE.CanvasTexture(c.canvas);
}

// Frees what a reel made under root: geometry (not a sprite's, which three.js shares between them all), materials,
// and their textures but those in keep, which belong to the game.
export function free(root: THREE.Object3D, keep: ReadonlySet<THREE.Texture> = new Set()): void {
  root.traverse(o => {
    if (!(o instanceof THREE.Mesh || o instanceof THREE.Points || o instanceof THREE.Sprite)) return;
    if (!(o instanceof THREE.Sprite)) o.geometry.dispose();
    for (const m of [o.material].flat() as THREE.Material[]) {
      for (const v of Object.values(m)) if (v instanceof THREE.Texture && !keep.has(v)) v.dispose();
      m.dispose();
    }
  });
}

// A sky: a dome coloured by direction, drawn behind everything and kept round the camera (move it to the eye each
// frame) so the far plane never cuts it.
export function skyDome(radius: number, colour: (dir: THREE.Vector3, out: THREE.Color) => void): THREE.Mesh {
  const geo = new THREE.SphereGeometry(radius, 48, 24),
    pos = geo.getAttribute('position'),
    col = new Float32Array(pos.count * 3),
    d = new THREE.Vector3(),
    c = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    colour(d.fromBufferAttribute(pos, i).normalize(), c);
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  m.renderOrder = -1;
  return m;
}
