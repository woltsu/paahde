// The warden: a humanoid guard robot after Boston Dynamics' electric Atlas (a lean, smooth-shelled biped, a round
// ring-lamp head on a thin neck), ~2.4 m tall, its right forearm a heavy cannon. Its upper body turns freely on its
// waist, all the way round and on, so it faces and shoots any way while its legs walk another: it can run from you
// with its chest turned to you, or spin round on its hips to face you without breaking its stride.
//
// Indoors only: it lies curled up in its storage form at its post (a level's `wardens`: the datacenter's hall, the
// campus's halls) until someone comes near, unfolds, hunts them through the rooms, and once it has lost them walks back
// and curls up again.
//
// Weak points: its face (shot out, the head blows apart and it goes on headless, firing blind) and the vents on its back
// (dead). Server side and AI server/wardens.ts; model tools/blender/warden.py -> public/models/warden.glb; rig, gait and
// look src/world/warden.ts; the models lab's src/models/wardenLab.ts (models-lab.html?warden). docs/warden.md.

/** Rig lengths and joint places (metres at game size; +Z forward, Y up); they must match tools/blender/warden.py. */
export const WARDEN = {
  /** Hip balls at (±hipX, hipY, 0) from the pelvis's centre; the waist's turntable at `waist`. */
  hipX: 0.15, hipY: -0.06,
  waist: [0, 0.13, 0] as const,
  /** Hip to knee, knee to ankle; the ankle stands `ankle` over the sole. */
  thigh: 0.56, shin: 0.54, ankle: 0.1,
  /** In the torso (origin at the waist): the shoulder balls at (±shoulder[0], shoulder[1], shoulder[2]), the neck's pivot. */
  shoulder: [0.31, 0.6, -0.02] as const,
  neck: [0, 0.74, 0.03] as const,
  /** Shoulder to elbow, elbow to wrist; the cannon's muzzle from the elbow (the right forearm's frame, down its -Y). */
  upper: 0.38, fore: 0.36,
  muzzle: [0, -0.64, 0.025] as const,
  /** The pelvis's centre over level ground, standing (knees a little bent, as Atlas stands). */
  standY: 1.16,
};

/** Speeds (m/s): a walk, a run (a player runs 7.5; it doesn't outrun you, it outguns you). The gait
 *  (src/world/warden.ts) goes from a walk to a run (a moment in the air each step) between WALK and RUN. */
export const WARDEN_WALK = 1.8, WARDEN_RUN = 6;

/** How fast its torso turns on its waist (rad/s): it spins to you quicker than a player can turn round. Its legs
 *  turn to where they're going slower (they have to step round). */
export const WARDEN_TORSO_TURN = 5, WARDEN_HIPS_TURN = 4;

/** Its weak points (index in a hit's `index`, bit in `broken`): the face (the ring lamp's glass, from the front) and the
 *  battery vents across its back pack. Shoot out the face and its head blows apart, but it goes on headless: walking,
 *  turning and firing blind. Break the vents and it dies. Rifle hits each takes (the rest of it is armour: a walker's
 *  plate, as the runner's hull). */
export const WP_FACE = 0, WP_BACK = 1;
export const WARDEN_HP: readonly number[] = [2, 3];
/** Headless (its face shot out), and dead (its back), by the `broken` bit mask. */
export const wardenHeadless = (broken: number) => (broken & (1 << WP_FACE)) !== 0;
export const wardenDead = (broken: number) => (broken & (1 << WP_BACK)) !== 0;
/** Where the weak points are, as the server reckons them: in the torso's frame (m from the waist: +Z the way its chest
 *  faces, Y up), the waist WARDEN_WAIST_Y over the ground. The face is gone with its head. */
export const WARDEN_POINTS: readonly { x: number; y: number; z: number }[] = [
  { x: 0, y: WARDEN.neck[1] + 0.17, z: 0.08 },
  { x: 0, y: 0.5, z: -0.27 },
];
export const WARDEN_WAIST_Y = WARDEN.standY + WARDEN.waist[1];
/** The same in its storage form (folded all the way, WARDEN_FOLD 1), but from its ground (not its waist): curled up, its
 *  face is low over its knees, looking down, and its back's vents face up and back. Measured on the drawn pose
 *  (src/world/warden.ts, models-lab.html?warden=sleep). */
