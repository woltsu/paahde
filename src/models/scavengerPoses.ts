// How the scavenger (src/models/scavenger.ts) holds things and poses its arms: the hand's grips on a held thing, the
// guns' holds at the low ready and aiming, the spyglass's, the mace's hold and stroke, and the speed slide's hands.
// Holds in root space (forward -Z, right +X, up +Y); grips in the held thing's own frame.
import * as THREE from 'three/webgpu';
import { RECEIVERS } from '../../shared/bosses.ts';
import { MACE_LEFT } from './mace';

/** How a held thing sits in the right hand, in the thing's own frame: the fingers' direction (wrist to knuckles),
 *  the thumb side, where the wrist is, and how far the two finger joints and the thumb close round it (rad, over
 *  the clip's). */
export type Grip = { a: THREE.Vector3; t: THREE.Vector3; wrist: THREE.Vector3; curl: number[]; frame: THREE.Matrix4 };
function makeGrip(a: THREE.Vector3, t: THREE.Vector3, wrist: THREE.Vector3, curl: [number, number, number]): Grip {
  a.normalize();
  t.addScaledVector(a, -t.dot(a)).normalize();
  const frame = new THREE.Matrix4().makeBasis(a, t, new THREE.Vector3().crossVectors(a, t)).setPosition(wrist).invert();
  return { a, t, wrist, curl, frame };
}
/** The canteen (canteen.glb: origin at the bottom, up +Y, width X, front +Z) held by its outer edge: palm on the
 *  edge, thumb up, fingers forward over the front, the body inboard of the hand. */
export const CANTEEN_GRIP = makeGrip(new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0.09, 0.09, 0.06), [0.8, 0.6, 0.5]);
/** A fist round a handle at the origin, running fore and aft (thumb forward), fingers down. */
export const FIST = makeGrip(new THREE.Vector3(-0.2, -1, 0), new THREE.Vector3(0, 0, -1), new THREE.Vector3(0.044, 0.068, 0), [1.1, 1.0, 1.2]);
/** Fingers and thumb round a gun's grip or the spyglass's barrel. */
export const GUN_FIST = [0.9, 0.8, 0.7];

/** The carried spyglass (root space): objective down and a little forward, its up, and the grip from the right
 *  shoulder joint (down by the thigh). Raised: the grip is SCOPE_EYE ahead of the eye (the drawn-out eyepiece). */
export const SCOPE_READY = new THREE.Vector3(0.05, -0.9, -0.35).normalize();
export const SCOPE_READY_UP = new THREE.Vector3(0, 0.35, -0.9);
export const SCOPE_READY_AT = new THREE.Vector3(0.06, -0.52, -0.1);
export const SCOPE_EYE = 0.215;

/** How a gun is held (root space: forward -Z, right +X, up +Y). */
export type GunHold = {
  /** At the low ready: the muzzle direction, the gun's up, and the grip from the right shoulder joint. */
  ready: THREE.Vector3; readyUp: THREE.Vector3; readyAt: THREE.Vector3;
  /** Aiming: the grip is `aimOut` along the aim from the shoulder joint + `aimFrom`. */
  aimFrom: THREE.Vector3; aimOut: number;
  /** Where the right elbow points, at the ready and aiming. */
  elbow: THREE.Vector3; aimElbow: THREE.Vector3;
  /** Torso turn into the aiming stance (rad about +Y; - brings the left shoulder forward). */
  twist: number;
  /** Two hands: the left closes this far along the bore ahead of the grip (the handguard). */
  support?: number;
};
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
/** The rifle across the body, muzzle down to the front left, both hands; aiming, the butt in the shoulder. The
 *  pistol (and the jammer, built in its frame) in the right hand, down by the thigh; aiming, the arm out straight. */
const RIFLE: GunHold = {
  ready: V(-0.62, -0.38, -0.55).normalize(), readyUp: V(0.25, 1, -0.2), readyAt: V(-0.04, -0.34, -0.24),
  aimFrom: V(-0.06, -0.06, 0.02), aimOut: 0.3,
  elbow: V(0.7, -0.6, 0.6), aimElbow: V(1, -0.9, 0.3),
  twist: -0.45, support: 0.24,
};
/** The blaster: held as the rifle, the left hand a little further out along its longer handguard, the stock a little
 *  lower aiming (its sights are up on the carry handle). */
