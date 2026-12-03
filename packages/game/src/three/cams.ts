// The security cameras, watched from the booth's desk (player.ts sits the guard
// down). While a guard watches, the frame is one camera's picture instead of
// their own view: the scene drawn small from high in a corner of a room, then
// blown up with grain, scan lines, a rolling bar and a burst of static on
// every change of camera. With the power out every feed is static.
//
// Each room's camera takes in the whole room from its corner and holds still.
// The two halls bend round a corner no one picture covers, so their cameras
// turn to follow a mascot in the hall, and sweep between its arms while
// there is none.
//
// The feed is the only place a mascot far off shows: the wall map and the
// phone leave them out, but for the phone's few metres (minimap.ts). Over
// the feed go the camera's name and a plan of the building with a button
// for each camera, to click or tap. The ducts have a motion sensor instead
// of a camera: while anything is in them it beeps and lights them red on the
// plan. Each camera is a small housing in its corner with a red light, so a
// guard walking past can see it.
//
// In a headset the frame is still the guard's own eyes, and HTML is not drawn. The feed goes on a monitor hung in
// front of them instead, in a dark that hides the building (which is drawn as the camera sees it, not as they do),
// with the camera's name on a strip under it. The left stick moves round the plan (player.ts).

import { angDiff, CAM_HALF, CAMS, DESK, DUCTS, dist, ROOMS3, roomAt, SIZE_X, SIZE_Z } from '@thick-shift/sim/map';
import type { State } from '@thick-shift/sim/types';
import * as THREE from 'three';
import { noise, tone } from '../audio';
import { query } from '../dom';
import type { Me, PlayerHandle } from '../types';
import { SCREEN_VERT, screenTri } from './post';
import type { VR } from './vr';
import { roomsSeenFrom } from './world/sight';
import { canvas, cycle, rand } from './world/tex';

const FEED_H = 240; // the picture's height in pixels: a camera from the nineties
const FEED_MS = 66; // a new picture this often, about fifteen a second
// A hall camera's turn: the most radians a second it turns, and the seconds of a sweep from one arm to the other and
// back while nothing is in the hall. How far it may turn is pan in map.ts.
const PAN = { rate: 1.4, period: 12 };
const STATIC_MS = 260; // how long a change of camera is snow
const EXPOSURE = 7; // the camera's gain: far brighter than the eye in the dark, and noisier for it
const AIM_Y = 0.9; // the height each camera points at
const BEEP_MS = 1200; // the duct sensor's beep, this often while something is in there
const FEED_GAP = 12; // CSS pixels between the picture and the panel's column, on touch
const BUTTON_IN = 3.5; // metres from a camera toward what it looks at, where its button goes on the plan
// The party on the Stage feed (party in the sim's encounters.ts): a roll of static, a second of a birthday party
// that is not there, and static again. Milliseconds from the event.
const PARTY = { from: 250, to: 1250, end: 1500 };
const STAGE_CAM = CAMS.findIndex(c => c.room === 0);
// The headset's monitor: its width and shape, how far from the head it hangs and how far above the eye (so that the
// HUD's line about getting up, vr/hud.ts, falls under the picture), and how far (radians) the head may turn from it
// before it is hung again in front. It draws over the dark and under the headset's HUD.
const MON = { w: 1.3, aspect: 16 / 9, at: 1.25, rise: 0.14, turn: 1.2, dark: 150, screen: 151 };
const STRIP = { w: 1024, h: 112 }; // the strip's canvas, in pixels
const PLANE_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1. ); }';

