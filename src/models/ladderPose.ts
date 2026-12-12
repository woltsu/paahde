// Climbing a ladder (src/models/scavenger.ts, pose.ladder): the hips back from the rungs, hands round their rungs and
// feet on theirs, each limb's rung from the climbing height (src/models/climbCycle.ts). Measured from the body's own
// legs and arms, so every body climbs the same ladder.
import * as THREE from 'three/webgpu';
import { CLIMB_D, RUNG } from '../../shared/towers.ts';
import { LEFT_FOOT, LEFT_HAND, limbAt, RIGHT_FOOT, RIGHT_HAND } from './climbCycle';
import { aim, type LimbRig, orient, reach, rotateAboutRoot } from './boneIk';

const X_AXIS = new THREE.Vector3(1, 0, 0);
const _t = new THREE.Vector3(), _o = new THREE.Vector3(), _p = new THREE.Vector3(), _s0 = new THREE.Vector3();
const _pole = new THREE.Vector3(), _ga = new THREE.Vector3(), _gt = new THREE.Vector3();
const _im = new THREE.Matrix4();
// Climbing a ladder (climbLadder), in metres of the climber's space: the ankle over and behind the rung its ball is on;
// the feet's and hands' half spread (inside the rails: shared/towers.ts RUNG_HALF); the hips behind the rungs and how
// much of the standing hip height they keep (the knees bent); the chest's lean in (rad); a moving hand's and foot's
// swing back off the ladder at the top of its arc, and the foot's lift; the fingers round a rung and open.
const ANKLE_OVER_RUNG = 0.07, ANKLE_BEHIND = 0.12;
const FOOT_X = 0.12, HAND_X = 0.17;
const HIP_BACK = 0.36, HIP_BEND = 0.9;
const LEAN_IN = 0.12;
const HAND_LIFT = 0.12, FOOT_LIFT = 0.14, FOOT_RAISE = 0.06;
const RUNG_FIST = [1.1, 1.0, 1.0], OPEN = [0.25, 0.2, 0.1];
// The overhand grip: the wrist this far back from the rung along the reach and this far over it; the fingers tipped
// down over the rung by this much (of the reach direction's length).
const GRIP_BACK = 0.075, GRIP_OVER = 0.025, GRIP_TIP = 0.3;
const _cg = new THREE.Vector3(), _cd = new THREE.Vector3(), _cs = new THREE.Vector3(), _cq = new THREE.Quaternion();

/**
 * On a ladder: the hips back from the rungs at a climber's height over the feet, leaning in a little; each hand round
 * its rung (fingers over the top, wrist behind and above it, elbows out and down), each foot's ball on its rung (the
 * ankle behind and above it, knees towards the ladder, toes through). The rungs each limb is on come from the height
 * (src/models/climbCycle.ts); a limb moving swings back off the ladder in an arc, its hand open. Measured from the
 * body's own legs and arms, so every body (human, dwarf, gnome) climbs the same ladder.
 */
