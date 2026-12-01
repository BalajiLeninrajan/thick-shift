// The tell on the locker Big Biggs is lurking in (LURK in packages/sim/src/sim.ts): two eyes catching the light
// through the slats of its shut door, blinking now and then, and a scrap of his purple caught in the gap of the one
// that stands ajar. Nothing else gives him away. His own model is not drawn while he is in there (actors/mascot.ts).
//
// The places are the locker prop's own (tools/models/props_a/booth.py): its doors face +Z, the shut one on the
// right with its louvres 1.6 to 1.76 m up, the ajar one on the left with its free edge about 0.1 m proud of the front.

import { MASC } from '@thick-shift/sim/config';
import { HIDES } from '@thick-shift/sim/map';
import type { State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { lit } from './world/light';
import { floorY } from './world/shell';

const EYES = { y: 1.687, z: 0.262, x: [0.17, 0.27], r: 0.011 };
const BLINK = { every: [2.5, 6] as [number, number], time: 0.14 };

export function createLurk(scene: THREE.Scene) {
  const tell = new THREE.Group();
  tell.name = 'lurk tell';
  tell.visible = false;
  // Lit from inside: the dark does not hide them, as it does not hide a mascot's eyes.
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffd27a }),
    eyeGeo = new THREE.SphereGeometry(EYES.r, 8, 6),
    eyes = new THREE.Group();
  for (const x of EYES.x) {
    const e = new THREE.Mesh(eyeGeo, eyeMat);
    e.position.set(x, 0, 0);
    e.scale.set(1.3, 0.7, 0.4);
    eyes.add(e);
  }
  eyes.position.set(0, EYES.y, EYES.z);
  const scrap = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.16, 0.05), lit(new THREE.MeshStandardMaterial({ color: MASC[0].col, roughness: 1 })));
  scrap.position.set(-0.035, 0.32, 0.29);
  scrap.rotation.set(0.2, 0.4, -0.25);
  tell.add(eyes, scrap);
  scene.add(tell);
  let blinkAt = 0,
    t = 0;
  return {
    update(S: State, dt: number): void {
      const m = S.phase === 'play' ? S.m.find(o => o.st === 'lurk') : undefined,
        h = m?.hid === undefined ? undefined : HIDES[m.hid];
      tell.visible = !!h;
      if (!h) return;
      tell.position.set(h.x, floorY(h.x, h.z), h.z);
      tell.rotation.y = h.face;
      t += dt;
      if (t > blinkAt + BLINK.time) blinkAt = t + BLINK.every[0] + Math.random() * (BLINK.every[1] - BLINK.every[0]);
      eyes.scale.y = t > blinkAt ? 0.1 : 1;
    },
  };
}
