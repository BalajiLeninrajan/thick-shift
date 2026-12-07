// The paper on the camera desk: Wes's last page, left on the logbook the desk model already has, and tonight's fax
// from head office on the pile beside it. player.ts makes both readable, and lore.ts has what they say. The writing
// here is only marks: it is read in the panel, not off the texture.

import { PAPER_AT } from '@thick-shift/sim/map';
import * as THREE from 'three';
import type { DeskPaper } from '../../types';
import { canvas, rand } from './tex';

// A page of marks: handwriting in rows, or type under a black head office bar. Painted once each and shared.
const sheets = new Map<boolean, THREE.CanvasTexture>();
export function sheet(typed: boolean): THREE.CanvasTexture {
  const t = sheets.get(typed) ?? paint(typed);
  sheets.set(typed, t);
  return t;
}
function paint(typed: boolean): THREE.CanvasTexture {
  const c = canvas(128, 160),
    r = rand(typed ? 31 : 32);
  c.fillStyle = typed ? '#ecebe6' : '#e6dcc4';
  c.fillRect(0, 0, 128, 160);
  c.fillStyle = c.strokeStyle = '#2a2a32';
  if (typed) c.fillRect(12, 12, 104, 10);
  for (let y = typed ? 36 : 18; y < 148; y += typed ? 9 : 12) {
    const end = 116 - r() * (y > 120 ? 60 : 20);
    if (typed) for (let x = 12; x < end; x += 4 + r() * 6) c.fillRect(x, y, 2 + r() * 4, 3);
    else {
      c.lineWidth = 1.4;
      c.beginPath();
      c.moveTo(12, y);
      for (let x = 12; x < end; x += 3) c.lineTo(x, y + Math.sin(x * 0.9 + r() * 3) * 2);
      c.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// Lay both on the desk model's own paper: the page on the open logbook, the memo on the pile at the left end. Returns
// each by what it is, for outline.ts to edge.
export function buildDesk(scene: THREE.Scene): Record<DeskPaper, THREE.Object3D> {
  const lay = (id: DeskPaper, y: number, turn: number): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.2), new THREE.MeshStandardMaterial({ map: sheet(id === 'fax'), roughness: 0.9 }));
    m.rotation.set(-Math.PI / 2, 0, turn);
    m.position.set(PAPER_AT[id].x, y, PAPER_AT[id].z);
    scene.add(m);
    return m;
  };
  return { log: lay('log', 0.79, 0.25), fax: lay('fax', 0.775, -0.3) };
}
