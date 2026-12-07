// The fire, filmed in the building itself: the Arcade box where Wes died catching, one take through the burning halls
// onto the stage where the mascots stand in their last forms, the board in the booth going up, and the stage roof
// coming down. The building is the game's own (world.ts, actors.ts), drawn from a night made up for the film: power
// out, every box burning, the mascots on the stage. What burns is added here and taken away after.

import { defined } from '@thick-shift/sim/check';
import { STAGE } from '@thick-shift/sim/data';
import { BOARD, ROOMS3 } from '@thick-shift/sim/map';
import type { MascotIndex, State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { glowTexture } from '../actors/rig';
import { DT, ease, free, path, puffTex, type Reel, type Shoot, type Shot, span } from '../film';
import { floorY } from '../world/shell';
import { canvas, cycle, rand } from '../world/tex';

const R = rand(77);
const STAGE_H = defined(ROOMS3[STAGE.room], 'the stage').h;
// Where the mascots stand for it: in a row across the stage, facing the hall.
const LINE: [number, number][] = [
  [13.6, 3],
  [16.9, 2.6],
  [20.2, 2.6],
  [23.5, 3],
];

/* ---------- what fire is made of ---------- */

// Tongues of flame, white at the root through orange to nothing: a few overlapping soft ellipses on a tall card.
function flameTex(seed: number): THREE.CanvasTexture {
  const r = rand(seed),
    c = canvas(64, 128);
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < 7; i++) {
    const x = 32 + (r() - 0.5) * 24,
      top = 10 + r() * 50,
      w = 8 + r() * 14,
      g = c.createLinearGradient(0, 124, 0, top);
    g.addColorStop(0, 'rgba(255,240,200,0.9)');
    g.addColorStop(0.3, 'rgba(255,160,50,0.7)');
    g.addColorStop(0.7, 'rgba(200,50,10,0.35)');
    g.addColorStop(1, 'rgba(120,20,0,0)');
    c.fillStyle = g;
    c.beginPath();
    c.ellipse(x, (124 + top) / 2, w, (124 - top) / 2, (r() - 0.5) * 0.3, 0, Math.PI * 2);
    c.fill();
  }
  const t = new THREE.CanvasTexture(c.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// A fire at one place: cards of flame that flicker frame to frame, growing from `from` to full over `grow` seconds.
interface Blaze {
  at: THREE.Vector3;
  size: number;
  from: number;
  grow: number;
  cards: THREE.Sprite[];
}

export function fireReel(set: Shoot): Reel {
  const { scene, world, actors, player } = set,
    added = new THREE.Group();
  scene.add(added);
  const flames = [flameTex(1), flameTex(2), flameTex(3)],
    flameMats = flames.map(
      map => new THREE.SpriteMaterial({ map, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, fog: false, opacity: 0.55 })
    ),
    smokeMat = new THREE.SpriteMaterial({ map: puffTex('18,15,13', 0.6, 5), depthWrite: false, transparent: true });

  const blazes: Blaze[] = [];
  function blaze(x: number, y: number, z: number, size: number, from = 0, grow = 2): void {
    const n = Math.round(6 + size * 10),
      b: Blaze = { at: new THREE.Vector3(x, y, z), size, from, grow, cards: [] };
    for (let i = 0; i < n; i++) {
      const s = new THREE.Sprite(flameMats[i % flameMats.length]);
      s.center.set(0.5, 0);
      added.add(s);
      b.cards.push(s);
    }
    blazes.push(b);
  }
  // The Arcade: its box first, then the machines.
  blaze(0.3, 0.8, 14, 0.5, 1.2, 2.5);
  blaze(3.5, floorY(3.5, 20), 20, 1.2, 3);
  blaze(7.5, floorY(7.5, 16.5), 16.5, 1, 2);
  blaze(8, 0.9, 24.6, 0.8);
  // The Main Hall.
  blaze(15.5, floorY(15.5, 16), 16, 1.4);
  blaze(23, 0.9, 11.9, 0.8);
  blaze(24, floorY(24, 20), 20, 1.6);
  blaze(12.8, floorY(12.8, 22), 22, 1);
  // The stage: the back wall behind the mascots, and its two boxes.
  for (const x of [11.5, 14.5, 18.5, 22, 25.5]) blaze(x, floorY(x, 0.6), 0.6, 1.8 + R() * 0.6);
  blaze(14.5, 0.9, 10.7, 0.7);
  blaze(10.4, 0.9, 5, 0.9);
  // The board: along its bottom edge, climbing it.
  for (const dx of [-0.5, -0.15, 0.2, 0.55]) blaze(BOARD.x + dx, 0.9, BOARD.z - 0.12, 0.45, 18.6 + R(), 3);

  // Smoke along every ceiling, thickening.
  const smoke: { s: THREE.Sprite; x: number }[] = [];
  for (let i = 0; i < 70; i++) {
    const s = new THREE.Sprite(smokeMat),
      x = 1 + R() * 26,
      z = 1 + R() * 24;
    s.position.set(x, (ROOMS3[x < 11.5 && z > 11.5 ? 2 : z < 11 ? 0 : 3]?.h ?? 4) - 0.5 - R() * 0.8, z);
    s.scale.setScalar(2.5 + R() * 2.5);
    added.add(s);
    smoke.push({ s, x });
  }
  // Sparks and embers going up off everything burning.
  const EMBERS = 500,
    pos = new Float32Array(EMBERS * 3),
    vel = new Float32Array(EMBERS);
  const reset = (i: number) => {
    const b = blazes[Math.floor(R() * blazes.length)];
    if (!b) return;
    pos[i * 3] = b.at.x + (R() - 0.5) * b.size;
    pos[i * 3 + 1] = b.at.y + R() * b.size;
    pos[i * 3 + 2] = b.at.z + (R() - 0.5) * b.size;
    vel[i] = 0.6 + R() * 1.6;
  };
  for (let i = 0; i < EMBERS; i++) reset(i);
  const emberGeo = new THREE.BufferGeometry();
  const emberAttr = new THREE.BufferAttribute(pos, 3);
  emberGeo.setAttribute('position', emberAttr);
  added.add(
    new THREE.Points(
      emberGeo,
      new THREE.PointsMaterial({ map: glowTexture(0.4, '255,120,30', 0.8), size: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
    )
  );

  // The light off it: a few lights, moved each shot to the fires in it.
  const glows = Array.from({ length: 4 }, () => {
    const l = new THREE.PointLight(0xff7a30, 0, 14, 1.6);
    added.add(l);
    return l;
  });

  // The stage roof, ours for the last shot in place of the room's ceiling: its black boards as planks, with the roof
  // space burning above them, which shows through the seams and then through the holes as they come down at FALL,
  // from the back wall towards the camera.
  const FALL = 25.4,
    ROOF = new THREE.Group(),
    ceil = defined(world.mats.rooms[STAGE.room], "the stage's materials").ceil,
    boards = ceil.clone(),
    charred = new THREE.MeshStandardMaterial({ color: 0x140f0c, roughness: 1 }),
    PLANK = { long: 2.45, wide: 0.5, gap: 0.035 };
  boards.side = THREE.DoubleSide;
  added.add(ROOF);
  const plankGeo = new THREE.BoxGeometry(PLANK.long, 0.05, PLANK.wide - PLANK.gap),
    uv = plankGeo.getAttribute('uv');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (PLANK.long / 4), uv.getY(i) * (PLANK.wide / 4));
  const planks: { m: THREE.Mesh; x: number; z: number; at: number; spin: THREE.Vector3 }[] = [];
  for (const [x0, z0, x1, z1] of defined(ROOMS3[STAGE.room], 'the stage').rects)
    for (let z = z0 + PLANK.wide / 2; z < z1; z += PLANK.wide)
      for (let x = x0 + PLANK.long / 2 - (Math.round(z * 2) % 2) * 1.2; x < x1 + PLANK.long / 2; x += PLANK.long) {
        const m = new THREE.Mesh(plankGeo, boards),
          px = THREE.MathUtils.clamp(x, x0 + PLANK.long / 2, x1 - PLANK.long / 2);
        m.position.set(px, STAGE_H - 0.03, z);
        ROOF.add(m);
        // The back wall's go first and the ones over the camera last, with a few early ones over the middle.
        const early = R() < 0.08 && z < 6;
        planks.push({
          m,
          x: px,
          z,
          at: early ? FALL - 1.2 - R() : FALL + z * 0.17 + R() * 0.5,
          spin: new THREE.Vector3(R() - 0.5, 0, R() - 0.5).multiplyScalar(5),
        });
      }
  // Above them: rafters black against the fire in the roof space, and the fire.
  const glowTex = (() => {
    const c = canvas(128, 128),
      r = rand(9);
    c.fillStyle = '#2a0800';
    c.fillRect(0, 0, 128, 128);
    c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 40; i++) {
      const x = r() * 128,
        y = r() * 128,
        g = c.createRadialGradient(x, y, 0, x, y, 8 + r() * 26);
      g.addColorStop(0, r() < 0.3 ? 'rgba(255,220,140,0.9)' : 'rgba(255,110,20,0.7)');
      g.addColorStop(1, 'rgba(120,20,0,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, 128, 128);
    }
    const t = new THREE.CanvasTexture(c.canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(4, 3);
    return t;
  })();
  const inferno = new THREE.Mesh(new THREE.PlaneGeometry(19, 13), new THREE.MeshBasicMaterial({ map: glowTex, fog: false }));
  inferno.rotation.x = Math.PI / 2;
  inferno.position.set(18.5, STAGE_H + 1.4, 5.5);
  ROOF.add(inferno);
  const rafter = new THREE.BoxGeometry(17.4, 0.3, 0.24),
    rafters = [1.2, 3.6, 6, 8.4, 10.6].map(z => {
      const m = new THREE.Mesh(rafter, charred);
      m.position.set(18.5, STAGE_H + 0.45, z);
      ROOF.add(m);
      return { m, z, at: FALL + 0.6 + z * 0.2 + R() * 0.3 };
    });
  for (let z = 1; z < 11; z += 2.2) for (let x = 11; x < 27; x += 2.8) blaze(x + R(), STAGE_H + 0.2, z + R(), 0.7 + R() * 0.4, 23.6);
  const above = new THREE.PointLight(0xff6a20, 0, 12, 1.4);
  above.position.set(18.5, STAGE_H + 0.6, 4);
  added.add(above); // not in ROOF: a light that comes into the scene part way through recompiles every material
  const ceilings: THREE.Object3D[] = [];
  scene.traverse(o => {
    if (o instanceof THREE.Mesh && o.material === ceil) ceilings.push(o);
  });

  actors.reset();

  // The night the building is drawn from: the run's, with the power out, every box burning and the mascots on the
  // stage in their last forms, looking out.
  const S = set.S,
    base = S.t;
  const night = (t: number): State => ({
    ...S,
    phase: 'play',
    t: base + 5 + t,
    out: true,
    players: [],
    papers: [],
    toys: [],
    faults: (S.faults ?? []).map(() => ({ k: 0, at: -1e3, burnt: true })),
    m: S.m.map(m => {
      const [x, z] = LINE[m.i] ?? [18, 3];
      return { ...m, i: m.i as MascotIndex, x, z, yaw: 0, st: 'rest', rot: 2, lit: false };
    }),
  });

  // The shots, and the fires that light each.
  const DOOR = new THREE.Vector3(18.5, 2, 3);
  const take = path([4.5, 1.0, 16.6], [9, 1.1, 18.3], [13.5, 1.25, 18.3], [15.6, 1.35, 14.6], [19.3, 1.5, 12.6], [19.0, 1.8, 10.4]);
  const crane = path([18.5, 0.75, 10.6], [18.5, 0.9, 8.6], [18.4, 1.15, 6.6]);
  type Take = Shot & { lights: [number, number, number][]; dim?: number };
  const SHOTS: Take[] = [
    {
      to: 4.6, // the Arcade box
      fov: 58,
      pose: (k, _t, v, look) => {
        v.set(3.4 - 1.4 * ease(k), 1.55 - 0.2 * k, 15.8 - 1.0 * ease(k));
        look.set(0.05, 1.1, 14);
      },
      lights: [
        [0.8, 1.2, 14],
        [3.5, 1, 20],
      ],
    },
    {
      to: 13.6, // through the Arcade and the Main Hall to the stage door
      fov: 58,
      pose: (k, _t, v, look) => {
        take.getPoint(ease(k), v);
        take.getPoint(Math.min(1, ease(k) + 0.1), look);
        look.y -= 0.15;
        look.lerp(DOOR, span(k, 0.8, 1));
      },
      lights: [
        [7.5, 1, 16.5],
        [15.5, 1, 16],
        [24, 1, 20],
        [18.5, 1.5, 1],
      ],
    },
    {
      to: 19.6, // over the mascots
      fov: 58,
      pose: (k, _t, v, look) => {
        crane.getPoint(ease(k), v);
        look.set(18.5, 2.1 + 0.2 * k, 2.6);
      },
      lights: [
        [14.5, 1.5, 1],
        [22, 1.5, 1],
        [18.5, 2.5, 5],
      ],
    },
    {
      to: 23.6, // the board
      fov: 58,
      pose: (k, _t, v, look) => {
        v.set(BOARD.x + 0.9 - 0.5 * ease(k), 1.2 + 0.15 * k, BOARD.z - 3 + 0.9 * ease(k));
        look.set(BOARD.x, 1.3, BOARD.z);
      },
      lights: [[BOARD.x, 0.8, BOARD.z - 0.4]],
      dim: 0.06,
    },
    {
      to: 29.5, // the roof
      fov: 58,
      pose: (k, t, v, look) => {
        const shake = span(t, FALL - 1.4, FALL + 1.8) * 0.06;
        v.set(18.5 + (R() - 0.5) * shake, 0.45 + floorY(18.5, 7.6) + (R() - 0.5) * shake, 7.6);
        look.set(18.5 + 1.5 * ease(k), STAGE_H, 4.5 - 1.5 * ease(k));
      },
      lights: [
        [14.5, 1.5, 1],
        [22, 1.5, 1],
      ],
    },
  ];

  // The game's fog, which app.ts sets again every frame once the film is over: a lighter smoke than the night ended
  // in, so the building shows through it.
  const fog = scene.fog as THREE.FogExp2;

  return {
    scene,
    shots: SHOTS,
    frame(t, at) {
      const shot = defined(SHOTS[at], 'a shot'),
        roof = at === SHOTS.length - 1,
        { camera, eye } = set;
      fog.density = 0.06;
      fog.color.set(0x1c0a04);
      // The building and its mascots, as the made-up night has them.
      const S = night(t);
      world.update(S, t, DT, eye, 0, Math.min(1, t * 0.1), 0);
      // The mascots change model only off the game camera's picture, and wave at any other: it stands where the film's
      // is, out of sight.
      camera.position.copy(eye.position);
      camera.quaternion.copy(eye.quaternion);
      camera.updateMatrixWorld();
      actors.sync(S, DT, player.me, player.torch, camera);

      for (const b of blazes) {
        const k = span(t, b.from, b.from + b.grow);
        for (const s of b.cards) {
          s.visible = k > 0;
          if (!k) continue;
          // Many small tongues over its footprint, the middle ones tallest: a fire, not a flame.
          const a = R() * Math.PI * 2,
            r = Math.sqrt(R()) * b.size * 0.7,
            w = b.size * k * (0.22 + R() * 0.3) * (1.2 - r / b.size);
          s.position.set(b.at.x + Math.cos(a) * r, b.at.y, b.at.z + Math.sin(a) * r * 0.6);
          s.scale.set(w, w * (1.8 + R() * 1.6), 1);
          s.material = cycle(flameMats, Math.floor(R() * 3));
        }
      }
      for (const { s, x } of smoke) s.position.x = x + t * 0.3;
      smokeMat.opacity = Math.min(0.6, 0.15 + t * 0.025) * (roof ? 0.35 : 1);
      for (let i = 0; i < EMBERS; i++) {
        pos[i * 3 + 1] = (pos[i * 3 + 1] ?? 0) + (vel[i] ?? 1) * DT;
        pos[i * 3] = (pos[i * 3] ?? 0) + (R() - 0.5) * 0.08;
        if ((pos[i * 3 + 1] ?? 0) > STAGE_H) reset(i);
      }
      emberAttr.needsUpdate = true;
      for (const [i, l] of glows.entries()) {
        const p = shot.lights[i];
        l.intensity = p ? (shot.dim ?? 1) * (26 + R() * 22) : 0;
        if (p) l.position.set(...p);
      }

      ROOF.visible = roof;
      for (const c of ceilings) c.visible = !roof;
      above.intensity = roof ? 40 + R() * 30 : 0;
      for (const p of planks) {
        const ft = t - p.at;
        // A plank sags and shakes loose before it goes.
        if (ft < 0) {
          p.m.position.y = STAGE_H - 0.03 - span(t, p.at - 1.5, p.at) * 0.12;
          p.m.rotation.set(0, 0, (R() - 0.5) * 0.04 * span(t, p.at - 1, p.at));
          continue;
        }
        const floor = floorY(p.x, p.z) + 0.05;
        if (p.m.position.y <= floor) continue;
        p.m.position.y = Math.max(floor, STAGE_H - 0.15 - 4.9 * ft * ft);
        p.m.rotation.set(p.spin.x * ft, 0, p.spin.z * ft);
      }
      for (const r of rafters) {
        const ft = Math.max(0, t - r.at);
        r.m.position.y = Math.max(floorY(18.5, r.z) + 0.15, STAGE_H + 0.45 - 4.9 * ft * ft);
        r.m.rotation.z = Math.min(0.25, ft * 0.5) * (r.z > 5 ? 1 : -1);
      }
      glowTex.offset.set(R() * 0.02, t * 0.05);
      // In from black, and to black the moment the roof is down.
      return t < 0.4 ? 1 - t / 0.4 : t > 28.4 ? 1 : 0;
    },
    dispose() {
      scene.remove(added);
      for (const c of ceilings) c.visible = true;
      actors.reset();
      // The planks' material is a copy of the stage ceiling's, with its textures.
      free(added, new Set(Object.values(ceil).filter(v => v instanceof THREE.Texture)));
    },
  };
}
