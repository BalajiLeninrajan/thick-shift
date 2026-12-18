// The things a guard uses: breaker boxes, door buttons, the generator,
// the charger, spare batteries, the booth's three doors and its wall map.
// Each starts as a plain stand-in and is swapped for its model from the prop
// kit when that arrives; if it never does, the stand-ins are the game.

import { boilAt, crankFree, lightsF, OVERHEAT, shortAhead } from '@thick-shift/sim';
import { defined, isNight, isPlaced } from '@thick-shift/sim/check';
import { DOORS, GREG } from '@thick-shift/sim/config';
import { GEN_BACK } from '@thick-shift/sim/dressing';
import { NOTICE, PHOTOS } from '@thick-shift/sim/log';
import {
  BATTERY_SPOTS,
  BOARD,
  BOOTH,
  BOXES,
  CHARGER,
  DOOR_H,
  DOORWAYS,
  DUCTS,
  doorwayOf,
  GENERATOR,
  PANELS,
  ROOMS3,
  roomAt,
  WALL_MAP,
} from '@thick-shift/sim/map';
import type { DoorKey, Mascot, MascotIndex, NightState, Point, State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { lookOf, THREADS } from '../../lore';
import type { Grips, WorldParts } from '../../types';
import { restHidden } from '../rest';
import { buildDesk, SIZE, sheet } from './desk';
import { createPages, photoImage, photosIn } from './pages';
import { prop } from './props';
import { floorY } from './shell';
import { roomData } from './sight';
import { canvas, rand } from './tex';

const AMBER = 0xffb040,
  SPARK = 0xff7a20,
  DONE = 0x2c7a2c,
  OFF = 0x1a0d00,
  SHUT = 0xd20f39,
  OPEN = 0x40a02b,
  DEAD = 0x222222;
const FAULT_LIGHTS = 3; // real lights for open faults: the nearest three to the guard get one each, flickering like a short

function box(w: number, h: number, d: number, color: THREE.ColorRepresentation): THREE.Mesh<THREE.BoxGeometry, THREE.MeshStandardMaterial> {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
  m.castShadow = m.receiveShadow = true;
  return m;
}
const lampMat = (): THREE.MeshBasicMaterial => new THREE.MeshBasicMaterial({ color: OFF });
const placed: { g: THREE.Group; room: number }[] = []; // every wall-mounted usable's group, and the room it is in
// A door button: its group, its lamp, and the model's button with where it rests, once the model is in.
interface Panel {
  g: THREE.Group;
  lamp: THREE.MeshBasicMaterial;
  button: THREE.Object3D | null;
  rest: number;
}
// A booth door's shutter: its group, the height it drops from, and how far down it is, 0 to 1.
interface Shutter {
  g: THREE.Group;
  h: number;
  at: number;
}

// A group standing at one of map.ts's wall things, turned to face out of the wall.
// room: which room it is in, so it can be skipped when that room is out of sight.
function mount(scene: THREE.Scene, name: string, at: Point & { face: number; room?: number }, y: number): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(at.x, y, at.z);
  g.rotation.y = at.face;
  restHidden(g);
  scene.add(g);
  placed.push({ g, room: at.room ?? roomAt(at.x + Math.sin(at.face) * 0.3, at.z + Math.cos(at.face) * 0.3) });
  return g;
}
// Swap a stand-in for a kit model. Meshes in `status_glow` get the given unlit material.
// big: it is large enough to cast a shadow. Returns the model, or null.
async function upgrade(group: THREE.Object3D, name: string, lamp?: THREE.Material | null, big?: boolean): Promise<THREE.Object3D | null> {
  const model = await prop(name);
  if (!model) return null;
  group.clear();
  group.add(model);
  if (!big)
    model.traverse(o => {
      o.castShadow = false;
    }); // a small thing's shadow is not worth a second draw
  if (lamp)
    model.traverse(o => {
      if (o instanceof THREE.Mesh && !Array.isArray(o.material) && o.material.name === 'status_glow') {
        o.material = lamp;
        o.castShadow = false;
      }
    });
  return model;
}