const FRAG = `
uniform sampler2D tFeed, tParty; uniform float uTime, uStatic, uDead, uExposure, uParty; varying vec2 vUv;
float hash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * .1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
void main() {
  vec2 c = vUv - .5; float r2 = dot( c, c );
  vec2 uv = .5 + c * ( 1. + .1 * r2 );   // the bulge of the tube
  // the bar that rolls up the picture, and the lines it drags sideways
  float roll = fract( -uTime * .09 ), bar = 1. - smoothstep( 0., .05, abs( uv.y - roll ) );
  uv.x += bar * ( hash( vec2( floor( uv.y * 240. ), floor( uTime * 24. ) ) ) - .5 ) * .02;
  vec3 col = texture2D( tFeed, uv ).rgb * uExposure;
  if ( uParty > 0. ) col = texture2D( tParty, uv ).rgb * 1.6;
  col = clamp( ( col * ( 2.51 * col + .03 ) ) / ( col * ( 2.43 * col + .59 ) + .14 ), 0., 1. );   // ACES, as post.ts
  col = pow( col, vec3( 1. / 2.6 ) );   // a little lift in the shadows on top of the display curve
  float l = dot( col, vec3( .3, .59, .11 ) );
  col = mix( vec3( l ), col, .2 ) * vec3( .82, 1., .88 ) + bar * .04;   // nearly grey, a little green
  col *= .88 + .12 * step( .5, fract( gl_FragCoord.y * .5 ) );          // scan lines, every other pair of pixels
  float n = hash( floor( gl_FragCoord.xy / 2. ) + fract( uTime ) * vec2( 113., 71. ) );
  col += ( n - .5 ) * .07;
  col = mix( col, vec3( n * .8 ), clamp( max( uStatic, uDead ), 0., 1. ) );
  col *= smoothstep( .62, .12, r2 * 1.6 );                              // the dark round the edge of the tube
  if ( uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1. ) col = vec3( 0. );
  gl_FragColor = vec4( col, 1. );
}`;

type FeedMaterial = THREE.ShaderMaterial & {
  uniforms: {
    tFeed: THREE.IUniform<THREE.Texture>;
    uTime: THREE.IUniform<number>;
    uStatic: THREE.IUniform<number>;
    uDead: THREE.IUniform<number>;
    uExposure: THREE.IUniform<number>;
    tParty: THREE.IUniform<THREE.Texture>;
    uParty: THREE.IUniform<number>;
  };
};

// "CAM 04", for camera i of CAMS.
const camNo = (i: number): string => `CAM ${String(i + 1).padStart(2, '0')}`;

// The housing on the wall: a box with a lens, on a short arm, and the light that says it is recording.
function housing(scene: THREE.Scene, led: THREE.MeshBasicMaterial): THREE.Group[] {
  const body = new THREE.MeshStandardMaterial({ color: 0x3a3d44, roughness: 0.6 }),
    glass = new THREE.MeshStandardMaterial({ color: 0x0a0c10, roughness: 0.15, metalness: 0.4 });
  const box = new THREE.BoxGeometry(0.16, 0.13, 0.32),
    lens = new THREE.CylinderGeometry(0.045, 0.05, 0.06, 14),
    arm = new THREE.BoxGeometry(0.04, 0.18, 0.04),
    dot = new THREE.SphereGeometry(0.014, 8, 6);
  return CAMS.map(c => {
    const g = new THREE.Group();
    g.name = `camera ${c.name}`;
    g.position.set(c.x, c.y, c.z);
    g.lookAt(c.look.x, AIM_Y, c.look.z);
    const shell = new THREE.Mesh(box, body),
      eye = new THREE.Mesh(lens, glass),
      stem = new THREE.Mesh(arm, body),
      light = new THREE.Mesh(dot, led);
    eye.rotation.x = Math.PI / 2;
    eye.position.z = 0.18;
    stem.position.set(0, 0.12, -0.08);
    light.position.set(0.05, 0.07, 0.12);
    g.add(shell, eye, stem, light);
    scene.add(g);
    return g;
  });
}

