// Fire and smoke for the films, drawn by shaders: each is one draw call of many cards, and moves by the reel's clock
// rather than being shuffled every frame, so it rolls and tears upward as fire does.
//
// A flame is a card that turns about its upright to face the camera, with a flame drawn on it from rising noise: wide
// and hot at the root, torn and red at the tips. Blended over what is behind rather than added to it, so a dozen
// overlapping are still flame-coloured, not white. A smoke puff faces the camera every way, rises from its root
// and swells as it goes, lit from below by what it comes off.

import * as THREE from 'three';
import { rand } from '../world/tex';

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
const FLAME_FRAG = `
uniform float uTime;
uniform float uFog;
uniform float uBright;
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
  float n = fbm(vec2(x * 2.6 + vSeed * 13.0, y * 2.4 - t * 2.6));
  float m = fbm(vec2(x * 5.5 - vSeed * 5.0, y * 5.0 - t * 4.3));
  float shape = (1.0 - smoothstep(0.05, 0.9, abs(x) / mix(1.0, 0.4, y))) * smoothstep(0.0, 0.15, y + (m - 0.5) * 0.1);
  float heat = clamp(shape * 1.2 - y * 1.1 + (n - 0.5) * 1.5 + (m - 0.5) * 0.5, 0.0, 1.0);
  heat = smoothstep(0.05, 0.9, heat);
  vec3 col = mix(vec3(0.25, 0.015, 0.0), vec3(0.85, 0.16, 0.01), smoothstep(0.0, 0.3, heat));
  col = mix(col, vec3(1.0, 0.45, 0.06), smoothstep(0.3, 0.7, heat));
  col = mix(col, vec3(1.0, 0.78, 0.4), smoothstep(0.75, 1.0, heat));
  float fog = exp(-uFog * uFog * vDepth * vDepth);
  gl_FragColor = vec4(col * uBright, smoothstep(0.0, 0.45, heat) * fog);
}`;

// aRise: how high it goes, how fast, and where in its rise it starts (0 to 1).
const SMOKE_VERT = `
attribute vec3 aPos;
attribute vec2 aSize;
attribute float aSeed;
attribute vec3 aRise;
attribute vec2 aLife;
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
  float s = mix(aSize.x, aSize.y, sqrt(age));
  vec4 mv = viewMatrix * vec4(c, 1.0);
  mv.xy += position.xy * s;
  gl_Position = projectionMatrix * mv;
  vUv = position.xy + 0.5;
  vSeed = aSeed;
  vAge = age;
  vDepth = -mv.z;
  vOn = smoothstep(aLife.x, aLife.x + aLife.y, uTime);
}`;
const SMOKE_FRAG = `
uniform float uTime;
uniform float uFog;
uniform vec3 uFogCol;
uniform vec3 uLit;
uniform vec3 uDark;
uniform float uThick;
varying vec2 vUv;
varying float vSeed;
varying float vAge;
varying float vDepth;
varying float vOn;
${NOISE}
void main() {
  vec2 p = vUv - 0.5;
  float n = fbm(p * 2.6 + vec2(vSeed * 9.0, vSeed * 3.0 - uTime * 0.15));
  float d = length(p) * 2.0 + (n - 0.5) * 0.8;
  float a = (1.0 - smoothstep(0.35, 1.0, d)) * smoothstep(0.0, 0.12, vAge) * (1.0 - smoothstep(0.55, 1.0, vAge));
  a *= uThick * vOn * (0.6 + 0.6 * n);
  // The bottom of each puff takes the fire's light, and the young ones most.
  vec3 col = mix(uDark, uLit, clamp((1.0 - vUv.y) * (1.0 - vAge) * 1.4 - n * 0.3, 0.0, 1.0));
  float fog = exp(-uFog * uFog * vDepth * vDepth);
  gl_FragColor = vec4(mix(uFogCol, col, fog), a);
}`;

