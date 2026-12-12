// Packets of crisps Greg has knocked out of the Snack Bar's vending machine (snack in the sim's encounters.ts), one for
// each in S.crisps: dropped inside the machine, sat a moment in its tray, then slid out over the flap onto the floor,
// where it lies for the rest of the night. Nothing can pick one up. Built here from a bent box; there is no model.

import type { Crisps, State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import type { View } from '../actors';
import { floorY } from '../world/shell';
import { nightClock } from './track';

const SHOW = 30; // metres past which one is not drawn
// Seconds of the drop: falling inside the machine to the tray, sitting in it, then sliding out onto the floor.
const FALL = 0.25,
  SIT = 0.35,
  OUT = 0.45;
const TRAY_Y = 0.2, // the tray's floor, metres up, as in the machine's model (soda_machine in tools/models/props_b/snack.py)
  DROP_Y = 0.9, // where it falls from inside the machine
  INSIDE = 0.15; // and how far behind the tray
const BAG = 0xe8b820,
  BAND = 0xc02a1a,
  FOIL = 0xc8c8c8;

// Lying flat, its long side along z: a bag the size of a big sharing bag, flat underneath and puffed on top, pinched
// flat at the edges, with a crimped foil seam at each end and a red band across the middle.
const BAG_W = 0.19,
  BAG_L = 0.26,
  BAG_H = 0.05,
  CRIMP = 0.85, // the share of the half-length out from the middle where the seam starts
  THIN = 0.004; // what the seam is, flattened
function shape(): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(BAG_W, 1, BAG_L, 8, 1, 12),
    p = geo.getAttribute('position'),
    cols = new Float32Array(p.count * 3),
    col = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const u = (2 * p.getX(i)) / BAG_W,
      w = (2 * p.getZ(i)) / BAG_L,
      end = Math.abs(w) > CRIMP,
      puff = end ? 0 : Math.max(0, 1 - u ** 4) * Math.max(0, 1 - (w / CRIMP) ** 6);
    p.setY(i, (p.getY(i) + 0.5) * Math.max(THIN, BAG_H * puff)); // the bottom face on the floor, the top puffed
    col.set(end ? FOIL : Math.abs(w) < 0.18 ? BAND : BAG).toArray(cols, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  geo.deleteAttribute('uv');
  geo.computeVertexNormals();
  return geo;
}

export function createCrisps(scene: THREE.Scene) {
  const geo = shape(),
    mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.15 }),
    drawn: THREE.Mesh[] = [];
  return {
    // A night began: the floor is swept.
    reset(): void {
      for (const m of drawn) scene.remove(m);
      drawn.length = 0;
    },
    sync(S: State, view: View): void {
      const list = S.crisps ?? [],
        now = nightClock.now;
      while (drawn.length < list.length) {
        const m = new THREE.Mesh(geo, mat);
        m.name = 'crisps';
        m.rotation.order = 'YXZ'; // turned to face, then tipped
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

function place(m: THREE.Mesh, c: Crisps, u: number): void {
  // The way out of the machine's front, from the tray to where it lands.
  const dx = c.x - c.x0,
    dz = c.z - c.z0,
    run = Math.hypot(dx, dz) || 1,
    fx = dx / run,
    fz = dz / run,
    out = Math.atan2(fx, fz),
    ground = floorY(c.x, c.z);
  if (u < FALL) {
    // Dropping off its spiral inside the machine, end over end, into the tray.
    const k = u / FALL;
    m.position.set(c.x0 - fx * INSIDE * (1 - k), DROP_Y + (TRAY_Y - DROP_Y) * k * k, c.z0 - fz * INSIDE * (1 - k));
    m.rotation.set(1.3 - k * 1.1, out, 0);
  } else if (u < FALL + SIT) {
    // In the tray, propped against the flap, rocking to a stop.
    const k = (u - FALL) / SIT;
    m.position.set(c.x0, TRAY_Y, c.z0);
    m.rotation.set(0.2 + Math.sin(k * 9) * 0.12 * (1 - k), out, 0);
  } else if (u < FALL + SIT + OUT) {
    // Out over the flap and down to the floor in an arc, tumbling once.
    const k = (u - FALL - SIT) / OUT;
    m.position.set(c.x0 + dx * k, TRAY_Y + (ground - TRAY_Y) * k + 0.25 * k * (1 - k), c.z0 + dz * k);
    m.rotation.set(0.2 + k * (Math.PI * 2 - 0.2), out + (c.yaw - out) * k, 0);
  } else {
    m.position.set(c.x, ground, c.z);
    m.rotation.set(0, c.yaw, 0);
  }
}
