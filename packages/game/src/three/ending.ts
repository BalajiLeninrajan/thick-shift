// How the run ended (the sim's ending.ts), as a short film over the end card: drawn small and at a few frames a
// second, like a game from the turn of the century, then a page to read. main.ts plays it once as the run ends, and a
// click or a key skips it.

import type { Ending } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { canvas } from './world/tex';

const W = 320,
  H = 180,
  FPS = 12,
  READ = 9, // seconds the page stays up
  DEAF = 1.5; // seconds before a click or key skips, so one still held from the night does not

interface Film {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  seconds: number;
  step(t: number, k: number): void; // t seconds in, k of the way through
  head: string;
  text: string;
}

const flat = (color: number): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ color, flatShading: true });
function put(scene: THREE.Scene, geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  scene.add(m);
  return m;
}
function sky(scene: THREE.Scene, color: number, far: number): void {
  scene.background = new THREE.Color(color);
  scene.fog = new THREE.Fog(color, far / 4, far);
}

// Dawn in the car park. The Depot burns, and someone stands in the doorway and waves.
function fire(): Film {
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(50, W / H, 0.1, 100);
  sky(scene, 0x26304a, 70);
  scene.add(new THREE.HemisphereLight(0x5a6890, 0x0a0a0a, 0.9));
  const glow = new THREE.PointLight(0xff6a20, 60, 40, 1.4);
  glow.position.set(0, 4, 0);
  scene.add(glow);
  put(scene, new THREE.PlaneGeometry(140, 140), flat(0x18181c), 0, 0, 0).rotation.x = -Math.PI / 2;
  put(scene, new THREE.BoxGeometry(20, 6, 10), flat(0x45454e), 0, 3, -5);
  const c = canvas(256, 40);
  c.fillStyle = '#20202a';
  c.fillRect(0, 0, 256, 40);
  c.fillStyle = '#d8c060';
  c.font = 'bold 28px sans-serif';
  c.textAlign = 'center';
  c.fillText('MASCOT DEPOT', 128, 30);
  put(scene, new THREE.PlaneGeometry(7, 1.1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c.canvas) }), 0, 5.2, 0.02);
  const lit = new THREE.MeshBasicMaterial({ color: 0xff7a26 }),
    pane = new THREE.PlaneGeometry(2, 1.4);
  for (const x of [-7, -4, 4, 7]) put(scene, pane, lit, x, 2.6, 0.02);
  put(scene, new THREE.PlaneGeometry(2, 3), lit, 0, 1.5, 0.01);
  // Whoever is in the doorway: black against the fire, with an arm that comes up.
  const dark = new THREE.MeshBasicMaterial({ color: 0x050505 });
  put(scene, new THREE.BoxGeometry(1, 1.8, 0.5), dark, 0, 0.9, 0.2);
  put(scene, new THREE.IcosahedronGeometry(0.55, 0), dark, 0, 2.2, 0.2);
  const arm = new THREE.Group();
  arm.position.set(0.55, 1.7, 0.2);
  arm.add(new THREE.Mesh(new THREE.BoxGeometry(0.25, 1, 0.25), dark).translateY(-0.5));
  scene.add(arm);
  const cone = new THREE.ConeGeometry(1, 3, 5),
    hot = [0xffc23a, 0xff8a1e].map(color => new THREE.MeshBasicMaterial({ color })),
    flames = Array.from({ length: 10 }, (_, i) => put(scene, cone, hot[i % 2] ?? lit, -9 + i * 2, 7, -2 - (i % 3) * 2));
  const smoke = flat(0x141416),
    puff = new THREE.IcosahedronGeometry(1.6, 0),
    puffs = Array.from({ length: 10 }, (_, i) => put(scene, puff, smoke, -8 + i * 1.8, 8, -4));
  return {
    scene,
    camera,
    seconds: 12,
    step(t, k) {
      camera.position.set(-5 + 5 * k, 1.5, 30 - 16 * k);
      camera.lookAt(0, 3.2, -2);
      glow.intensity = 40 + Math.random() * 40;
      for (const m of flames) m.scale.set(1, 0.6 + Math.random() * 0.9, 1);
      for (const [i, m] of puffs.entries()) {
        const up = (t * 1.1 + i * 1.3) % 14;
        m.position.y = 8 + up;
        m.scale.setScalar(0.6 + up / 6);
      }
      arm.rotation.z = Math.PI * 0.85 * THREE.MathUtils.smoothstep(k, 0.5, 0.75) + (k > 0.75 ? Math.sin(t * 6) * 0.3 : 0);
    },
    head: 'Head office',
    text: 'The Mascot Depot is closed until further notice. The night team is no longer with the company. Applications for the night shift are open.',
  };
}

const FILMS: Record<Ending, () => Film> = { fire };

export function play(how: Ending): void {
  const film = FILMS[how](),
    box = document.createElement('div'),
    cv = document.createElement('canvas'),
    page = document.createElement('div'),
    head = document.createElement('b');
  box.className = 'ts-film';
  page.className = 'ts-film-page';
  head.textContent = film.head;
  page.append(head, film.text);
  box.append(cv);
  document.body.append(box);
  const renderer = new THREE.WebGLRenderer({ canvas: cv, antialias: false });
  renderer.setSize(W, H, false);
  const start = performance.now();
  let drawn = -1,
    raf = 0,
    timer = 0;
  // The context goes as soon as the picture is done with: the page needs none.
  function cut(): void {
    cancelAnimationFrame(raf);
    renderer.dispose();
    renderer.forceContextLoss();
  }
  function end(): void {
    if (performance.now() - start < DEAF * 1000) return;
    cut();
    clearTimeout(timer);
    removeEventListener('keydown', end);
    box.remove();
  }
  box.addEventListener('pointerdown', end);
  addEventListener('keydown', end);
  function frame(now: number): void {
    const f = Math.floor(((now - start) / 1000) * FPS);
    if (f >= film.seconds * FPS) {
      cut();
      cv.replaceWith(page);
      timer = window.setTimeout(end, READ * 1000);
      return;
    }
    raf = requestAnimationFrame(frame);
    if (f === drawn) return;
    drawn = f;
    film.step(f / FPS, f / FPS / film.seconds);
    renderer.render(film.scene, film.camera);
  }
  raf = requestAnimationFrame(frame);
}
