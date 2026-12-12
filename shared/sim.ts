// Deterministic movement simulation shared by client (prediction) and server (authority).
// Both sides must step with the same fixed DT and the same inputs, or prediction will drift.
// World axes: Y is up, the ground is the heightfield in terrain.ts.
//
// Sand feel:
// - Slope-aware speed: walking uphill is a slog, downhill is a little quicker.
// - Slip faces steeper than the angle of repose (~34°) avalanche: you slide down them and can only steer
//   sideways; trying to climb one just slows the slide.
// - No sprint: Shift is a speed slide (Deadshot-style). A press throws you into a fast slide that coasts on
//   low friction; a tap slides a short way, holding rides it until it slows. Downhill speeds you up, uphill
//   bleeds it off; steering only bends your heading. Jump out of it to keep the speed, then slide again on
//   landing (hold Shift in the air to slide the moment you touch down). Ctrl / C crouches.
// - Soft sand: you build up and lose speed a bit slowly (momentum), and hard landings bog you down briefly.
// - Rock (shared/rocks.ts) holds: bare rock up to ROCK_CLIMB_TAN doesn't slide; steeper rock is a wall you
//   can't walk up, only jump onto. Off its edge you fall or slide.
// - Sand bike (a motorcycle standing in the world, shared/vehicles.ts): see stepBike() below. Towing a cart behind it
//   (shared/cart.ts): `tow` and `hitch`, the cart's axle following the bike's hitch point each tick (towHitch). The
//   beginning's warehouse tug rides the same way, slower (PlayerState.tug, TUG), the one thing ridden off the sand.
// - Levels (shared/levels.ts): the ground, solids and ceiling come from level(s.level), the desert's or another's; a level
//   with flat floors has no slopes, slip faces or rock, and no weather or walkers reach one without them.
import { LAB_SPAWN } from './lab.ts';
import { bikeEngine, bikeTopSpeed } from './gear.ts';
import { GUARDIAN, KINDS, LEG_POST_H, LEG_POST_R } from './guardians.ts';
import { podSpawn } from './pods.ts';
import { DESERT, inBox, level, STEP_UP, type Level, type LevelId } from './levels.ts';
import { WIND } from './dunes.ts';
import { heightAt, onRock } from './terrain.ts';
import { tarpSlope } from './tarp.ts';
import { moveOf } from './effects.ts';
import { towHitch } from './cart.ts';
import { CLIMB_SPEED, DECK_STEP, GRAB_REACH, type Ladder } from './towers.ts';

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

export const PLAYER_HEIGHT = 1.8; // y is the player's feet
/** Crouched or sliding in a level built for it (Level.crouchUnder): short enough to pass under a fallen tray or a blast
 *  door's edge. Elsewhere you stay PLAYER_HEIGHT tall whatever you do (the desert's solids are made for it). */
export const CROUCH_HEIGHT = 1.0;
/** Horizontal collision radius against scrap (shared/scrap.ts). */
export const PLAYER_RADIUS = 0.35;
/** Scrap whose top is at most this far above the feet is stepped onto instead of blocking. */
export { STEP_UP };
const GRAVITY = -25;
export const WALK_SPEED = 7.5;
/** No sprint any more: the speed where "fast" effects (FOV kick, being winded) are in full swing, reached by sliding. */
export const SPRINT_SPEED = 11;
const ACCEL = 38; // ground acceleration towards the wanted velocity (m/s²)
const BRAKE = 28; // ground deceleration with no input: sand lets you skid a little
const AIR_ACCEL = 12;
const JUMP_SPEED = 9;
const AIR_JUMP_SPEED = 8;
const AIR_JUMPS = 1; // double jump
const MAX_FALL = -50;

// Slopes. `rise` is the slope (tan of the angle) along the movement direction.
const UPHILL_DRAG = 1.6; // speed factor uphill = 1 / (1 + UPHILL_DRAG * rise)
const DOWNHILL_BOOST = 0.35; // speed factor downhill = 1 + DOWNHILL_BOOST * min(-rise, 0.6)
/** tan(30°): just under the dunes' 32° slip faces (shared/dunes.ts), so they slide. Steeper ground is a slip face. */
export const SLIP_TAN = 0.58;
const SLIDE_FRICTION = 0.45; // kinetic friction of a sliding sand layer (lower than the static 0.67)
const SLIDE_PUSH = 3; // extra downhill shove (m/s²) so a slip face always moves you
const SLIDE_CONTROL = 0.45; // fraction of normal speed you can steer with while sliding
/** tan(52°): bare rock up to this steep is scrambled up without sliding; steeper rock is a wall. */
export const ROCK_CLIMB_TAN = 1.3;
const SLIDE_ACCEL = 8; // steering accel on a slip face; below the slide pull on anything much steeper than 34°
const MAX_GROUND_SPEED = 18;

// Speed slide (Shift).
const SLIDE_MIN_START = 1.5; // m/s needed to start one without a direction held
const SLIDE_MIN_KEEP = WALK_SPEED; // the slide ends when it slows to a run
const SLIDE_SPEED = 15; // a slide starts at least this fast...
const SLIDE_BOOST = 3; // ...or this much faster than you were going (up to MAX_GROUND_SPEED)
const SLIDE_TAP_TICKS = 36; // a tap slides this long; holding Shift keeps it going until it slows
const SLIDE_COOLDOWN = 45; // ticks from the start of one slide to the next (>= SLIDE_TAP_TICKS)
const SLIDE_DECEL = 9; // flat-sand friction while sliding (m/s²); steep downhill beats it
const SLIDE_GRAVITY = 0.9; // fraction of gravity along the slope that acts on a slide
const SLIDE_TURN = 1.6; // rad/s the heading can swing towards the input

// Ctrl / C crouches: slow, short careful steps (src/models/crouchGait.ts strides to it).
export const CROUCH_SPEED = 2;
/** Speed lost on foot at full sandstorm strength (shared/storm.ts), whichever way you go. The storm's strength passed
 *  to step() goes past 1 in a front (stormDrag, FRONT_PUSH): that pushes harder but slows no more. */
const STORM_SLOW = 0.2;
/** The storm pushes downwind (WIND, the way storms drift): this much (m/s) added to the velocity you're
 *  steering towards on the ground at full strength, so you drift standing still and lose it walking into it;
 *  in the air, sliding and on the bike it is an acceleration (m/s²) instead. */
