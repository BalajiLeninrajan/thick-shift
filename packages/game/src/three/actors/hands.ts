// The local guard's own torch, held in view: the `flashlight` node of
// props_a.glb, parented to the camera, in the fist grip.ts makes. It sways with the walk, comes up when
// it is switched on, and its lens lights with the beam. If the model is
// missing there are simply no hands.
import type { Camera, Object3D } from 'three';
import { Group, MeshStandardMaterial } from 'three';
import type { Me } from '../../types';
import { loadPart } from '../assets';
import { holdInFront } from '../slats';
import { lit } from '../world/light';
import { createGrip } from './grip';
import { eachMesh } from './rig';

const HELD = { x: 0.2, y: -0.185, z: -0.5 },
  GRIP_AT = 0.035, // how far behind the torch's middle the fist closes
  LOWERED = 0.1, // metres from the eye; how far it sinks when off
  TILT = { x: 0.07, y: 0.12 }; // radians: up and in, toward what the beam lands on

export function createHands(camera: Camera) {
  let torch: Group | null = null,
    lens: MeshStandardMaterial | null = null,
    up = 0,
    away = 0,
    drop = 0;
  loadPart('props_a', 'flashlight').then(o => {
    if (!o) return;
    // Props face +z and the camera looks down -z, so the model is turned about to point its lens away from the eye.
    o.rotation.y = Math.PI;
    o.position.set(0, 0, 0);
    torch = new Group();
    const grip = createGrip();
    grip.position.z = GRIP_AT;
    torch.add(o, grip);
    torch.position.set(HELD.x, HELD.y - LOWERED, HELD.z);
    // It sits a hand's width in front of the beam's own origin; a shadow from it would black out the beam.
    // In a locker it is held inside the doors, so it goes in front of their slats. That gives each mesh its own
    // material, so the lens can light without lighting every other torch's.
    holdInFront(torch);
    eachMesh(torch, m => {
      m.castShadow = false;
      // The beam's light sits behind the hand, and would light the back of it as if the torch shone at itself.
      if (m.material instanceof MeshStandardMaterial) {
        m.material.userData.held = true;
        lit(m.material);
      }
      if (m.material instanceof MeshStandardMaterial && m.material.name === 'lamp_glow') lens = m.material;
    });
    camera.add(torch);
  });
  return {
    // me: player.ts's guard (on, ph, bob, moving, flat). busy: the catch has the camera. hand: in a headset, the
    // right hand's pointing ray (vr.ts), which then holds the torch, or null.
    update(me: Me, dt: number, busy: boolean, hand: Object3D | null = null): void {
      if (!torch) return;
      const holder = hand ?? camera;
      if (torch.parent !== holder) holder.add(torch);
      if (hand) {
        // Lying along the ray, its lens a little ahead of the grip, where the beam leaves (player.ts).
        up += ((me.on ? 1 : 0) - up) * Math.min(1, dt * 10);
        torch.visible = !me.flat && !busy;
        torch.position.set(0, -0.01, 0.04);
        torch.rotation.set(0, 0, 0);
        if (lens) lens.emissiveIntensity = up * 3;
        return;
      }
      up += ((me.on ? 1 : 0) - up) * Math.min(1, dt * 10);
      drop += ((me.ph ? 1 : 0) - drop) * Math.min(1, dt * 8); // the phone is up: the torch hangs, pointing at the floor
      away += ((me.flat || busy ? 1 : 0) - away) * Math.min(1, dt * 8);
      torch.visible = away < 0.98;
      const sway = Math.sin(me.bob) * 0.012,
        dip = Math.abs(Math.cos(me.bob)) * 0.012;
      torch.position.set(HELD.x + sway, HELD.y - LOWERED * (1 - up) - 0.06 * drop - dip - away * 0.5, HELD.z);
      torch.rotation.set(TILT.x - 0.35 * (1 - up) - 0.55 * drop + sway * 2, TILT.y - sway * 3, 0);
      if (lens) lens.emissiveIntensity = up * 3;
    },
  };
}
