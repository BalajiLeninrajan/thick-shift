// Cans of soda Greg has knocked out of the Snack Bar's vending machine (snack in the sim's encounters.ts), one for each
// in S.cans: dropped inside the machine, clunked into its tray, then rolled out over the flap onto the floor, where it
// lies on its side for the rest of the night. Nothing can pick one up. Built here from a lathe; there is no model.

import type { Can, State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import type { View } from '../actors';
import { floorY } from '../world/shell';
import { nightClock } from './track';

const SHOW = 30; // metres past which one is not drawn
// Seconds of the drop: falling inside the machine to the tray, sitting in it, then rolling out onto the floor.
const FALL = 0.25,
  SIT = 0.35,
  OUT = 0.45;
const TRAY_Y = 0.2, // the tray's floor, metres up, as in the machine's model (soda_machine in tools/models/props_b/snack.py)
  DROP_Y = 0.9, // where it falls from inside the machine
  INSIDE = 0.15; // and how far behind the tray
// The same red as the can stuck in the machine's tray in its model, with a pale band and bare metal ends.
const PAINT = 0xbf3326,
  BAND = 0xe8e0d0,
  METAL = 0xc8c8c8;

// A 330 ml can, 6.6 cm across and 12 cm tall, its shoulder and foot rounded in. Built standing as a lathe profile
// (radius, height), then laid on its side with its middle at the origin and its length along x, so turning it about x
// rolls it.
const R = 0.033,
  H = 0.12,
  PROFILE: [number, number][] = [
    [0, 0],
    [0.026, 0],
    [R, 0.008],
    [R, 0.046],
    [R, 0.05],
    [R, 0.07],
    [R, 0.074],
    [R, 0.11],
    [0.028, H],
    [0, H],
  ];
function shape(): THREE.BufferGeometry {
  const geo = new THREE.LatheGeometry(
      PROFILE.map(([r, y]) => new THREE.Vector2(r, y)),
      14
    ),
    p = geo.getAttribute('position'),
    cols = new Float32Array(p.count * 3),
    col = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i);
    col.set(y < 0.006 || y > 0.11 ? METAL : y > 0.048 && y < 0.072 ? BAND : PAINT).toArray(cols, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.deleteAttribute('uv');
  geo.translate(0, -H / 2, 0);
  geo.rotateZ(-Math.PI / 2);
  return geo;
}

export function createCans(scene: THREE.Scene) {
  const geo = shape(),
    mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.5 }),
    drawn: THREE.Mesh[] = [];
  return {
    // A night began: the floor is swept.
    reset(): void {
      for (const m of drawn) scene.remove(m);
      drawn.length = 0;
    },
    sync(S: State, view: View): void {
      const list = S.cans ?? [],
        now = nightClock.now;
      while (drawn.length < list.length) {
        const m = new THREE.Mesh(geo, mat);
        m.name = 'can';
        m.rotation.order = 'YXZ'; // turned to face, then rolled about its length, then tipped end over end
        scene.add(m);
        drawn.push(m);
      }
      for (const [i, m] of drawn.entries()) {
        const c = list[i];
        m.visible = !!c && now >= c.at && Math.hypot(c.x - view.x, c.z - view.z) < SHOW;
        if (c && m.visible) place(m, c, now - c.at);
      }
    },
  };
}

// Its middle is R above whatever it lies on, and its length lies across the way out, so it rolls straight out of the
// tray.
function place(m: THREE.Mesh, c: Can, u: number): void {
  // The way out of the machine's front, from the tray to where it comes to rest.
  const dx = c.x - c.x0,
    dz = c.z - c.z0,
    run = Math.hypot(dx, dz) || 1,
    fx = dx / run,
    fz = dz / run,
    out = Math.atan2(fx, fz),
    ground = floorY(c.x, c.z);
  if (u < FALL) {
    // Dropping off its shelf inside the machine, end over end, into the tray.
    const k = u / FALL;
    m.position.set(c.x0 - fx * INSIDE * (1 - k), DROP_Y + (TRAY_Y + R - DROP_Y) * k * k, c.z0 - fz * INSIDE * (1 - k));
    m.rotation.set(0, out, (1 - k) * 2.2);
  } else if (u < FALL + SIT) {
    // Lying in the tray against the flap, rocking to a stop.
    const k = (u - FALL) / SIT;
    m.position.set(c.x0, TRAY_Y + R, c.z0);
    m.rotation.set(Math.sin(k * 9) * 0.5 * (1 - k), out, 0);
  } else if (u < FALL + SIT + OUT) {
    // Over the flap, a drop to the floor, and a roll that slows to a stop.
    const k = (u - FALL - SIT) / OUT,
      e = k * (2 - k),
      drop = Math.min(1, (k / 0.4) ** 2);
    m.position.set(c.x0 + dx * e, TRAY_Y + (ground - TRAY_Y) * drop + R, c.z0 + dz * e);
    m.rotation.set((run * e) / R, out + (c.yaw - out) * e, 0);
  } else {
    m.position.set(c.x, ground + R, c.z);
    m.rotation.set(run / R, c.yaw, 0);
  }
}
