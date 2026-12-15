// Another guard: guard.glb (or a stand-in with the same parts) walking where
// the room says they are, looking where they look, with their torch, their
// phone when they have it up, a name tag, and the two things that happen to
// guards: being flattened and being peeled back up. A guard the crew's S nights
// have made thicker (the sim's thick.ts) carries it on the rear, like the mascots.

import { F, THICK, thickOf } from '@thick-shift/sim';
import { dist, glimpses, PLAYER_R } from '@thick-shift/sim/map';
import type { Joined, Guard as SimGuard, State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { context2d } from '../../dom';
import type { View } from '../actors';
import { instance, loadActor } from '../assets';
import type { Rig } from './rig';
import { bounds, buildRig, eachMesh, glowTexture } from './rig';
import { nightClock, TAU, Track } from './track';

const { clamp, smoothstep } = THREE.MathUtils;
const TAG_NEAR = 7,
  TAG_FLAT = 25; // metres a name shows from: standing (and in sight), and flat (so someone can find them)
const THIN = 0.035; // how much of a guard is left, front to back, once flat
// A leg's angle through the walk cycle: the first half on the ground, the foot going back at ground speed; the second half swinging forward.
const legAt = (q: number, A: number, S: number): number => (q < 0.5 ? Math.asin(S * (q * 4 - 1)) : A * Math.cos(Math.PI * (q * 2 - 1)));
const LOWERED = 0.9; // radians the torch arm drops when the torch is off
const PHONE_UP = 1.15; // radians the left arm comes forward to hold the phone up

const GEO = {
  body: new THREE.CapsuleGeometry(0.24, 0.5, 4, 10).translate(0, 0.32, 0),
  head: new THREE.SphereGeometry(0.15, 12, 10).translate(0, 0.14, 0),
  cap: new THREE.CylinderGeometry(0.16, 0.16, 0.07, 12).translate(0, 0.27, 0),
  limb: new THREE.CapsuleGeometry(0.075, 0.5, 4, 8).translate(0, -0.3, 0),
  reach: new THREE.CapsuleGeometry(0.075, 0.4, 4, 8).rotateX(Math.PI / 2).translate(0, 0, 0.25),
  leg: new THREE.CapsuleGeometry(0.1, 0.65, 4, 8).translate(0, -0.42, 0),
  torch: new THREE.CylinderGeometry(0.03, 0.04, 0.22, 8).rotateX(Math.PI / 2).translate(0, 0.05, 0.5),
  phone: new THREE.BoxGeometry(0.06, 0.13, 0.025),
};
const MAT = {
  cloth: new THREE.MeshStandardMaterial({ color: 0x2d3a5c, roughness: 0.9 }),
  skin: new THREE.MeshStandardMaterial({ color: 0xd9a98a, roughness: 0.8 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x15151c, roughness: 0.6 }),
};

// Where a thicker guard puts it, in the model's space at rest (y up from the floor, z forward). Each step pushes the
// seat back as two round cheeks either side of a crease, and the hips out. CHEEK is one cheek: its middle (x either
// side, y up), its half width, and its half height above and below the middle, longer below so it runs down into the
// thigh. Nothing moves above the belt or below the fold under the cheeks. a: how far along, 0 for normal to 1 for
// THICK.max steps. Moves p.
const CHEEK = { x: 0.085, y: 0.83, w: 0.12, up: 0.14, down: 0.2 };
// A cheek's depth at s, its squared distance out from the middle (0 to 1): an ellipse's round top, which never comes
// to a point, easing to nothing at the edge rather than dropping off it, so the edge is no shelf. EDGE: how soon it eases.
const EDGE = 0.15;
const dome = (s: number): number => (s >= 1 ? 0 : ((1 - s) * Math.sqrt(1 + EDGE)) / Math.sqrt(1 - s + EDGE));
function rear(p: THREE.Vector3, a: number): void {
  const { x, y, z } = p,
    u = (Math.abs(x) - CHEEK.x) / CHEEK.w,
    v = (y - CHEEK.y) / (y > CHEEK.y ? CHEEK.up : CHEEK.down),
    back = smoothstep(-z, -0.14, 0.18); // nothing in front, all of it behind the hip joints
  p.x = x * (1 + 0.4 * a * Math.exp(-(((y - CHEEK.y - 0.02) / 0.13) ** 2)));
  // A push, so the trousers' rim and the legs under it move together. The ramp is gentle enough that no surface
  // overtakes one behind it.
  p.z = z - 0.2 * a * dome(u * u + v * v) * back;
}

// One of a model's meshes with rear() applied at a: a copy of its geometry, made once and kept. rel takes the mesh's
// own space to the model's at rest. Normals turn with the surface (by the inverse transpose of rear's Jacobian).
const bent = new Map<string, THREE.BufferGeometry>();
function bend(src: THREE.BufferGeometry, rel: THREE.Matrix4, a: number): THREE.BufferGeometry {
  const key = `${src.uuid}|${rel.elements.join()}|${a}`,
    had = bent.get(key);
  if (had) return had;
  const g = src.clone(),
    pos = g.getAttribute('position'),
    nor = g.getAttribute('normal'),
    back = rel.clone().invert(),
    out = new THREE.Matrix3().getNormalMatrix(rel),
    home = new THREE.Matrix3().getNormalMatrix(back),
    J = new THREE.Matrix3(),
    p = new THREE.Vector3(),
    q = new THREE.Vector3(),
    n = new THREE.Vector3(),
    cols = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()] as const,
    [u, v, w] = cols,
    h = 1e-3;
  for (let i = 0; i < pos.count; i++) {
    p.fromBufferAttribute(pos, i).applyMatrix4(rel);
    if (nor) {
      cols.forEach((c, k) => {
        c.copy(p).setComponent(k, p.getComponent(k) + h);
        rear(c, a);
      });
      q.copy(p);
      rear(q, a);
      for (const c of cols) c.sub(q).divideScalar(h);
      J.set(u.x, v.x, w.x, u.y, v.y, w.y, u.z, v.z, w.z).invert().transpose();
      n.fromBufferAttribute(nor, i).applyMatrix3(out).applyMatrix3(J).applyMatrix3(home).normalize();
      nor.setXYZ(i, n.x, n.y, n.z);
    }
    rear(p, a);
    p.applyMatrix4(back);
    pos.setXYZ(i, p.x, p.y, p.z);
  }
  g.computeBoundingBox();
  g.computeBoundingSphere();
  bent.set(key, g);
  return g;
}

