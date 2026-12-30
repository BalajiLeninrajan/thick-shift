// The last step of every frame, and how much the frame is allowed to cost.
// The scene is drawn into a half-float buffer at the quality's resolution,
// then one full-screen pass turns it into the picture: smoothed edges, the
// torch's haze, exposure and tone mapping, vignette, grain, colour fringing at
// the edges, and tearing when something is close. One pass, because every
// extra one is a whole screen of pixels on a GPU that has none to spare.
//
// Two things it reads are drawn small first. Shade where surfaces meet
// (ambient occlusion) is worked out from the depth at half size, and the glow
// round bright things is the picture shrunk to a quarter and blurred at an
// eighth: about a third of a screen of pixels for both.
//
// The one exception is the outline of usable things (outline.ts). Only while
// something is marked, those objects are drawn again, flat, into a mask the
// size of the scene, each fragment dropped where the scene's depth says a
// wall is in front. The full-screen pass then edges the mask and lays the
// edge over the finished picture, so it shows in the dark.
import * as THREE from 'three';
import type { OutlineMark } from '../types';
import { createRims } from './rim';

// width: the most pixels across the scene is drawn at. ratio: the most
// device pixels per CSS pixel. shadow: the torch's shadow map size.
// fringe: colour fringing, which costs two more texture reads per pixel.
// shade: ambient occlusion, the dearest of the extras.
interface Quality {
  width: number;
  ratio: number;
  shadow: number;
  fringe: boolean;
  shade: boolean;
}
type QualityName = 'low' | 'high';
const QUALITY: Record<QualityName, Quality> = {
  low: { width: 854, ratio: 1, shadow: 512, fringe: false, shade: false },
  high: { width: 1280, ratio: 1.5, shadow: 1024, fringe: true, shade: true },
};
// For ?q=, which is anything typed into the address bar, or null when it is not there.
const isQuality = (name: string | null): name is QualityName => name !== null && Object.hasOwn(QUALITY, name);
// three.js marks its lights with a flag rather than one class to test.
const isLight = (o: THREE.Object3D): o is THREE.Light => 'isLight' in o && o.isLight === true;
// Start on high and drop to low if frames come slower than this, measured
// over SAMPLE frames once the first WARMUP (shader compiles) are out of the way.
const SLOW_MS = 26,
  WARMUP = 40,
  SAMPLE = 60;
const EXPOSURE = 1.5;
const HAZE = 0.00006; // how much of the torch's light the dusty air sends back
const OUTLINE_LAYER = 7; // marked meshes are put on this layer for the mask pass
// One triangle that covers the screen, and the vertex shader that draws it there with vUv 0 to 1 across the picture.
export function screenTri(): THREE.BufferGeometry {
  const tri = new THREE.BufferGeometry();
  tri.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  tri.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
  return tri;
}
export const SCREEN_VERT = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4( position.xy, 0., 1. ); }';
const MASK_VERT = `
#include <common>
#include <skinning_pars_vertex>
void main() {
  #include <begin_vertex>
  #include <skinbase_vertex>
  #include <skinning_vertex>
  #include <project_vertex>
}`;
const MASK_FRAG = `
#include <packing>
uniform sampler2D tDepth; uniform vec2 uSize; uniform float uNear, uFar; uniform vec4 uCol;
void main() {
  float scene = -perspectiveDepthToViewZ( texture2D( tDepth, gl_FragCoord.xy / uSize ).x, uNear, uFar );
  float self = -perspectiveDepthToViewZ( gl_FragCoord.z, uNear, uFar );
  if ( self > scene + .12 ) discard;   // a wall, or something else, is in front
  gl_FragColor = uCol;
}`;