export const WARDEN_POINTS_FOLDED: readonly { x: number; y: number; z: number }[] = [
  { x: 0, y: 0.87, z: 0.87 },
  { x: 0, y: 1.13, z: 0.39 },
];
/** Weak point i (as above) folded `fold` (0 standing .. 1 curled up), from its ground in the torso's frame, into `out`. */
export function wardenPoint(i: number, fold: number, out: { x: number; y: number; z: number }) {
  const a = WARDEN_POINTS[i], b = WARDEN_POINTS_FOLDED[i];
  out.x = a.x + (b.x - a.x) * fold;
  out.y = WARDEN_WAIST_Y + a.y + (b.y - WARDEN_WAIST_Y - a.y) * fold;
  out.z = a.z + (b.z - a.z) * fold;
  return out;
}
/** Its head's height over the ground (it sees from there), and its right shoulder (the cannon's) in the torso's frame. */
export const WARDEN_EYE_Y = WARDEN_WAIST_Y + WARDEN.neck[1] + 0.17;
export const WARDEN_GUN_SHOULDER = [-WARDEN.shoulder[0], WARDEN.shoulder[1], WARDEN.shoulder[2]] as const;
/** Headless it fires blind: at a spot BLIND_MIN..BLIND_MAX m to one side of its prey (across its line of fire, up to
 *  BLIND_ALONG nearer or further, never below their chest, up to BLIND_UP over it), wandering about: always wide of
 *  them by more than a bolt's burst reaches (shared/guardians.ts BLAST_R, 3 m), so standing still you live; walk into
 *  its fire and you don't. */
const BLIND_MIN = 4.5, BLIND_MAX = 9, BLIND_ALONG = 3, BLIND_UP = 2;
/** A blind aim's offset from its prey's chest, its line of fire along (dx, dz), by `random` (0..1), into `out`. */
export function blindOffset(random: () => number, dx: number, dz: number, out: { x: number; y: number; z: number }) {
  const l = Math.hypot(dx, dz) || 1, ax = dx / l, az = dz / l;
  const side = (random() < 0.5 ? -1 : 1) * (BLIND_MIN + random() * (BLIND_MAX - BLIND_MIN)), along = (random() * 2 - 1) * BLIND_ALONG;
  out.x = az * side + ax * along;
  out.y = random() * BLIND_UP;
  out.z = -ax * side + az * along;
  return out;
}

// --- Its post and its hunt (server/wardens.ts) ---

/** Its cannon: charged GUN_CHARGE_MS before each shot (clients whine as it does), a shot every GUN_FIRE_MS at most. It
 *  fires on the move: the torso keeps the cannon on you whichever way its legs go. */
export const WARDEN_CHARGE_MS = 900, WARDEN_FIRE_MS = 2600;
/** What it's doing ('bots' `w` st): curled up asleep at its post; unfolding (woken); hunting; walking back to its post
 *  to curl up again; dead. */
export const W_SLEEP = 0, W_HUNT = 1, W_HOME = 2, W_DEAD = 3, W_WAKE = 4;
/** How long (ms) it takes to unfold and stand once woken (it can't walk or fire meanwhile), and to curl up again. */
export const WARDEN_WAKE_MS = 1600, WARDEN_FOLD_MS = 2400;
/** 'bots' `w`, per warden: id, x, z, yaw (its hips' heading), st (W_*), hunt (0 nobody, 1 someone else, 2 you), look
 *  (0/1) and the point it aims at (x, y, z; headless, a blind one), gun (-1 idle, 0 aiming, 1 charging), broken (bit
 *  mask by WP_*), dead (0 alive, else seconds since), fold (0 standing .. 1 curled up in its storage form). */
export const WARDEN_STRIDE = 14;
