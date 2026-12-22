// The guard's right hand round the torch, and the sleeve behind it. There is
// no model for it. It is built once here, in the torch's space (the barrel
// along z, the lens at -z, metres), as one mesh with its colours in its
// vertices: a work glove, a knitted cuff and the uniform's sleeve.

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const BARREL = 0.0185; // the torch's grip, in metres round
const GLOVE = '#3b3027',
  PALM = '#57442f',
  CUFF = '#15171c',
  SLEEVE = '#232d45',
  BRASS = '#8a6d2c';

type At = [x: number, y: number, z: number];
// A tube through some points, its radius given at each, rounded off at both ends. Smooth along its length and round.
function limb(points: At[], radii: number[], col: string, sides = 12, steps = 18): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map(p => new THREE.Vector3(...p))),
    frames = curve.computeFrenetFrames(steps, false),
    CAP = 4,
    pos: number[] = [],
    uv: number[] = [],
    idx: number[] = [],
    p = new THREE.Vector3(),
    n = new THREE.Vector3();
  const radius = (u: number): number => {
    const f = u * (radii.length - 1),
      i = Math.min(radii.length - 2, Math.floor(f)),
      t = THREE.MathUtils.smoothstep(f - i, 0, 1),
      a = radii[i] ?? 0,
      b = radii[i + 1] ?? a;
    return a + (b - a) * t;
  };
  // One ring of the tube, at step k, drawn in to `scale` of its radius and pushed `out` along the tube.
  const ring = (k: number, scale: number, out: number): void => {
    const u = k / steps,
      r = radius(u) * scale,
      N = frames.normals[k],
      B = frames.binormals[k],
      T = frames.tangents[k];
    if (!N || !B || !T) return;
    curve.getPointAt(u, p).addScaledVector(T, out);
    for (let s = 0; s <= sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      n.copy(N).multiplyScalar(Math.cos(a)).addScaledVector(B, Math.sin(a));
      pos.push(p.x + n.x * r, p.y + n.y * r, p.z + n.z * r);
      uv.push(s / sides, u);
    }
  };
  for (let c = CAP; c > 0; c--) ring(0, Math.cos((c / CAP) * 1.5), -Math.sin((c / CAP) * 1.5) * radius(0));
  for (let k = 0; k <= steps; k++) ring(k, 1, 0);
  for (let c = 1; c <= CAP; c++) ring(steps, Math.cos((c / CAP) * 1.5), Math.sin((c / CAP) * 1.5) * radius(1));
  const rings = steps + 1 + CAP * 2,
    row = sides + 1;
  for (let k = 0; k < rings - 1; k++)
    for (let s = 0; s < sides; s++) {
      const a = k * row + s,
        b = a + row;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return paint(g, col);
}
function paint(g: THREE.BufferGeometry, col: string): THREE.BufferGeometry {
  const c = new THREE.Color(col).toArray(),
    n = g.getAttribute('position').count;
  g.setAttribute(
    'color',
    new THREE.Float32BufferAttribute(
      Float32Array.from({ length: n * 3 }, (_, i) => c[i % 3] ?? 0),
      3
    )
  );
  return g;
}

// A finger lying round the barrel at z, from the knuckle on the outside (a0, radians round from +x) under to its tip.
function finger(z: number, r: number, a0: number, a1: number, lean: number): THREE.BufferGeometry {
  const pts: At[] = [],
    radii: number[] = [];
  for (let k = 0; k <= 6; k++) {
    const t = k / 6,
      a = a0 + (a1 - a0) * t,
      // Bones are straight: it stands off the barrel at the joints and lies on it between them.
      d = BARREL + r * (0.92 + 0.2 * Math.abs(Math.sin(t * Math.PI * 3)));
    pts.push([Math.cos(a) * d, Math.sin(a) * d, z + lean * t]);
    radii.push(r * (1.06 - 0.24 * t) * (k % 2 ? 0.95 : 1.05));
  }
  return limb(pts, radii, GLOVE);
}

export function createGrip(): THREE.Mesh {
  const parts: THREE.BufferGeometry[] = [];
  // Four fingers from the back of the hand over the top and round the far side.
  for (const [i, r] of [0.0098, 0.0104, 0.01, 0.0088].entries()) parts.push(finger(-0.012 + i * 0.0205, r, 0.55, 3.75, -0.004));
  // The back of the hand and the palm under it, running back to the wrist, and the thumb along the barrel.
  parts.push(
    limb(
      [
        [0.026, 0.0, -0.006],
        [0.031, -0.004, 0.028],
        [0.034, -0.014, 0.062],
        [0.037, -0.026, 0.098],
      ],
      [0.017, 0.0235, 0.0265, 0.0235],
      GLOVE,
      16
    ),
    limb(
      [
        [0.012, -0.024, 0.0],
        [0.017, -0.028, 0.034],
        [0.027, -0.03, 0.076],
      ],
      [0.013, 0.019, 0.021],
      PALM,
      14
    ),
    limb(
      [
        [0.022, 0.016, 0.052],
        [0.008, 0.0285, 0.026],
        [-0.003, 0.0295, -0.004],
        [-0.006, 0.0275, -0.026],
      ],
      [0.014, 0.0118, 0.0108, 0.0092],
      GLOVE
    )
  );
  // The cuff, ribbed, then the sleeve with the folds it falls into, out past the edge of the view.
  const wrist: At = [0.037, -0.026, 0.09],
    elbow: At = [0.15, -0.135, 0.42],
    along = (t: number): At => [wrist[0] + (elbow[0] - wrist[0]) * t, wrist[1] + (elbow[1] - wrist[1]) * t, wrist[2] + (elbow[2] - wrist[2]) * t];
  parts.push(
    limb(
      [along(0), along(0.06), along(0.13)],
      Array.from({ length: 13 }, (_, i) => 0.0265 + (i % 2) * 0.0016),
      CUFF,
      18,
      26
    )
  );
  parts.push(limb([along(0.1), along(0.4), along(0.7), along(1)], [0.031, 0.0345, 0.0325, 0.038, 0.0355, 0.041, 0.039, 0.045, 0.044, 0.048], SLEEVE, 20, 36));
  const button = new THREE.SphereGeometry(0.0052, 10, 8);
  button
    .scale(1, 0.5, 1)
    .translate(...along(0.17))
    .translate(-0.008, 0.032, 0);
  parts.push(paint(button, BRASS));
  // The parts are all indexed and carry the same attributes, so they merge.
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92, userData: { cloth: true } });
  const mesh = new THREE.Mesh(mergeGeometries(parts), mat);
  mesh.name = 'grip';
  mesh.frustumCulled = false; // it is always in view, and small
  return mesh;
}
