// Fire and smoke for the films, drawn by shaders: each is one draw call of many cards, and moves by the reel's clock
// rather than being shuffled every frame, so it rolls and tears upward as fire does.
//
// A flame is a card that turns about its upright to face the camera, with a flame drawn on it from rising noise: wide
// and hot at the root, torn and red at the tips. Blended over what is behind rather than added to it, so a dozen
// overlapping are still flame-coloured, not white. A smoke puff faces the camera every way, rises from its root
// and swells as it goes, lit from below by what it comes off.

import * as THREE from 'three';
import { glowTexture } from '../actors/rig';
import { DT } from '../film';
import { canvas, rand } from '../world/tex';

const NOISE = `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; }
  return v;
}`;

// aLife: when it starts, how long it takes to grow to full, and when it dies down (a large number for never).
const FLAME_VERT = `
attribute vec3 aPos;
attribute vec2 aSize;
attribute float aSeed;
attribute vec3 aLife;
uniform float uTime;
varying vec2 vUv;
varying float vSeed;
varying float vDepth;
void main() {
  float k = smoothstep(0.0, 1.0, (uTime - aLife.x) / max(aLife.y, 0.001)) * (1.0 - smoothstep(aLife.z, aLife.z + 2.0, uTime));
  vec3 right = vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]);
  right = normalize(right + vec3(1e-4, 0.0, 0.0));
  vec2 size = aSize * vec2(mix(0.35, 1.0, k), k);
  vec3 p = aPos + right * position.x * size.x + vec3(0.0, position.y * size.y, 0.0);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  vUv = vec2(position.x + 0.5, position.y);
  vSeed = aSeed;
  vDepth = -mv.z;
}`;
// fogDensity and fogColor are the scene's FogExp2, which three.js sets on a material with fog.
const FLAME_FRAG = `
uniform float uTime;
uniform float uBright;
uniform float fogDensity;
varying vec2 vUv;
varying float vSeed;
varying float vDepth;
${NOISE}
void main() {
  float t = uTime * (0.85 + 0.3 * fract(vSeed * 7.13)) + vSeed * 17.0;
  float y = vUv.y, x = (vUv.x - 0.5) * 2.0;
  // Rising noise is the fire: where it is dense the flame is, and between its tongues there is dark. It is denser at
  // the root and in the middle, and pushed about more the higher it is, as the air it rises in is.
  float w = fbm(vec2(x * 0.9 + vSeed, y * 1.2 - t * 1.1));
  x += (w - 0.5) * 0.9 * y;
  float shape = (1.0 - smoothstep(0.05, 0.9, abs(x) / mix(1.0, 0.4, y))) * smoothstep(0.0, 0.15, y);
  if (shape <= 0.0) discard; // the finer noise is the costly part, and there is nothing here for it
  float n = fbm(vec2(x * 2.6 + vSeed * 13.0, y * 2.4 - t * 2.6));
  float m = fbm(vec2(x * 5.5 - vSeed * 5.0, y * 5.0 - t * 4.3));
  float heat = clamp(shape * 1.2 - y * 1.1 + (n - 0.5) * 1.5 + (m - 0.5) * 0.5, 0.0, 1.0);
  heat = smoothstep(0.05, 0.9, heat);
  vec3 col = mix(vec3(0.25, 0.015, 0.0), vec3(0.85, 0.16, 0.01), smoothstep(0.0, 0.3, heat));
  col = mix(col, vec3(1.0, 0.45, 0.06), smoothstep(0.3, 0.7, heat));
  col = mix(col, vec3(1.0, 0.78, 0.4), smoothstep(0.75, 1.0, heat));
  float fog = exp(-fogDensity * fogDensity * vDepth * vDepth);
  gl_FragColor = vec4(col * uBright, smoothstep(0.0, 0.45, heat) * fog);
}`;