const STORM_PUSH = 2;
const STORM_PUSH_ACCEL = 4;
const STORM_PUSH_BIKE = 3;
/** A sand vortex's drag (shared/vortex.ts vortexPull, m/s): added as is to the velocity you steer towards on the ground,
 *  as an acceleration (m/s²) this many times it in the air and on the bike. */
const PULL_AIR = 1.5;
const PULL_BIKE = 0.7;
export type Pull = { readonly x: number; readonly z: number };
export const NO_PULL: Pull = { x: 0, z: 0 };

// Landing.
const HARD_LANDING = 13; // impact speed (m/s) above which a landing bogs you down
const LAND_SLOW = 0.4; // speed factor right after a hard landing, recovering linearly
const MAX_LAND_TICKS = 24;

/** Where new players start: beside the hatch of crashed pod `n` (shared/pods.ts; mod the number of pods: podOf picks a
 *  player's); in the dev test lab, which has no pods, on its floor looking at the machines (shared/lab.ts). */
export function spawnPoint(n = 0): { x: number; z: number } {
  return podSpawn(n) ?? LAB_SPAWN;
}

export type PlayerState = {
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  facing: number; // radians, direction the body faces (= camera yaw, first person)
  grounded: boolean;
  airJumps: number; // air jumps left; refilled on landing
  jumpHeld: boolean; // jump was down last tick, so an air jump needs a fresh press
  landTicks: number; // ticks of hard-landing recovery left (integer)
  sliding: boolean; // in a speed (Shift) slide
  crouching: boolean; // Ctrl / C held on the ground without sliding
  slideCool: number; // ticks until another slide can start (integer)
  slideSpent: boolean; // this Shift press already started a slide: the next one needs a fresh press
  riding: boolean; // on the sand bike (stepBike)
  bikeHeld: boolean; // the bike key was down last tick, so getting off needs a fresh press
  heading: number; // the bike's heading (radians, same convention as facing); the body faces it while riding
  bike: number; // the motorcycle being ridden (shared/gear.ts bikeLevel): 0 none, else 1 + its quality; set by the server
  nose: number; // the bike's pitch (rad, + = nose up): along the sand on the ground, steered by throttle/brake in the air
  noseSpin: number; // how fast it is pitching (rad/s), in the air
  level: LevelId; // the level they are in (shared/levels.ts): 0 the desert. Only the server changes it, never step()
  /** A bit per door or obstacle the server has opened in this level (its gated solids, shared/levels/boxes.ts): read by its
   *  collision, so step() stays a function of state and input. Only the server sets bits; 0 again on any level change. */
  gates: number;
  /** The cart being towed (its vehicle id, shared/cart.ts), 0 none: only while riding. Set by the server (hitching,
   *  getting on a bike with it linked); 0 again on getting off. */
  tow: number;
  /** The towed cart's heading (radians, same convention as heading); its axle is derived (shared/cart.ts cartAxle).
   *  Kept on getting off, so where the cart is parked follows from the state. */
  hitch: number;
  /** On a ladder (a radio tower's: shared/towers.ts), hanging where Level.ladder says one hangs on it: grabbed with F
   *  (GRAB), let go of with F or Space. Absent: false. */
  climb?: boolean;
  /** The bike ridden is a quad (shared/gear.ts GEAR.quad): drawn as one (src/vehicles/quad.ts), and it seats a passenger. Set by
   *  the server with `bike`. Absent: a motorcycle. */
  quad?: boolean;
  /** The bike ridden is the beginning's warehouse tug (shared/levels/beginning.ts TUG, server/tutorial.ts): stepBike
   *  with its own pull (slow to pick up, no hop), and it rides a flat level's floors. Set by the server with `bike`. */
  tug?: boolean;
  /** A passenger on the back of a quad: the public id of whoever rides it (0 or absent: none). step() doesn't move them:
   *  the server keeps them where the quad is (server/world.ts carryPassengers); the bike key gets off (pillionOff). */
  pillion?: number;
  /** Gear effects on them (shared/effects.ts: a bit per effect, e.g. the piercer in hand is bulky): on foot step()
   *  takes their speed factor and whether they can jump and slide (moveOf). Set by the server each tick from their bag
   *  and hand (server/world.ts simulate: effectsOf); step() only reads it. Absent: none. */
  effects?: number;
};

// Input is a bitmask so it is tiny on the wire and trivially comparable.
export const FORWARD = 1;
export const BACK = 2;
export const LEFT = 4;
export const RIGHT = 8;
export const JUMP = 16;
export const CROUCH = 32; // Ctrl / C: crouch
// 64 and 128 were dig and pile (no digging now): free.
export const SLIDE = 256; // Shift: speed slide
export const BIKE = 512; // Z / 9 (or F while riding): get off the motorcycle
export const GRAB = 1024; // F at a ladder: grab it; on it, F again steps off at a deck or lets go (one tick, src/input/input.ts)
export const INPUT_MASK = 2047;

// Camera yaw is sent with every input, quantized to 16 bits so client and server agree exactly.
export const YAW_STEPS = 65536;
export function quantizeYaw(yaw: number): number {
  const q = Math.round((yaw / (Math.PI * 2)) * YAW_STEPS) % YAW_STEPS;
  return q < 0 ? q + YAW_STEPS : q;
}
export function yawFromQ(q: number): number {
  return (q / YAW_STEPS) * Math.PI * 2;
}

/** Standing still at (x, y, z) in the desert, or in `lvl` (where y must be given: there is no terrain to stand on). */
export function spawnState(x = spawnPoint().x, z = spawnPoint().z, y = heightAt(x, z), lvl: LevelId = DESERT, facing = 0): PlayerState {
  return {
    x, y, z, vx: 0, vy: 0, vz: 0, facing,
    grounded: true, airJumps: AIR_JUMPS, jumpHeld: false, landTicks: 0,
    sliding: false, crouching: false, slideCool: 0, slideSpent: false, riding: false, bikeHeld: false, heading: 0, bike: 0,
    nose: 0, noseSpin: 0, level: lvl, gates: 0, tow: 0, hitch: 0,
  };
}

/** Standing at level `lvl`'s spawn `n` (mod how many it has). */
export function levelSpawn(lvl: LevelId, n = 0): PlayerState {
  const L = level(lvl);
  const p = L.spawns[((n % L.spawns.length) + L.spawns.length) % L.spawns.length];
  return p ? spawnState(p.x, p.z, p.y, L.id, p.facing) : spawnState();
}

