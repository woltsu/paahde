// Riding (src/models/scavenger.ts, pose.ride): the hips on the seat, the upper body bent over the bars, the hands on
// the grips and the feet on the pegs, all from the vehicle's contact points (RidePose, src/players.ts). A short rider
// (a dwarf, a gnome) sits forward, leans further over the bars and rests its feet higher (docs/character.md).
import * as THREE from 'three/webgpu';
import type { RidePose } from '../players';
import { aim, type LimbRig, reach, rotateAboutRoot } from './boneIk';

const X_AXIS = new THREE.Vector3(1, 0, 0);
const Y_AXIS = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const _t = new THREE.Vector3(), _o = new THREE.Vector3(), _p = new THREE.Vector3(), _s0 = new THREE.Vector3();
const _pole = new THREE.Vector3();
const _im = new THREE.Matrix4();
/** A rider short of the bars leans over them this much more at a time (rad), at most this many times. */
const RIDE_REACH_STEP = 0.08;
const RIDE_REACH_STEPS = 6;
/** How far forward on the seat a rider with no legs at all would sit (m; a gnome half that, on the back of the tank),
 *  and how much higher per metre forward (the seat rises to the tank). */
const RIDE_FORWARD = 0.42;
const RIDE_PERCH = 0.3;
/** Where a rider's toes point when the vehicle doesn't say (RidePose.toe): forward and down off the bike's pegs. */
const RIDE_TOE = new THREE.Vector3(0, -1, -1);

/** Sit on the bike: move the body so the hips are on the seat, bend the upper body, then reach the hands and feet. */
export function ride(rig: LimbRig, r: RidePose) {
  if (!rig.hips || !rig.spine) return;
  rig.tilt.rotation.set(0, 0, 0);
  rig.root.updateMatrixWorld(true);
  // The pose is in the parent's space; this root is scaled to the body's size.
  const toRoot = _im.copy(rig.root.matrix).invert();
  // A short rider sits up on the front of the seat, nearer the bars.
  const forward = RIDE_FORWARD * (1 - rig.body.stride);
  _t.copy(r.seat).add(_o.set(0, forward * (r.perch ?? RIDE_PERCH), -forward)).applyMatrix4(toRoot);
  rig.tilt.position.add(_t.sub(rig.root.worldToLocal(rig.hips.getWorldPosition(_p))));
  rig.root.updateMatrixWorld(true);
  rotateAboutRoot(rig.root, rig.spine, Z_AXIS, r.lean);
  rotateAboutRoot(rig.root, rig.spine, Y_AXIS, r.twist);
  rotateAboutRoot(rig.root, rig.spine, X_AXIS, -r.tuck);
  // Keep looking ahead over the bars.
  if (rig.neck) rotateAboutRoot(rig.root, rig.neck, X_AXIS, r.tuck * 0.8);
  rig.root.updateMatrixWorld(true);
  // Short arms (a dwarf, a gnome) can't reach the bars sitting up: lean further over them until they can.
  for (let n = 0; n < RIDE_REACH_STEPS && rig.arms.length === 2; n++) {
    let short = 0;
    for (let i = 0; i < 2; i++) {
      const arm = rig.arms[i];
      const len = arm[0].getWorldPosition(_s0).distanceTo(arm[1].getWorldPosition(_t)) + _t.distanceTo(arm[2].getWorldPosition(_o));
      rig.root.localToWorld(_t.copy(r.grips[i]).applyMatrix4(toRoot));
      short = Math.max(short, _s0.distanceTo(_t) - len * 0.97);
    }
    if (short <= 0) break;
    rotateAboutRoot(rig.root, rig.spine, X_AXIS, -RIDE_REACH_STEP);
    if (rig.neck) rotateAboutRoot(rig.root, rig.neck, X_AXIS, RIDE_REACH_STEP);
    rig.root.updateMatrixWorld(true);
  }
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    const arm = rig.arms[i];
    if (arm) {
      // Wrist a hand's width behind and above the grip; elbows out and down; fingers forward round the bar.
      rig.root.localToWorld(_t.copy(r.grips[i]).applyMatrix4(toRoot).add(_o.set(-side * 0.02, 0.04, 0.07)));
      reach(arm[0], arm[1], arm[2], _t, _pole.set(side, -0.6, 0.4).transformDirection(rig.root.matrixWorld));
      aim(arm[2], arm[3], rig.root.localToWorld(_t.copy(r.grips[i]).applyMatrix4(toRoot).add(_o.set(0, -0.03, -0.05))));
    }
    const leg = rig.legs[i];
    if (leg) {
      // Knees forward and a little out, toes forward and down off the peg. Legs too short for the pegs (a dwarf, a
      // gnome) move the feet the climb's way instead (on the bike straight up onto the frame, on the quad up its toe
      // ramp), as far as they need: to where that line first comes within the leg's reach of the hip.
      rig.tilt.worldToLocal(leg[0].getWorldPosition(_s0));
      rig.tilt.worldToLocal(rig.root.localToWorld(_t.copy(r.pegs[i]).applyMatrix4(toRoot)));
      const len = (leg[0].getWorldPosition(_o).distanceTo(leg[1].getWorldPosition(_p)) + _p.distanceTo(leg[2].getWorldPosition(_o))) / rig.body.size;
      const most = len * 0.95, c = r.climb ?? Y_AXIS;
      _o.subVectors(_t, _s0);
      const dc = _o.dot(c), far = _o.lengthSq() - most * most;
      if (far > 0) _t.addScaledVector(c, Math.max(0, dc * dc >= far ? -dc - Math.sqrt(dc * dc - far) : -dc));
      rig.tilt.localToWorld(_t);
      reach(leg[0], leg[1], leg[2], _t, _pole.set(side * 0.35, 0.3, -1).transformDirection(rig.root.matrixWorld));
      _o.copy(r.toe ?? RIDE_TOE).normalize().transformDirection(rig.root.matrixWorld);
      aim(leg[2], leg[3], _t.add(_o.multiplyScalar(0.17 * rig.body.stride)));
    }
  }
}