const BLASTER: GunHold = {
  ready: V(-0.62, -0.4, -0.55).normalize(), readyUp: V(0.25, 1, -0.2), readyAt: V(-0.04, -0.36, -0.24),
  aimFrom: V(-0.06, -0.11, 0.02), aimOut: 0.33,
  elbow: V(0.7, -0.6, 0.6), aimElbow: V(1, -0.9, 0.3),
  twist: -0.45, support: 0.31,
};
/** The piercer: the heaviest thing carried. Low across the hips, the long rails sloping down to the front left, the left
 *  hand braced under the handguard further out; aiming, the stock lower in the shoulder (its scope sits high) and the
 *  torso turned further into it. */
const PIERCER: GunHold = {
  ready: V(-0.55, -0.43, -0.64).normalize(), readyUp: V(0.25, 1, -0.3), readyAt: V(-0.03, -0.4, -0.2),
  aimFrom: V(-0.06, -0.13, 0.03), aimOut: 0.32,
  elbow: V(0.7, -0.8, 0.5), aimElbow: V(1, -1, 0.3),
  twist: -0.55, support: 0.33,
};
const PISTOL: GunHold = {
  ready: V(-0.05, -0.75, -0.6).normalize(), readyUp: V(0, 0.6, -0.75), readyAt: V(0.07, -0.5, -0.12),
  aimFrom: V(-0.04, -0.02, 0), aimOut: 0.56,
  elbow: V(0.5, -0.4, 1), aimElbow: V(0.4, -1, 0),
  twist: 0.2,
};
/** The scrap mace (src/models/mace.ts, the shaft along +Z) in both fists like a bat, the left fist MACE_LEFT below the
 *  right: shouldered, the shaft resting back over the right shoulder, the fists at the chest. Swung (swing), the hold follows MACE_STROKE. */
export const MACE: GunHold = {
  ready: V(0.3, 0.55, 0.78).normalize(), readyUp: V(0, 0, -1), readyAt: V(-0.06, -0.36, -0.16),
  aimFrom: V(0, 0, 0), aimOut: 0,
  elbow: V(0.7, -0.8, 0.3), aimElbow: V(0.7, -0.8, 0.3),
  twist: 0, support: MACE_LEFT,
};
/** The mace's stroke (as the hands' MaceSwing, tools/models/hands.py): when (0..1 of MACE_SWING_S); the shaft's
 *  direction; the right fist from the right shoulder; the torso's turn (rad, + to the left) and lean forward (rad), in
 *  root space (forward -Z, right +X, up +Y). Slow up onto the right shoulder, whipped round flat through the blow
 *  ahead (MACE_STRIKE_MS), carried through low to the left as the body unwinds, and back up. */
export type StrokeKey = { t: number; dir: THREE.Vector3; at: THREE.Vector3; turn: number; lean: number };
export const MACE_SWING_S = 0.7;
export const MACE_STROKE: StrokeKey[] = [
  { t: 0, dir: MACE.ready, at: MACE.readyAt, turn: 0, lean: 0 },
  { t: 0.32, dir: V(0.55, 0.5, 0.65), at: V(0.04, -0.06, 0), turn: -0.55, lean: -0.08 }, // wound back, rearing up
  { t: 0.43, dir: V(0.9, 0.1, -0.4), at: V(0, -0.2, -0.3), turn: -0.2, lean: 0.1 }, // coming round flat from the right
  { t: 0.5, dir: V(-0.1, 0, -1), at: V(-0.14, -0.28, -0.46), turn: 0.25, lean: 0.3 }, // the blow, level ahead, leaning into it
  { t: 0.6, dir: V(-0.95, -0.1, -0.25), at: V(-0.32, -0.33, -0.32), turn: 0.5, lean: 0.25 }, // through to the left
  { t: 0.76, dir: V(-0.6, -0.45, 0.6), at: V(-0.28, -0.4, -0.14), turn: 0.4, lean: 0.15 }, // carried through low left
  { t: 1, dir: MACE.ready, at: MACE.readyAt, turn: 0, lean: 0 },
];
export const GUN_HOLD: Record<string, GunHold> = {
  laser_rifle: RIFLE, laser_pistol: PISTOL, blaster: BLASTER, piercer: PIERCER, graviton_pistol: PISTOL, jammer: PISTOL, grinder: PISTOL, wrench: PISTOL, scrap_mace: MACE, ...Object.fromEntries(Object.values(RECEIVERS).map((k) => [k, PISTOL])),
};

/** Speed slide (slidePose): extra lean back (rad) and where the trailing left hand touches the sand (root space,
 *  forward -Z, along the slope). */
export const SLIDE_LEAN = 0.35;
export const SLIDE_HAND = V(-0.42, 0.05, 0.3);
/** Where the free right hand rests from its shoulder (tilt space), and its fingers' direction (forward, a little down). */
export const SLIDE_REST = V(0.22, -0.24, -0.44);
export const SLIDE_FINGERS = V(-0.03, -0.06, -0.15);