const SLOPE_E = 0.3;
/** Ground gradient (dh/dx, dh/dz) at (x, z), written into `out`. Used by step() and for visuals. */
export function slopeAt(x: number, z: number, out: { gx: number; gz: number }) {
  out.gx = (heightAt(x + SLOPE_E, z) - heightAt(x - SLOPE_E, z)) / (2 * SLOPE_E);
  out.gz = (heightAt(x, z + SLOPE_E) - heightAt(x, z - SLOPE_E)) / (2 * SLOPE_E);
  return out;
}

/** True if standing at (x, z) would slide (sand steeper than the angle of repose, or a rock face). */
export function isSlipFace(x: number, z: number): boolean {
  const g = slopeAt(x, z, tmpSlope);
  return Math.hypot(g.gx, g.gz) > (onRock(x, z) ? ROCK_CLIMB_TAN : SLIP_TAN);
}

/** Would moving from (fx, fz) to (x, z) with feet at `feet` walk into a rock face (or, given `sandTan`, sand rising
 *  steeper than that along the move)? */
function rockWall(fx: number, fz: number, x: number, z: number, feet: number, sandTan: number): boolean {
  const mx = x - fx, mz = z - fz;
  const run = Math.sqrt(mx * mx + mz * mz);
  if (run < 1e-6 || heightAt(x, z) < feet + 0.05) return false;
  const rock = onRock(x, z);
  if (!rock && sandTan === Infinity) return false;
  const g = slopeAt(x, z, tmpSlope);
  if ((g.gx * mx + g.gz * mz) / run <= (rock ? ROCK_CLIMB_TAN : sandTan)) return false;
  // A steep sand lip (a dug edge) lower than a step is driven over; only a face rising past it is a wall.
  return rock || heightAt(x + (mx / run) * WALL_LOOK, z + (mz / run) * WALL_LOOK) > feet + STEP_UP;
}
const WALL_LOOK = 0.5;

/** Stop a move from (fx, fz) to c that runs into a rock face (or sand steeper than `sandTan`): slide along it on one
 *  axis if that is free. */
function blockRock(c: { x: number; z: number; vx: number; vz: number }, fx: number, fz: number, feet: number, sandTan = Infinity) {
  if (!rockWall(fx, fz, c.x, c.z, feet, sandTan)) return;
  if (!rockWall(fx, fz, c.x, fz, feet, sandTan)) { c.z = fz; c.vz = 0; return; }
  if (!rockWall(fx, fz, fx, c.z, feet, sandTan)) { c.x = fx; c.vx = 0; return; }
  c.x = fx;
  c.z = fz;
  c.vx = 0;
  c.vz = 0;
}

/** No walker feet near (step()'s default). */
export const NO_LEGS: readonly number[] = [];

/**
 * Push a mover of `radius` out of the guardians' planted feet (shared/guardians.ts LEG_POST_R): `legs` holds a post
 * per foot as (x, sole y, z). The server passes the feet it has planted; the client the planted ones in the latest
 * 'bots' it has (src/net/bots.ts legPosts). Planted feet don't move, so the two agree except for a moment as a foot lifts or lands.
 */
export function collideLegs(c: { x: number; z: number; vx: number; vz: number }, y: number, radius: number, legs: readonly number[]) {
  const sc = KINDS[GUARDIAN].scale, R = LEG_POST_R * sc + radius, H = LEG_POST_H * sc;
  for (let i = 0; i + 2 < legs.length; i += 3) {
    const lx = legs[i], ly = legs[i + 1], lz = legs[i + 2];
    if (y > ly + H || y + PLAYER_HEIGHT < ly) continue;
    let ex = c.x - lx, ez = c.z - lz;
    const d2 = ex * ex + ez * ez;
    if (d2 >= R * R) continue;
    const d = Math.sqrt(d2);
    if (d > 1e-9) { ex /= d; ez /= d; } else { ex = 1; ez = 0; }
    c.x = lx + ex * R;
    c.z = lz + ez * R;
    const vn = c.vx * ex + c.vz * ez;
    if (vn < 0) { c.vx -= vn * ex; c.vz -= vn * ez; }
  }
}

const tmpSlope = { gx: 0, gz: 0 };
const flatSlope = { gx: 0, gz: 0 };
const tmpCollide = { x: 0, z: 0, vx: 0, vz: 0 };

/** On a level's flat floor, or (in the desert) standing on something above the sand: flat ground, no slope. */
const onFlat = (L: Level, x: number, y: number, z: number) => L.flat || y > heightAt(x, z) + 0.02;

/**
 * Advance one tick. `yawQ` is the quantized camera yaw: yaw 0 looks down -Z, and increases
 * counter-clockwise seen from above (three.js camera rotation.y convention).
 */
