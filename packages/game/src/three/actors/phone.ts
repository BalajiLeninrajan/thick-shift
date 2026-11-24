// This guard's phone, held in the left hand at the bottom left of the view:
// a late-90s candybar with a stub aerial, a green-lit keypad and a small
// screen showing the map (minimap.ts). It comes up while me.ph is on and
// drops out of view when it is not. Built here from boxes; there is no
// model for it.

import type { State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { game } from '../../state';
import type { Me } from '../../types';
import { createMinimap } from '../minimap';
import { holdInFront } from '../slats';
import { canvas } from '../world/tex';

const SIZE = 1.5; // the phone is drawn this much bigger than life, so the map on its glass is easy to read
const HELD = { x: -0.15, y: -0.103, z: -0.235 },
  DROP = 0.25; // metres from the eye, and how far below that it sits when put away
const TURN = { x: 0.14, y: 0.24, z: 0.07 }; // radians: tipped back and turned in, toward the eye
const BODY = { w: 0.074, h: 0.16, d: 0.026 };
const SCREEN = { w: 0.062, h: 0.048, y: 0.03 }; // the glass, the minimap's shape, centred this far above the middle
const GLOW = 0.62; // how bright the glass is, before post.ts's exposure

// The keypad: two soft keys and a rocker, then twelve keys with the old letters.
function keypad(): THREE.CanvasTexture {
  const W = 140,
    H = 150,
    c = canvas(W, H);
  c.fillStyle = '#16181b';
  c.fillRect(0, 0, W, H);
  const key = (x: number, y: number, w: number, h: number, label: string, small?: boolean): void => {
    c.fillStyle = '#3a3e44';
    c.beginPath();
    c.roundRect(x, y, w, h, 7);
    c.fill();
    c.fillStyle = '#9ff5b0';
    c.font = `bold ${small ? 11 : 15}px sans-serif`;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.fillText(label, x + w / 2, y + h / 2);
  };
  key(6, 4, 36, 16, '–', true);
  key(98, 4, 36, 16, '–', true);
  c.fillStyle = '#4a4f56';
  c.beginPath();
  c.ellipse(70, 14, 20, 11, 0, 0, 7);
  c.fill();
  ['1', '2 abc', '3 def', '4 ghi', '5 jkl', '6 mno', '7 pqrs', '8 tuv', '9 wxyz', '*', '0', '#'].forEach((k, i) => {
    key(6 + (i % 3) * 44, 30 + Math.floor(i / 3) * 30, 40, 25, k.charAt(0)); // the digit; the letters are not drawn
  });
  const t = new THREE.CanvasTexture(c.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function createPhone(camera: THREE.Camera) {
  const map = createMinimap();
  const phone = new THREE.Group(),
    hold = new THREE.Group();
  phone.name = 'phone';
  const plastic = new THREE.MeshStandardMaterial({ color: 0x34373c, roughness: 0.55, emissive: 0x0a120c });
  const face = new THREE.MeshStandardMaterial({ color: 0x1d1f22, roughness: 0.4, emissive: 0x081009 });
  const skin = new THREE.MeshStandardMaterial({ color: 0xc99a7c, roughness: 0.8, emissive: 0x1a2a1c });
  const mesh = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    hold.add(m);
    return m;
  };
  mesh(new THREE.BoxGeometry(BODY.w, BODY.h, BODY.d), plastic, 0, 0, 0);
  mesh(new THREE.BoxGeometry(BODY.w - 0.008, BODY.h - 0.01, 0.002), face, 0, 0, BODY.d / 2 + 0.001);
  mesh(new THREE.BoxGeometry(0.016, 0.003, 0.002), plastic, 0, BODY.h / 2 - 0.008, BODY.d / 2 + 0.002); // the earpiece
  mesh(new THREE.CylinderGeometry(0.005, 0.006, 0.03, 8), plastic, 0.022, BODY.h / 2 + 0.013, -0.004); // the stub aerial
  mesh(new THREE.SphereGeometry(0.0065, 8, 6), plastic, 0.022, BODY.h / 2 + 0.028, -0.004);
  // The glass, sunk a little into a dark surround.
  mesh(new THREE.BoxGeometry(SCREEN.w + 0.008, SCREEN.h + 0.008, 0.002), new THREE.MeshBasicMaterial({ color: 0x050605 }), 0, SCREEN.y, BODY.d / 2 + 0.002);
  mesh(
    new THREE.PlaneGeometry(SCREEN.w, SCREEN.h),
    new THREE.MeshBasicMaterial({ map: map.texture, color: new THREE.Color().setScalar(GLOW), fog: false }),
    0,
    SCREEN.y,
    BODY.d / 2 + 0.0032
  );
  const keys = new THREE.MeshBasicMaterial({ map: keypad(), color: 0x6a7a6c });
  mesh(new THREE.PlaneGeometry(0.058, 0.062), keys, 0, -0.042, BODY.d / 2 + 0.0025);
  // The hand: fingers round the left edge, the thumb across the keys, the palm behind.
  const palm = mesh(new THREE.BoxGeometry(0.075, 0.085, 0.03), skin, -0.006, -0.05, -BODY.d / 2 - 0.015);
  palm.rotation.z = 0.15;
  for (let i = 0; i < 3; i++) {
    const finger = mesh(new THREE.CapsuleGeometry(0.0085, 0.016, 3, 6), skin, -BODY.w / 2 + 0.002, -0.022 - i * 0.02, 0.006);
    finger.rotation.set(0, 0.5, Math.PI / 2 - 0.15);
  }
  const thumb = mesh(new THREE.CapsuleGeometry(0.009, 0.036, 3, 6), skin, 0.034, -0.07, BODY.d / 2 + 0.006);
  thumb.rotation.set(0.1, 0, 0.9);
  phone.add(hold);
  hold.rotation.set(TURN.x, TURN.y, TURN.z);
  hold.scale.setScalar(SIZE);
  holdInFront(hold); // in a locker it is held inside the doors, so in front of their slats
  phone.position.set(HELD.x, HELD.y - DROP, HELD.z);
  phone.visible = false;
  camera.add(phone);

  let up = 0,
    away = 0;
  return {
    // Someone in the desk chair on this guard's map (chair in the sim's encounters.ts). now: milliseconds.
    chair: map.chair,
    // me: player.ts's guard (ph, zoom, x, z, yaw, bob, flat). busy: the catch has the camera. now: milliseconds.
    // grip: in a headset, the left hand's pointing ray (vr.ts), which then holds the phone, or null.
    update(S: State, me: Me, dt: number, now: number, busy: boolean, grip: THREE.Object3D | null = null): void {
      up += ((me.ph ? 1 : 0) - up) * Math.min(1, dt * 9);
      away += ((me.flat || busy ? 1 : 0) - away) * Math.min(1, dt * 8);
      const shown = up * (1 - away);
      phone.visible = shown > 0.02;
      const holder = grip ?? camera;
      if (phone.parent !== holder) holder.add(phone);
      if (!phone.visible) return;
      map.draw(S, me, game.myId, me.zoom, now);
      if (grip) {
        // Stood up on the hand with its glass toward the player, tipped back to be read from above.
        phone.position.set(0, 0.07, -0.03);
        phone.rotation.set(-0.55, 0, 0);
        phone.scale.setScalar(shown);
        return;
      }
      phone.scale.setScalar(1);
      const sway = Math.sin(me.bob + 1.3) * 0.01,
        dip = Math.abs(Math.cos(me.bob + 1.3)) * 0.01,
        ease = 1 - (1 - shown) ** 2;
      phone.position.set(HELD.x + sway - (1 - ease) * 0.04, HELD.y - DROP * (1 - ease) - dip, HELD.z);
      phone.rotation.set(-0.6 * (1 - ease) + sway * 2, sway * 2, 0);
    },
  };
}
