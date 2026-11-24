// The gold edge round usable things, as a headset draws it. post.ts's own outline is worked out from a mask of the
// finished picture, which a headset has no such pass for: it draws each eye straight to its own buffer. Here every
// marked mesh gets a twin over it that glows where its surface turns away from the eye, which reads as an edge, and
// a faint wash inside. A wall in front hides it, as it hides the outline.

import * as THREE from 'three';
import type { OutlineMark } from '../types';

const VERT = `
varying vec3 vN; varying vec3 vV;
void main() {
  vec4 mv = modelViewMatrix * vec4( position, 1. );
  vN = normalMatrix * normal; vV = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = `
uniform vec4 uCol; varying vec3 vN; varying vec3 vV;
void main() {
  float rim = 1. - abs( dot( normalize( vN ), normalize( vV ) ) );
  gl_FragColor = vec4( uCol.rgb * uCol.a * ( .05 + .55 * rim * rim ), 1. );
}`;
type RimMaterial = THREE.ShaderMaterial & { uniforms: { uCol: THREE.IUniform<THREE.Vector4> } };
const isMesh = (o: THREE.Object3D): o is THREE.Mesh => 'isMesh' in o && o.isMesh === true;

export function createRims() {
  // One material for each marked object, shared by the twins of its meshes, and the twins themselves.
  const mats = new WeakMap<THREE.Object3D, RimMaterial>(),
    twins = new WeakMap<THREE.Object3D, THREE.Mesh[]>();
  let shown: THREE.Mesh[] = [];
  function twinsOf(obj: THREE.Object3D): THREE.Mesh[] {
    let list = twins.get(obj);
    if (list) return list;
    const mat = new THREE.ShaderMaterial({
      uniforms: { uCol: { value: new THREE.Vector4() } },
      vertexShader: VERT,
      fragmentShader: FRAG,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      polygonOffset: true, // drawn on the mesh's own surface, and must win
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }) as RimMaterial;
    mats.set(obj, mat);
    // The meshes are found first and given their twins after, or the walk would come to the twins themselves.
    const meshes: THREE.Mesh[] = [];
    obj.traverse(o => {
      if (isMesh(o) && o.name !== 'rim' && o.geometry.getAttribute('normal')) meshes.push(o);
    });
    list = meshes.map(o => {
      const t = new THREE.Mesh(o.geometry, mat);
      t.name = 'rim';
      t.castShadow = t.receiveShadow = false;
      t.visible = false;
      o.add(t);
      return t;
    });
    twins.set(obj, list);
    return list;
  }
  return {
    // The marks for this frame (outline.ts), or none to put every edge out.
    show(marks: OutlineMark[]): void {
      for (const t of shown) t.visible = false;
      shown = [];
      for (const m of marks) {
        const list = twinsOf(m.obj);
        mats.get(m.obj)?.uniforms.uCol.value.set(m.col[0], m.col[1], m.col[2], m.a);
        for (const t of list) {
          t.visible = true;
          shown.push(t);
        }
      }
    },
  };
}