export function step(s: PlayerState, input: number, yawQ: number, storm = 0, legs: readonly number[] = NO_LEGS, pull: Pull = NO_PULL): PlayerState {
  const L = level(s.level);
  // The desert's storms, vortices and walkers' feet are in its frame: they don't reach into a level without them.
  if (!L.weather) { storm = 0; pull = NO_PULL; }
  if (!L.enemies) legs = NO_LEGS;
  if (L.flat && s.riding && !s.tug) s = { ...s, riding: false }; // no bike off the sand (the server takes you off it at the door)
  const yaw = yawFromQ(yawQ);
  const bikeDown = (input & BIKE) !== 0;
  if (!s.bike && s.riding) s = { ...s, riding: false }; // gone from under you
  if (bikeDown && !s.bikeHeld && s.riding && s.grounded) {
    // Get off at once with the bike's momentum (it stays where you got off: server/vehicles.ts).
    s = { ...s, riding: false, bike: 0, quad: undefined, tug: undefined };
  }
  // On the back of a quad: carried, not stepped; the bike key (a fresh press) gets off beside it.
  if (s.pillion) return bikeDown && !s.bikeHeld ? pillionOff({ ...s, bikeHeld: true }) : s.bikeHeld === bikeDown ? s : { ...s, bikeHeld: bikeDown };
  // Getting on is at once too: the server puts you on it (server/vehicles.ts mount).
  if (s.riding) return stepBike(s, L, input, bikeDown, storm, legs, pull);
  const fwd = (input & FORWARD ? 1 : 0) - (input & BACK ? 1 : 0);
  const strafe = (input & RIGHT ? 1 : 0) - (input & LEFT ? 1 : 0);
  // Camera forward is (-sin yaw, -cos yaw), right is (cos yaw, -sin yaw).
  let dx = -Math.sin(yaw) * fwd + Math.cos(yaw) * strafe;
  let dz = -Math.cos(yaw) * fwd - Math.sin(yaw) * strafe;
  const len = Math.hypot(dx, dz);
  if (len > 0) {
    dx /= len;
    dz /= len;
  }
  // A ladder (a radio tower's, shared/towers.ts): F grabs it from in reach, and you hang on it till you let go.
  if (s.climb || (input & GRAB) !== 0) {
    const lad = L.ladder?.(s.x, s.y, s.z, s.climb ? CLIMB_HOLD : GRAB_REACH);
    if (lad) return stepClimb(s, L, lad, fwd, yaw, input);
    if (s.climb) s = { ...s, climb: false };
  }

  let landTicks = s.landTicks > 0 ? s.landTicks - 1 : 0;
  const move = moveOf(s.effects);
  let speed = WALK_SPEED * move.speed;
  if (landTicks > 0) speed *= LAND_SLOW + (1 - LAND_SLOW) * (1 - landTicks / MAX_LAND_TICKS);
  speed *= 1 - STORM_SLOW * Math.min(1, storm);
  const pushX = WIND.x * storm, pushZ = WIND.z * storm;
  // What the wind adds to the velocity you steer towards on the ground (m/s), and as an acceleration in the air (m/s²).
  const dragX = pushX * STORM_PUSH + pull.x, dragZ = pushZ * STORM_PUSH + pull.z;
  const airX = pushX * STORM_PUSH_ACCEL + pull.x * PULL_AIR, airZ = pushZ * STORM_PUSH_ACCEL + pull.z * PULL_AIR;

  let vx = s.vx;
  let vz = s.vz;
  // Speed slide: a Shift press on the ground (or held through a landing) throws you forward; a tap
  // lasts SLIDE_TAP_TICKS, holding keeps it going while the speed holds up. Leaving the ground ends it.
  const slideDown = move.slide && (input & SLIDE) !== 0;
  let slideCool = s.slideCool > 0 ? s.slideCool - 1 : 0;
  let slideSpent = slideDown && s.slideSpent;
  let sliding = s.sliding;
  const hs0 = Math.hypot(vx, vz);
  const slid = SLIDE_COOLDOWN - slideCool; // ticks since the slide started
  if (sliding && !(s.grounded && hs0 >= SLIDE_MIN_KEEP && (slideDown || slid < SLIDE_TAP_TICKS))) sliding = false;
  if (!sliding && slideDown && !slideSpent && s.grounded && slideCool === 0 && (len > 0 || hs0 >= SLIDE_MIN_START)) {
    sliding = true;
    slideSpent = true;
    slideCool = SLIDE_COOLDOWN;
    // Off in the direction held (else the way you were going), at least SLIDE_SPEED.
    const ux = len > 0 ? dx : vx / hs0, uz = len > 0 ? dz : vz / hs0;
    const boosted = Math.min(MAX_GROUND_SPEED, Math.max(SLIDE_SPEED, hs0 + SLIDE_BOOST));
    vx = ux * boosted;
    vz = uz * boosted;
  }
  // What moves on its own in the level (Level.tick: the beginning's cart) moves a tick first, then you.
  const gates = L.tick ? L.tick(s.gates ?? 0) : s.gates ?? 0;
  // Where a crouch makes you short (Level.crouchUnder): no room to stand over you keeps you crouched.
  const cramped = L.crouchUnder && L.ceiling(s.x, s.z, s.y, CROUCH_HEIGHT, PLAYER_RADIUS, gates) + CROUCH_HEIGHT < s.y + PLAYER_HEIGHT;
  const crouching = ((input & CROUCH) !== 0 || cramped) && s.grounded && !sliding;
  const height = L.crouchUnder && ((input & CROUCH) !== 0 || sliding || cramped) ? CROUCH_HEIGHT : PLAYER_HEIGHT;
  if (crouching) speed = Math.min(speed, CROUCH_SPEED);
  if (sliding) {
    vx += airX * DT;
    vz += airZ * DT;
    const onScrap = onFlat(L, s.x, s.y, s.z);
    const g = onScrap ? flatSlope : slopeAt(s.x, s.z, tmpSlope);
    const steep = Math.hypot(g.gx, g.gz);
    if (steep > 1e-4) {
      // Gravity along the slope: speeds you up going down it, bleeds speed going up it.
      const cos = 1 / Math.sqrt(1 + steep * steep);
      const pull = -GRAVITY * steep * cos * SLIDE_GRAVITY;
      vx += (-g.gx / steep) * pull * DT;
      vz += (-g.gz / steep) * pull * DT;
    }
    if (len > 0) {
      // Steer: swing the heading towards the input, speed untouched.
      const sp = Math.hypot(vx, vz);
      const diff = Math.atan2(vx * dz - vz * dx, vx * dx + vz * dz);
      const turn = clamp(diff, -SLIDE_TURN * DT, SLIDE_TURN * DT);
      const c = Math.cos(turn), sn = Math.sin(turn);
      if (sp > 0) [vx, vz] = [vx * c - vz * sn, vx * sn + vz * c];
    }
    const sp = Math.hypot(vx, vz);
    const left = Math.max(0, sp - SLIDE_DECEL * DT);
    if (sp > 0) {
      vx *= left / sp;
      vz *= left / sp;
    }
    const cap = Math.hypot(vx, vz);
    if (cap > MAX_GROUND_SPEED) {
      vx *= MAX_GROUND_SPEED / cap;
      vz *= MAX_GROUND_SPEED / cap;
    }
  } else if (s.grounded) {
    // Standing on scrap (above the sand) is flat ground: no slope drag, no slip-face slide. A tarp's canvas has its own
    // slope (shared/tarp.ts): too steep and you slide off it.
    const onScrap = onFlat(L, s.x, s.y, s.z);
    const g = onScrap ? (!L.flat && tarpSlope(s.x, s.y, s.z, tmpSlope) ? tmpSlope : flatSlope) : slopeAt(s.x, s.z, tmpSlope);
    const steep = Math.hypot(g.gx, g.gz);
    if (steep > (onScrap || !onRock(s.x, s.z) ? SLIP_TAN : ROCK_CLIMB_TAN)) {
      // Slip face: the sand gives way. Gravity along the slope minus kinetic friction pulls you down;
      // input only steers, it can't hold you in place.
      const ux = -g.gx / steep, uz = -g.gz / steep; // downhill unit vector
      const cos = 1 / Math.sqrt(1 + steep * steep);
      const sin = steep * cos;
      const slide = -GRAVITY * (sin - SLIDE_FRICTION * cos) + SLIDE_PUSH;
      const down = Math.max(0, vx * ux + vz * uz); // keep downhill momentum, don't let control brake it
      const tx = dx * speed * SLIDE_CONTROL + ux * down + dragX;
      const tz = dz * speed * SLIDE_CONTROL + uz * down + dragZ;
      [vx, vz] = approach2(vx, vz, tx, tz, SLIDE_ACCEL * DT);
      vx += ux * slide * DT;
      vz += uz * slide * DT;
    } else {
      // Normal sand: speed depends on the slope along the direction you want to go.
      const rise = dx * g.gx + dz * g.gz;
      const k = rise > 0 ? 1 / (1 + UPHILL_DRAG * rise) : 1 + DOWNHILL_BOOST * Math.min(-rise, 0.6);
      [vx, vz] = approach2(vx, vz, dx * speed * k + dragX, dz * speed * k + dragZ, (len > 0 ? ACCEL : BRAKE) * DT);
    }
    const hs = Math.hypot(vx, vz);
    if (hs > MAX_GROUND_SPEED) {
      vx *= MAX_GROUND_SPEED / hs;
      vz *= MAX_GROUND_SPEED / hs;
    }
  } else {
    // Air control keeps whatever momentum you had (a jump off a slide keeps its speed).
    const hs = Math.hypot(vx, vz);
    const cap = Math.max(speed, hs);
    [vx, vz] = approach2(vx, vz, len > 0 ? dx * cap : vx, len > 0 ? dz * cap : vz, AIR_ACCEL * DT);
    vx += airX * DT;
    vz += airZ * DT;
  }
  const facing = yaw; // first person: the body faces where the camera looks

  const jumpDown = (input & JUMP) !== 0;
  let airJumps = s.airJumps;
  let vy: number;
  if (move.jump && s.grounded && jumpDown && !s.jumpHeld) {
    vy = JUMP_SPEED * (landTicks > 0 ? 0.75 : 1);
  } else if (move.jump && !s.grounded && jumpDown && !s.jumpHeld && airJumps > 0) {
    vy = AIR_JUMP_SPEED;
    airJumps--;
  } else {
    vy = Math.max(s.vy + GRAVITY * DT, MAX_FALL);
  }
  // Coriolis in a spinning station (Level.spin, docs/levels/ring.md), in the air: a = -2 ω × v with the axis along x.
  // Rising drifts you along the spin, falling against it; going against the spin you're lighter, with it heavier.
  if (L.spin && !s.grounded) {
    const k = 2 * L.spin * DT, wy = vy, wz = vz;
    vz += k * wy;
    vy -= k * wz;
  }

  let y = s.y + vy * DT;
  // Scrap and crash-site wrecks: tall pieces push you out (and absorb the velocity into them), low ones become the ground.
  const c = tmpCollide;
  c.x = s.x + vx * DT;
  c.z = s.z + vz * DT;
  c.vx = vx;
  c.vz = vz;
  const top = L.collide(c, y, s.y, PLAYER_RADIUS, height, STEP_UP, s.x, s.z, gates);
  if (legs.length) collideLegs(c, y, PLAYER_RADIUS, legs);
  if (!L.flat) blockRock(c, s.x, s.z, Math.max(y, s.y));
  vx = c.vx;
  vz = c.vz;
  const x = c.x;
  const z = c.z;
  const ground = Math.max(L.ground(x, z, s.y, gates), top);
  // Under the roof: bump your head.
  const ceiling = L.ceiling(x, z, s.y, height, PLAYER_RADIUS, gates);
  if (y > ceiling) {
    y = ceiling;
    if (vy > 0) vy = 0;
  }
  let grounded = false;
  // Snap to the ground when on or just above it (walking downhill shouldn't launch you).
  // The snap distance grows with speed so sliding/sprinting down a steep face stays glued.
  const snap = 0.4 + Math.hypot(vx, vz) * DT * 1.2;
  if (y <= ground || (s.grounded && vy <= 0 && y - ground < snap)) {
    if (!s.grounded) {
      const impact = -vy;
      if (impact > HARD_LANDING) landTicks = Math.min(MAX_LAND_TICKS, Math.round((impact - HARD_LANDING) * 3) + 8);
      // Soft sand eats some horizontal speed on landing.
      vx *= 0.85;
      vz *= 0.85;
    }
    y = ground;
    vy = 0;
    grounded = true;
  }

  if (grounded) airJumps = AIR_JUMPS;
  // Out of a level's bounds (through a gap, or put there): back at its first spawn.
  if (L.bounds && !inBox(L.bounds, x, y, z)) return { ...levelSpawn(L.id), gates };
  return {
    x, y, z, vx, vy, vz, facing, grounded, airJumps, jumpHeld: jumpDown, landTicks, sliding, crouching, slideCool,
    slideSpent, riding: false, bikeHeld: bikeDown, heading: s.heading, bike: s.bike, nose: 0, noseSpin: 0, level: s.level, gates,
    tow: 0, hitch: s.hitch ?? 0, ...(s.effects ? { effects: s.effects } : {}),
  };
}