// One flame card's place, size and life. at is the base of it.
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

// The flames for one reel. Every card is given before the first frame; time decides which are burning.
export function flames(tongues: Tongue[], bright = 1.3): { mesh: THREE.Mesh; uniforms: { uTime: THREE.IUniform<number>; uFog: THREE.IUniform<number> } } {
  const r = rand(5),
    n = tongues.length,
    geo = new THREE.InstancedBufferGeometry(),
    card = new THREE.PlaneGeometry(1, 1).translate(0, 0.5, 0),
    pos = new Float32Array(n * 3),
    size = new Float32Array(n * 2),
    seed = new Float32Array(n),
    life = new Float32Array(n * 3);
  geo.index = card.index;
  geo.setAttribute('position', card.getAttribute('position'));
  for (const [i, f] of tongues.entries()) {
    pos.set([f.x, f.y, f.z], i * 3);
    size.set([f.w, f.h], i * 2);
    seed[i] = r() * 10;
    life.set([f.from, f.grow, f.until], i * 3);
  }
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 2));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));
  geo.setAttribute('aLife', new THREE.InstancedBufferAttribute(life, 3));
  geo.instanceCount = n;
  const uniforms = { uTime: { value: 0 }, uFog: { value: 0 }, uBright: { value: bright } },
    mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({
        uniforms,
        vertexShader: FLAME_VERT,
        fragmentShader: FLAME_FRAG,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      })
    );
  mesh.frustumCulled = false;
  mesh.renderOrder = 2; // after the smoke, so the smoke does not hide the fire it comes off
  return { mesh, uniforms };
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
export function smoke(plumes: Plume[], look: { lit: number; dark: number; fog: number; thick: number }) {
  const r = rand(11),
    n = plumes.reduce((s, p) => s + p.puffs, 0),
    geo = new THREE.InstancedBufferGeometry(),
    card = new THREE.PlaneGeometry(1, 1),
    pos = new Float32Array(n * 3),
    size = new Float32Array(n * 2),
    seed = new Float32Array(n),
    rise = new Float32Array(n * 3),
    life = new Float32Array(n * 2);
  geo.index = card.index;
  geo.setAttribute('position', card.getAttribute('position'));
  let i = 0;
  for (const p of plumes)
    for (let j = 0; j < p.puffs; j++, i++) {
      const a = r() * Math.PI * 2,
        d = Math.sqrt(r()) * p.spread;
      pos.set([p.x + Math.cos(a) * d, p.y, p.z + Math.sin(a) * d], i * 3);
      size.set([p.width * (0.7 + r() * 0.6), p.swell * (0.7 + r() * 0.6)], i * 2);
      seed[i] = r() * 10;
      rise.set([p.high * (0.7 + r() * 0.5), p.speed * (0.8 + r() * 0.4), (j + r()) / p.puffs], i * 3);
      life.set([p.from ?? -10, 3], i * 2);
    }
  geo.setAttribute('aPos', new THREE.InstancedBufferAttribute(pos, 3));
  geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(size, 2));
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 1));
  geo.setAttribute('aRise', new THREE.InstancedBufferAttribute(rise, 3));
  geo.setAttribute('aLife', new THREE.InstancedBufferAttribute(life, 2));
  geo.instanceCount = n;
  const uniforms = {
      uTime: { value: 0 },
      uFog: { value: 0 },
      uWind: { value: new THREE.Vector2(0.35, -0.1) },
      uFogCol: { value: new THREE.Color(look.fog) },
      uLit: { value: new THREE.Color(look.lit) },
      uDark: { value: new THREE.Color(look.dark) },
      uThick: { value: look.thick },
    },
    mesh = new THREE.Mesh(
      geo,
      new THREE.ShaderMaterial({ uniforms, vertexShader: SMOKE_VERT, fragmentShader: SMOKE_FRAG, transparent: true, depthWrite: false })
    );
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return { mesh, uniforms };
}