export function climbLadder(rig: LimbRig, c: { h: number; top: number }) {
  if (!rig.hips || !rig.spine || rig.arms.length < 2 || rig.legs.length < 2) return;
  rig.tilt.rotation.set(0, 0, 0);
  rig.root.updateMatrixWorld(true);
  const parent = rig.root.parent!;
  // In the parent's space (the climber's: feet at the origin on the climbing line, the rungs CLIMB_D ahead along -Z):
  // the standing body's hip height and shoulder height, as the Idle clip has them.
  const at = (o: THREE.Object3D, v: THREE.Vector3) => parent.worldToLocal(o.getWorldPosition(v));
  const hipY = at(rig.hips, _s0).y - Math.min(at(rig.legs[0][2], _t).y, at(rig.legs[1][2], _o).y) + ANKLE_OVER_RUNG;
  const shoulderY = at(rig.arms[1][0], _p).y - at(rig.hips, _t).y + hipY;
  // The hands go a whole number of rungs over the feet: from the chest to a little over the head as they step (the
  // arms near straight, as in climbers measured: the elbow some 25° bent at its most).
  const up = Math.max(2, Math.round((shoulderY + 0.1) / RUNG)) * RUNG;
  const limbs = [0, 1, 2, 3].map((i) => limbAt(i, c.h, up, c.top));
  const rungZ = -CLIMB_D;
  // The hips: over the lower foot's rung by most of the legs' length, back from the rungs; swaying a little towards the
  // side whose hand holds while the other moves.
  const feet = (limbs[RIGHT_FOOT].y + limbs[LEFT_FOOT].y) / 2 - c.h;
  const sway = (limbs[LEFT_HAND].lift - limbs[RIGHT_HAND].lift) * 0.03;
  const toRoot = _im.copy(rig.root.matrix).invert();
  _t.set(sway, feet + hipY * HIP_BEND, rungZ + HIP_BACK).applyMatrix4(toRoot);
  rig.tilt.position.add(_t.sub(rig.root.worldToLocal(rig.hips.getWorldPosition(_p))));
  rig.root.updateMatrixWorld(true);
  // Lean the chest in towards the rungs; the head comes back up to look at them (the look pitch is on top).
  rotateAboutRoot(rig.root, rig.spine, X_AXIS, -LEAN_IN);
  if (rig.neck) rotateAboutRoot(rig.root, rig.neck, X_AXIS, LEAN_IN * 0.7);
  rig.root.updateMatrixWorld(true);
  const world = (x: number, y: number, z: number) => rig.root.localToWorld(_t.set(x, y, z).applyMatrix4(toRoot));
  for (let i = 0; i < 2; i++) {
    const side = i === 0 ? -1 : 1;
    // Arms: 0 left, 1 right; limbs: 0 right hand, 1 left hand.
    const hand = limbs[i === 0 ? LEFT_HAND : RIGHT_HAND], arm = rig.arms[i];
    // An overhand grip, as a climber holds a rung: the wrist straight, in line with the forearm, behind the rung
    // and a little over it (the palm comes down on its top), the fingers wrapping over and round its front, the
    // thumb under it towards the other hand. So the hand points the way the arm reaches from the shoulder.
    const g = _cg.set(side * HAND_X, hand.y - c.h, rungZ + hand.lift * HAND_LIFT);
    const d = _cd.copy(g).sub(parent.worldToLocal(arm[0].getWorldPosition(_cs))).normalize();
    const w = world(g.x - d.x * GRIP_BACK, g.y - d.y * GRIP_BACK + GRIP_OVER, g.z - d.z * GRIP_BACK).clone();
    reach(arm[0], arm[1], arm[2], w, _pole.set(side, -0.8, 0.35).transformDirection(rig.root.matrixWorld));
    const hm = rig.hands[i];
    if (hm) {
      // Fingers along the reach, tipped down a little over the rung; thumb in towards the other hand. Parent space
      // directions to world: the parent's rotation only.
      parent.getWorldQuaternion(_cq);
      _ga.set(d.x, d.y - GRIP_TIP, d.z).normalize().applyQuaternion(_cq);
      _gt.set(-side, -0.3, 0).normalize().applyQuaternion(_cq);
      orient(arm[2], hm.a, hm.t, _ga, _gt);
    }
    rig.close(i, hand.move > 0 ? OPEN : RUNG_FIST);
    const foot = limbs[i === 0 ? LEFT_FOOT : RIGHT_FOOT], leg = rig.legs[i];
    const fx = side * FOOT_X, fy = foot.y - c.h + ANKLE_OVER_RUNG + foot.lift * FOOT_RAISE, fz = rungZ + ANKLE_BEHIND + foot.lift * FOOT_LIFT;
    reach(leg[0], leg[1], leg[2], world(fx, fy, fz).clone(), _pole.set(side * 0.25, 0.4, -1).transformDirection(rig.root.matrixWorld));
    aim(leg[2], leg[3], world(fx, fy - 0.07, fz - 0.2));
  }
}