// --- Ladder ----------------------------------------------------------------------------------------
// On a ladder (PlayerState.climb; Level.ladder: a radio tower's, shared/towers.ts) you hang where a climber does on it,
// facing its rungs, no gravity: W climbs, S goes down (CLIMB_SPEED). At its foot S steps off onto the ground, at its top
// W steps you out onto the top deck. F (GRAB) steps off onto a deck you're level with, anywhere else it lets go (you
// drop, onto the deck below if there is one); Space pushes you off backwards. Grabbing (F in reach) snaps you onto it.
// Nothing collides while you're on it, and the deck you pass isn't ground (it is again when you leave). Grounded on it:
// you're holding on (no fall, no landing). The body's limbs follow the height (src/models/ladderPose.ts climbLadder).
/** Still on the ladder while within this of where one hangs (m): the server moving you off it (a teleport) lets go. */
const CLIMB_HOLD = 0.3;
const PUSH_OFF = 2.5; // m/s back off it on Space, and up

function stepClimb(s: PlayerState, L: Level, lad: Ladder, fwd: number, yaw: number, input: number): PlayerState {
  const gates = L.tick ? L.tick(s.gates ?? 0) : s.gates ?? 0;
  const jumpDown = (input & JUMP) !== 0;
  const base: PlayerState = {
    ...s, facing: yaw, airJumps: AIR_JUMPS, jumpHeld: jumpDown, landTicks: 0, sliding: false, crouching: false,
    slideSpent: false, slideCool: s.slideCool > 0 ? s.slideCool - 1 : 0, riding: false, bikeHeld: (input & BIKE) !== 0,
    nose: 0, noseSpin: 0, gates, vx: 0, vy: 0, vz: 0, grounded: true, climb: true,
  };
  const off = (x: number, y: number, z: number): PlayerState => ({ ...base, x, y, z, climb: false });
  const y0 = Math.min(lad.top, Math.max(lad.bottom, s.y));
  if (!s.climb) return { ...base, x: lad.x, y: y0, z: lad.z }; // grabbed: onto it, where you were
  if ((input & GRAB) !== 0) {
    const deck = lad.decks.find((d) => Math.abs(d - s.y) < DECK_STEP);
    if (deck !== undefined) return off(lad.offX, deck, lad.offZ);
    if (s.y <= lad.bottom + DECK_STEP) return off(lad.x, lad.bottom, lad.z);
    return { ...off(lad.x, s.y, lad.z), grounded: false }; // let go
  }
  if (jumpDown && !s.jumpHeld) {
    // Pushed off backwards, away from the rungs: along (sin f, cos f) for the facing f that looks at them.
    const bx = Math.sin(lad.facing), bz = Math.cos(lad.facing);
    return { ...off(lad.x + bx * 0.3, s.y, lad.z + bz * 0.3), vx: bx * PUSH_OFF, vy: PUSH_OFF, vz: bz * PUSH_OFF, grounded: false };
  }
  const y = s.y + fwd * CLIMB_SPEED * DT;
  if (y <= lad.bottom && fwd < 0) return off(lad.x, lad.bottom, lad.z);
  if (y >= lad.top && fwd > 0) return off(lad.offX, lad.top, lad.offZ);
  const yc = Math.min(lad.top, Math.max(lad.bottom, y));
  return { ...base, x: lad.x, y: yc, z: lad.z, vy: (yc - s.y) / DT };
}