// How far in front of the camera a depth texel is, in metres. uLens: near and far.
const VIEW_Z = 'float viewZ( float d ) { return uLens.x * uLens.y / ( uLens.y - d * ( uLens.y - uLens.x ) ); }';
// Shade where surfaces meet: how much of the half-metre round each point is behind something, from eight looks at the
// depth in a spiral turned differently at each pixel of a 4 by 4 square, which FRAG's four soft reads average away.
// Out: the light left in red, the depth it was worked out at in green.
const SHADE_FRAG = `
uniform sampler2D tDepth; uniform vec2 uLens, uTan, uTexel; varying vec2 vUv;
${VIEW_Z}
vec3 at( vec2 uv ) { float z = viewZ( texture2D( tDepth, uv ).x ); return vec3( ( uv * 2. - 1. ) * uTan * z, -z ); }
void main() {
  vec3 p = at( vUv );
  if ( -p.z > 24. ) { gl_FragColor = vec4( 1., -p.z, 0., 1. ); return; }
  // the surface's own facing, from whichever neighbour on each axis is nearer in depth, so edges stay clean
  vec3 r = at( vUv + vec2( uTexel.x, 0. ) ) - p, l = p - at( vUv - vec2( uTexel.x, 0. ) ), u = at( vUv + vec2( 0., uTexel.y ) ) - p, d = p - at( vUv - vec2( 0., uTexel.y ) );
  vec3 n = normalize( cross( abs( r.z ) < abs( l.z ) ? r : l, abs( u.z ) < abs( d.z ) ? u : d ) );
  vec2 cell = mod( floor( gl_FragCoord.xy ), 4. );
  float turn = ( cell.x * 4. + mod( cell.y * 7. + cell.x * 2., 16. ) ) * .3927, sum = 0.;
  vec2 reach = min( vec2( .5 / -p.z ) / uTan * .5, vec2( .14 ) );
  for ( int k = 0; k < 8; k++ ) {
    float f = ( float( k ) + .5 ) / 8., a = turn + float( k ) * 2.4;
    vec3 v = at( vUv + vec2( cos( a ), sin( a ) ) * reach * f ) - p;
    float vv = dot( v, v );
    sum += max( 0., dot( v, n ) - .015 + .004 * p.z ) / ( vv + .02 ) * smoothstep( .36, .04, vv ) * sqrt( vv );
  }
  gl_FragColor = vec4( clamp( 1. - sum * .3, 0., 1. ), -p.z, 0., 1. );
}`;
// What glows: the picture above a soft knee. Each read is weighed down by its own brightness so one hot pixel does not flicker.
const BRIGHT_FRAG = `
uniform sampler2D tScene; uniform vec2 uTexel; uniform float uExposure; varying vec2 vUv;
vec4 one( vec2 o ) { vec3 c = min( texture2D( tScene, vUv + o * uTexel ).rgb * uExposure, vec3( 24. ) ); float l = max( c.r, max( c.g, c.b ) ); return vec4( c * smoothstep( .5, 1.8, l ), 1. ) / ( 1. + l ); }
void main() { vec4 s = one( vec2( -1. ) ) + one( vec2( 1., -1. ) ) + one( vec2( -1., 1. ) ) + one( vec2( 1. ) ); gl_FragColor = vec4( s.rgb / s.a, 1. ); }`;
// One direction of a wide blur: nine texels of a Gaussian in five reads.
const BLUR_FRAG = `
uniform sampler2D tFrom; uniform vec2 uStep; varying vec2 vUv;
void main() {
  vec3 c = texture2D( tFrom, vUv ).rgb * .227;
  c += ( texture2D( tFrom, vUv + uStep * 1.385 ).rgb + texture2D( tFrom, vUv - uStep * 1.385 ).rgb ) * .316;
  c += ( texture2D( tFrom, vUv + uStep * 3.231 ).rgb + texture2D( tFrom, vUv - uStep * 3.231 ).rgb ) * .0703;
  gl_FragColor = vec4( c, 1. );
}`;

