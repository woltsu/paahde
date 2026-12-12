// Placing a rigid part between two joints (the walkers' and bosses' procedural legs: src/world/guardians.ts,
// src/world/queen.ts, src/world/colossus.ts).
import * as THREE from 'three/webgpu';

const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3(), _m = new THREE.Matrix4();

/** Point `o` along +Z from `from` to `to`, its +Y towards `pole` (the perpendicular part), at `from`. */
export function pointAlong(o: THREE.Object3D, from: THREE.Vector3, to: THREE.Vector3, pole: THREE.Vector3) {
  _z.subVectors(to, from).normalize();
  _x.crossVectors(pole, _z);
  if (_x.lengthSq() < 1e-6) _x.set(1, 0, 0);
  _x.normalize();
  _y.crossVectors(_z, _x);
  _m.makeBasis(_x, _y, _z);
  o.quaternion.setFromRotationMatrix(_m);
  o.position.copy(from);
}