// The corkboard on the booth's back wall, where the crew puts the log back together: a pin for every page out in the
// building or in someone's hands, a page on each one that has been pinned, in shift order along the top row and then
// the bottom, and red string between pinned pages on one thread. Nothing on it says what any of it means.
function corkboard(scene: THREE.Scene): { face: THREE.Mesh; update(S: NightState): void } {
  const W = 1024,
    H = 768,
    c = canvas(W, H),
    cork = canvas(W, H),
    r = rand(41),
    tex = new THREE.CanvasTexture(c.canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  grimyCork(cork, W, H, r);
  const face = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 1.05), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.95 }));
  face.position.z = 0.02;
  mount(scene, 'board', BOARD, 1.45).add(face);
  // Where a pin goes in: the i-th page out along the top four and then the bottom four, and the keepsakes in their own
  // places across the middle, the death notice in the centre.
  const pin = (id: number, i: number): Point =>
    id < NOTICE ? { x: 150 + (i % 4) * 241, z: i < 4 ? 70 : 540 } : { x: id === NOTICE ? 512 : ([110, 300, 724, 914][id - PHOTOS] ?? 512), z: 300 };
  // What hangs from each pin, and how big: each paper as its own kind at its size on the floor, scaled to a page's 128
  // by 160, or a polaroid once its picture has loaded.
  const look = (id: number): [CanvasImageSource | undefined, number, number] => {
    const k = lookOf(id);
    if (k === 'polaroid') return [photoImage((id - PHOTOS) as MascotIndex), 150, 134];
    return [sheet(k).image as CanvasImageSource, 128 * SIZE[k].x, 160 * SIZE[k].y];
  };
  let drawn = '';
  return {
    face,
    update(S) {
      // The pages out change only when a night starts, and the pinned ones only grow, so these say when to redraw, with
      // how many pictures have loaded.
      const key = `${S.night}|${S.pinned.length}|${photosIn}`;
      if (key === drawn) return;
      drawn = key;
      const out = [...S.pinned, ...S.papers.map(q => q.id), ...S.players.flatMap(p => (p.paper === undefined ? [] : [p.paper]))].sort((a, b) => a - b);
      c.drawImage(cork.canvas, 0, 0);
      const pages = out.filter(id => id < NOTICE),
        at = new Map(out.map(id => [id, pin(id, pages.indexOf(id))])),
        up = new Map([...at].filter(([id]) => S.pinned.includes(id)));
      for (const [id, { x, z }] of up) {
        const [img, w, h] = look(id);
        if (!img) continue;
        c.save();
        c.translate(x, z + h / 2);
        c.rotate((((id * 37) % 11) - 5) * 0.012);
        c.drawImage(img, -w / 2, -h / 2, w, h);
        c.restore();
      }
      c.strokeStyle = '#d02a1c';
      c.lineWidth = 4;
      for (const thread of THREADS) {
        const on = thread.flatMap(id => up.get(id) ?? []);
        for (let k = 1; k < on.length; k++) {
          const a = defined(on[k - 1], 'a pinned page'),
            b = defined(on[k], 'a pinned page');
          c.beginPath();
          c.moveTo(a.x, a.z);
          c.quadraticCurveTo((a.x + b.x) / 2, Math.max(a.z, b.z) + 70, b.x, b.z);
          c.stroke();
        }
      }
      c.fillStyle = '#b3261e';
      for (const { x, z } of at.values()) {
        c.beginPath();
        c.arc(x, z, 9, 0, Math.PI * 2);
        c.fill();
      }
      // Years of the booth's air on everything pinned: yellowed, and darker toward the frame.
      c.save();
      c.globalCompositeOperation = 'multiply';
      c.fillStyle = '#d9c9a4';
      c.fillRect(0, 0, W, H);
      c.fillStyle = edges(c, W, H, 'rgb(40 26 14 / 0.6)');
      c.fillRect(0, 0, W, H);
      c.restore();
      tex.needsUpdate = true;
    },
  };
}

// A gradient clear in the middle and `dark` at the corners.
function edges(c: CanvasRenderingContext2D, W: number, H: number, dark: string): CanvasGradient {
  const g = c.createRadialGradient(W / 2, H / 2, H * 0.3, W / 2, H / 2, Math.hypot(W, H) / 2);
  g.addColorStop(0, 'rgb(0 0 0 / 0)');
  g.addColorStop(1, dark);
  return g;
}

