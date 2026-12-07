// The pages of Wes's log lying loose round the building (S.papers, packages/sim/src/log.ts): flat on the floor, each
// at its own slant.

import type { State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { sheet } from './desk';
import { lit } from './light';
import { floorY } from './shell';

export function createPages(scene: THREE.Scene) {
  const geo = new THREE.PlaneGeometry(0.16, 0.2),
    mat = new THREE.MeshStandardMaterial({ map: sheet(false), roughness: 0.9 });
  lit(mat);
  const meshes = new Map<number, THREE.Mesh>(); // by shift
  return {
    meshes, // for outline.ts to edge
    update(S: State): void {
      for (const m of meshes.values()) m.visible = false;
      for (const q of S.papers ?? []) {
        let m = meshes.get(q.id);
        if (!m) {
          m = new THREE.Mesh(geo, mat);
          m.rotation.set(-Math.PI / 2, 0, q.id * 2.4);
          m.receiveShadow = true;
          meshes.set(q.id, m);
          scene.add(m);
        }
        m.position.set(q.x, floorY(q.x, q.z) + 0.004, q.z);
        m.visible = true;
      }
    },
  };
}