// --- Sand bike -----------------------------------------------------------------------------------
// A balloon-tyred dirt bike. W throttle, S brake then reverse, A/D steer, Space
// held pulls a wheelie (drawn by src/vehicles/bike.ts), released hops (not towing the cart). The mouse only looks
// around (the client turns the camera with the bike).
// - Steering is a bicycle model: turn rate = forward speed × tan(steer) / wheelbase, with the steer angle
//   shrinking at speed. Sideways velocity is bled off by limited tyre grip, so hard turns drift.
// - Gravity along the slope speeds it up downhill and slows it uphill; the engine fades towards top speed.
// - On the ground it rides the surface; where the sand drops away faster than gravity could follow (a dune
//   crest at speed) it launches and flies ballistically, steering only a little, until it lands.
export const BIKE_RADIUS = 0.6;
// Top speed and engine (m/s² at a standstill, fading linearly to 0 at top speed) come from the motorcycle's
// quality: bikeTopSpeed / bikeEngine in shared/gear.ts.
const BIKE_BRAKE = 22;
const BIKE_REVERSE = 4; // top reverse speed (m/s)
const BIKE_CRAWL = 0.15; // below this (m/s, forward) the brake reverses
const BIKE_ROLL = 1.2; // rolling resistance in sand (m/s²)
const BIKE_DRAG = 0.006; // air drag (per m, times v²)
/** Towing the cart (PlayerState.tow, docs/cart.md): the engine pulls this much less, tops out this much lower, and the
 *  sand drags this much more (m/s²), so it levels off 11–15% slower (bikeCruise) and picks up a little softer. */
const TOW_ENGINE = 0.9;
const TOW_TOP = 0.88;
const TOW_ROLL = 0.4;

/** The beginning's warehouse tug (PlayerState.tug): an electric tow tractor, heavy and geared low. It takes ~4 s to
 *  level off (bikeCruise(0, false, true): ~13.4 m/s, past a sprint and a run of slides), turns tighter at walking pace and drifts less. */
const TUG = { top: 17, engine: 9, roll: 0.8, radius: 0.7, grip: 34, wheelbase: 1.3 };

/** The bike's top speed, engine and rolling resistance, quality `q`, towing or not. */
function bikePull(q: number, towing: boolean, tug = false) {
  if (tug) return { top: TUG.top, engine: TUG.engine, roll: TUG.roll };
  return towing ? { top: bikeTopSpeed(q) * TOW_TOP, engine: bikeEngine(q) * TOW_ENGINE, roll: BIKE_ROLL + TOW_ROLL }
    : { top: bikeTopSpeed(q), engine: bikeEngine(q), roll: BIKE_ROLL };
}

/** The speed (m/s) a bike of quality `q` levels off at on the flat with the throttle held (towing the cart or not):
 *  where the engine's push, engine·(1 − v/top), meets rolling resistance and drag (src/audio/engineSound.ts sets its gears
 *  by it). */
export function bikeCruise(q: number, towing = false, tug = false): number {
  const { top, engine, roll } = bikePull(q, towing, tug);
  const b = engine / top, c = roll - engine;
  return (-b + Math.sqrt(b * b - 4 * BIKE_DRAG * c)) / (2 * BIKE_DRAG);
}
const BIKE_GRIP = 26; // sideways tyre grip (m/s²): above this the back steps out
const BIKE_WHEELBASE = 1.36;
const BIKE_STEER = 0.55; // max steer angle (rad) at a standstill…
const BIKE_STEER_FADE = 9; // …divided by (1 + speed / this)
const BIKE_SLOPE_G = 0.75; // fraction of gravity that acts along the slope (tyres sink in, the rest is lost)
/** tan(36°): sand steeper than this gives way under the tyres (the dunes' 32° slip faces still ride): the engine only
 *  digs in and the bike slides back down, as a walker does on a slip face. Momentum carries it a little way up. */