// The contract's guard parts, built from capsules. Shown until guard.glb loads, and if it never does.
export function standIn(): THREE.Object3D {
  const node = (
    name: string,
    parent: THREE.Object3D | null,
    x: number,
    y: number,
    z: number,
    ...meshes: [geo: THREE.BufferGeometry, material: THREE.Material][]
  ): THREE.Object3D => {
    const o = new THREE.Object3D();
    o.name = name;
    o.position.set(x, y, z);
    parent?.add(o);
    for (const [geo, mat] of meshes) {
      const m = new THREE.Mesh(geo, mat);
      m.castShadow = true;
      o.add(m);
    }
    return o;
  };
  const root = node('root', null, 0, 0, 0),
    body = node('body', root, 0, 0.92, 0, [GEO.body, MAT.cloth]);
  node('head', body, 0, 0.62, 0, [GEO.head, MAT.skin], [GEO.cap, MAT.cloth]);
  node('arm_L', body, 0.31, 0.52, 0, [GEO.limb, MAT.cloth]);
  node('arm_R', body, -0.31, 0.52, 0, [GEO.reach, MAT.cloth], [GEO.torch, MAT.dark]); // held out, like the model's
  node('leg_L', body, 0.13, 0, 0, [GEO.leg, MAT.dark]);
  node('leg_R', body, -0.13, 0, 0, [GEO.leg, MAT.dark]);
  return root;
}

// The bounds, in arm's own space, of the meshes under it that pass `keep`.
function boxIn(arm: THREE.Object3D, keep: (m: THREE.Mesh) => boolean): THREE.Box3 {
  const box = new THREE.Box3(),
    part = new THREE.Box3();
  arm.updateWorldMatrix(true, true);
  const back = arm.matrixWorld.clone().invert();
  eachMesh(arm, m => {
    if (keep(m)) box.union(part.copy(bounds(m.geometry)).applyMatrix4(back.clone().multiply(m.matrixWorld)));
  });
  return box;
}