const FRAG = `
uniform sampler2D tScene, tMask, tGlow, tShade, tDepth; uniform float uTime, uThreat, uDread, uExposure, uOutline; uniform vec2 uTexel, uPixel, uLens, uTan; uniform vec4 uBeam; uniform vec3 uBeamDir; varying vec2 vUv;
${VIEW_Z}
float hash( vec2 p ) { vec3 q = fract( vec3( p.xyx ) * .1031 ); q += dot( q, q.yzx + 33.33 ); return fract( ( q.x + q.y ) * q.z ); }
// The exposed picture squeezed under 1, so that averaging a lamp with the dark beside it gives a clean edge; open() undoes it.
vec3 shut( vec2 uv ) { vec3 c = texture2D( tScene, uv ).rgb * uExposure; return c / ( 1. + max( c.r, max( c.g, c.b ) ) ); }
vec3 open( vec3 c ) { return c / max( .002, 1. - max( c.r, max( c.g, c.b ) ) ); }
float luma( vec3 c ) { return sqrt( dot( c, vec3( .3, .59, .11 ) ) ); }
// Smooths a stepped edge along its own direction (FXAA, the short form).
vec3 smoothed( vec2 uv ) {
  vec3 m = shut( uv );
  float lm = luma( m ), nw = luma( shut( uv + vec2( -1., 1. ) * uPixel ) ), ne = luma( shut( uv + uPixel ) ), sw = luma( shut( uv - uPixel ) ), se = luma( shut( uv + vec2( 1., -1. ) * uPixel ) );
  float lo = min( lm, min( min( nw, ne ), min( sw, se ) ) ), hi = max( lm, max( max( nw, ne ), max( sw, se ) ) );
  if ( hi - lo < max( .03, hi * .1 ) ) return m;
  vec2 d = vec2( ( sw + se ) - ( nw + ne ), ( nw + sw ) - ( ne + se ) );
  d = clamp( d / ( min( abs( d.x ), abs( d.y ) ) + max( ( nw + ne + sw + se ) * .03, .008 ) ), -8., 8. ) * uPixel;
  vec3 a = .5 * ( shut( uv - d / 6. ) + shut( uv + d / 6. ) ), b = a * .5 + .25 * ( shut( uv - d * .5 ) + shut( uv + d * .5 ) );
  float lb = luma( b );
  return lb < lo || lb > hi ? a : b;
}
// The ACES film curve as Stephen Hill fitted it. Bright things go pale instead of flat, and colours do not turn on the way.
vec3 film( vec3 c ) {
  c = mat3( .59719, .076, .0284, .35458, .90834, .13383, .04823, .01566, .83777 ) * c;
  c = ( c * ( c + .0245786 ) - .000090537 ) / ( c * ( .983729 * c + .432951 ) + .238081 );
  return clamp( mat3( 1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602 ) * c, 0., 1. );
}
void main() {
  vec2 uv = vUv, c = uv - .5; float r2 = dot( c, c );
  // something is close: bands of the picture slip sideways
  float band = step( .99 - uThreat * .1, hash( vec2( floor( uv.y * 36. ), floor( uTime * 13. ) ) ) );
  uv.x += band * ( hash( vec2( uv.y * 90., uTime ) ) - .5 ) * .035 * uThreat;
  vec3 col = smoothed( uv );
  #ifdef FRINGE
    vec2 off = c * r2 * ( .0025 + .06 * uThreat );
    if ( dot( off, off ) > dot( uPixel, uPixel ) * .1 ) { col.r = shut( uv + off ).r; col.b = shut( uv - off ).b; }
  #endif
  col = open( col );
  float z = viewZ( texture2D( tDepth, uv ).x );
  #ifdef SHADE
    // Four soft reads cover the shade's 4 by 4 pattern; one from another depth is not this surface's.
    vec2 sum = vec2( 1e-4 );
    for ( int k = 0; k < 4; k++ ) {
      vec2 s = texture2D( tShade, uv + ( vec2( k & 1, k >> 1 ) * 4. - 2. ) * uPixel ).rg;
      sum += vec2( s.r, 1. ) * ( .002 + step( abs( s.g - z ), .06 * z ) );
    }
    float shade = sum.x / sum.y;
    col *= mix( shade, 1., smoothstep( .8, 4., max( col.r, max( col.g, col.b ) ) ) );
  #endif
  // The torch's haze: light scattered back along the line of sight out to whatever it hits (a point light's has a
  // closed form), kept to the beam's cone.
  if ( uBeam.w > 0. ) {
    vec3 ray = vec3( ( uv * 2. - 1. ) * uTan, -1. ); float len = length( ray ); ray /= len;
    float b = -dot( ray, uBeam.xyz ), s = 1. / sqrt( max( 1e-4, dot( uBeam.xyz, uBeam.xyz ) - b * b ) );
    float lit = s * ( atan( ( min( z, 9. ) * len + b ) * s ) - atan( ( .5 + b ) * s ) );
    col += vec3( 1., .93, .8 ) * max( 0., lit ) * uBeam.w * smoothstep( .84, .995, dot( ray, uBeamDir ) );
  }
  col += texture2D( tGlow, uv ).rgb * ( .16 + .1 * uDread );
  col = film( col * 2.75 );
  // The grade: cold in the shadows, warm in the lights, with a little more colour than the lens saw.
  float l = dot( col, vec3( .3, .59, .11 ) );
  col = mix( vec3( l ), col, 1.1 ) * mix( vec3( .9, 1., 1.1 ), vec3( 1.04, 1., .95 ), smoothstep( .02, .4, l ) );
  col = pow( clamp( col, 0., 1. ), vec3( 1. / 2.2 ) );
  col = mix( col, col * col * ( 3. - 2. * col ), .38 ); // and some contrast: the dark darker, lit things brighter
  col = mix( vec3( dot( col, vec3( .3, .59, .11 ) ) ), col, 1. - .3 * uDread );                    // colour drains as the night goes wrong
  float vig = smoothstep( 1.05, .15, r2 * ( 2.3 + uDread * .9 + uThreat * ( 1.2 + .3 * sin( uTime * 9. ) ) ) );
  col *= mix( .2, 1., vig );
  col.r += ( 1. - vig ) * uThreat * .07;
  // The outline: the strongest mark next to this pixel, if this pixel is not itself marked. Stronger marks reach
  // further, for a thicker edge: faults and flat friends twice as far as the faint ones, and what the use key would
  // act on (alpha 1) three times.
  if ( uOutline > .5 ) {
    vec4 here = texture2D( tMask, vUv ), best = vec4( 0. );
    for ( int k = 0; k < 8; k++ ) {
      float a = float( k ) * .785398;
      vec2 d = vec2( cos( a ), sin( a ) ) * uTexel;
      vec4 s = texture2D( tMask, vUv + d * 1.5 );
      if ( s.a > best.a ) best = s;
      s = texture2D( tMask, vUv + d * 3. );
      if ( s.a > .55 && s.a > best.a ) best = s;
      s = texture2D( tMask, vUv + d * 4.5 );
      if ( s.a > .95 && s.a > best.a ) best = s;
    }
    float edge = best.a * ( 1. - step( .02, here.a ) );
    col = mix( col, best.rgb, edge );
    col += here.rgb * here.a * .06;   // a faint wash inside, so a small thing still reads
  }
  // Grain goes on last, in display space, so the dark has texture too. With
  // the small lift under it, black areas stay black but never one flat value.
  float grain = hash( gl_FragCoord.xy + fract( uTime ) * vec2( 113., 71. ) ) - .5;
  col += grain * ( .04 + .03 * uDread + .07 * uThreat ) + vec3( .008, .009, .012 );
  gl_FragColor = vec4( col, 1. );
}`;