const BIKE_SLIP_TAN = 0.73;
const BIKE_SLIP_POWER = 0.2; // the engine's and brakes' share that still holds on a slip face
/** tan(60°): sand rising steeper than this along the move is a wall to the bike (rock is one past ROCK_CLIMB_TAN). */
const BIKE_WALL_TAN = 1.73;
const BIKE_AIR_SPIN = 1.4; // rad/s of heading change in the air
const BIKE_HOP = 6.5;
const BIKE_LAUNCH_EPS = 0.03; // the ground must fall this far below the ballistic path to leave it
const BIKE_LAND_KEEP = 0.92; // horizontal speed kept on a landing
// Pitch in the air (PlayerState.nose): rad/s² the throttle lifts and the brake drops the nose, how strongly it
// settles towards the flight path (per rad off it) and how quickly spin dies (per s); it goes no further than
// BIKE_MAX_NOSE either way.
const BIKE_AIR_THROTTLE = 2.5;
const BIKE_AIR_BRAKE = 3.5;
const BIKE_AIR_SETTLE = 1.5;
const BIKE_AIR_DAMP = 1;
const BIKE_MAX_NOSE = 1.2;
// Landing with the nose off the slope (rad): free up to SLACK; past it, up to SKEW_LOSS of the speed is lost
// (more than in proportion), all of it at WORST, and the engine bogs down when it was well off.
const BIKE_LAND_SLACK = 0.1;
const BIKE_LAND_WORST = 1;
const BIKE_SKEW_LOSS = 0.85;
export const BIKE_HARD_LANDING = 22; // impact (m/s into the sand) that costs speed and bogs the engine; src/audio/bikeLandSound.ts crashes above it

function stepBike(s: PlayerState, L: Level, input: number, bikeDown: boolean, storm: number, legs: readonly number[], pull: Pull): PlayerState {
  const tow = s.tow ?? 0, tug = !!s.tug;
  const { top, engine, roll } = bikePull(s.bike - 1, tow !== 0, tug);
  const radius = tug ? TUG.radius : BIKE_RADIUS, wheelbase = tug ? TUG.wheelbase : BIKE_WHEELBASE;
  const throttle = (input & FORWARD ? 1 : 0) - (input & BACK ? 1 : 0);
  const steer = (input & LEFT ? 1 : 0) - (input & RIGHT ? 1 : 0); // + turns left (heading grows counter-clockwise)
  const jumpDown = (input & JUMP) !== 0;
  let h = s.heading;
  const fx = -Math.sin(h), fz = -Math.cos(h); // forward
  const rx = Math.cos(h), rz = -Math.sin(h); // right
  let vf = s.vx * fx + s.vz * fz;
  let vr = s.vx * rx + s.vz * rz;
  let vy = s.vy;
  let landTicks = s.landTicks > 0 ? s.landTicks - 1 : 0;
  // On letting go of the wheelie; not towing the cart (docs/cart.md: it would only drag the bike back down). The tug
  // has no wheelie and doesn't hop (Space is its horn: src/main.ts).
  const hop = s.grounded && !jumpDown && s.jumpHeld && !tow && !tug;

  if (s.grounded) {
    const onScrap = onFlat(L, s.x, s.y, s.z);
    const g = onScrap ? flatSlope : slopeAt(s.x, s.z, tmpSlope);
    // Gravity along the slope (its horizontal part), split into forward and sideways.
    const k = (GRAVITY * BIKE_SLOPE_G) / (1 + g.gx * g.gx + g.gz * g.gz);
    vf += k * (g.gx * fx + g.gz * fz) * DT;
    vr += k * (g.gx * rx + g.gz * rz) * DT;
    // Too steep (sand past BIKE_SLIP_TAN, rock past ROCK_CLIMB_TAN): the slope gives way as under a walker, gravity
    // minus kinetic friction pulls the bike down it, and the wheel only digs in.
    const steep = Math.hypot(g.gx, g.gz);
    const slip = steep > (onScrap || !onRock(s.x, s.z) ? BIKE_SLIP_TAN : ROCK_CLIMB_TAN);
    if (slip) {
      const cos = 1 / Math.sqrt(1 + steep * steep);
      const slide = (-GRAVITY * (steep * cos - SLIDE_FRICTION * cos) + SLIDE_PUSH) * DT;
      const ux = -g.gx / steep, uz = -g.gz / steep; // downhill
      vf += slide * (ux * fx + uz * fz);
      vr += slide * (ux * rx + uz * rz);
    }
    // Engine and brakes (neither holds much on a slip face). A hard landing chokes the engine for a moment.
    const grip = slip ? BIKE_SLIP_POWER : 1, brake = BIKE_BRAKE * grip;
    const power = (landTicks > 0 ? 0.4 : 1) * grip;
    if (throttle > 0) vf += (vf < 0 ? brake : engine * power * Math.max(0, 1 - vf / top)) * DT;
    // (Brakes down to a crawl, then reverse: braking right down to 0 held it there on any slope that rolls it forward,
    // so it never backed up there, and backing up to the cart is how it's hitched.)
    else if (throttle < 0) vf = vf > BIKE_CRAWL ? Math.max(0, vf - brake * DT) : Math.max(-BIKE_REVERSE, vf - engine * 0.5 * grip * DT);
    const resist = (roll + BIKE_DRAG * vf * vf) * DT;
    vf = vf > 0 ? Math.max(0, vf - resist) : Math.min(0, vf + resist);
    // The storm's push, before the tyres: mostly a head- or tailwind, they hold most of the sideways part.
    vf += WIND.x * storm * STORM_PUSH_BIKE * DT * fx + WIND.z * storm * STORM_PUSH_BIKE * DT * fz;
    vr += WIND.x * storm * STORM_PUSH_BIKE * DT * rx + WIND.z * storm * STORM_PUSH_BIKE * DT * rz;
    // A vortex's drag the same way.
    vf += (pull.x * fx + pull.z * fz) * PULL_BIKE * DT;
    vr += (pull.x * rx + pull.z * rz) * PULL_BIKE * DT;
    // Tyres: grip pulls the sideways slip towards zero, up to their limit.
    const tyres = (tug ? TUG.grip : BIKE_GRIP) * DT;
    vr = vr > 0 ? Math.max(0, vr - tyres) : Math.min(0, vr + tyres);
    h += (vf * Math.tan((steer * BIKE_STEER) / (1 + Math.abs(vf) / BIKE_STEER_FADE)) / wheelbase) * DT;
  } else {
    h += steer * BIKE_AIR_SPIN * DT;
  }
  let vx = vf * fx + vr * rx;
  let vz = vf * fz + vr * rz;

  // Collide like a fat player: scrap and walls push the bike out and eat the speed into them.
  const c = tmpCollide;
  c.x = s.x + vx * DT;
  c.z = s.z + vz * DT;
  c.vx = vx;
  c.vz = vz;
  const airborneY = s.y + (vy + GRAVITY * DT) * DT;
  // (A level's moving solids where they are this tick, as on foot: the beginning's cleaning cart goes on crossing.)
  const gates = L.tick ? L.tick(s.gates ?? 0) : s.gates ?? 0;
  const solidTop = L.collide(c, airborneY, s.y, radius, PLAYER_HEIGHT, STEP_UP, s.x, s.z, gates);
  if (legs.length) collideLegs(c, airborneY, radius, legs);
  if (!L.flat) blockRock(c, s.x, s.z, Math.max(airborneY, s.y), BIKE_WALL_TAN);
  vx = c.vx;
  vz = c.vz;
  const x = c.x;
  const z = c.z;
  const ground = Math.max(L.ground(x, z, s.y, gates), solidTop);
  const hs = Math.hypot(vx, vz);

  let y: number;
  let grounded: boolean;
  let nose = s.nose, noseSpin = s.noseSpin;
  const nfx = -Math.sin(h), nfz = -Math.cos(h); // forward after this tick's turn
  const ballisticVy = Math.max(vy + GRAVITY * DT, MAX_FALL);
  if (s.grounded && !hop && ground >= s.y + ballisticVy * DT - BIKE_LAUNCH_EPS) {
    // Riding the surface: climb with it. Capped so a step onto scrap doesn't fire the bike into the sky.
    vy = Math.min((ground - s.y) / DT, hs * 0.8 + 1);
    y = ground;
    grounded = true;
  } else {
    // Leaving the ground keeps the climb rate it had (that's what throws it off a crest); a hop adds to it.
    vy = hop ? Math.max(vy, 0) + BIKE_HOP : ballisticVy;
    y = s.y + vy * DT;
    grounded = false;
    // In the air the nose turns with the wheel: throttle lifts it, the brake drops it; the rider's weight slowly
    // settles it towards the flight path, so a jump left alone lands about right.
    const path = Math.atan2(vy, Math.max(hs, 4));
    noseSpin += ((throttle > 0 ? BIKE_AIR_THROTTLE : throttle < 0 ? -BIKE_AIR_BRAKE : 0) + BIKE_AIR_SETTLE * (path - nose) - BIKE_AIR_DAMP * noseSpin) * DT;
    nose += noseSpin * DT;
    if (Math.abs(nose) > BIKE_MAX_NOSE) {
      nose = Math.sign(nose) * BIKE_MAX_NOSE;
      noseSpin = 0;
    }
    if (y <= ground) {
      // Landing: what goes into the sand is the speed across the slope, not the fall speed, so touching down
      // on a down-slope along the flight path is smooth. A hard one costs speed and bogs the engine down.
      const g = onFlat(L, x, ground, z) ? flatSlope : slopeAt(x, z, tmpSlope);
      const impact = g.gx * vx + g.gz * vz - vy;
      if (impact > BIKE_HARD_LANDING) landTicks = Math.min(MAX_LAND_TICKS, Math.round(impact - BIKE_HARD_LANDING) * 2 + 8);
      // Not on both wheels (the nose off the slope): the bike slams over onto them, and that costs speed too.
      const off = Math.abs(nose - Math.atan(g.gx * nfx + g.gz * nfz));
      const skew = Math.min(1, Math.max(0, (off - BIKE_LAND_SLACK) / (BIKE_LAND_WORST - BIKE_LAND_SLACK)));
      if (skew > 0.4) landTicks = Math.max(landTicks, Math.round(skew * MAX_LAND_TICKS));
      const keep = (impact > 4 ? BIKE_LAND_KEEP : 1) * (1 - BIKE_SKEW_LOSS * skew ** 1.5);
      vx *= keep;
      vz *= keep;
      y = ground;
      // Touch down moving with the sand, not at vy = 0: on a down-slope that would leave the ground again
      // next tick and skip the bike down it in little bounces.
      vy = Math.min(g.gx * vx + g.gz * vz, hs * 0.8 + 1);
      grounded = true;
    }
  }
  if (grounded) {
    // On the ground the nose lies along the sand (flat on scrap and floors).
    const g = onFlat(L, x, y, z) ? flatSlope : slopeAt(x, z, tmpSlope);
    nose = Math.atan(g.gx * nfx + g.gz * nfz);
    noseSpin = 0;
  }
  const ceiling = L.ceiling(x, z, s.y, PLAYER_HEIGHT, radius, gates);
  if (y > ceiling) {
    y = ceiling;
    if (vy > 0) vy = 0;
  }
  h = Math.atan2(Math.sin(h), Math.cos(h));
  // The cart behind: its axle follows the hitch point (shared/cart.ts).
  const hitch = tow ? towHitch(s.x, s.z, s.heading, s.hitch, x, z, h) : s.hitch ?? 0;
  return {
    x, y, z, vx, vy, vz, facing: h, grounded, airJumps: AIR_JUMPS, jumpHeld: jumpDown, landTicks,
    sliding: false, crouching: false, slideCool: s.slideCool, slideSpent: s.slideSpent, riding: true, bikeHeld: bikeDown, heading: h, bike: s.bike,
    nose, noseSpin, level: s.level, gates, tow, hitch, ...(s.quad ? { quad: true } : {}), ...(tug ? { tug: true } : {}),
  };
}

