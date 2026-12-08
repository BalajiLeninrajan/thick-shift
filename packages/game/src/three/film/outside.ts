// The Depot from its car park as it comes down: the last two shots of the fire film. A scene of its own, on the
// building's footprint (map.ts SIZE_X by SIZE_Z, the stage's fly tower at its back), painted with world/tex.ts as the
// inside is. The stage roof goes first, as it did inside, then the main roof in a wave from the back, then the front
// and its sign, and the west wall.

import { defined } from '@thick-shift/sim/check';
import { STAGE } from '@thick-shift/sim/data';
import { ROOMS3, SIZE_X, SIZE_Z } from '@thick-shift/sim/map';
import * as THREE from 'three';
import { ease, free, path, type Shot, skyDome, span } from '../film';
import { canvas, FIELD, fbm, paint, rand, surface } from '../world/tex';
import { blaze, embers, fireGlow, flames, type Plume, smoke, type Tongue } from './flame';

const R = rand(43);
const WALL_H = 5.2,
  FRONT = SIZE_Z, // the front is the booth's side, facing the road
  TOWER = defined(ROOMS3[STAGE.room], 'the stage').rects[0],
  TOWER_H = 8.4;

let noise: Float32Array | undefined;
const NOISE = (): Float32Array => (noise ??= fbm(FIELD, 6, 4, 13));
// Painted block, 40 by 20 cm, ten across the texture: four metres of wall a repeat.
const block = () =>
  paint({ col: '#8a7a5e', rough: 0.9, bump: 1.4, seed: 401 }, p => {
    const w = p.s / 10,
      h = p.s / 20;
    p.fill(0, 0, p.s, p.s, '#4a4034', 0.35, null);
    for (let y = 0; y < 20; y++)
      for (let x = -1; x < 10; x++) p.fill(x * w + (y % 2) * (w / 2) + 2, y * h + 2, w - 4, h - 4, p.rnd() < 0.5 ? '#86765a' : '#8e7e62', 0.55, null);
    p.wash(NOISE(), 0.4, 0.85, '#2a221a', 0.7, null, null); // soot
  });
const tar = () =>
  paint({ col: '#4e4b46', rough: 0.95, bump: 1.8, seed: 402 }, p => {
    p.speck(5000, ['#6a6660', '#2a2826', '#7a756c'], 3, 0.8);
    p.wash(NOISE(), 0.5, 0.9, '#141312', 0.6, 0.45, null);
  });
const asphalt = () =>
  paint({ col: '#2c2c2e', rough: 0.85, bump: 1.6, seed: 403 }, p => {
    p.speck(7000, ['#46464a', '#1c1c1e', '#55524c'], 2.5, 0.7);
    p.wash(NOISE(), 0.5, 0.9, '#1e1e20', 0.5, null, 0.6);
    for (let i = 0; i < 14; i++) {
      let x = p.rnd() * p.s,
        y = p.rnd() * p.s;
      const pts: [number, number][] = [[x, y]];
      for (let j = 0; j < 6; j++) {
        x += (p.rnd() - 0.5) * 60;
        y += (p.rnd() - 0.5) * 60;
        pts.push([x, y]);
      }
      p.line(pts, 1.5, '#121214', 0.3, null, 0.8);
    }
  });