export function createCams(scene: THREE.Scene, root: HTMLElement, player: PlayerHandle, vr: VR) {
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 40); // fit() sets the height of the view from its width
  scene.add(camera);
  const feed = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType });
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tFeed: { value: feed.texture },
      uTime: { value: 0 },
      uStatic: { value: 0 },
      uDead: { value: 0 },
      uExposure: { value: EXPOSURE },
      tParty: { value: partyPicture() },
      uParty: { value: 0 },
    },
    vertexShader: SCREEN_VERT,
    fragmentShader: FRAG,
    depthTest: false,
    depthWrite: false,
  }) as FeedMaterial;
  const screen = new THREE.Mesh(screenTri(), mat),
    flat = new THREE.Camera();
  screen.frustumCulled = false;
  const led = new THREE.MeshBasicMaterial({ color: 0x000000 }),
    housings = housing(scene, led);

  // The plan with a dot for the desk and a button for each camera. A button sits a few metres along the camera's view
  // into its room rather than on the camera, so the three that share the corner by the Main Hall stay apart.
  const rooms = ROOMS3.flatMap((r, i) =>
    r.rects.map(([x0, z0, x1, z1]) => `<rect${i === DUCTS ? ' class="is-ducts"' : ''} x="${x0}" y="${z0}" width="${x1 - x0}" height="${z1 - z0}"/>`)
  ).join('');
  const buttons = CAMS.map((c, i) => {
    const d = Math.max(0.01, dist(c, c.look)),
      x = c.x + ((c.look.x - c.x) / d) * BUTTON_IN,
      z = c.z + ((c.look.z - c.z) / d) * BUTTON_IN;
    return `<button class="ts-f-cam" data-cam="${i}" style="left:${(x / SIZE_X) * 100}%;top:${(z / SIZE_Z) * 100}%" aria-label="${camNo(i)}, ${c.name}">${(i + 1) % 10}</button>`;
  }).join('');
  const panel = document.createElement('div');
  panel.className = 'ts-f-cams';
  panel.hidden = true;
  panel.innerHTML = `<div class="ts-f-cams-dead">No signal</div>
    <div class="ts-f-cams-box">
      <div class="ts-f-cams-head"><i class="ts-f-rec"></i><b></b><span></span></div>
      <div class="ts-f-cams-duct" role="status">Motion in the ducts</div>
      <div class="ts-f-cams-map"><svg viewBox="0 0 ${SIZE_X} ${SIZE_Z}" aria-hidden="true">${rooms}<circle cx="${DESK.x}" cy="${DESK.z}" r="0.9"/></svg>${buttons}</div>
      <div class="ts-f-cams-foot"><span class="ts-f-cams-keys"><kbd class="ts-key">1–${CAMS.length}</kbd><kbd class="ts-key">Arrows</kbd> camera</span><button class="btn btn-ghost is-sm" data-up><kbd class="ts-key">E</kbd><span>Get up</span></button></div>
    </div>`;
  root.append(panel);
  const label = query(panel, '.ts-f-cams-head b'),
    place = query(panel, '.ts-f-cams-head span'),
    dead = query(panel, '.ts-f-cams-dead'),
    box = query(panel, '.ts-f-cams-box'),
    btns = [...panel.querySelectorAll<HTMLElement>('.ts-f-cam')];
  // Only the buttons: a tap on the plan between them does nothing. The HUD's root carries data-cams (hud.ts), so the
  // Get up button has its own name, or closest() would find the root from the empty plan.
  panel.addEventListener('pointerdown', e => {
    if (!(e.target instanceof Element)) return;
    const b = e.target.closest<HTMLElement>('[data-cam], [data-up]');
    if (!b) return;
    e.stopPropagation();
    e.preventDefault();
    if (b.dataset.up !== undefined) player.stand();
    else player.pickCam(Number(b.dataset.cam));
  });

  // Where each camera points, as a yaw on the floor (Math.atan2(dx, dz)); only a hall camera's ever moves.
  const base = CAMS.map(c => Math.atan2(c.look.x - c.x, c.look.z - c.z)),
    yaws = [...base];
  // Where hall camera i wants to point: at the mascot in its hall nearest to where it points now, or along its sweep.
  function aim(S: State, i: number, t: number): number {
    const c = CAMS[i],
      at = base[i] ?? 0,
      now = yaws[i] ?? at;
    if (!c?.pan) return at;
    let best = Infinity,
      want = at + Math.sin((t / PAN.period) * Math.PI * 2) * c.pan;
    for (const m of S.m) {
      if (roomAt(m.x, m.z) !== c.room || m.st === 'lurk') continue;
      const y = Math.atan2(m.x - c.x, m.z - c.z),
        off = Math.abs(angDiff(y, now));
      if (off < best) {
        best = off;
        want = y;
      }
    }
    return at + THREE.MathUtils.clamp(angDiff(want, at), -c.pan, c.pan);
  }

  // The headset's monitor. Everything on it is "transparent" so that it is drawn after the building, in this order.
  const overlay = { transparent: true, depthTest: false, depthWrite: false, fog: false, toneMapped: false };
  const monitor = new THREE.Group(),
    dark = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), new THREE.MeshBasicMaterial({ color: 0, side: THREE.BackSide, ...overlay })),
    tube = new THREE.Mesh(
      new THREE.PlaneGeometry(MON.w, MON.w / MON.aspect),
      new THREE.ShaderMaterial({
        uniforms: mat.uniforms,
        vertexShader: PLANE_VERT,
        fragmentShader: FRAG,
        transparent: true,
        depthTest: false,
        depthWrite: false,
      })
    ),
    stripCanvas = document.createElement('canvas'),
    stripTex = new THREE.CanvasTexture(stripCanvas),
    strip = new THREE.Mesh(new THREE.PlaneGeometry(MON.w, (MON.w * STRIP.h) / STRIP.w), new THREE.MeshBasicMaterial({ map: stripTex, ...overlay }));
  stripCanvas.width = STRIP.w;
  stripCanvas.height = STRIP.h;
  stripTex.colorSpace = THREE.SRGBColorSpace;
  monitor.name = 'camera monitor';
  dark.name = 'camera monitor dark';
  dark.renderOrder = MON.dark;
  tube.renderOrder = strip.renderOrder = MON.screen;
  dark.frustumCulled = false;
  strip.position.y = -(MON.w / MON.aspect + (MON.w * STRIP.h) / STRIP.w) / 2;
  monitor.add(tube, strip);
  // Not for a security camera's picture (shoot).
  monitor.userData.headset = dark.userData.headset = true;
  monitor.visible = dark.visible = false;
  scene.add(monitor, dark);
  let stripKey = '';
  function drawStrip(i: number, name: string, motion: boolean): void {
    const key = `${i}|${+motion}`;
    if (key === stripKey) return;
    stripKey = key;
    const c = stripCanvas.getContext('2d');
    if (!c) return;
    c.fillStyle = '#0b0c10';
    c.fillRect(0, 0, STRIP.w, STRIP.h);
    c.textBaseline = 'middle';
    c.font = '700 40px ui-monospace, Menlo, monospace';
    c.fillStyle = '#ff5a4a';
    c.fillText('●', 28, 38);
    c.fillStyle = '#e6e9ef';
    c.fillText(`${camNo(i)}  ${name}`, 72, 38);
    c.font = '500 28px system-ui, sans-serif';
    c.fillStyle = motion ? '#ff5a4a' : '#8a90a0';
    c.fillText(motion ? 'Motion in the ducts' : 'Left stick: the camera of the next room that way', 28, 86);
    stripTex.needsUpdate = true;
  }
  // Hang the monitor in front of where the head faces now.
  function hang(): void {
    const h = vr.head,
      dx = Math.sin(h.yaw),
      dz = Math.cos(h.yaw);
    monitor.position.set(h.x + dx * MON.at, h.y + MON.rise, h.z + dz * MON.at);
    monitor.rotation.set(0, h.yaw + Math.PI, 0);
  }

  let beepAt = 0,
    partyAt = -1e9,
    hung = false,
    shown = -1,
    drawn = 0,
    w = 0,
    h = 0;
  // How many CSS pixels across the picture is. On touch the panel is a column down the right (styles.css), and the
  // picture stops a gap short of it; otherwise the panel sits over the picture's corner.
  function feedWidth(canvas: HTMLCanvasElement): number {
    if (root.dataset.touch !== 'true') return canvas.clientWidth;
    const left = box.getBoundingClientRect().left - canvas.getBoundingClientRect().left;
    return Math.max(1, Math.min(canvas.clientWidth, Math.round(left - FEED_GAP)));
  }
  // Fit the feed to the shape it is drawn in, FEED_H pixels tall.
  function fit(aspect: number): void {
    const fw = Math.round(FEED_H * aspect);
    if (fw === w && FEED_H === h) return;
    w = fw;
    h = FEED_H;
    feed.setSize(w, h);
    // The width is fixed, CAM_HALF either way, so every screen sees the whole room.
    camera.aspect = aspect;
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(CAM_HALF) / aspect));
    camera.updateProjectionMatrix();
  }

  return {
    camera,
    // Once a frame, before the world and the actors are brought up to date. on: the guard is watching (and not being
    // caught). Puts the camera where me.cam is, turning a hall camera after what is in its hall, and keeps the overlay
    // and the wall lights in step.
    update(S: State, me: Me, on: boolean, now: number, eye: THREE.Vector3, dt: number): void {
      const t = now / 1000,
        power = S.power > 0;
      led.color.setHex(power && t % 2 < 1.4 ? 0xff2a1a : 0x1a0505);
      const inView = roomsSeenFrom(eye.x, eye.z);
      for (const [i, g] of housings.entries()) g.visible = !on && inView.has(CAMS[i]?.room ?? -1);
      const worn = on && vr.active;
      panel.hidden = !on || worn;
      monitor.visible = dark.visible = worn;
      if (!worn) hung = false;
      else {
        const h = vr.head;
        dark.position.set(h.x, h.y, h.z);
        if (!hung || Math.abs(angDiff(Math.atan2(monitor.position.x - h.x, monitor.position.z - h.z), h.yaw)) > MON.turn) hang();
        hung = true;
      }
      if (!on) {
        shown = -1;
        return;
      }
      const c = CAMS[me.cam];
      if (!c) return;
      // Just switched to: it is already on what it wants, behind the static.
      const want = aim(S, me.cam, t),
        was = yaws[me.cam] ?? want,
        turn = shown === me.cam ? THREE.MathUtils.clamp(angDiff(want, was), -PAN.rate * dt, PAN.rate * dt) : angDiff(want, was),
        yaw = was + turn,
        far = dist(c, c.look);
      yaws[me.cam] = yaw;
      camera.position.set(c.x, c.y, c.z);
      camera.lookAt(c.x + Math.sin(yaw) * far, AIM_Y, c.z + Math.cos(yaw) * far);
      camera.updateMatrixWorld();
      if (shown !== me.cam) {
        // A click and a hiss on every change but the first picture after sitting down.
        if (shown >= 0) {
          tone(1900, 0.03, 'square', 0.03);
          noise(0.18, 0.08, { band: 3200 });
        }
        shown = me.cam;
        drawn = 0;
        label.textContent = camNo(me.cam);
        place.textContent = c.name;
        for (const [i, b] of btns.entries()) b.classList.toggle('is-on', i === me.cam);
      }
      dead.hidden = power;
      // The ducts have no camera, only a motion sensor: the plan's ducts and a line over it go red, and it beeps.
      const motion = power && S.m.some(m => roomAt(m.x, m.z) === DUCTS);
      panel.classList.toggle('is-motion', motion);
      if (worn) drawStrip(me.cam, c.name, motion);
      if (motion && now >= beepAt) {
        tone(1250, 0.07, 'square', 0.04);
        beepAt = now + BEEP_MS;
      }
      mat.uniforms.uDead.value = power ? 0 : 1;
      // The party, on the Stage feed only: static either side of it.
      const since = me.cam === STAGE_CAM ? now - partyAt : Infinity,
        party = since >= PARTY.from && since < PARTY.to,
        snow = since < PARTY.end && !party ? 0.85 : 0;
      mat.uniforms.uParty.value = party ? 1 : 0;
      mat.uniforms.uStatic.value = Math.max(0.03, snow, 1 - (now - me.camAt) / STATIC_MS);
      mat.uniforms.uTime.value = t % 600;
    },
    // The party is on (the party event). Whoever is watching the Stage feed sees it, and hears it faintly.
    party(): void {
      partyAt = performance.now();
      if (player.me.cam !== STAGE_CAM) return;
      noise(1.1, 0.03, { band: 900, q: 0.6, at: PARTY.from / 1000 }); // a room full of people
      const notes = [392, 392, 440, 392, 523, 494];
      for (const [k, f] of notes.entries()) tone(f * 2, 0.16, 'triangle', 0.012, { at: PARTY.from / 1000 + k * 0.15 });
    },
    // Draw the frame: a new picture when one is due, then the picture through the tube.
    render(renderer: THREE.WebGLRenderer, canvas: HTMLCanvasElement, torch: THREE.SpotLight, now: number): void {
      const across = feedWidth(canvas);
      fit(across / Math.max(1, canvas.clientHeight));
      renderer.info.reset();
      if (now - drawn >= FEED_MS && mat.uniforms.uDead.value < 1) {
        drawn = now;
        torch.shadow.autoUpdate = false; // the guard's torch is off at the desk
        renderer.setRenderTarget(feed);
        renderer.render(scene, camera);
      }
      renderer.setRenderTarget(null);
      // The whole canvas is cleared, so what the picture leaves is black behind the panel.
      renderer.setViewport(0, 0, across, canvas.clientHeight);
      renderer.render(screen, flat);
      renderer.setViewport(0, 0, canvas.clientWidth, canvas.clientHeight);
    },
    // In a headset: a new picture for the monitor when one is due. The frame itself is post.ts's, as ever. The
    // headset's own things (userData.headset) are left out of the picture, and three.js must be told that this once
    // it is not drawing for the headset.
    shoot(renderer: THREE.WebGLRenderer, torch: THREE.SpotLight, now: number): void {
      fit(MON.aspect);
      if (now - drawn < FEED_MS || mat.uniforms.uDead.value >= 1) return;
      drawn = now;
      torch.shadow.autoUpdate = false; // the guard's torch is off at the desk
      const out = scene.children.filter(o => o.visible && o.userData.headset),
        target = renderer.getRenderTarget(),
        xr = renderer.xr.enabled;
      for (const o of out) o.visible = false;
      renderer.xr.enabled = false;
      renderer.setRenderTarget(feed);
      renderer.render(scene, camera);
      renderer.setRenderTarget(target);
      renderer.xr.enabled = xr;
      for (const o of out) o.visible = true;
    },
  };
}

