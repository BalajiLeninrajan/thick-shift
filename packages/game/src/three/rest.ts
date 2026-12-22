// Saves three.js work on things it would do again every frame for nothing: it works out where every object in the
// scene stands each frame, drawn or not, moved or not.
import type { Object3D } from 'three';

// While o is hidden, neither it nor anything under it is worked out. The frame it shows again brings it up to date.
export function restHidden(o: Object3D): void {
  const update = o.updateMatrixWorld;
  o.updateMatrixWorld = force => {
    if (o.visible) update.call(o, force);
  };
}
