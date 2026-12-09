// The warden: a humanoid hunting robot after Boston Dynamics' electric Atlas (a lean, smooth-shelled biped, a round
// ring-lamp head on a thin neck), ~2.4 m tall, its right forearm a heavy cannon. Its upper body turns freely on its
// waist, all the way round and on, so it faces and shoots any way while its legs walk another: it can run from you
// with its chest turned to you, or spin round on its hips to face you without breaking its stride.
//
// Weak points: its face (shot out, the head blows apart and it goes on headless, firing blind) and the vents on its back
// (dead). Drawn only for now (no server side yet): model tools/blender/warden.py -> public/models/warden.glb; rig, gait and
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