function signTex(): THREE.CanvasTexture {
  const c = canvas(1024, 192);
  c.fillStyle = '#7a1c14';
  c.fillRect(0, 0, 1024, 192);
  c.strokeStyle = '#d8a83a';
  c.lineWidth = 10;
  c.strokeRect(10, 10, 1004, 172);
  c.font = 'bold 128px Impact, "Arial Black", sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  c.lineWidth = 12;
  c.strokeStyle = '#2a0a06';
  c.strokeText('MASCOT DEPOT', 512, 100);
  c.fillStyle = '#f2c44a';
  c.fillText('MASCOT DEPOT', 512, 100);
  const t = new THREE.CanvasTexture(c.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// Night over the town, brown at the horizon where the street lights are, and the fire's glow over the building.
const LOW = new THREE.Color(0x2a1c16),
  HIGH = new THREE.Color(0x05060c),
  GLOW = new THREE.Color(0x6a2a0c),
  TOWARD = new THREE.Vector3(0.3, 0.15, -1).normalize();
const sky = (): THREE.Mesh =>
  skyDome(80, (d, c) => {
    c.lerpColors(LOW, HIGH, Math.min(1, Math.max(0, d.y) ** 0.45));
    c.lerp(GLOW, Math.max(0, d.dot(TOWARD)) ** 6 * 0.7);
  });

// Something that stands until `at` and then goes, under gravity: a wall turns over on its foot, a roof drops in.
interface Falling {
  o: THREE.Object3D;
  at: number;
  move(o: THREE.Object3D, ft: number): void;
}
const G = 4.9; // half of g: how far a thing has fallen is G t²

// The Depot's last shots, from `from` seconds into the reel; end is when they finish.
export function outside(from: number): { shots: Shot[]; end: number; frame(t: number, eye: THREE.Vector3): void; dispose(): void } {
  // When things go: the tower's roof, the main roof's wave, the sign, the walls.
  const TOWER_FALL = from + 0.9,
    ROOF_FALL = from + 2.4,
    SIGN_FALL = from + 8.2,
    WALL_FALL = from + 8.9,
    END = from + 14;
  const scene = new THREE.Scene(),
    fog = new THREE.FogExp2(0x16100e, 0.017);
  scene.fog = fog;
  scene.background = fog.color;
  const dome = sky();
  scene.add(dome);
  scene.add(new THREE.HemisphereLight(0x2a3450, 0x100a08, 0.35));
  const moon = new THREE.DirectionalLight(0x8090b8, 0.25);
  moon.position.set(-30, 40, 60);
  scene.add(moon);
  // The fire's light on the car park and the front: lights over the building, brighter as it opens up.
  const heat = [
    [8, 3, 46],
    [30, 3, 46],
    [-2, 3, 22],
    [18, 9, 22],
  ].map(([x, y, z]) => {
    const l = new THREE.PointLight(0xff6a24, 0, 80, 1.5);
    l.position.set(x ?? 0, y ?? 0, z ?? 0);
    scene.add(l);
    return l;
  });

  const lot = new THREE.Mesh(new THREE.PlaneGeometry(220, 220), surface(asphalt(), 40));
  lot.rotation.x = -Math.PI / 2;
  lot.position.set(SIZE_X / 2, 0, SIZE_Z / 2);
  scene.add(lot);
  const paintMat = new THREE.MeshStandardMaterial({ color: 0xb8b090, roughness: 0.9 }),
    line = new THREE.PlaneGeometry(0.12, 5).rotateX(-Math.PI / 2);
  for (let x = -12; x < 48; x += 2.8)
    for (const z of [52, 64]) {
      const m = new THREE.Mesh(line, paintMat);
      m.position.set(x, 0.01, z);
      scene.add(m);
    }

  // The building: block walls in panels that can fall, a tar roof in tiles that can, and the fly tower.
  const wallMat = surface(block(), 1),
    roofMat = surface(tar(), 2),
    glow = fireGlow({ ground: '#1a0400', spots: 50, size: [6, 22], hot: 'rgba(255,200,120,0.9)', warm: 'rgba(255,90,10,0.7)', edge: 'rgba(100,10,0,0)' }),
    windowMat = new THREE.MeshBasicMaterial({ map: glow, color: 0xffa060 }),
    signMat = new THREE.MeshStandardMaterial({ map: signTex(), roughness: 0.7 }),
    pane = new THREE.PlaneGeometry(2.2, 1.3),
    falls: Falling[] = [],
    tongues: Tongue[] = [];
  // Boxes of one size share their geometry: the wall panels, the roof tiles.
  const boxes = new Map<string, THREE.BoxGeometry>(),
    box = (w: number, h: number, d: number, blocks = false): THREE.BoxGeometry => {
      const key = `${w} ${h} ${d} ${blocks}`;
      let g = boxes.get(key);
      if (!g) {
        g = new THREE.BoxGeometry(w, h, d);
        // A panel's block is four metres a repeat, however wide the panel.
        const uv = g.getAttribute('uv');
        if (blocks) for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * w) / 4, (uv.getY(i) * h) / 4);
        boxes.set(key, g);
      }
      return g;
    };
  // A wall turns over on its foot, faster as it goes, until it lies flat. way: which way about the axis it goes.
  const topple =
    (axis: 'x' | 'z', way: number) =>
    (o: THREE.Object3D, ft: number): void => {
      o.rotation[axis] = way * (span(ft, -1.2, 0) * 0.04 + (ft > 0 ? Math.min(Math.PI / 2, 2.2 * ft * ft) : 0));
    };
  // A wall of panels along x (the front, at z) or along z (the west side, at x), each standing on its foot.
  function wall(along: 'x' | 'z', at: number, from: number, to: number, n: number, fall: (i: number) => number, inward: number): void {
    const w = (to - from) / n;
    for (let i = 0; i < n; i++) {
      const foot = new THREE.Group(),
        m = new THREE.Mesh(box(w, WALL_H, 0.3, true), wallMat),
        goes = fall(i);
      m.position.set(0, WALL_H / 2, 0);
      if (along === 'z') m.rotation.y = Math.PI / 2;
      foot.add(m);
      const mid = from + w * (i + 0.5);
      if (along === 'x') foot.position.set(mid, 0, at);
      else foot.position.set(at, 0, mid);
      scene.add(foot);
      falls.push({ o: foot, at: goes, move: topple(along, along === 'x' ? -inward : inward) });
      // A window in each but the door's, with the fire showing in it and coming out of it up the wall.
      if (along === 'x' && i === 1) {
        const door = new THREE.Mesh(new THREE.PlaneGeometry(3, 2.4), windowMat);
        door.position.set(0, 1.2, 0.17);
        foot.add(door);
        continue;
      }
      // The panel is turned for the west wall, so the window goes on its outside face either way.
      const win = new THREE.Mesh(pane, windowMat);
      win.position.set(0, 1.9 - WALL_H / 2, 0.17 * (along === 'x' ? 1 : -1));
      if (along === 'z') win.rotation.y = Math.PI;
      m.add(win);
      const out = along === 'x' ? 0.4 : -0.4;
      tongues.push(...blaze(along === 'x' ? mid : at + out, 1.3, along === 'x' ? at + out : mid, 2, 3.4, from - 8 + R() * 3, 4, goes));
    }
  }
  wall('x', FRONT, 0, SIZE_X, 6, i => WALL_FALL + Math.abs(i - 2.5) * 0.45 + R() * 0.3, 1);
  wall('z', 0, 0, SIZE_Z, 6, i => WALL_FALL + 1.2 + (5 - i) * 0.35 + R() * 0.3, -1);
  // The back and the east side are never seen to fall.
  for (const [w, d, x, z] of [
    [SIZE_X, 0.3, SIZE_X / 2, 0],
    [0.3, SIZE_Z, SIZE_X, SIZE_Z / 2],
  ] as const) {
    const m = new THREE.Mesh(box(w, WALL_H, d), wallMat);
    m.position.set(x, WALL_H / 2, z);
    scene.add(m);
  }
  // The sign on the front, over the door, which goes forward onto the car park.
  const sign = new THREE.Group(),
    board = new THREE.Mesh(new THREE.BoxGeometry(16, 3, 0.25), [roofMat, roofMat, roofMat, roofMat, signMat, roofMat]);
  board.position.set(0, 1.5, 0);
  sign.add(board);
  sign.position.set(11, WALL_H, FRONT + 0.35);
  scene.add(sign);
  const over = topple('x', 1);
  falls.push({
    o: sign,
    at: SIGN_FALL,
    move: (o, ft) => {
      over(o, ft);
      // Over, it comes down off the top of the wall onto the car park.
      if (ft > 0.85) o.position.y = WALL_H - Math.min(WALL_H - 0.15, G * (ft - 0.85) ** 2);
    },
  });

  // The tower: its walls above the main roof, and its roof.
  const [tx0, tz0, tx1, tz1] = TOWER,
    up = TOWER_H - WALL_H;
  for (const [w, d, x, z] of [
    [tx1 - tx0, 0.3, (tx0 + tx1) / 2, tz0],
    [tx1 - tx0, 0.3, (tx0 + tx1) / 2, tz1],
    [0.3, tz1 - tz0, tx0, (tz0 + tz1) / 2],
    [0.3, tz1 - tz0, tx1, (tz0 + tz1) / 2],
  ] as const) {
    const m = new THREE.Mesh(box(w, up, d), wallMat);
    m.position.set(x, WALL_H + up / 2, z);
    scene.add(m);
  }
  const tile = (x0: number, z0: number, x1: number, z1: number, y: number, at: number): void => {
    const m = new THREE.Mesh(box(x1 - x0, 0.25, z1 - z0), roofMat),
      axis = R() < 0.5 ? 'x' : 'z',
      dir = R() < 0.5 ? 1 : -1;
    m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
    scene.add(m);
    falls.push({
      o: m,
      at,
      // It sags and shakes loose, then drops in, tipping as it goes, out of sight below the walls.
      move: (o, ft) => {
        const sag = span(ft, -1.2, 0);
        o.position.y = Math.max(0.6, y - sag * 0.25 - (ft > 0 ? G * ft * ft : 0));
        o.rotation[axis] = dir * (sag * 0.05 + (ft > 0 ? Math.min(0.9, ft * 1.4) : 0)) + (R() - 0.5) * 0.02 * sag;
        o.visible = o.position.y > 0.65;
      },
    });
    // The fire under it, which comes up through the hole when it goes.
    tongues.push(
      ...blaze(
        m.position.x + (R() - 0.5) * 2,
        y - 1.5,
        m.position.z + (R() - 0.5) * 2,
        Math.min(x1 - x0, z1 - z0) * (0.5 + R() * 0.4),
        6 + R() * 9,
        at + 0.15,
        1.2
      )
    );
  };
  for (let x = tx0; x < tx1 - 0.1; x += (tx1 - tx0) / 3) tile(x, tz0, x + (tx1 - tx0) / 3, tz1, TOWER_H, TOWER_FALL + R() * 0.6);
  const TX = 6,
    TZ = 6;
  for (let i = 0; i < TX; i++)
    for (let j = 0; j < TZ; j++) {
      const x0 = (i * SIZE_X) / TX,
        z0 = (j * SIZE_Z) / TZ,
        x1 = ((i + 1) * SIZE_X) / TX,
        z1 = ((j + 1) * SIZE_Z) / TZ;
      if (x0 >= tx0 - 0.1 && x1 <= tx1 + 4 && z1 <= tz1 + 1) continue; // under the tower
      tile(x0, z0, x1, z1, WALL_H, ROOF_FALL + (z0 / SIZE_Z) * 3.6 + R() * 0.5);
    }
  // Before anything goes: fire along the roof's edge and out of the tower's top, and smoke off all of it.
  for (let x = 2; x < SIZE_X; x += 4.5) tongues.push(...blaze(x, WALL_H, FRONT - 1 - R() * 3, 2.4, 2.5 + R() * 2, from - 6, 4));
  for (let z = 4; z < SIZE_Z; z += 5) tongues.push(...blaze(1 + R() * 2, WALL_H, z, 2.4, 2.5 + R() * 2, from - 6, 4));
  // When the walls are down: the whole floor burning.
  for (let i = 0; i < 16; i++)
    tongues.push(...blaze(2 + R() * (SIZE_X - 4), 0.2, 24 + R() * (SIZE_Z - 26), 2.5 + R() * 4, 2.5 + R() * 6, WALL_FALL + R() * 1.5, 1.5));
  const bed = new THREE.Mesh(new THREE.PlaneGeometry(SIZE_X, SIZE_Z), new THREE.MeshBasicMaterial({ map: glow, color: 0xff8040 }));
  bed.rotation.x = -Math.PI / 2;
  bed.position.set(SIZE_X / 2, 0.15, SIZE_Z / 2);
  glow.repeat.set(5, 5);
  scene.add(bed);
  const clock = { value: 0 };
  scene.add(flames(tongues, clock, 0.7));
  const plumes: Plume[] = [
    { x: (tx0 + tx1) / 2, y: TOWER_H, z: (tz0 + tz1) / 2, spread: 7, high: 45, speed: 2.4, width: 10, swell: 34, puffs: 80 },
    { x: 14, y: WALL_H, z: 24, spread: 14, high: 40, speed: 2, width: 9, swell: 30, puffs: 80, from: ROOF_FALL },
    { x: 20, y: WALL_H, z: 40, spread: 14, high: 35, speed: 2, width: 9, swell: 26, puffs: 60, from: WALL_FALL - 2 },
  ];
  scene.add(smoke(plumes, clock, { lit: 0x8a3c14, dark: 0x0e0c0c, thick: 0.7, wind: [0.25, -0.12] }));

  // Embers up off all of it, some already high when it starts.
  const sparks = embers(1200, (at, first) => at.set(R() * SIZE_X, WALL_H + (first ? R() * 30 : 0), R() * SIZE_Z), {
    top: 40,
    speed: 2,
    spread: 2,
    wind: 0.6,
    jitter: 0.15,
    size: 0.35,
    rgb: '255,140,40',
    glow: 0.9,
  });
  scene.add(sparks.points);

  // Round it: the lamps along the car park, dark with the power, the pole sign by the road, and trees.
  const iron = new THREE.MeshStandardMaterial({ color: 0x24262a, roughness: 0.6, metalness: 0.5 }),
    pole = new THREE.CylinderGeometry(0.09, 0.12, 7.5, 8).translate(0, 3.75, 0),
    arm = new THREE.BoxGeometry(1.4, 0.12, 0.35).translate(0.6, 7.4, 0);
  for (let x = -10; x < 50; x += 14)
    for (const z of [58, 70]) {
      if (x > 25 && z < 60) continue; // in the low shot's way
      const g = new THREE.Group();
      g.add(new THREE.Mesh(pole, iron), new THREE.Mesh(arm, iron));
      g.position.set(x, 0, z);
      scene.add(g);
    }
  const big = new THREE.Group(),
    head = new THREE.Mesh(new THREE.BoxGeometry(6, 2.2, 0.5), [iron, iron, iron, iron, signMat, iron]);
  head.position.y = 9;
  big.add(new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 8, 10).translate(0, 4, 0), iron), head);
  big.position.set(46, 0, 74);
  big.rotation.y = -0.5;
  scene.add(big);
  const leaves = new THREE.MeshStandardMaterial({ color: 0x0b0e0b, roughness: 1 }),
    pine = new THREE.ConeGeometry(1, 3, 7).translate(0, 1.5, 0);
  for (let i = 0; i < 90; i++) {
    const a = (i / 90) * Math.PI * 2 + R() * 0.05,
      d = 50 + R() * 16,
      m = new THREE.Mesh(pine, leaves),
      s = 1.8 + R() * 1.6;
    if (Math.sin(a) > 0.35 && Math.cos(a) < 0.6) continue; // none between the camera and the building
    m.scale.set(s, s * (0.9 + R() * 0.5), s);
    m.position.set(SIZE_X / 2 + Math.cos(a) * d, 0, SIZE_Z / 2 + Math.sin(a) * d);
    scene.add(m);
  }

  // The shots: across the car park as the roof goes, then low by the front as it comes down.
  const wide = path([-8, 16, 74], [-5, 14.5, 69], [-2, 13.5, 65]),
    shake = (t: number, v: THREE.Vector3, k: number): void => {
      const hit = Math.max(
        span(t, ROOF_FALL, ROOF_FALL + 4) * (1 - span(t, ROOF_FALL + 4, ROOF_FALL + 5)),
        span(t, SIGN_FALL + 0.3, SIGN_FALL + 0.6) * (1 - span(t, SIGN_FALL + 1, SIGN_FALL + 2.5))
      );
      v.x += (R() - 0.5) * hit * k;
      v.y += (R() - 0.5) * hit * k;
    };
  const shots: Shot[] = [
    {
      to: SIGN_FALL - 1.6,
      fov: 50,
      scene,
      pose: (k, t, v, look) => {
        wide.getPoint(ease(k), v);
        shake(t, v, 0.08);
        look.set(20, 2 + 1.5 * k, 22);
      },
    },
    {
      to: END,
      fov: 44,
      scene,
      pose: (k, t, v, look) => {
        v.set(36 - 3 * ease(k), 2.2 + 0.4 * k, 64 - 3 * ease(k));
        shake(t, v, 0.12);
        look.set(15 - 2 * k, 4 - 1.2 * ease(k), FRONT - 2 - 3 * ease(k));
      },
    },
  ];

  return {
    shots,
    end: END,
    frame(t, eye) {
      dome.position.copy(eye);
      clock.value = t;
      glow.offset.set(R() * 0.01, t * 0.04);
      const open = span(t, ROOF_FALL, WALL_FALL + 2);
      for (const [i, l] of heat.entries()) l.intensity = (i < 2 ? 90 : 60) * (0.4 + 0.6 * open) * (0.8 + R() * 0.4);
      for (const f of falls) if (t > f.at - 1.2) f.move(f.o, t - f.at);
      sparks.step();
    },
    dispose() {
      free(scene);
    },
  };
}