// Where the left hand is: just above the lowest point of arm_L, where the phone goes.
export function handOn(model: THREE.Object3D): THREE.Object3D | null {
  const arm = model.getObjectByName('arm_L');
  if (!arm) return null;
  const box = boxIn(arm, () => true),
    at = new THREE.Object3D();
  if (box.isEmpty()) at.position.set(0, -0.55, 0.05);
  else {
    box.getCenter(at.position);
    at.position.y = box.min.y + 0.07;
    at.position.z = box.max.z + 0.02;
  }
  arm.add(at);
  return at;
}

// A point on arm_R at the front of the torch (the middle of guard.glb's
// lamp_glow face), so the lens glow and the lent light go where the torch is.
function lensOn(model: THREE.Object3D): THREE.Object3D | null {
  const arm = model.getObjectByName('arm_R');
  if (!arm) return null;
  const box = boxIn(arm, m => !Array.isArray(m.material) && m.material.name === 'lamp_glow'),
    at = new THREE.Object3D();
  if (box.isEmpty())
    at.position.set(0, 0.05, 0.61); // the stand-in's torch
  else box.getCenter(at.position).setZ(box.max.z + 0.01);
  arm.add(at);
  return at;
}

let lensTex: THREE.CanvasTexture | undefined;
function lens(): THREE.CanvasTexture {
  lensTex ??= glowTexture(0.3, '255,240,208', 0.6);
  return lensTex;
}

// The tag is as wide as the name, at least the 256px a short one gets, so a long name keeps its letter size.
function nameTag(name: string): THREE.Sprite {
  const font = '600 34px system-ui, sans-serif',
    cv = document.createElement('canvas'),
    c = context2d(cv);
  c.font = font;
  cv.width = Math.max(256, Math.ceil(c.measureText(name).width) + 16);
  cv.height = 64;
  c.font = font; // resizing the canvas reset it
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineWidth = 6;
  c.strokeStyle = '#08080e';
  c.strokeText(name, cv.width / 2, 32);
  c.fillStyle = '#cdd6f4';
  c.fillText(name, cv.width / 2, 32);
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, fog: false, depthWrite: false }));
  s.scale.set((0.9 * cv.width) / 256, 0.225, 1);
  s.renderOrder = 5;
  return s;
}

export class Guard {
  id: string;
  name: string;
  group = new THREE.Group();
  pivot = new THREE.Group();
  track = new Track();
  glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: lens(), blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  // The phone in the left hand, and the green of its screen, which shows across a room.
  phone = new THREE.Group();
  screen = new THREE.Sprite(new THREE.SpriteMaterial({ map: lens(), color: 0x8cffb0, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }));
  // Set by wear(), which the constructor calls.
  declare model: THREE.Object3D;
  declare rig: Rig;
  declare lens: THREE.Object3D;
  tag: THREE.Sprite;
  phase = 0;
  walk = 0;
  t = 0;
  raise = 0;
  busy = 0;
  flat = 0;
  flatV = 0;
  isFlat = false;
  seen = true;
  lookT = 0;
  on = false;
  ph = false;
  phRaise = 0;
  dist = 0;
  aim = new THREE.Vector3();
  hand = new THREE.Vector3();
  here = true; // still in S.players this frame (actors.ts)
  // Each mesh of the model as it came, and where it sits in the model at rest, for bend(); and the steps drawn.
  shape: { mesh: THREE.Mesh; src: THREE.BufferGeometry; rel: THREE.Matrix4 }[] = [];
  steps = 0;
  constructor(scene: THREE.Scene, p: Joined) {
    this.id = p.id;
    this.name = p.name;
    this.group.add(this.pivot);
    scene.add(this.group);
    this.glow.scale.setScalar(0.12);
    this.phone.add(new THREE.Mesh(GEO.phone, MAT.dark));
    this.phone.rotation.x = PHONE_UP - 0.25;
    this.screen.scale.setScalar(0.16);
    this.screen.position.set(0, 0.02, -0.03);
    this.phone.add(this.screen); // on the side facing its guard
    this.wear(standIn());
    loadActor('guard').then(src => {
      if (src) {
        this.pivot.remove(this.model);
        this.wear(instance(src));
      }
    });
    this.tag = nameTag(p.name);
    this.group.add(this.tag);
  }
  wear(model: THREE.Object3D): void {
    this.model = model;
    this.rig = buildRig(model);
    this.pivot.add(model);
    model.updateWorldMatrix(true, true);
    const root = model.matrixWorld.clone().invert();
    this.shape = [];
    eachMesh(model, mesh => this.shape.push({ mesh, src: mesh.geometry, rel: root.clone().multiply(mesh.matrixWorld) }));
    this.steps = 0;
    this.lens = lensOn(model) || this.pivot;
    this.lens.add(this.glow);
    (handOn(model) || this.pivot).add(this.phone);
  }
  dispose(scene: THREE.Scene): void {
    scene.remove(this.group);
    this.tag.material.map?.dispose();
    this.tag.material.dispose();
    this.glow.material.dispose();
    this.screen.material.dispose();
  }