// The cork itself, years past new: dark and dried out, water-stained, pocked with the holes of pins long gone, with
// scraps of old notices still under their tape and the frame scuffed to the bare wood.
function grimyCork(c: CanvasRenderingContext2D, W: number, H: number, r: () => number): void {
  c.fillStyle = '#5e3e24';
  c.fillRect(0, 0, W, H);
  for (let i = 0; i < 9000; i++) {
    c.fillStyle = ['#432a16', '#7a5434', '#352111'][Math.floor(r() * 3)] ?? '#432a16';
    c.fillRect(r() * W, r() * H, 1 + r() * 3, 1 + r() * 3);
  }
  // Damp: dark blooms, each with a ragged tide mark where the water dried.
  const blot = (x: number, y: number, rad: number, colour: string): void => {
    const g = c.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, colour);
    g.addColorStop(1, 'rgb(28 16 8 / 0)');
    c.fillStyle = g;
    c.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  };
  for (let i = 0; i < 6; i++) {
    const x = r() * W,
      y = r() * H,
      rad = 50 + r() * 110,
      squash = 0.6 + r() * 0.35,
      turn = r() * Math.PI;
    blot(x, y, rad, 'rgb(28 16 8 / 0.4)');
    blot(x + (r() - 0.5) * rad * 0.6, y + (r() - 0.5) * rad * 0.6, rad * 0.6, 'rgb(28 16 8 / 0.3)');
    for (let k = 0; k < 90; k++) {
      const a = (k / 90) * Math.PI * 2,
        wob = rad * (0.82 + Math.sin(a * 3 + turn) * 0.06 + r() * 0.08),
        px = Math.cos(a) * wob,
        py = Math.sin(a) * wob * squash;
      blot(x + px * Math.cos(turn) - py * Math.sin(turn), y + px * Math.sin(turn) + py * Math.cos(turn), 5 + r() * 5, 'rgb(26 14 6 / 0.22)');
    }
  }
  // Holes from old pins, and the odd rusted staple.
  for (let i = 0; i < 260; i++) {
    c.fillStyle = 'rgb(18 10 4 / 0.85)';
    c.beginPath();
    c.arc(r() * W, r() * H, 1.2 + r() * 1.6, 0, Math.PI * 2);
    c.fill();
  }
  c.strokeStyle = 'rgb(110 70 40 / 0.9)';
  c.lineWidth = 2;
  for (let i = 0; i < 14; i++) {
    const x = 40 + r() * (W - 80),
      y = 40 + r() * (H - 80),
      a = r() * Math.PI;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + Math.cos(a) * 12, y + Math.sin(a) * 12);
    c.stroke();
  }
  // Corners of old notices left round their pins when the rest was torn away: two straight edges, two torn.
  for (let i = 0; i < 6; i++) {
    const w = 30 + r() * 40,
      h = 22 + r() * 30;
    c.save();
    c.translate(40 + r() * (W - 80), 40 + r() * (H - 80));
    c.rotate((r() - 0.5) * 0.8);
    c.fillStyle = ['#9d9073', '#8f8a78', '#a89a6c'][i % 3] ?? '#9d9073';
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(w, 0);
    for (let k = 1; k <= 5; k++) c.lineTo(w * (1 - k * 0.12) + (r() - 0.5) * 6, (h * k) / 5);
    for (let k = 1; k <= 5; k++) c.lineTo(w * 0.4 * (1 - k / 5) + (r() - 0.5) * 6, h + (r() - 0.5) * 6 - (k * h) / 12);
    c.closePath();
    c.fill();
    c.fillStyle = 'rgb(18 10 4 / 0.9)';
    c.beginPath();
    c.arc(w * 0.3, h * 0.3, 2, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }
  c.fillStyle = 'rgb(200 170 100 / 0.35)';
  for (let i = 0; i < 4; i++) {
    c.save();
    c.translate(40 + r() * (W - 80), 40 + r() * (H - 80));
    c.rotate((r() - 0.5) * 1.4);
    c.fillRect(-22, -7, 44, 14);
    c.restore();
  }
  // The frame: dark, scuffed through to paler wood, chipped at the corners.
  c.strokeStyle = '#2b1c11';
  c.lineWidth = 28;
  c.strokeRect(14, 14, W - 28, H - 28);
  c.strokeStyle = 'rgb(120 88 58 / 0.5)';
  c.lineWidth = 1.5;
  for (let i = 0; i < 90; i++) {
    const side = Math.floor(r() * 4),
      along = r(),
      across = 2 + r() * 24,
      len = 6 + r() * 30,
      x = side < 2 ? along * W : side === 2 ? across : W - across,
      y = side < 2 ? (side === 0 ? across : H - across) : along * H,
      flat = side < 2;
    c.beginPath();
    c.moveTo(x, y);
    c.lineTo(x + (flat ? len : (r() - 0.5) * 4), y + (flat ? (r() - 0.5) * 4 : len));
    c.stroke();
  }
  c.fillStyle = edges(c, W, H, 'rgb(10 6 2 / 0.55)');
  c.fillRect(0, 0, W, H);
}

