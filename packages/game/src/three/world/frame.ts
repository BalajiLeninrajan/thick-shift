// Employee of the month (the sim's month.ts): a cheap black plastic frame on one nail on the booth's front wall, above
// the monitors and to the right of the wall map, so a guard at the desk has it in front of them. Inside, a certificate
// with a passport photo of a guard in uniform, drawn as wide as that guard now is (thick.ts), and their name on a
// gold sticker. It is up only on the nights framed() says, and swings over to hang crooked once its guard is flattened.

import { BOOTH, framed, girth, type State } from '@thick-shift/sim';
import * as THREE from 'three';
import { canvas, rand } from './tex';

const W = 256,
  H = 320; // the canvas, in pixels
const SIZE = { w: 0.3, h: 0.375 }; // the frame, in metres
const NAIL = { x: 20.9, y: 2.15, z: 36.52 }; // on the booth's front wall, facing into the booth
const CROOKED = 0.22; // radians it hangs over by once knocked

// The certificate: frame, paper, heading, photo, name sticker and the glare on the glass.
function paint(c: CanvasRenderingContext2D, name: string, wide: number): void {
  const r = rand(77);
  c.fillStyle = '#121216';
  c.fillRect(0, 0, W, H);
  c.fillStyle = '#2a2a31'; // the moulding's one highlight, top and left
  c.fillRect(3, 3, W - 6, 3);
  c.fillRect(3, 3, 3, H - 6);
  const m = 14; // the moulding's width
  c.fillStyle = '#f1ecdc';
  c.fillRect(m, m, W - 2 * m, H - 2 * m);
  // A printed border and a heading in a cheap serif, the kind a template came with.
  c.strokeStyle = '#2b4a8a';
  c.lineWidth = 2;
  c.strokeRect(m + 7, m + 7, W - 2 * m - 14, H - 2 * m - 14);
  c.fillStyle = '#2b4a8a';
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.font = 'bold 26px Georgia, "Times New Roman", serif';
  c.fillText('EMPLOYEE', W / 2, 58);
  c.font = 'bold 17px Georgia, "Times New Roman", serif';
  c.fillText('OF THE MONTH', W / 2, 80);
  // The photo: a mottled blue backdrop, a guard's shoulders, head and cap, widened as they are.
  const px = 68,
    py = 92,
    pw = 120,
    ph = 140,
    cx = px + pw / 2;
  const sky = c.createLinearGradient(0, py, 0, py + ph);
  sky.addColorStop(0, '#7f9cc4');
  sky.addColorStop(1, '#3f5679');
  c.fillStyle = sky;
  c.fillRect(px, py, pw, ph);
  for (let i = 0; i < 120; i++) {
    c.fillStyle = r() < 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)';
    c.fillRect(px + r() * pw, py + r() * ph, 6, 6);
  }
  c.save();
  c.beginPath();
  c.rect(px, py, pw, ph);
  c.clip();
  c.fillStyle = '#2d3a5c';
  c.beginPath();
  c.ellipse(cx, py + ph + 8, 50 * wide, 44, 0, Math.PI, 0);
  c.fill();
  c.fillStyle = '#c99a7c';
  c.fillRect(cx - 9 * wide, py + ph - 56, 18 * wide, 16);
  c.beginPath();
  c.ellipse(cx, py + 70, 24 * wide, 30, 0, 0, Math.PI * 2);
  c.fill();
  c.fillStyle = '#20283f'; // the cap and its peak
  c.beginPath();
  c.ellipse(cx, py + 48, 26 * wide, 14, 0, Math.PI, 0);
  c.fill();
  c.fillRect(cx - 28 * wide, py + 46, 56 * wide, 6);
  c.fillStyle = '#e8c832'; // the badge on the cap
  c.fillRect(cx - 4, py + 38, 8, 7);
  c.fillStyle = '#1c1c1c';
  c.fillRect(cx - 11 * wide, py + 66, 5, 4);
  c.fillRect(cx + 11 * wide - 5, py + 66, 5, 4);
  c.strokeStyle = '#6b3a2e';
  c.lineWidth = 2;
  c.beginPath();
  c.arc(cx, py + 80, 8, 0.15 * Math.PI, 0.85 * Math.PI);
  c.stroke();
  c.restore();
  c.strokeStyle = '#ffffff';
  c.lineWidth = 4;
  c.strokeRect(px, py, pw, ph);
  // The name on a gold sticker, the letters shrunk to fit a long one.
  const sy = 246,
    sh = 30;
  c.fillStyle = '#c9a43a';
  c.fillRect(42, sy, W - 84, sh);
  c.fillStyle = '#e6c860';
  c.fillRect(42, sy, W - 84, 4);
  c.fillStyle = '#1d1a12';
  c.textBaseline = 'middle';
  let size = 22;
  c.font = `bold ${size}px Arial, sans-serif`;
  while (size > 10 && c.measureText(name).width > W - 100) {
    size--;
    c.font = `bold ${size}px Arial, sans-serif`;
  }
  c.fillText(name, W / 2, sy + sh / 2 + 1);
  c.font = '10px Arial, sans-serif';
  c.fillStyle = '#5a5a62';
  c.fillText('Mascot Depot Ltd', W / 2, 290);
  // The glass: a pale stripe across it from the booth's lamps.
  const glare = c.createLinearGradient(0, 0, W, H);
  glare.addColorStop(0.25, 'rgba(255,255,255,0)');
  glare.addColorStop(0.32, 'rgba(255,255,255,0.22)');
  glare.addColorStop(0.4, 'rgba(255,255,255,0)');
  c.fillStyle = glare;
  c.fillRect(m, m, W - 2 * m, H - 2 * m);
}

