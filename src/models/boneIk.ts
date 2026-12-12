// Turning a skinned rig's bones towards world targets (the scavenger's arms and legs, src/models/scavenger.ts; the
// crouch, src/models/crouchGait.ts): aim a bone at a point, two-bone reach, orient a bone to a frame, and rotate one
// about the root's axes. Each turns the bone in its parent's frame and refreshes its world matrix.
import * as THREE from 'three/webgpu';

const _s = new THREE.Vector3(), _e = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3();
const _dir = new THREE.Vector3(), _bend = new THREE.Vector3(), _from = new THREE.Vector3(), _axis = new THREE.Vector3();
const _gc = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qa = new THREE.Quaternion(), _wq = new THREE.Quaternion(), _pq = new THREE.Quaternion();
const _gq = new THREE.Quaternion(), _gq2 = new THREE.Quaternion();
const _gm2 = new THREE.Matrix4();

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

/** Two-bone IK: turn `upper` and `lower` so `end` (the lower bone's child) reaches `target`, the middle joint
 *  bending towards `pole` (world directions and points). */
export function reach(upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3) {
  upper.getWorldPosition(_s);
  lower.getWorldPosition(_e);
  end.getWorldPosition(_w);
  const a = _s.distanceTo(_e), b = _e.distanceTo(_w);
  _dir.subVectors(target, _s);
  const d = clamp(_dir.length(), Math.abs(a - b) + 1e-3, a + b - 1e-3);
  _dir.normalize();
  const along = (a * a - b * b + d * d) / (2 * d);
  _bend.copy(pole).addScaledVector(_dir, -pole.dot(_dir)).normalize();
  _e.copy(_s).addScaledVector(_dir, along).addScaledVector(_bend, Math.sqrt(Math.max(0, a * a - along * along)));
  aim(upper, lower, _e);
  aim(lower, end, target);
}

/** Turn `bone` so its own directions `a` and `t` (its frame, square to each other) point along `A` and `T` (world). */
export function orient(bone: THREE.Object3D, a: THREE.Vector3, t: THREE.Vector3, A: THREE.Vector3, T: THREE.Vector3) {
  T.addScaledVector(A.normalize(), -T.dot(A)).normalize();
  _gq.setFromRotationMatrix(_gm2.makeBasis(a, t, _gc.crossVectors(a, t))).invert();
  _gq2.setFromRotationMatrix(_gm2.makeBasis(A, T, _gc.crossVectors(A, T))).multiply(_gq);
  bone.parent!.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(_gq2));
  bone.updateMatrixWorld(true);
}

/** Turn `bone` (the shortest way) so its child `child` lies on the line towards `target` (world). */
export function aim(bone: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3) {
  bone.getWorldPosition(_p);
  _from.subVectors(child.getWorldPosition(_w), _p).normalize();
  _q.setFromUnitVectors(_from, _w.subVectors(target, _p).normalize());
  bone.getWorldQuaternion(_wq);
  bone.parent!.getWorldQuaternion(_pq);
  bone.quaternion.copy(_pq.invert().multiply(_q).multiply(_wq));
  bone.updateMatrixWorld(true);
}

/** Rotate `bone` by `angle` about one of the root's local axes (about X, + = look up for a model facing -Z). */
export function rotateAboutRoot(root: THREE.Object3D, bone: THREE.Object3D, axis: THREE.Vector3, angle: number) {
  _axis.copy(axis).transformDirection(root.matrixWorld);
  bone.getWorldQuaternion(_q);
  _axis.applyQuaternion(_q.invert());
  bone.quaternion.multiply(_qa.setFromAxisAngle(_axis, angle));
}

/** A humanoid rig's bones as the pose helpers drive them (src/models/ridePose.ts, src/models/ladderPose.ts; the
 *  scavenger's, src/models/scavenger.ts): the root (scaled to the body's size) and, between it and the model, `tilt`;
 *  upper arm, forearm, hand, index finger (left, right); thigh, shin, foot, toes (left, right); the hands' fingers' and
 *  thumb's directions in the hand bone's frame; the body's proportions; and `close` to curl hand `side`'s fingers. */
export type LimbRig = {
  readonly root: THREE.Object3D;
  readonly tilt: THREE.Object3D;
  readonly hips: THREE.Object3D | null;
  readonly spine: THREE.Object3D | null;
  readonly neck: THREE.Object3D | null;
  readonly arms: THREE.Object3D[][];
  readonly legs: THREE.Object3D[][];
  readonly hands: { a: THREE.Vector3; t: THREE.Vector3 }[];
  readonly body: { stride: number; size: number };
  close(side: number, curl: number[]): void;
};
