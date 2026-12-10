// The paper on the camera desk: Wes's last page, left on the logbook the desk model already has, and tonight's fax
// from head office on the pile beside it. player.ts makes both readable, and lore.ts has what they say. sheet() paints
// the rest of Wes's papers too, for pages.ts and the corkboard. The writing here is only marks: it is read in the panel
// (paper.ts), not off the texture.

import { PAPER_AT } from '@thick-shift/sim/map';
import * as THREE from 'three';
import type { Look } from '../../lore';
import type { DeskPaper } from '../../types';
import { canvas, rand } from './tex';

// Each kind of paper as marks on its own stock: handwriting in rows, type, a printed head, the card's balloons. pages.ts
// sizes each to SIZE. Painted once each and shared.
export type Sheet = Look | 'fax';
// Each sheet's canvas in pixels and its size on the floor as a multiple of a page's (0.16 by 0.2 m). The two keep the
// same shape, so nothing is stretched.
export const SIZE: Record<Sheet, { w: number; h: number; x: number; y: number }> = {
  log: { w: 128, h: 160, x: 1, y: 1 },
  notebook: { w: 128, h: 160, x: 1, y: 1 },
  letter: { w: 128, h: 160, x: 1, y: 1 },
  form: { w: 128, h: 160, x: 1, y: 1 },
  doctor: { w: 128, h: 120, x: 0.9, y: 0.675 },
  fax: { w: 128, h: 160, x: 1, y: 1 },
  card: { w: 128, h: 160, x: 0.8, y: 0.8 },
  note: { w: 128, h: 112, x: 0.75, y: 0.525 },
  cutting: { w: 128, h: 144, x: 0.9, y: 0.81 },
  notice: { w: 128, h: 120, x: 0.8, y: 0.6 },
  band: { w: 224, h: 32, x: 1.4, y: 0.16 },
};
const sheets = new Map<Sheet, THREE.CanvasTexture>();
export function sheet(look: Sheet): THREE.CanvasTexture {
  let t = sheets.get(look);
  if (!t) {
    const { w, h } = SIZE[look],
      c = canvas(w, h);
    PAINT[look](c, w, h, rand(w * 7 + h + look.length * 131));
    t = new THREE.CanvasTexture(c.canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    sheets.set(look, t);
  }
  return t;
}

type Paint = (c: CanvasRenderingContext2D, w: number, h: number, r: () => number) => void;
// Rows of handwriting from top to bottom, ragged at the right and shorter near the end.
function hand(c: CanvasRenderingContext2D, r: () => number, ink: string, x0: number, top: number, right: number, bottom: number, gap = 12): void {
  c.strokeStyle = ink;
  c.lineWidth = 1.4;
  for (let y = top; y < bottom; y += gap) {
    const end = right - r() * (y > bottom - 30 ? (right - x0) / 2 : 20);
    c.beginPath();
    c.moveTo(x0, y);
    for (let x = x0; x < end; x += 3) c.lineTo(x, y + Math.sin(x * 0.9 + r() * 3) * 2);
    c.stroke();
  }
}
// Rows of type: little dashes for words.
function type(c: CanvasRenderingContext2D, r: () => number, ink: string, x0: number, top: number, right: number, bottom: number, gap = 9): void {
  c.fillStyle = ink;
  for (let y = top; y < bottom; y += gap) {
    const end = right - r() * (y > bottom - 20 ? (right - x0) / 2 : 14);
    for (let x = x0; x < end; x += 4 + r() * 6) c.fillRect(x, y, 2 + r() * 4, 3);
  }
}
const ground = (c: CanvasRenderingContext2D, w: number, h: number, col: string): void => {
  c.fillStyle = col;
  c.fillRect(0, 0, w, h);
};
const rules = (c: CanvasRenderingContext2D, w: number, h: number, col: string, top: number, gap: number): void => {
  c.fillStyle = col;
  for (let y = top; y < h; y += gap) c.fillRect(0, y, w, 1);
};
const PAINT: Record<Sheet, Paint> = {
  log(c, w, h, r) {
    ground(c, w, h, '#e6dcc4');
    rules(c, w, h, '#a9b8c8', 20, 12);
    c.fillStyle = '#c95550';
    c.fillRect(18, 0, 1, h);
    hand(c, r, '#26304e', 24, 18, w - 10, h - 12);
  },
  notebook(c, w, h, r) {
    ground(c, w, h, '#f4f2ea');
    rules(c, w, h, '#b9cde4', 24, 12);
    c.fillStyle = '#1e1e24';
    for (let x = 8; x < w; x += 12) c.fillRect(x, 4, 5, 5);
    hand(c, r, '#23304d', 10, 22, w - 10, h - 10);
  },
  letter(c, w, h, r) {
    ground(c, w, h, '#f2f2ee');
    c.fillStyle = '#b8202e';
    c.beginPath();
    c.arc(20, 18, 8, 0, Math.PI * 2);
    c.fill();
    c.fillRect(34, 14, 60, 6);
    c.fillRect(12, 32, w - 24, 2);
    type(c, r, '#2a2a32', 12, 44, w - 12, h - 18);
  },
  form(c, w, h, r) {
    ground(c, w, h, '#f4f4f1');
    c.fillStyle = '#2a2a32';
    c.fillRect(12, 12, 70, 7);
    c.fillRect(12, 24, w - 24, 2);
    c.strokeStyle = '#2a2a32';
    c.lineWidth = 1;
    c.strokeRect(12.5, 32.5, w - 25, 90);
    type(c, r, '#2a2a32', 18, 40, w - 18, 116);
    c.fillRect(12, 142, 60, 1);
    c.fillRect(82, 142, 34, 1);
  },
  doctor(c, w, h, r) {
    ground(c, w, h, '#eef3ea');
    c.fillStyle = '#2f7a5a';
    c.fillRect(12, 10, 72, 6);
    c.fillRect(12, 22, w - 24, 2);
    hand(c, r, '#1f3fa0', 14, 38, w - 12, h - 26, 13);
    c.fillStyle = '#5b6b62';
    c.fillRect(56, h - 12, 60, 1);
  },
  fax(c, w, h, r) {
    ground(c, w, h, '#e4e4de');
    c.fillStyle = '#55555a';
    for (let x = 6; x < w - 6; x += 5 + r() * 4) c.fillRect(x, 5, 3, 2);
    c.fillStyle = '#2a2a32';
    c.fillRect(12, 16, 50, 8);
    type(c, r, '#3a3a40', 12, 36, w - 12, h - 12);
  },
  card(c, w, h, r) {
    const g = c.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#f7c6d4');
    g.addColorStop(1, '#ee9fb9');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    c.fillStyle = 'rgba(255,255,255,0.5)';
    for (let i = 0; i < 40; i++) c.fillRect(r() * w, r() * h, 2, 2);
    c.strokeStyle = '#5a4a5e';
    c.lineWidth = 1;
    const balloons: [number, number, string][] = [
      [36, 46, '#f28fad'],
      [66, 36, '#f6c453'],
      [94, 50, '#7fc3e8'],
    ];
    for (const [x, y, col] of balloons) {
      c.beginPath();
      c.moveTo(x, y + 18);
      c.quadraticCurveTo(x + 6, y + 40, 64, 96);
      c.stroke();
      c.fillStyle = col;
      c.beginPath();
      c.ellipse(x, y, 14, 18, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = '#ffffff';
    c.fillRect(22, 112, 84, 9);
    c.fillRect(34, 128, 60, 9);
  },
  note(c, w, h, r) {
    ground(c, w, h, '#f6eec8');
    rules(c, w, h, '#ddd09a', 16, 12);
    hand(c, r, '#262626', 10, 22, w - 10, h - 14);
  },
  cutting(c, w, h, r) {
    ground(c, w, h, '#ddd6c2');
    c.fillStyle = '#1f1d1a';
    c.fillRect(8, 6, w - 16, 1);
    c.fillRect(10, 14, w - 30, 9);
    c.fillRect(10, 27, w - 50, 9);
    const mid = w / 2;
    type(c, r, '#3a3833', 10, 46, mid - 4, h - 8, 6);
    type(c, r, '#3a3833', mid + 4, 46, w - 10, h - 8, 6);
  },
  notice(c, w, h, r) {
    ground(c, w, h, '#e2dccb');
    c.fillStyle = '#1f1d1a';
    c.fillRect(8, 8, w - 16, 2);
    c.fillRect(40, 14, w - 80, 6);
    c.fillRect(8, 24, w - 16, 2);
    c.fillRect(10, 34, 60, 5);
    type(c, r, '#3a3833', 10, 44, w - 10, h - 8, 6);
  },
  band(c, w, h, r) {
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, '#ffffff');
    g.addColorStop(1, '#cfdbe2');
    c.fillStyle = g;
    c.beginPath();
    c.roundRect(0, 2, w, h - 4, (h - 4) / 2);
    c.fill();
    c.fillStyle = '#b9c8d0';
    c.beginPath();
    c.arc(14, h / 2, 6, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = '#ffffff';
    c.fillRect(28, 6, 120, h - 12);
    type(c, r, '#1c1c1c', 32, 9, 110, 20, 6);
    for (let x = 116; x < 144; x += 2 + Math.floor(r() * 3)) c.fillRect(x, 9, 1 + Math.floor(r() * 2), 13);
    c.fillStyle = '#9fb0ba';
    for (let x = 160; x < w - 12; x += 12) c.fillRect(x, h / 2 - 2, 4, 4);
  },
};

// Lay both on the desk model's own paper: the page on the open logbook, the memo on the pile at the left end. Returns
// each by what it is, for outline.ts to edge.
export function buildDesk(scene: THREE.Scene): Record<DeskPaper, THREE.Object3D> {
  const lay = (id: DeskPaper, y: number, turn: number): THREE.Mesh => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.16, 0.2), new THREE.MeshStandardMaterial({ map: sheet(id), roughness: 0.9 }));
    m.rotation.set(-Math.PI / 2, 0, turn);
    m.position.set(PAPER_AT[id].x, y, PAPER_AT[id].z);
    scene.add(m);
    return m;
  };
  return { log: lay('log', 0.79, 0.25), fax: lay('fax', 0.775, -0.3) };
}