// The floor plan on the booth wall: a dot for every guard, a red lamp for
// every open fault, and the ducts in red while their motion sensor has
// something. No mascots: those are on the cameras at the desk below it
// (cams.ts). It needs the power.
function wallMap(scene: THREE.Scene): (S: NightState, t: number) => void {
  const W = 820,
    H = 380,
    k = 8.2,
    ox = 14,
    oy = 9,
    c = canvas(W, H),
    tex = new THREE.CanvasTexture(c.canvas);
  // The model's UVs are glTF's, which run the other way up from a plane's: it gets an unflipped copy of the same canvas.
  const glbTex = new THREE.CanvasTexture(c.canvas);
  glbTex.flipY = false;
  tex.colorSpace = glbTex.colorSpace = THREE.SRGBColorSpace;
  const face = new THREE.MeshBasicMaterial({ map: tex }),
    glbFace = new THREE.MeshBasicMaterial({ map: glbTex }),
    g = mount(scene, 'wall map', WALL_MAP, 1.6);
  const plain = new THREE.Mesh(new THREE.PlaneGeometry(1.64, 0.76), face);
  plain.position.z = 0.03;
  g.add(plain);
  upgrade(g, 'wall_map').then(model =>
    model?.traverse(o => {
      if (o instanceof THREE.Mesh && !Array.isArray(o.material) && o.material.name === 'map') o.material = glbFace;
    })
  );
  let next = 0;
  return (S, t) => {
    if (t < next) return;
    next = t + 0.5;
    c.fillStyle = '#070b08';
    c.fillRect(0, 0, W, H);
    if (lightsF(S)) {
      c.save();
      c.translate(ox, oy);
      c.strokeStyle = '#3d7a4c';
      c.lineWidth = 2;
      const motion = S.m.some(m => roomAt(m.x, m.z) === DUCTS);
      for (const [r, room] of ROOMS3.entries())
        for (const [x0, z0, x1, z1] of room.rects) {
          c.fillStyle = r === DUCTS && motion && t % 1 < 0.5 ? '#7a1c22' : '#12261a';
          c.fillRect(x0 * k, z0 * k, (x1 - x0) * k, (z1 - z0) * k);
          c.strokeRect(x0 * k, z0 * k, (x1 - x0) * k, (z1 - z0) * k);
        }
      for (const d of DOORWAYS) {
        c.fillStyle = d.key && S.doors[d.key] ? '#c0392b' : '#12261a';
        c.fillRect(d.rect[0] * k - 1, d.rect[1] * k - 1, (d.rect[2] - d.rect[0]) * k + 2, (d.rect[3] - d.rect[1]) * k + 2);
      }
      BOXES.forEach((cl, i) => {
        c.fillStyle = S.faults[i] ? (t % 1 < 0.5 ? '#f38ba8' : '#f9e2af') : '#3d7a4c';
        c.beginPath();
        c.arc(cl.x * k, cl.z * k, S.faults[i] ? 7 : 4, 0, 7);
        c.fill();
      });
      for (const p of S.players)
        if (isPlaced(p)) {
          c.fillStyle = p.flat ? '#6c7086' : '#a6e3a1';
          c.fillRect(p.x * k - 4, p.z * k - 4, 8, 8);
        }
      c.restore();
      // the legend, in the space the plan leaves
      const due = BOXES.filter((_, i) => S.faults[i]);
      c.fillStyle = '#3d7a4c';
      c.font = 'bold 30px monospace';
      c.fillText('MASCOT DEPOT', 400, 44);
      c.font = '20px monospace';
      c.fillStyle = '#7fbf8a';
      c.fillText(`POWER    ${Math.ceil(S.power)}%`, 400, 86);
      c.fillStyle = motion ? '#f38ba8' : '#7fbf8a';
      c.fillText(motion ? 'DUCTS    MOTION' : 'DUCTS    CLEAR', 400, 114);
      c.fillStyle = due.length ? '#f38ba8' : '#7fbf8a';
      c.fillText(due.length ? 'FAULTS' : 'NO FAULTS', 400, 160);
      due.forEach((cl, i) => {
        c.fillText(`  ${roomData(cl.room).name}`, 400 + (i > 6 ? 200 : 0), 188 + (i % 7) * 26);
      });
    }
    tex.needsUpdate = glbTex.needsUpdate = true;
  };
}