export function createFrame(scene: THREE.Scene): { update(S: State, dt: number, inView: Set<number>): void } {
  const c = canvas(W, H),
    tex = new THREE.CanvasTexture(c.canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const nail = new THREE.Group(),
    hang = new THREE.Group(),
    face = new THREE.Mesh(new THREE.PlaneGeometry(SIZE.w, SIZE.h), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35 })),
    back = new THREE.Mesh(new THREE.BoxGeometry(SIZE.w, SIZE.h, 0.015), new THREE.MeshStandardMaterial({ color: 0x121216, roughness: 0.6 })),
    head = new THREE.Mesh(new THREE.SphereGeometry(0.006, 6, 4), new THREE.MeshStandardMaterial({ color: 0x8a8a8a, metalness: 0.6, roughness: 0.4 }));
  nail.name = 'employee of the month';
  nail.position.set(NAIL.x, NAIL.y, NAIL.z);
  back.position.set(0, -SIZE.h / 2 - 0.02, 0.008);
  face.position.set(0, -SIZE.h / 2 - 0.02, 0.0165);
  head.position.z = 0.02;
  hang.add(back, face);
  nail.add(hang, head);
  nail.visible = false;
  scene.add(nail);
  let drawn = '',
    tilt = 0,
    swing = 0,
    was = 0; // S.t last frame, to see a night start

  return {
    // inView: the rooms that might be seen from the camera (sight.ts).
    update(S, dt, inView) {
      const m = framed(S),
        t = S.t;
      nail.visible = !!m && inView.has(BOOTH);
      if (!m || t < was) {
        tilt = swing = 0; // a new night hangs it straight from the start
      }
      was = t;
      if (!m) return;
      const wide = girth(S, m.id),
        key = `${m.name}|${wide}`;
      if (key !== drawn) {
        drawn = key;
        paint(c, m.name, wide);
        tex.needsUpdate = true;
      }
      // Knocked over, it swings past and settles on the nail.
      const step = THREE.MathUtils.clamp(dt, 0, 0.05); // a frame's dt can come out below zero, which would wind it up
      swing += ((m.crooked ? CROOKED : 0) - tilt) * 60 * step - swing * 2.2 * step;
      tilt += swing * step;
      hang.rotation.z = -tilt;
    },
  };
}