// aRise: how high it goes, how fast, and where in its rise it starts (0 to 1). aFrom: when it starts.
const SMOKE_VERT = `
attribute vec3 aPos;
attribute vec2 aSize;
attribute float aSeed;
attribute vec3 aRise;
attribute float aFrom;
uniform float uTime;
uniform vec2 uWind;
varying vec2 vUv;
varying float vSeed;
varying float vAge;
varying float vDepth;
varying float vOn;
void main() {
  float age = fract(aRise.z + uTime * aRise.y / aRise.x);
  vec3 c = aPos + vec3(uWind.x * age * aRise.x, age * aRise.x, uWind.y * age * aRise.x);
  vOn = smoothstep(aFrom, aFrom + 3.0, uTime);
  float s = mix(aSize.x, aSize.y, sqrt(age)) * step(aFrom, uTime); // none to draw before it starts
  vec4 mv = viewMatrix * vec4(c, 1.0);
  mv.xy += position.xy * s;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy + 0.5;
  vSeed = aSeed;
  vAge = age;
  vDepth = -mv.z;
}`;
const SMOKE_FRAG = `
uniform float uTime;
uniform vec3 uLit;
uniform vec3 uDark;
uniform float uThick;
uniform float fogDensity;
uniform vec3 fogColor;
varying vec2 vUv;
varying float vSeed;
varying float vAge;
varying float vDepth;
varying float vOn;
${NOISE}
void main() {
  vec2 p = vUv - 0.5;
  if (length(p) > 0.7) discard; // past where the noise can reach
  float n = fbm(p * 2.6 + vec2(vSeed * 9.0, vSeed * 3.0 - uTime * 0.15));
  float d = length(p) * 2.0 + (n - 0.5) * 0.8;
  float a = (1.0 - smoothstep(0.35, 1.0, d)) * smoothstep(0.0, 0.12, vAge) * (1.0 - smoothstep(0.55, 1.0, vAge));
  a *= uThick * vOn * (0.6 + 0.6 * n);
  // The bottom of each puff takes the fire's light, and the young ones most.
  vec3 col = mix(uDark, uLit, clamp((1.0 - vUv.y) * (1.0 - vAge) * 1.4 - n * 0.3, 0.0, 1.0));
  float fog = exp(-fogDensity * fogDensity * vDepth * vDepth);
  gl_FragColor = vec4(mix(fogColor, col, fog), a);
}`;

// Many copies of one card, each with its own attributes (name: values and their size), as one draw call. They are
// all placed by the shader, so three.js cannot cull them.
function cards(
  card: THREE.BufferGeometry,
  n: number,
  attrs: Record<string, [Float32Array, number]>,
  material: THREE.ShaderMaterial,
  order: number
): THREE.Mesh {
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = card.index;
  geo.setAttribute('position', card.getAttribute('position'));
  for (const [name, [data, size]] of Object.entries(attrs)) geo.setAttribute(name, new THREE.InstancedBufferAttribute(data, size));
  geo.instanceCount = n;
  material.fog = true;
  material.transparent = true;
  material.depthWrite = false;
  const mesh = new THREE.Mesh(geo, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = order;
  return mesh;
}
const fogUniforms = () => THREE.UniformsUtils.clone(THREE.UniformsLib.fog);

// One flame card's base, size and life.
export interface Tongue {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  from: number;
  grow: number;
  until: number;
}

// The flames for one reel. Every card is given before the first frame; time, the reel's clock, decides which burn.
export function flames(tongues: Tongue[], time: THREE.IUniform<number>, bright = 1.3): THREE.Mesh {
  const r = rand(5),
    n = tongues.length,
    pos = new Float32Array(n * 3),
    size = new Float32Array(n * 2),
    seed = new Float32Array(n),
    life = new Float32Array(n * 3);
  for (const [i, f] of tongues.entries()) {
    pos.set([f.x, f.y, f.z], i * 3);
    size.set([f.w, f.h], i * 2);
    seed[i] = r() * 10;
    life.set([f.from, f.grow, f.until], i * 3);
  }
  const material = new THREE.ShaderMaterial({
    uniforms: { ...fogUniforms(), uTime: time, uBright: { value: bright } },
    vertexShader: FLAME_VERT,
    fragmentShader: FLAME_FRAG,
    side: THREE.DoubleSide,
  });
  // After the smoke, so the smoke does not hide the fire it comes off.
  return cards(new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0), n, { aPos: [pos, 3], aSize: [size, 2], aSeed: [seed, 1], aLife: [life, 3] }, material, 2);
}

// A fire's worth of cards: tall ones in the middle of its footprint, lower ones round them, and a wide dim one behind
// to join them up. w: how wide the fire is; h: how tall its tallest flames.
export function blaze(x: number, y: number, z: number, w: number, h: number, from = 0, grow = 2, until = 1e6): Tongue[] {
  const r = rand(Math.round(x * 131 + z * 71 + w * 13)),
    n = Math.max(2, Math.round(w / 0.7)),
    out: Tongue[] = [{ x, y, z, w: w * 1.1, h: h * 0.55, from, grow, until }];
  for (let i = 0; i < n; i++) {
    const a = r() * Math.PI * 2,
      d = Math.sqrt(r()) * w * 0.45,
      mid = 1 - d / (w * 0.5);
    out.push({
      x: x + Math.cos(a) * d,
      y,
      z: z + Math.sin(a) * d,
      w: w * (0.3 + r() * 0.25),
      h: h * (0.45 + 0.55 * mid) * (0.75 + r() * 0.4),
      from: from + r() * grow * 0.4,
      grow,
      until,
    });
  }
  return out;
}