export function createUsables(scene: THREE.Scene): {
  parts: WorldParts;
  grips: Grips;
  update(S: State, t: number, dt: number, camera: THREE.Camera, inView: Set<number>): void;
} {
  // Breaker boxes: a grey cabinet with a status lamp on top and its door hanging open while it has a fault, sparks
  // spitting out of it. Seen from down a corridor by the light it throws.
  const dot = haloTexture(),
    sparkMat = new THREE.SpriteMaterial({ color: SPARK, blending: THREE.AdditiveBlending, depthWrite: false, map: dot });
  const boxes = BOXES.map((cl, i) => {
    const g = mount(scene, 'breaker box', cl, 1.3),
      lamp = lampMat(),
      body = box(0.5, 0.7, 0.16, 0x5a5f66),
      bulb = new THREE.Mesh(new THREE.SphereGeometry(0.05, 12, 8), lamp);
    const door = new THREE.Group(),
      slab = box(0.48, 0.68, 0.03, 0x6b7078);
    slab.position.x = 0.24;
    door.add(slab);
    door.position.set(-0.25, 0, 0.17);
    body.position.z = 0.08;
    bulb.position.set(0, 0.42, 0.1);
    g.add(body, bulb, door);
    const sparks = Array.from({ length: 3 }, () => {
      const s = new THREE.Sprite(sparkMat);
      s.scale.setScalar(0.25);
      s.position.set(0, 0, 0.25);
      s.visible = false;
      g.add(s);
      return s;
    });
    return { i, g, lamp, door, sparks, at: new THREE.Vector3(cl.x + Math.sin(cl.face) * 0.5, 1.4, cl.z + Math.cos(cl.face) * 0.5) };
  });
  const faultLights = Array.from({ length: FAULT_LIGHTS }, () => {
    const l = new THREE.PointLight(SPARK, 0, 9, 1.6);
    scene.add(l);
    return l;
  });

  const panel = (k: DoorKey): Panel => {
    const g = mount(scene, 'door button', PANELS[k], 1.3),
      lamp = lampMat(),
      body = box(0.25, 0.4, 0.1, 0x3b3f4a),
      btn = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.05, 16), lamp);
    body.position.z = 0.05;
    btn.rotation.x = Math.PI / 2;
    btn.position.z = 0.12;
    g.add(body, btn);
    const p: Panel = { g, lamp, button: null, rest: 0 };
    upgrade(g, 'door_panel', lamp).then(model => {
      p.button = model?.getObjectByName('button') || null;
      p.rest = p.button?.position.z || 0;
    });
    return p;
  };
  // made in the order of DOORS
  const panels: Record<DoorKey, Panel> = { L: panel('L'), V: panel('V'), R: panel('R') };

  const gen = mount(scene, 'generator', GENERATOR, floorY(GENERATOR.x, GENERATOR.z)),
    genBody = box(1.4, 1, 0.8, 0x7a5c2e);
  let crank: THREE.Object3D = box(0.08, 0.5, 0.08, 0xc8c8c8);
  // GENERATOR is where a guard stands to crank it; the machine is behind that point.
  genBody.position.set(0, 0.5, -GEN_BACK);
  crank.position.set(0, 0.7, 0.45 - GEN_BACK);
  gen.add(genBody, crank);
  // Greg as the last state had him, and the box his charge is heading for (shortAhead).
  let gregWas: Mascot | undefined,
    struck = -1;
  // Steam off the generator in the last OVERHEAT.steam seconds before its handle locks (boilAt in the sim's
  // encounters.ts), and while it is locked after: puffs rising from the top and fading as they go.
  const steamMat = new THREE.SpriteMaterial({ color: 0xdfe6ee, depthWrite: false, opacity: 0, map: dot }),
    steam = Array.from({ length: 6 }, (_, k) => {
      const s = new THREE.Sprite(steamMat.clone());
      s.position.set(((k % 3) - 1) * 0.3, 1.1, -GEN_BACK);
      gen.add(s);
      return s;
    });
  upgrade(gen, 'generator', null, true).then(model => {
    if (model) {
      model.position.z = -GEN_BACK;
      crank = model.getObjectByName('crank') || crank;
    }
  });

  const dockLamp = lampMat(),
    dock = mount(scene, 'charger', CHARGER, 1.2),
    dockBody = box(0.6, 0.4, 0.15, 0x2f4f6f);
  dockBody.position.z = 0.08;
  dock.add(dockBody);
  upgrade(dock, 'charger_dock', dockLamp);

  // Batteries have to be found in the dark, so each sits in a faint pulse of its own label's yellow.
  const halo = new THREE.SpriteMaterial({ color: 0xf9e2af, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.5, map: dot });
  const bats = BATTERY_SPOTS.map(s => {
    const g = new THREE.Group(),
      body = box(0.12, 0.16, 0.12, 0xf9e2af),
      glow = new THREE.Sprite(halo);
    body.material.emissive.setHex(0x7a6a20);
    body.position.y = 0.08;
    glow.scale.setScalar(0.7);
    glow.position.y = 0.1;
    const spin = new THREE.Group();
    spin.add(body);
    g.add(spin, glow);
    g.name = 'battery';
    g.position.set(s.x, 0, s.z);
    g.visible = false;
    scene.add(g);
    upgrade(spin, 'battery').then(model =>
      model?.traverse(o => {
        if (!(o instanceof THREE.Mesh)) return;
        const m = (o.material as THREE.MeshStandardMaterial).clone();
        m.emissive.setHex(0x3a3010);
        m.emissiveMap = m.map;
        o.material = m;
      })
    );
    return { g, spin, room: roomAt(s.x, s.z), base: floorY(s.x, s.z) + 0.2 };
  });

  // The booth's doors: shutters that drop from above the doorway.
  const shutter = (k: DoorKey): Shutter => {
    const d = doorwayOf(k),
      [x0, z0, x1, z1] = d.rect,
      h = d.h || DOOR_H,
      wide = d.axis === 'x' ? z1 - z0 : x1 - x0;
    const g = new THREE.Group(),
      slab = box(wide, h, 0.16, 0x565a66);
    slab.position.y = h / 2;
    g.add(slab);
    g.name = 'booth door';
    g.position.set((x0 + x1) / 2, h, (z0 + z1) / 2);
    // the model's clawed face looks out of the booth
    const out = d.a === BOOTH ? 1 : -1;
    g.rotation.y = d.axis === 'x' ? (out * Math.PI) / 2 : out > 0 ? 0 : Math.PI;
    scene.add(g);
    upgrade(g, 'booth_door', null, true).then(model => model?.scale.set(wide / 2.6, h / 3, 1));
    return { g, h, at: 0 };
  };
  // made in the order DOORWAYS lists them
  const doors: Record<DoorKey, Shutter> = { V: shutter('V'), L: shutter('L'), R: shutter('R') };

  // the boxes, nearest the camera first as of the last frame
  const updateMap = wallMap(scene),
    board = corkboard(scene),
    loose = createPages(scene),
    order = boxes.slice();
  return {
    // The groups that can be outlined (outline.ts), by what a guard would use them for.
    parts: {
      boxes: boxes.map(b => b.g),
      bats: bats.map(b => b.g),
      gen,
      dock,
      panels: { L: panels.L.g, V: panels.V.g, R: panels.R.g },
      papers: { ...buildDesk(scene), board: board.face },
      pages: loose.meshes,
    },
    grips: {
      crank: (): THREE.Object3D => crank,
      dock,
    },
    // inView: the rooms that might be seen from the camera (sight.ts).
    update(S: State, t: number, dt: number, camera: THREE.Camera, inView: Set<number>): void {
      if (!isNight(S)) return; // the lobby has no faults or batteries to show
      updateMap(S, t);
      loose.update(S);
      board.update(S);
      for (const { g, room } of placed) g.visible = inView.has(room);
      const pulse = 0.6 + 0.4 * Math.sin(t * 6);
      // A short: bursts of light at random, never steady.
      const crackle = (i: number): number => (Math.sin(t * 37 + i * 9.1) * Math.sin(t * 23.7 + i * 3.3) > 0.2 ? 1 : 0.15) * (0.7 + 0.3 * Math.sin(t * 90 + i));
      // The box Greg's charge is heading for buzzes: its lamp stutters white and it spits sparks (shortAhead). Each
      // state brings a new Greg, so the walk along his line is done once a state, not once a frame.
      const greg = S.m[GREG];
      if (greg !== gregWas) {
        gregWas = greg;
        struck = greg ? shortAhead(S, greg) : -1;
      }
      boxes.forEach((c, i) => {
        const f = S.faults[i];
        if (i === struck) c.lamp.color.setHex(crackle(i + 7) > 0.5 ? 0xffffff : AMBER);
        else c.lamp.color.setHex(f ? (pulse > 0.6 ? 0xff2020 : AMBER) : S.power > 0 ? DONE : OFF);
        c.door.rotation.y += ((f ? -1.6 : 0) - c.door.rotation.y) * Math.min(1, dt * 8);
        c.sparks.forEach((s, k) => {
          s.visible = (!!f || i === struck) && crackle(i * 3 + k) > 0.5;
          if (s.visible) s.position.set(Math.sin(t * 17 + k * 2) * 0.18, Math.cos(t * 13 + k * 5) * 0.25, 0.2 + k * 0.03);
        });
      });
      order.sort((a, b) => a.at.distanceToSquared(camera.position) - b.at.distanceToSquared(camera.position));
      const open = order.filter(b => S.faults[b.i]);
      faultLights.forEach((l, k) => {
        const b = open[k];
        l.intensity = b ? 2.2 * crackle(b.i) : 0;
        if (b) l.position.copy(b.at);
      });
      for (const k of DOORS) {
        const p = panels[k],
          shut = !!S.doors[k];
        p.lamp.color.setHex(S.power <= 0 ? DEAD : shut ? SHUT : OPEN);
        if (p.button) p.button.position.z = p.rest - (shut ? 0.012 : 0);
        const d = doors[k];
        d.at += ((shut ? 1 : 0) - d.at) * Math.min(1, dt * 12);
        d.g.position.y = d.h * (1 - d.at);
        d.g.visible = d.at > 0.01 && inView.has(BOOTH);
      }
      dockLamp.color.setHex(S.power > 0 ? OPEN : DEAD);
      halo.opacity = 0.35 + 0.25 * Math.sin(t * 3);
      bats.forEach((b, i) => {
        b.g.visible = inView.has(b.room) && S.bats.includes(i);
        b.spin.rotation.y = t * 1.5;
        b.g.position.y = b.base + Math.sin(t * 2 + i) * 0.04;
      });
      if (S.crank) crank.rotation.z = t * 7;
      const left = boilAt(S) - (S.boil ?? 0),
        locked = !crankFree(S),
        puff = locked ? 0.55 : left <= OVERHEAT.steam ? 0.35 + 0.3 * Math.min(1, 1 - left / OVERHEAT.steam) : 0;
      steam.forEach((s, k) => {
        const age = (t * 0.6 + k / steam.length) % 1; // each puff rises for a second and a half, and the next takes its place
        s.position.y = 1.1 + age * 1.2;
        s.scale.setScalar(0.3 + age * 0.9);
        s.material.opacity = puff * (1 - age) * 0.6;
        s.visible = puff > 0;
      });
    },
  };
}

function haloTexture(): THREE.CanvasTexture {
  const c = canvas(64),
    g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.3, '#555');
  g.addColorStop(1, '#000');
  c.fillStyle = g;
  c.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c.canvas);
}