  sync(p: SimGuard, S: State, dt: number, view: View): void {
    const tr = this.track,
      rig = this.rig,
      flat = p.flat;
    if (nightClock.fresh) tr.push(S.t, p.x, p.z, p.yaw, p.pitch);
    tr.sample(nightClock.now, dt);
    this.t += dt;
    this.group.position.set(tr.x, 0, tr.z);
    this.group.rotation.y = tr.yaw;
    this.dist = dist(tr, view);
    // Any of them in view past walls and shut doors (see mascot.ts): a shoulder past a door jamb keeps them, and their torch.
    this.lookT -= dt;
    if (this.lookT <= 0) {
      this.lookT = 0.25;
      this.seen = this.dist < 2 || glimpses(view.x, view.z, tr.x, tr.z, PLAYER_R, S.doors);
    }
    this.on = p.on && p.bat > 0 && !flat;
    this.ph = p.ph && p.bat > 0 && !flat;

    // Flattened: over onto their back and squashed to a few centimetres, fast,
    // with a wobble as it settles. Peeled: the same spring the other way, and
    // a kick so they pop up past full height first.
    if (flat !== this.isFlat) {
      this.isFlat = flat;
      this.flatV += flat ? 0 : -9;
    }
    for (let n = Math.ceil(dt / 0.012), i = 0, d = dt / n; i < n; i++) {
      this.flatV += (((flat ? 1 : 0) - this.flat) * (flat ? 420 : 160) - this.flatV * (flat ? 16 : 11)) * d;
      this.flat += this.flatV * d;
    }
    const f = this.flat,
      lie = clamp(f * 1.6, 0, 1),
      thin = clamp(1 - f * (1 - THIN), THIN * 0.6, 1.3),
      spread = 1 + Math.max(0, f) * 0.22 + Math.max(0, 1 - Math.abs(1 - f) * 6) * Math.sin(this.t * 30) * 0.04;
    this.pivot.rotation.x = (-lie * Math.PI) / 2;
    this.pivot.position.y = lie * 0.02;
    this.pivot.scale.set(spread, f < 0 ? 1 - f * 0.12 : spread, thin); // the pop on the way up is a stretch
    // Only the picture: the sim's guard is as wide as ever.
    const steps = thickOf(S, this.id);
    if (steps !== this.steps) {
      this.steps = steps;
      for (const { mesh, src, rel } of this.shape) mesh.geometry = steps ? bend(src, rel, steps / THICK.max) : src;
    }

    // Name: only where you could have read a badge, or when they are on the floor waiting for you.
    // A flat guard watching through this one's eyes (view.watch) is inside their head: draw none of them.
    // Watching from behind (view.third), they are drawn, all but the name tag, which the flat panel already gives.
    // In a locker there is nothing of them to see, whoever is looking.
    const inside = this.id === view.watch && !view.third,
      shut = p.hid >= 0 && !flat;
    const tag = this.tag;
    tag.visible = this.id !== view.watch && !shut && (flat ? this.dist < TAG_FLAT : this.seen && this.dist < TAG_NEAR);
    tag.material.depthTest = !flat;
    tag.position.y = flat ? 0.55 : 2.05;
    this.group.visible = (this.seen || flat) && !shut;
    this.pivot.visible = !inside;
    if (!this.group.visible) return;

    /* legs from the ground actually covered */
    const h = rig.hipH,
      run = clamp((tr.speed - F.WALK) / (F.SPRINT - F.WALK), 0, 1),
      A = clamp(0.2 + tr.speed * 0.1, 0.2, 0.75),
      up = 1 - lie;
    this.walk += ((tr.speed > 0.15 ? 1 : 0) - this.walk) * Math.min(1, dt * 9);
    this.phase = (this.phase + (tr.moved * Math.sign(tr.vf || 1)) / (4 * h * Math.sin(A)) + 1) % 1;
    const p0 = this.phase,
      wk = this.walk * up,
      S1 = Math.sin(A);
    const lL = legAt(p0, A, S1) * wk,
      lR = legAt((p0 + 0.5) % 1, A, S1) * wk,
      lean = run * 0.22 * wk,
      body = rig.body,
      c2 = Math.cos(TAU * p0);
    body.rx += lean;
    body.py += h * (Math.cos(p0 < 0.5 ? lL : lR) - 1) + run * Math.abs(Math.sin(TAU * p0)) * 0.04 * wk;
    body.ry -= 0.12 * c2 * wk;
    rig.leg_L.rx += lL - lean;
    rig.leg_R.rx += lR - lean;
    rig.leg_L.ry += 0.12 * c2 * wk;
    rig.leg_R.ry += 0.12 * c2 * wk;
    this.phRaise += ((this.ph ? 1 : 0) - this.phRaise) * Math.min(1, dt * 8);
    rig.arm_L.rx += (0.35 + run * 0.5) * c2 * wk * (1 - this.phRaise) - PHONE_UP * this.phRaise * up;
    this.phone.visible = this.phRaise > 0.05;
    this.screen.visible = this.ph && !inside;
    body.s *= 1 + 0.01 * Math.sin(this.t * 1.9);

    /* head and torch arm follow where they look */
    const pitch = clamp(tr.pitch, -1.1, 1.1),
      act = p.act;
    rig.head.rx -= pitch * 0.8 * up;
    body.rx -= pitch * 0.12 * up;
    this.raise += ((this.on && !this.ph ? 1 : 0) - this.raise) * Math.min(1, dt * 9);
    this.busy += ((act ? 1 : 0) - this.busy) * Math.min(1, dt * 8);
    const b = this.busy * up,
      idle = (1 - b) * up;
    rig.arm_R.rx += (-pitch * this.raise + (LOWERED - 0.3 * c2 * wk) * (1 - this.raise)) * idle; // aimed when on, hanging and swinging when off
    if (act === 'crank') {
      // Both hands on the handle, going round, and the shoulders with it.
      const a = this.t * 7;
      body.rx += (0.35 + Math.sin(a) * 0.08) * b;
      body.py -= 0.1 * b;
      rig.arm_L.rx += (-1.1 + Math.sin(a) * 0.4) * b;
      rig.arm_R.rx += (0.45 + Math.sin(a) * 0.4) * b;
      rig.arm_L.rz -= (0.25 + Math.cos(a) * 0.15) * b;
      rig.arm_R.rz += (0.25 - Math.cos(a) * 0.15) * b;
      rig.head.rx += 0.25 * b;
    } else if (b > 0.01) {
      // Holding the torch into the dock, head down, watching the needle.
      rig.arm_R.rx += -0.2 * b;
      rig.arm_L.rx += -0.5 * b;
      rig.head.rx += 0.3 * b;
      body.rx += 0.12 * b;
    }
    // Flat, the limbs go out like a paper doll's.
    rig.arm_L.rz += lie * 1.1;
    rig.arm_R.rz -= lie * 1.1;
    rig.leg_L.rz += lie * 0.35;
    rig.leg_R.rz -= lie * 0.35;
    rig.apply();

    // Where the torch is and where it points, for the light (actors.ts lends it one) and the lens glow.
    // With the phone up the torch hangs at the floor.
    const aimP = pitch + (-0.9 - pitch) * this.phRaise,
      cp = Math.cos(aimP);
    this.lens.getWorldPosition(this.hand);
    this.aim.set(Math.sin(tr.yaw) * cp, Math.sin(aimP), Math.cos(tr.yaw) * cp);
    this.glow.visible = this.on && !inside;
  }
}