// A column of smoke: puffs from a root of radius `spread`, rising `high` metres at `speed`, from `width` across at the
// root to `swell` across at the top.
export interface Plume {
  x: number;
  y: number;
  z: number;
  spread: number;
  high: number;
  speed: number;
  width: number;
  swell: number;
  puffs: number;
  from?: number;
}
// lit: the colour of smoke just off the fire; dark: of the rest. wind: how far it leans, in x and z, for each metre up.
export function smoke(plumes: Plume[], time: THREE.IUniform<number>, look: { lit: number; dark: number; thick: number; wind: [number, number] }): THREE.Mesh {
  const r = rand(11),
    n = plumes.reduce((s, p) => s + p.puffs, 0),
    pos = new Float32Array(n * 3),
    size = new Float32Array(n * 2),
    seed = new Float32Array(n),
    rise = new Float32Array(n * 3),
    from = new Float32Array(n);
  let i = 0;
  for (const p of plumes)
    for (let j = 0; j < p.puffs; j++, i++) {
      const a = r() * Math.PI * 2,
        d = Math.sqrt(r()) * p.spread;
      pos.set([p.x + Math.cos(a) * d, p.y, p.z + Math.sin(a) * d], i * 3);
      size.set([p.width * (0.7 + r() * 0.6), p.swell * (0.7 + r() * 0.6)], i * 2);
      seed[i] = r() * 10;
      rise.set([p.high * (0.7 + r() * 0.5), p.speed * (0.8 + r() * 0.4), (j + r()) / p.puffs], i * 3);
      from[i] = p.from ?? -10;
    }
  const material = new THREE.ShaderMaterial({
    uniforms: {
      ...fogUniforms(),
      uTime: time,
      uWind: { value: new THREE.Vector2(...look.wind) },
      uLit: { value: new THREE.Color(look.lit) },
      uDark: { value: new THREE.Color(look.dark) },
      uThick: { value: look.thick },
    },
    vertexShader: SMOKE_VERT,
    fragmentShader: SMOKE_FRAG,
  });
  return cards(new THREE.PlaneGeometry(1, 1), n, { aPos: [pos, 3], aSize: [size, 2], aSeed: [seed, 1], aRise: [rise, 3], aFrom: [from, 1] }, material, 1);
}

// Sparks going up off a fire until `top`, each started again by spawn: where, and if it is the first time (so they
// can start part way up, not all together). speed: the slowest, and the fastest up to `spread` times that.
export function embers(
  n: number,
  spawn: (at: THREE.Vector3, first: boolean) => void,
  o: { top: number; speed: number; spread: number; wind: number; jitter: number; size: number; rgb: string; glow: number }
): { points: THREE.Points; step(): void } {
  const r = rand(17),
    pos = new Float32Array(n * 3),
    vel = new Float32Array(n),
    at = new THREE.Vector3(),
    reset = (i: number, first = false): void => {
      spawn(at, first);
      pos.set([at.x, at.y, at.z], i * 3);
      vel[i] = o.speed * (1 + r() * o.spread);
    };
  for (let i = 0; i < n; i++) reset(i, true);
  const attr = new THREE.BufferAttribute(pos, 3),
    points = new THREE.Points(
      new THREE.BufferGeometry().setAttribute('position', attr),
      new THREE.PointsMaterial({ map: glowTexture(0.4, o.rgb, o.glow), size: o.size, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true })
    );
  return {
    points,
    step() {
      for (let i = 0; i < n; i++) {
        pos[i * 3 + 1] = (pos[i * 3 + 1] ?? 0) + (vel[i] ?? 1) * DT;
        pos[i * 3] = (pos[i * 3] ?? 0) + o.wind * DT + (r() - 0.5) * o.jitter;
        if ((pos[i * 3 + 1] ?? 0) > o.top) reset(i);
      }
      attr.needsUpdate = true;
    },
  };
}

// A sheet of fire seen through smoke or from above: hot spots on a dark ground, tiling, to scroll. size: the spots'
// smallest radius in pixels, and how much larger they go. A third are `hot`, the rest `warm`.
export function fireGlow(o: { ground: string; spots: number; size: [number, number]; hot: string; warm: string; edge: string }): THREE.CanvasTexture {
  const c = canvas(128, 128),
    r = rand(9);
  c.fillStyle = o.ground;
  c.fillRect(0, 0, 128, 128);
  c.globalCompositeOperation = 'lighter';
  for (let i = 0; i < o.spots; i++) {
    const x = r() * 128,
      y = r() * 128,
      g = c.createRadialGradient(x, y, 0, x, y, o.size[0] + r() * o.size[1]);
    g.addColorStop(0, r() < 0.3 ? o.hot : o.warm);
    g.addColorStop(1, o.edge);
    c.fillStyle = g;
    c.fillRect(0, 0, 128, 128);
  }
  const t = new THREE.CanvasTexture(c.canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
