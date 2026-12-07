// The churchyard at dawn after the fifth night, where the crew take flowers to Wes's grave beside Amy's. A scene of
// its own, painted with world/tex.ts as the building is, with the guard model (actors/guard.ts) for each guard in the
// run. Down from the sky through a bare tree, the crew up the path through the mist, the two stones, the flowers set
// down, and away. The names and dates are cut in the stones; nothing else in it is written.

import { angDiff } from '@thick-shift/sim/map';
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { handOn, standIn } from '../actors/guard';
import { buildRig, type Rig } from '../actors/rig';
import { instance, loadActor } from '../assets';
import { ease, free, path, puffTex, type Reel, type Shoot, type Shot, span } from '../film';
import { canvas, cycle, FIELD, fbm, type Maps, paint, rand } from '../world/tex';

const R = rand(31);
const SUN = new THREE.Vector3(0.35, 0.12, 1).normalize(), // low, behind the crew as they come up the path
  HORIZON = new THREE.Color(0xb08878),
  ZENITH = new THREE.Color(0x1e2a40),
  MIST = new THREE.Color(0x5c6472);
// Made when the reel is, not when three/app.ts loads.
let noise: Float32Array | undefined, grain: Float32Array | undefined;
const NOISE = (): Float32Array => (noise ??= fbm(FIELD, 6, 4, 3)),
  GRAIN = (): Float32Array => (grain ??= fbm(FIELD, 90, 1, 5));
// Where the two graves are: Wes's, and Amy's smaller one beside it. Their faces look down the path (+z).
const WES = new THREE.Vector3(-0.55, 0, 0),
  AMY = new THREE.Vector3(0.75, 0, 0.1);

/* ---------- surfaces ---------- */

const mat = (m: Maps, repeat: number, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial => {
  for (const t of [m.map, m.normalMap, m.roughnessMap]) t.repeat.set(repeat, repeat);
  return new THREE.MeshStandardMaterial({ ...m, ...extra });
};
const grass = () =>
  paint({ col: '#4d5a34', rough: 0.95, bump: 1.4, seed: 101 }, p => {
    p.wash(NOISE(), 0.3, 0.8, '#6b7040', 0.6, null, null);
    p.wash(NOISE(), 0.6, 0.9, '#3a4428', 0.5, 0.45, null);
    for (let i = 0; i < 2600; i++) {
      const x = p.rnd() * p.s,
        y = p.rnd() * p.s,
        l = 4 + p.rnd() * 9;
      p.line(
        [
          [x, y],
          [x + (p.rnd() - 0.5) * 4, y - l],
        ],
        1.2,
        p.rnd() < 0.5 ? '#7d8a4e' : '#2f3a22',
        0.6,
        null,
        0.7
      );
    }
  });
const gravel = () =>
  paint({ col: '#77736b', rough: 0.9, bump: 2.2, seed: 102 }, p => {
    for (let i = 0; i < 1800; i++) p.blob(p.rnd() * p.s, p.rnd() * p.s, 3 + p.rnd() * 5, p.rnd() < 0.5 ? '#8d8a80' : '#5a5650', 0.8, 0.5 + p.rnd() * 0.3, null);
    p.wash(NOISE(), 0.5, 0.9, '#4a5030', 0.4, null, null); // moss creeping in from the edges
  });
const granite = (seed: number, lichen: number) =>
  paint({ col: '#8a8a86', rough: 0.85, bump: 1.6, seed }, p => {
    p.wash(GRAIN(), 0.2, 0.9, '#6e6e6a', 0.8, 0.48, null);
    p.speck(3000, ['#4a4a48', '#b8b8b2', '#2e2e2c'], 2, 0.8);
    p.wash(NOISE(), 0.5, 0.85, '#3e3a30', 0.5, null, 0.95); // weather down the face
    for (let i = 0; i < lichen; i++) p.blob(p.rnd() * p.s, p.rnd() * p.s, 8 + p.rnd() * 26, p.rnd() < 0.6 ? '#b7b071' : '#9aa088', 0.7, 0.55, null);
  });
const bark = () =>
  paint({ col: '#3a3430', rough: 1, bump: 2.6, seed: 103 }, p => {
    for (let i = 0; i < 90; i++) {
      const x = p.rnd() * p.s;
      p.line(
        [
          [x, 0],
          [x + (p.rnd() - 0.5) * 30, p.s],
        ],
        2 + p.rnd() * 5,
        '#1e1a18',
        0.3,
        null,
        0.8
      );
    }
    p.wash(NOISE(), 0.5, 0.9, '#5a6048', 0.5, null, null);
  });
const stone = () =>
  paint({ col: '#77746e', rough: 0.95, bump: 1.8, seed: 104 }, p => {
    const rows = 10;
    for (let y = 0; y < rows; y++)
      for (let x = 0; x < 5; x++) {
        const w = p.s / 5,
          h = p.s / rows;
        p.fill(x * w + (y % 2) * (w / 2) + 2, y * h + 2, w - 4, h - 4, p.rnd() < 0.5 ? '#827f78' : '#6a6862', 0.6, null);
      }
    p.wash(NOISE(), 0.5, 0.9, '#3c3a32', 0.6, null, null);
  });

// A headstone's outline, from the ground: arched, shouldered or square.
function outline(kind: number, w: number, h: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0);
  s.lineTo(w / 2, 0);
  if (kind === 0) {
    s.lineTo(w / 2, h - w / 2);
    s.absarc(0, h - w / 2, w / 2, 0, Math.PI, false);
  } else if (kind === 1) {
    s.lineTo(w / 2, h * 0.82);
    s.quadraticCurveTo(w / 2, h, w * 0.2, h);
    s.lineTo(-w * 0.2, h);
    s.quadraticCurveTo(-w / 2, h, -w / 2, h * 0.82);
  } else {
    s.lineTo(w / 2, h);
    s.lineTo(-w / 2, h);
  }
  s.lineTo(-w / 2, 0);
  return s;
}
// The face of a named stone: its granite with the lines cut in, mapped once across the face.
function face(lines: [string, number][], seed: number): THREE.MeshStandardMaterial {
  const m = paint({ col: '#8a8a86', rough: 0.8, bump: 3.2, seed }, p => {
    p.wash(GRAIN(), 0.2, 0.9, '#6e6e6a', 0.8, 0.48, null);
    p.speck(2600, ['#4a4a48', '#b8b8b2'], 2, 0.8);
    p.wash(NOISE(), 0.55, 0.85, '#4a463a', 0.45, null, 0.95);
    for (const [i, [str, size]] of lines.entries())
      p.text(str, p.s / 2, p.s * 0.3 + i * p.s * 0.13 + (i ? p.s * 0.04 : 0), `600 ${size}px Georgia, serif`, '#3a3a38', 0.18, 0.9);
    for (let i = 0; i < 6; i++) p.blob(p.rnd() * p.s, p.s * (0.75 + p.rnd() * 0.25), 10 + p.rnd() * 20, '#a8a46c', 0.6, 0.55, null);
  });
  return new THREE.MeshStandardMaterial(m);
}