// The uniforms each material's code reads.
type MaskMaterial = THREE.ShaderMaterial & {
  uniforms: {
    tDepth: THREE.IUniform<THREE.DepthTexture>;
    uSize: THREE.IUniform<THREE.Vector2>;
    uNear: THREE.IUniform<number>;
    uFar: THREE.IUniform<number>;
    uCol: THREE.IUniform<THREE.Vector4>;
  };
};
type ScreenMaterial = THREE.ShaderMaterial & {
  uniforms: {
    tScene: THREE.IUniform<THREE.Texture>;
    tMask: THREE.IUniform<THREE.Texture>;
    uTime: THREE.IUniform<number>;
    uThreat: THREE.IUniform<number>;
    uDread: THREE.IUniform<number>;
    uExposure: THREE.IUniform<number>;
    uOutline: THREE.IUniform<number>;
    uTexel: THREE.IUniform<THREE.Vector2>;
    uPixel: THREE.IUniform<THREE.Vector2>;
    uLens: THREE.IUniform<THREE.Vector2>;
    uTan: THREE.IUniform<THREE.Vector2>;
    uBeam: THREE.IUniform<THREE.Vector4>;
    uBeamDir: THREE.IUniform<THREE.Vector3>;
  };
};

// torch: the local guard's SpotLight, whose shadow map follows the quality.
export type Post = ReturnType<typeof createPost>;
export function createPost(renderer: THREE.WebGLRenderer, torch: THREE.SpotLight) {
  const asked = new URLSearchParams(location.search).get('q');
  let name: QualityName = isQuality(asked) ? asked : 'high',
    frames = 0,
    spent = 0,
    last = 0;
  const target = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(1, 1) });
  const mask = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
  // Each marked mesh gets a mask material of its own, sharing these uniforms and keeping its colour in uCol. One
  // shared override material would flip between skinned and plain meshes, and three.js re-derives a material's
  // program every time it does.
  const maskU = { tDepth: { value: target.depthTexture }, uSize: { value: new THREE.Vector2(1, 1) }, uNear: { value: 0.1 }, uFar: { value: 100 } };
  const maskMats = new WeakMap<THREE.Object3D, MaskMaterial>();
  const maskMatOf = (o: THREE.Object3D): MaskMaterial => {
    let m = maskMats.get(o);
    if (!m) {
      // ShaderMaterial types its uniforms as a string-keyed record; MaskMaterial names the ones given here.
      m = new THREE.ShaderMaterial({
        uniforms: { ...maskU, uCol: { value: new THREE.Vector4() } },
        vertexShader: MASK_VERT,
        fragmentShader: MASK_FRAG,
        side: THREE.DoubleSide,
        blending: THREE.NoBlending,
        depthTest: false,
        depthWrite: false,
      }) as MaskMaterial;
      maskMats.set(o, m);
    }
    return m;
  };
  // Each marked mesh, and the material it had.
  const swapped = new Map<THREE.Mesh, THREE.Material | THREE.Material[]>(),
    black = new THREE.Color(0);
  function drawMask(scene: THREE.Scene, camera: THREE.PerspectiveCamera, marks: OutlineMark[]): boolean {
    for (const m of marks)
      m.obj.traverse(o => {
        if (!(o instanceof THREE.Mesh) || o.layers.isEnabled(OUTLINE_LAYER)) return;
        const mm = maskMatOf(o);
        mm.uniforms.uCol.value.set(m.col[0], m.col[1], m.col[2], m.a);
        swapped.set(o, o.material);
        o.material = mm;
        o.layers.enable(OUTLINE_LAYER);
      });
    if (!swapped.size) return false;
    const bg = scene.background,
      layers = camera.layers.mask;
    maskU.uSize.value.set(target.width, target.height);
    maskU.uNear.value = camera.near;
    maskU.uFar.value = camera.far;
    // The lights go on the mask's layer too. three.js keeps one light setup per scene, and a pass that saw no lights
    // would make every lit material in the next frame's scene pass work out its program again (most of a frame's
    // JavaScript on an Iris 655).
    scene.traverse(o => {
      if (isLight(o)) o.layers.enable(OUTLINE_LAYER);
    });
    // The torch's shadow and every matrix in the scene were brought up to date by the scene pass; not again.
    const shadows = renderer.shadowMap.autoUpdate,
      matrices = scene.matrixWorldAutoUpdate;
    scene.background = null;
    camera.layers.set(OUTLINE_LAYER);
    renderer.shadowMap.autoUpdate = false;
    scene.matrixWorldAutoUpdate = false;
    renderer.setRenderTarget(mask);
    renderer.setClearColor(black, 0);
    renderer.clear(true, false, false);
    renderer.render(scene, camera);
    scene.background = bg;
    camera.layers.mask = layers;
    renderer.shadowMap.autoUpdate = shadows;
    scene.matrixWorldAutoUpdate = matrices;
    for (const [mesh, was] of swapped) {
      mesh.material = was;
      mesh.layers.disable(OUTLINE_LAYER);
    }
    swapped.clear();
    return true;
  }
  // The small targets, in the order they are drawn. Nothing in them needs a depth of its own.
  const small = (): THREE.WebGLRenderTarget => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false });
  const shade = small(),
    bright = small(),
    blurA = small(),
    blurB = small();
  const pixel = { value: new THREE.Vector2() },
    lens = { value: new THREE.Vector2(0.1, 100) },
    tan = { value: new THREE.Vector2(1, 1) },
    exposure = { value: EXPOSURE },
    step = { value: new THREE.Vector2() },
    from: THREE.IUniform<THREE.Texture> = { value: bright.texture };
  const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>): THREE.Mesh => {
    const m = new THREE.Mesh(
      screenTri(),
      new THREE.ShaderMaterial({ uniforms, vertexShader: SCREEN_VERT, fragmentShader, depthTest: false, depthWrite: false })
    );
    m.frustumCulled = false;
    return m;
  };
  const shadePass = pass(SHADE_FRAG, { tDepth: { value: target.depthTexture }, uLens: lens, uTan: tan, uTexel: pixel }),
    brightPass = pass(BRIGHT_FRAG, { tScene: { value: target.texture }, uTexel: pixel, uExposure: exposure }),
    blurPass = pass(BLUR_FRAG, { tFrom: from, uStep: step });
  const draw = (mesh: THREE.Mesh, into: THREE.WebGLRenderTarget | null): void => {
    renderer.setRenderTarget(into);
    renderer.render(mesh, flat);
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      tGlow: { value: blurB.texture },
      tShade: { value: shade.texture },
      tDepth: { value: target.depthTexture },
      uPixel: pixel,
      uLens: lens,
      uTan: tan,
      uBeam: { value: new THREE.Vector4() },
      uBeamDir: { value: new THREE.Vector3(0, 0, -1) },
      tScene: { value: target.texture },
      tMask: { value: mask.texture },
      uTime: { value: 0 },
      uThreat: { value: 0 },
      uDread: { value: 0 },
      uExposure: exposure,
      uOutline: { value: 0 },
      uTexel: { value: new THREE.Vector2() },
    },
    vertexShader: SCREEN_VERT,
    fragmentShader: FRAG,
    depthTest: false,
    depthWrite: false,
  }) as ScreenMaterial;
  const screen = new THREE.Mesh(screenTri(), mat),
    flat = new THREE.Camera();
  screen.frustumCulled = false;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.info.autoReset = false; // so renderer.info counts the scene, not just the last pass

  // In a headset there is no second pass: three.js draws each eye straight into the headset's buffer. The tone
  // mapping is the renderer's own, the outline is rim.ts's, and the grain, the fringing and the tearing are left
  // out, as they are not a comfortable thing to have strapped to the face. The torch's shadow is the low quality's.
  const rims = createRims();
  let headset = false;
  function setHeadset(on: boolean): void {
    if (on === headset) return;
    headset = on;
    renderer.toneMapping = on ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    if (!on) rims.show([]);
    apply();
  }

  function apply(): void {
    const q = QUALITY[headset ? 'low' : name];
    mat.defines = { ...(q.fringe && { FRINGE: 1 }), ...(q.shade && { SHADE: 1 }) };
    mat.needsUpdate = true;
    torch.shadow.mapSize.setScalar(q.shadow);
    torch.shadow.map?.dispose();
    torch.shadow.map = null;
  }
  apply();

  return {
    get quality(): string {
      return name;
    },
    // Compiles every shader the scene will need now, so none waits for the frame it first shows in.
    compile(scene: THREE.Scene, camera: THREE.Camera): void {
      renderer.compile(scene, camera);
    },
    // Match the drawing buffer to the canvas, within what the quality allows.
    fit(canvas: HTMLCanvasElement, camera: THREE.PerspectiveCamera): void {
      if (renderer.xr.isPresenting) return; // the headset has its own size
      const w = canvas.clientWidth,
        h = canvas.clientHeight,
        q = QUALITY[name],
        ratio = Math.min(devicePixelRatio || 1, q.width / Math.max(1, w), q.ratio);
      const pw = Math.round(w * ratio),
        ph = Math.round(h * ratio);
      if (!w || (target.width === pw && target.height === ph)) return;
      renderer.setPixelRatio(ratio);
      renderer.setSize(w, h, false);
      target.setSize(pw, ph);
      mask.setSize(pw, ph);
      const part = (t: THREE.WebGLRenderTarget, k: number): void => t.setSize(Math.max(1, Math.round(pw / k)), Math.max(1, Math.round(ph / k)));
      part(shade, 2);
      part(bright, 4);
      part(blurA, 8);
      part(blurB, 8);
      pixel.value.set(1 / pw, 1 / ph);
      // Edge width in texels, so the outline is about as thick on any screen.
      const k = Math.max(1, ph / 720);
      mat.uniforms.uTexel.value.set(k / pw, k / ph);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },
    // threat, dread: 0 to 1. stop: exposure multiplier against torch glare. now: milliseconds, for timing frames.
    // marks: what to outline this frame (outline.ts), or nothing.
    render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, now: number, threat: number, dread: number, stop: number, marks: OutlineMark[] = []): void {
      setHeadset(renderer.xr.isPresenting);
      if (headset) {
        last = 0;
        renderer.toneMappingExposure = EXPOSURE * stop;
        renderer.info.reset();
        torch.shadow.autoUpdate = torch.intensity > 0;
        rims.show(marks);
        renderer.render(scene, camera);
        return;
      }
      if (!asked && name === 'high' && last) {
        if (++frames > WARMUP) spent += now - last;
        if (frames === WARMUP + SAMPLE) {
          if (spent / SAMPLE > SLOW_MS) {
            name = 'low';
            apply();
          }
        }
      }
      last = now;
      const u = mat.uniforms;
      u.uTime.value = (now / 1000) % 600;
      u.uThreat.value = threat;
      u.uDread.value = dread;
      u.uExposure.value = EXPOSURE * stop;
      renderer.info.reset();
      torch.shadow.autoUpdate = torch.intensity > 0; // no shadow pass for a torch that is off
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
      u.uOutline.value = drawMask(scene, camera, marks) ? 1 : 0;
      lens.value.set(camera.near, camera.far);
      const up = Math.tan(THREE.MathUtils.degToRad(camera.getEffectiveFOV() / 2));
      tan.value.set(up * camera.aspect, up);
      // The haze is the guard's own torch, so only in the guard's own eyes. The torch hangs from the camera, so its
      // place in it is its place in view.
      const mine = torch.parent === camera;
      u.uBeam.value.set(torch.position.x, torch.position.y, torch.position.z, mine ? torch.intensity * HAZE : 0);
      u.uBeamDir.value.subVectors(torch.target.position, torch.position).normalize();
      // A pass that draws one triangle casts no shadows; three.js would look for some.
      const shadows = renderer.shadowMap.autoUpdate;
      renderer.shadowMap.autoUpdate = false;
      if (QUALITY[name].shade) draw(shadePass, shade);
      draw(brightPass, bright);
      from.value = bright.texture;
      step.value.set(1 / blurA.width, 0);
      draw(blurPass, blurA);
      from.value = blurA.texture;
      step.value.set(0, 1 / blurA.height);
      draw(blurPass, blurB);
      draw(screen, null);
      renderer.shadowMap.autoUpdate = shadows;
    },
  };
}