/** A passenger off the back of the quad (getting off, or the quad gone from under them): on foot beside it, on the
 *  right, keeping its momentum. */
export function pillionOff(s: PlayerState): PlayerState {
  const x = s.x + Math.cos(s.heading) * PILLION_OFF, z = s.z - Math.sin(s.heading) * PILLION_OFF;
  return { ...s, x, z, y: Math.max(s.y, heightAt(x, z)), grounded: false, pillion: 0, riding: false, facing: s.heading, nose: 0, noseSpin: 0 };
}
/** A passenger where the quad they ride on is (`r`: its rider's state): its place, speed, heading and pitch. */
export function carried(s: PlayerState, r: PlayerState): PlayerState {
  return { ...s, x: r.x, y: r.y, z: r.z, vx: r.vx, vy: r.vy, vz: r.vz, heading: r.heading, nose: r.nose, noseSpin: 0,
    grounded: r.grounded, riding: false, level: r.level };
}
/** How far to the side of the quad a passenger gets off (m). */
const PILLION_OFF = 0.9;

/** Move the 2D vector (vx, vz) towards (tx, tz) by at most maxDelta (length, not per axis). */
function approach2(vx: number, vz: number, tx: number, tz: number, maxDelta: number): [number, number] {
  const ex = tx - vx, ez = tz - vz;
  const d = Math.hypot(ex, ez);
  if (d <= maxDelta || d === 0) return [tx, tz];
  return [vx + (ex / d) * maxDelta, vz + (ez / d) * maxDelta];
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}