/* ---------- the place ---------- */

function sky(): THREE.Mesh {
  const geo = new THREE.SphereGeometry(70, 48, 24),
    pos = geo.getAttribute('position'),
    col = new Float32Array(pos.count * 3),
    d = new THREE.Vector3(),
    c = new THREE.Color(),
    sun = new THREE.Color(0xffd9a0);
  for (let i = 0; i < pos.count; i++) {
    d.fromBufferAttribute(pos, i).normalize();
    c.lerpColors(HORIZON, ZENITH, Math.min(1, Math.max(0, d.y) ** 0.6));
    c.lerp(sun, Math.max(0, d.dot(SUN)) ** 24 * 0.9 + Math.max(0, d.dot(SUN)) ** 4 * 0.25);
    c.lerp(MIST, Math.min(1, Math.max(0, (0.1 - d.y) / 0.14)) ** 1.5); // into the mist, which hides where the ground ends
    col.set([c.r, c.g, c.b], i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
  m.renderOrder = -1;
  return m;
}

// A bare tree: limbs that fork and thin out to twigs, one merged mesh.
function tree(x: number, z: number, height: number, seed: number, mat: THREE.Material): THREE.Mesh {
  const r = rand(seed),
    parts: THREE.BufferGeometry[] = [],
    up = new THREE.Vector3(0, 1, 0),
    q = new THREE.Quaternion();
  const limb = (from: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, depth: number): void => {
    const g = new THREE.CylinderGeometry(rad * 0.62, rad, len, depth > 3 ? 7 : 4, 1, true);
    q.setFromUnitVectors(up, dir);
    g.translate(0, len / 2, 0)
      .applyQuaternion(q)
      .translate(from.x, from.y, from.z);
    parts.push(g);
    if (depth === 0) return;
    const end = from.clone().addScaledVector(dir, len),
      n = depth > 5 ? 2 : 3;
    for (let i = 0; i < n; i++) {
      const d = dir
        .clone()
        .add(new THREE.Vector3(r() - 0.5, (r() - 0.2) * 0.7, r() - 0.5).multiplyScalar(1.3))
        .normalize();
      limb(end, d, len * (0.62 + r() * 0.2), rad * 0.62, depth - 1);
    }
  };
  limb(new THREE.Vector3(x, -0.3, z), new THREE.Vector3(r() * 0.2 - 0.1, 1, r() * 0.2 - 0.1).normalize(), height * 0.34, height * 0.03, 7);
  const m = new THREE.Mesh(mergeGeometries(parts), mat);
  m.castShadow = true;
  for (const g of parts) g.dispose();
  return m;
}

function church(mat: THREE.Material): THREE.Group {
  const g = new THREE.Group(),
    roof = new THREE.Shape([new THREE.Vector2(-4.4, 0), new THREE.Vector2(4.4, 0), new THREE.Vector2(0, 3.6)]),
    add = (geo: THREE.BufferGeometry, x: number, y: number, z: number): void => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      g.add(m);
    };
  add(new THREE.BoxGeometry(8, 6.5, 17), 0, 3.25, 0);
  add(new THREE.ExtrudeGeometry(roof, { depth: 17, bevelEnabled: false }).translate(0, 6.5, -8.5), 0, 0, 0);
  add(new THREE.BoxGeometry(3.6, 15, 3.6), 0, 7.5, 9.6);
  add(new THREE.ConeGeometry(2.7, 8, 4).rotateY(Math.PI / 4), 0, 19, 9.6);
  return g;
}

function bouquet(): THREE.Group {
  const g = new THREE.Group(),
    stemMat = new THREE.MeshStandardMaterial({ color: 0x4a6a32, roughness: 0.8 }),
    stemGeo = new THREE.CylinderGeometry(0.004, 0.004, 0.36),
    wrap = new THREE.Mesh(
      new THREE.ConeGeometry(0.075, 0.24, 18, 1, true),
      new THREE.MeshStandardMaterial({ color: 0xc8b89a, roughness: 0.95, side: THREE.DoubleSide })
    ),
    blooms = [0xf4f1e8, 0xf6e7a8, 0xe9b8c4, 0xf4f1e8].map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.7 }));
  wrap.rotation.x = Math.PI;
  wrap.position.y = 0.12;
  g.add(wrap);
  for (let i = 0; i < 16; i++) {
    const a = i * 2.4, // round the dome by the golden angle
      rr = 0.012 * Math.sqrt(i) + R() * 0.01,
      stem = new THREE.Mesh(stemGeo, stemMat),
      head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.026 + R() * 0.012, 2), cycle(blooms, i));
    stem.position.set(Math.cos(a) * rr * 0.5, 0.18, Math.sin(a) * rr * 0.5);
    head.position.set(Math.cos(a) * rr, 0.33 - rr * 0.8 + R() * 0.02, Math.sin(a) * rr);
    g.add(stem, head);
  }
  return g;
}

