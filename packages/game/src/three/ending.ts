// How the run ended (the sim's ending.ts), as a short film over the end card: drawn small and at a few frames a
// second, like a game from the turn of the century, then a page to read. main.ts plays it once as the run ends, and a
// click or a key skips it.

import type { Ending } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { canvas, cycle } from './world/tex';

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
// Lines of capitals painted across a plate, evenly down it: the Depot's sign and the headstones.
function writing(w: number, h: number, bg: string, ink: string, font: string, lines: string[]): THREE.CanvasTexture {
  const c = canvas(w, h);
  c.fillStyle = bg;
  c.fillRect(0, 0, w, h);
  c.fillStyle = ink;
  c.font = font;
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const [i, line] of lines.entries()) c.fillText(line, w / 2, (h * (i + 1)) / (lines.length + 1));
  return new THREE.CanvasTexture(c.canvas);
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
  const sign = writing(256, 40, '#20202a', '#d8c060', 'bold 28px sans-serif', ['MASCOT DEPOT']);
  put(scene, new THREE.PlaneGeometry(7, 1.1), new THREE.MeshBasicMaterial({ map: sign }), 0, 5.2, 0.02);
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

// Morning in the churchyard. Flowers go down in front of Wes's stone and Amy's, and a green balloon tied to hers lets
// go.
function flowers(): Film {
  const scene = new THREE.Scene(),
    camera = new THREE.PerspectiveCamera(45, W / H, 0.1, 60);
  sky(scene, 0x9aa3a8, 40);
  scene.add(new THREE.HemisphereLight(0xd8dce0, 0x3a4030, 1.6));
  const sun = new THREE.DirectionalLight(0xfff2d8, 1.2);
  sun.position.set(-4, 6, 5);
  scene.add(sun);
  put(scene, new THREE.PlaneGeometry(80, 80), flat(0x4f5f3a), 0, 0, 0).rotation.x = -Math.PI / 2;
  const GRANITE = 0x8a8a86,
    granite = flat(GRANITE),
    stone = (x: number, w: number, h: number, lines: string[]) => {
      put(scene, new THREE.BoxGeometry(w, h, 0.22), granite, x, h / 2, 0);
      const face = writing(128, Math.round((128 * h) / w), new THREE.Color(GRANITE).getStyle(), '#2a2a28', 'bold 11px serif', lines);
      put(scene, new THREE.PlaneGeometry(w * 0.9, h * 0.9), new THREE.MeshLambertMaterial({ map: face }), x, h / 2, 0.111);
    };
  stone(-0.75, 1, 1.3, ['WESLEY JAMES HALE', '', '3 MARCH 1977', '19 NOVEMBER 2007']);
  stone(0.75, 0.7, 0.85, ['AMY HALE', '', 'AGED FIVE']);
  // The rest of the churchyard, going off into the mist, and two bare trees.
  const old = new THREE.BoxGeometry(0.8, 1, 0.2);
  for (let i = 0; i < 14; i++) put(scene, old, granite, -9 + (i % 7) * 3 + (i % 2), 0.5, -4 - Math.floor(i / 7) * 5).rotation.y = (i % 3) * 0.2 - 0.2;
  const bark = flat(0x2a2622);
  for (const x of [-5, 6]) put(scene, new THREE.CylinderGeometry(0.12, 0.25, 5, 5), bark, x, 2.5, -7);
  // A bunch in front of each stone, put down one after the other.
  const head = new THREE.IcosahedronGeometry(0.06, 0),
    stem = new THREE.CylinderGeometry(0.01, 0.01, 0.3, 3),
    leaf = flat(0x3c6a2c),
    petals = [0xf2e6a0, 0xf4f4f0, 0xc8343a, 0xe89ab8].map(flat);
  const bunch = (x: number) => {
    const g = new THREE.Group();
    for (let i = 0; i < 9; i++) {
      const r = 0.05 + (i % 3) * 0.04,
        stalk = new THREE.Mesh(stem, leaf),
        bloom = new THREE.Mesh(head, cycle(petals, i));
      stalk.position.set(Math.cos(i * 2.4) * r, 0.15, Math.sin(i * 2.4) * r);
      bloom.position.set(stalk.position.x, 0.3, stalk.position.z);
      g.add(stalk, bloom);
    }
    g.position.set(x, 0, 0.45);
    g.visible = false;
    scene.add(g);
    return g;
  };
  const his = bunch(-0.75),
    hers = bunch(0.75);
  const balloon = new THREE.Group();
  balloon.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.22, 1), flat(0x5f9f5a)).translateY(1.1));
  balloon.add(new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 1, 3), flat(0xdddddd)).translateY(0.5));
  balloon.position.set(1.1, 0, 0.1);
  scene.add(balloon);
  return {
    scene,
    camera,
    seconds: 14,
    step(t, k) {
      camera.position.set(0.4 - 0.4 * k, 1.5 - 0.4 * k, 7 - 4 * k);
      camera.lookAt(0, 0.7, 0);
      his.visible = k > 0.3;
      hers.visible = k > 0.45;
      const up = Math.max(0, k - 0.65) * 14;
      balloon.position.y = up * up * 0.4;
      balloon.rotation.z = Math.sin(t * 2) * 0.08;
    },
    head: 'The card with the flowers',
    text: 'For Amy, from Wes. For Wes, from the guys.',
  };
}

const FILMS: Record<Ending, () => Film> = { fire, flowers };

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
