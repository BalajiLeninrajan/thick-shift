// Wes's papers lying loose round the building (S.papers, packages/sim/src/log.ts): flat on the floor, each
// at its own slant. The keepsakes lie the same way, except one taped to a mascot, which actors/mascot.ts carries.

import { MASC } from '@thick-shift/sim/config';
import { PHOTOS } from '@thick-shift/sim/log';
import type { MascotIndex, State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { type Look, lookOf } from '../../lore';
import { SIZE, sheet } from './desk';
import { lit } from './light';
import { floorY } from './shell';

// Mascot i's polaroid, a picture baked to public/photos and named for its model, loaded once with its material. The
// board reads the image off the texture, and redraws when photosIn goes up.
const photos = new Map<MascotIndex, THREE.MeshStandardMaterial>(),
  card = new THREE.PlaneGeometry(0.17, 0.152);
export let photosIn = 0;
function photoMat(i: MascotIndex): THREE.MeshStandardMaterial {
  let mat = photos.get(i);
  if (!mat) {
    const map = new THREE.TextureLoader().load(`photos/${MASC[i].k}.webp`, () => photosIn++);
    map.colorSpace = THREE.SRGBColorSpace;
    mat = new THREE.MeshStandardMaterial({ map, roughness: 0.45 });
    lit(mat);
    photos.set(i, mat);
  }
  return mat;
}
export const photoImage = (i: MascotIndex): HTMLImageElement | undefined => photoMat(i).map?.image as HTMLImageElement | undefined;
// A polaroid as a mesh facing +z, its middle at the origin. A little bigger than a real one, so a torch finds it.
export const photo = (i: MascotIndex): THREE.Mesh => new THREE.Mesh(card, photoMat(i));

export function createPages(scene: THREE.Scene) {
  const geo = new THREE.PlaneGeometry(0.16, 0.2),
    mats = new Map<Look, THREE.MeshStandardMaterial>(); // one for each kind of paper, made when the first turns up
  const matOf = (look: Look): THREE.MeshStandardMaterial => {
    let mat = mats.get(look);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({ map: sheet(look), roughness: look === 'band' ? 0.4 : 0.9 });
      lit(mat);
      mats.set(look, mat);
    }
    return mat;
  };
  const meshes = new Map<number, THREE.Mesh>(); // by id
  const make = (id: number): THREE.Mesh => {
    const look = lookOf(id);
    if (look === 'polaroid') return photo((id - PHOTOS) as MascotIndex);
    const m = new THREE.Mesh(geo, matOf(look));
    m.scale.set(SIZE[look].x, SIZE[look].y, 1);
    return m;
  };
  return {
    meshes, // for outline.ts to edge
    update(S: State): void {
      for (const m of meshes.values()) m.visible = false;
      for (const q of S.papers ?? []) {
        if (q.on !== undefined) continue;
        let m = meshes.get(q.id);
        if (!m) {
          m = make(q.id);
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