// The party the Stage camera shows for a second (PARTY): the stage as it was, from the camera's corner. Bunting,
// balloons, a table with a cake, children in party hats, and three of the mascots whole and new at the back. Drawn
// once, in flat shapes: the tube takes the colour out and the second is too short to look closely.
function partyPicture(): THREE.CanvasTexture {
  const W = 427,
    H = 240,
    g = canvas(W, H),
    rnd = rand(7);
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#6b5a4a');
  sky.addColorStop(1, '#2a221c');
  g.fillStyle = sky;
  g.fillRect(0, 0, W, H);
  // The curtains either side, and the floor.
  g.fillStyle = '#4a1e24';
  g.fillRect(0, 0, 46, H);
  g.fillRect(W - 46, 0, 46, H);
  g.fillStyle = '#3a3026';
  g.fillRect(0, 168, W, H - 168);
  // The mascots at the back, whole: big round Biggs, Flan in her skirt, Squish low and wide.
  const figure = (x: number, y: number, r: number, body: number, hat: boolean): void => {
    g.beginPath();
    g.ellipse(x, y + r * 2.2, r * body, r * 1.5, 0, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
    if (!hat) return;
    g.beginPath();
    g.moveTo(x - r * 0.6, y - r * 0.8);
    g.lineTo(x, y - r * 2.4);
    g.lineTo(x + r * 0.6, y - r * 0.8);
    g.fill();
  };
  g.fillStyle = '#8a7aa8';
  figure(120, 70, 26, 1.5, false);
  g.beginPath();
  g.arc(100, 50, 9, 0, Math.PI * 2);
  g.arc(140, 50, 9, 0, Math.PI * 2);
  g.fill(); // his ears
  g.fillStyle = '#c8a070';
  figure(215, 78, 18, 1.2, false);
  g.beginPath();
  g.moveTo(180, 150);
  g.lineTo(250, 150);
  g.lineTo(215, 100);
  g.fill(); // her skirt
  g.fillStyle = '#7aa08a';
  figure(310, 98, 22, 1.9, false);
  // Bunting across the top.
  for (let x = 46; x < W - 46; x += 18) {
    g.fillStyle = cycle(['#e8c85a', '#d86a6a', '#6a9ad8', '#7ac87a'], (x - 46) / 18);
    const y = 14 + Math.sin((x / W) * Math.PI) * 10;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + 16, y);
    g.lineTo(x + 8, y + 14);
    g.fill();
  }
  // Balloons on strings.
  for (let k = 0; k < 9; k++) {
    const x = 60 + rnd() * (W - 120),
      y = 30 + rnd() * 40;
    g.strokeStyle = '#ddd';
    g.beginPath();
    g.moveTo(x, y + 12);
    g.lineTo(x + rnd() * 10 - 5, y + 60);
    g.stroke();
    g.fillStyle = `hsl(${rnd() * 360}, 60%, ${55 + rnd() * 20}%)`;
    g.beginPath();
    g.ellipse(x, y, 9, 12, 0, 0, Math.PI * 2);
    g.fill();
  }
  // The table and the cake, candles lit.
  g.fillStyle = '#e8e0d0';
  g.fillRect(150, 150, 130, 14);
  g.fillStyle = '#f0d8e0';
  g.fillRect(196, 132, 36, 18);
  g.fillStyle = '#fff6c0';
  for (let k = 0; k < 5; k++) g.fillRect(200 + k * 7, 124, 2, 6);
  // The children, in front, with their hats on.
  for (let k = 0; k < 9; k++) {
    g.fillStyle = `hsl(${rnd() * 360}, 35%, ${30 + rnd() * 25}%)`;
    figure(64 + k * 38 + rnd() * 10, 176 + rnd() * 14, 9 + rnd() * 3, 1.1, true);
  }
  const tex = new THREE.CanvasTexture(g.canvas);
  tex.colorSpace = THREE.NoColorSpace;
  return tex;
}