/* ---------- the reel ---------- */

export function yardReel(set: Shoot): Reel {
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2(MIST, 0.026);
  scene.background = MIST;
  const dome = sky();
  scene.add(dome);
  const hemi = new THREE.HemisphereLight(0x8a98b4, 0x262c1e, 0.5),
    sunLight = new THREE.DirectionalLight(0xffc890, 1);
  sunLight.position.copy(SUN).multiplyScalar(30);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  Object.assign(sunLight.shadow.camera, { left: -14, right: 14, top: 14, bottom: -14, near: 1, far: 70 });
  sunLight.shadow.bias = -0.0005;
  scene.add(hemi, sunLight);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(170, 170), mat(grass(), 60));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);

  // The path up from the gate to the graves, a strip of gravel along the line the crew walk.
  const walk = path([2.6, 0, 26], [2.1, 0, 17], [1.2, 0, 9], [0.3, 0, 3.4], [0.1, 0, 1.3]);
  {
    const N = 60,
      pos: number[] = [],
      uv: number[] = [],
      idx: number[] = [],
      p = new THREE.Vector3(),
      t = new THREE.Vector3();
    for (let i = 0; i <= N; i++) {
      walk.getPointAt(Math.min(1, (i / N) * 1.02), p);
      walk.getTangentAt(Math.min(1, i / N), t);
      const sx = -t.z * 0.75,
        sz = t.x * 0.75;
      pos.push(p.x - sx, 0.012, p.z - sz, p.x + sx, 0.012, p.z + sz);
      uv.push(0, i * 0.5, 1, i * 0.5);
      if (i) idx.push(i * 2 - 2, i * 2, i * 2 - 1, i * 2 - 1, i * 2, i * 2 + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    geo.computeVertexNormals();
    const strip = new THREE.Mesh(geo, mat(gravel(), 1));
    strip.receiveShadow = true;
    scene.add(strip);
  }

  // The stones: rows of old ones on both sides of the path, leaning, and the two.
  const graniteMats = [mat(granite(201, 18), 1.6), mat(granite(202, 40), 1.6), mat(granite(203, 6), 1.6)];
  const stoneAt = (x: number, z: number, kind: number, w: number, h: number, m: THREE.Material, lean: number, yaw = (R() - 0.5) * 0.12): THREE.Mesh => {
    const geo = new THREE.ExtrudeGeometry(outline(kind, w, h), { depth: 0.13, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 2 });
    geo.translate(0, 0, -0.065);
    const s = new THREE.Mesh(geo, m);
    s.position.set(x, -0.04, z);
    s.rotation.set(lean, yaw, (R() - 0.5) * lean);
    s.castShadow = s.receiveShadow = true;
    scene.add(s);
    return s;
  };
  const alongPath = walk.getSpacedPoints(40);
  for (let row = -12; row < 22; row += 2.6)
    for (let x = -15; x < 16; x += 1.9 + R() * 0.6) {
      const onPath = alongPath.some(p => Math.hypot(p.x - x, p.z - row) < 2.2),
        atGraves = Math.abs(x) < 2.6 && Math.abs(row) < 2;
      if (onPath || atGraves || R() < 0.22) continue;
      stoneAt(
        x + (R() - 0.5) * 0.7,
        row + (R() - 0.5) * 1.1,
        Math.floor(R() * 3),
        0.5 + R() * 0.35,
        0.6 + R() * 0.6,
        cycle(graniteMats, Math.floor(R() * 3)),
        (R() - 0.5) * 0.25
      );
    }
  // Wes's and Amy's, with their faces cut. ExtrudeGeometry's groups: 0 the front and back, 1 the sides.
  const named = (at: THREE.Vector3, kind: number, w: number, h: number, lines: [string, number][], seed: number): void => {
    const s = stoneAt(at.x, at.z, kind, w, h, cycle(graniteMats, 0), 0.02, 0),
      f = new THREE.Mesh(new THREE.ShapeGeometry(outline(kind, w * 0.97, h * 0.97)), face(lines, seed));
    const uv = f.geometry.getAttribute('uv');
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / w + 0.5, uv.getY(i) / h);
    f.position.set(0, h * 0.015, 0.079);
    f.receiveShadow = true;
    s.add(f);
  };
  named(
    WES,
    0,
    0.78,
    1.15,
    [
      ['WESLEY JAMES HALE', 32],
      ['3 MARCH 1977', 28],
      ['19 NOVEMBER 2007', 28],
    ],
    301
  );
  named(
    AMY,
    0,
    0.5,
    0.72,
    [
      ['AMY HALE', 50],
      ['AGED FIVE', 36],
      ['JUNE 1987', 36],
    ],
    302
  );

  const barkMat = mat(bark(), 1);
  for (const [x, z, h, seed] of [
    [-3.4, -3.2, 15, 1],
    [8.5, 9, 11, 2],
    [-10, 13, 12, 3],
    [11, -7, 13, 4],
    [-14, -2, 10, 5],
  ] as const)
    scene.add(tree(x, z, h, seed, barkMat));
  const kirk = church(mat(stone(), 2));
  kirk.position.set(-9, 0, -40);
  kirk.rotation.y = 0.25;
  scene.add(kirk);

  // Mist lying in the grass: layers of it, drifting, and a few banks low along the path for the shots down there.
  const mistTex = (() => {
    const c = canvas(FIELD),
      img = c.createImageData(FIELD, FIELD),
      field = NOISE();
    for (let i = 0; i < FIELD * FIELD; i++) {
      const a = Math.min(1, Math.max(0, ((field[i] ?? 0) - 0.3) / 0.45));
      img.data.set([170, 178, 192, a * a * 190], i * 4);
    }
    c.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(c.canvas);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(3, 3);
    return t;
  })();
  const layers = [0.12, 0.4, 0.75, 1.15].map(y => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(110, 110),
      new THREE.MeshBasicMaterial({ map: mistTex.clone(), transparent: true, depthWrite: false, side: THREE.DoubleSide })
    );
    m.rotation.x = -Math.PI / 2;
    m.position.y = y;
    scene.add(m);
    return m;
  });
  const bankMat = new THREE.SpriteMaterial({ map: puffTex('170,178,192', 0.5, 8), depthWrite: false, transparent: true }),
    banks = Array.from({ length: 24 }, () => {
      const s = new THREE.Sprite(bankMat),
        x = 1 + (R() - 0.5) * 16;
      s.position.set(x, 0.25 + R() * 0.6, -4 + R() * 30);
      s.scale.set(5 + R() * 5, 1.2 + R() * 1, 1);
      scene.add(s);
      return { s, x };
    });

  // The crew: a guard model for each guard in the run, in file up the path, then round the graves. The first carries
  // the flowers.
  const crew = Math.max(1, Math.min(4, set.S.players.length));
  const STAND: [number, number, number][] = [
    [0.1, 1.25, Math.PI],
    [-1.25, 2.3, Math.PI - 0.25],
    [1.45, 2.4, Math.PI + 0.25],
    [0.15, 3.3, Math.PI],
  ];
  const flowers = bouquet(),
    LAID = new THREE.Vector3(0.12, 0.02, 0.48),
    dropFrom = new THREE.Vector3();
  type Walker = { g: THREE.Group; rig: Rig; hand: THREE.Object3D | null };
  const walkers: Walker[] = [];
  const dress = (model: THREE.Object3D): void => {
    for (const w of walkers) w.g.removeFromParent();
    walkers.length = 0;
    for (let i = 0; i < crew; i++) {
      const g = new THREE.Group(),
        m = i ? instance(model) : model;
      m.traverse(o => {
        o.castShadow = true;
        if (o instanceof THREE.Mesh && /lamp/.test(String((o.material as THREE.Material).name))) o.visible = false; // torches off: it is light
      });
      g.add(m);
      scene.add(g);
      walkers.push({ g, rig: buildRig(m), hand: i ? null : handOn(m) });
    }
    walkers[0]?.hand?.add(flowers);
    flowers.position.set(0, -0.05, 0.06);
    flowers.rotation.set(-0.3, 0, 0);
  };
  dress(standIn());
  loadActor('guard').then(src => {
    if (src) dress(instance(src));
  });
  const DOWN = 20.6, // when the flowers start down
    ARRIVE = 17.5, // when the first is at the graves
    START = 2.6,
    GAP = 1.6, // metres apart in file
    LONG = walk.getLength(),
    SPEED = LONG / (ARRIVE - START);
  const at = new THREE.Vector3(),
    tan = new THREE.Vector3();
  function pose(t: number): void {
    for (const [i, w] of walkers.entries()) {
      const rig = w.rig,
        stand = cycle(STAND, i),
        d = (t - START) * SPEED - i * GAP,
        u = THREE.MathUtils.clamp(d / LONG, 0, 1),
        // The last stretch from the path's end to where each stands.
        over = THREE.MathUtils.clamp((d - LONG) / 1.4, 0, 1);
      walk.getPointAt(u, at);
      walk.getTangentAt(u, tan);
      const yaw = Math.atan2(tan.x, tan.z),
        turn = angDiff(stand[2], yaw);
      w.g.position.set(at.x + (stand[0] - at.x) * ease(over), 0, at.z + (stand[1] - at.z) * ease(over));
      w.g.rotation.y = yaw + turn * ease(over);
      // A stride for the ground covered, so the feet keep up with it.
      const moving = d > 0 && over < 1 ? 1 : 0,
        A = 0.42 * moving,
        c = Math.sin((i * 0.37 + 0.55 * THREE.MathUtils.clamp(d, 0, LONG + 1.4)) * Math.PI * 2);
      rig.leg_L.rx += c * A;
      rig.leg_R.rx -= c * A;
      rig.arm_R.rx -= c * A * 0.6;
      rig.arm_L.rx += i ? c * A * 0.6 : -0.45; // the first carries the flowers in front
      rig.body.py += Math.abs(c) * 0.025 * moving;
      // Heads down at the graves.
      const still = span(t, ARRIVE + 0.5 + i * 0.6, ARRIVE + 2 + i * 0.6);
      rig.head.rx += 0.38 * ease(still);
      if (i === 0) {
        // The model has no knees, so the flowers go down in a close shot of the grass (the fifth shot) with the hand
        // out of it: off the hand there, and down to the stones.
        rig.arm_L.rx += 0.45 * span(t, 21.6, 22.4); // empty-handed after
        if (t > DOWN && flowers.parent !== scene) {
          scene.attach(flowers);
          dropFrom.set(LAID.x + 0.08, 0.75, LAID.z + 0.12);
        }
        if (flowers.parent === scene) {
          const k = ease(span(t, DOWN, DOWN + 1.4));
          flowers.position.lerpVectors(dropFrom, LAID, k);
          flowers.rotation.set((-Math.PI / 2 + 0.25) * ease(span(t, DOWN + 0.6, DOWN + 1.4)), 0.4 * k, 0);
        }
      }
      rig.apply();
    }
  }

  // The shots.
  const descend = path([-0.6, 10, 0.4], [-0.4, 7, 1.4], [0, 4, 2.8], [0.6, 1.9, 4.4]);
  const rise = path([1.6, 1.4, 4.4], [3, 4, 9], [5.5, 10, 17], [7, 16, 24]);
  // mist: how much of the lying mist shows; close to the ground its layers would be grey slabs across the picture.
  const SHOTS: (Shot & { mist?: number })[] = [
    {
      to: 6.4, // down out of the sky through the branches
      fov: 50,
      pose: (k, _t, v, look) => {
        descend.getPoint(ease(k), v);
        look.set(-3 + 4.6 * ease(k), 15 - 14.1 * ease(span(k, 0, 0.75)), 6 + 12 * k);
      },
    },
    {
      to: 12.8, // the crew up the path through the mist, against the sun
      fov: 40,
      pose: (k, t, v, look) => {
        v.set(3.2 - 0.3 * k, 0.55, 6.6 - 1.2 * k);
        walk.getPointAt(THREE.MathUtils.clamp(((t - START) * SPEED) / LONG, 0, 1), look).setY(1.2); // the first of them
      },
    },
    {
      to: 18.2, // the stones
      fov: 34,
      mist: 0.25,
      pose: (k, _t, v, look) => {
        v.set(-1.5 + 2.6 * ease(k), 0.62 - 0.12 * k, 1.35 - 0.1 * k);
        look.set(-0.7 + 1.5 * ease(k), 0.62 - 0.1 * k, 0);
      },
    },
    {
      to: DOWN, // at the graves, heads down
      fov: 36,
      pose: (k, _t, v, look) => {
        v.set(2.6 - 0.2 * k, 1.1, 3.6 - 0.2 * k);
        look.set(0, 0.75, 0.6);
      },
    },
    {
      to: 24.4, // the flowers set down, close in the grass
      fov: 30,
      mist: 0.15,
      pose: (k, _t, v, look) => {
        v.set(1.05 - 0.1 * k, 0.2, 1.15 - 0.05 * k);
        look.set(LAID.x - 0.1, 0.16, LAID.z - 0.1);
      },
    },
    {
      to: 31.5, // up and away
      fov: 44,
      pose: (k, _t, v, look) => {
        rise.getPoint(ease(k), v);
        look.set(0.1, 0.5 - 0.5 * k, 0.6 + 2 * k);
      },
    },
  ];

  return {
    scene,
    shots: SHOTS,
    frame(t, at) {
      const shot = SHOTS[at];
      pose(t);
      dome.position.copy(set.eye.position); // inside the far plane wherever the camera goes
      for (const [i, m] of layers.entries()) {
        m.material.map?.offset.set(t * 0.004 * (i + 1), t * 0.002);
        m.material.opacity = (0.5 - i * 0.1) * (shot?.mist ?? 1);
      }
      // Banks of it are for the low shots; from up high they would be balls of cotton.
      for (const { s, x } of banks) s.position.x = x + t * 0.15;
      bankMat.opacity = 0.16 * (1 - span(t, 24.4, 25.6)) * (t < 5 ? 0 : 1);
      // The sun gets up as it ends.
      sunLight.intensity = 0.9 + span(t, 22, 31) * 0.6;
      return t < 1.2 ? 1 - t / 1.2 : t > 29.8 ? span(t, 29.8, 31.2) : 0;
    },
    dispose() {
      // The crew share their geometry and materials with the game's guards (assets.ts instance): not those.
      for (const w of walkers) w.g.removeFromParent();
      free(scene);
      sunLight.shadow.dispose();
    },
  };
}
