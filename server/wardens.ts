// Server side of the wardens (shared/warden.ts, docs/warden.md): where each one is, what it does, its shots, the hits it
// takes. Owned and ticked by server/guardians.ts (its bolts are the guardians' bolts), sent in its 'bots' (`w`). In
// memory only.
//
// Indoors only. Each level's posts (shared/levels.ts `wardens`: the datacenter's hall and UPS room, the campus's halls)
// have one lying curled up in its storage form, once the world lets them out (`out`: shared/worldState.ts). Someone
// coming within WAKE_R of one it can see (or NEAR_R, seen or not), or shooting it, wakes it: it unfolds where it lies
// (WARDEN_WAKE_MS, unable to walk or fire), its torso spinning round to them, and wakes the others near it that see it
// (CALL_R). Then it hunts them through the rooms: never still for long, round them on a ring (RING) out of their reach
// (backing off from anyone within CLOSE_R), its torso turned on its waist to keep the cannon on them, a guardian's bolt
// every FIRE_MS (charged CHARGE_MS first) while it sees them within FIRE_R. It goes only where it can walk in a straight
// line and keeps to the indoors (the campus's halls: it won't follow you out). Out of sight it goes to where it last saw
// them. Lost for LOSE_MS (out of sight, out of the level, out of doors, dead) it walks back to its post (W_HOME) and curls
// up again; stuck on the way, it curls up where it is.
// Headless (its face shot out) it can't see, but it knows roughly where they are within HEAR_R and fires on, blind: at a
// spot wandering round them, always wide of them (shared/warden.ts blindOffset).
// Its back's vents broken, or its plate pierced HULL_HP times, it dies; its wreck lies there WRECK_MS. Its post gets a new
// one REFILL_MS later, when nobody is within REFILL_CLEAR.
import { BOT_DELAY_MS, lineOfSight } from '../shared/guardians.ts';
import { heightAt, shotSolid } from '../shared/terrain.ts';
import { seized, type Storm } from '../shared/storm.ts';
import { bites, kills, type Gun } from '../shared/rifle.ts';
import { ENEMIES } from '../shared/enemies.ts';
import { inCampusHall } from '../shared/campus.ts';
import { DESERT, LEVELS, STEP_UP, level, type LevelId } from '../shared/levels.ts';
import {
  W_DEAD, W_HOME, W_HUNT, W_SLEEP, W_WAKE, blindOffset, wardenDead, wardenHeadless, wardenPoint, WARDEN_CHARGE_MS, WARDEN_EYE_Y,
  WARDEN_FIRE_MS, WARDEN_FOLD_MS, WARDEN_GUN_SHOULDER, WARDEN_HIPS_TURN, WARDEN_HP, WARDEN_POINTS, WARDEN_RUN, WARDEN_TORSO_TURN,
  WARDEN_WAIST_Y, WARDEN_WAKE_MS, WARDEN_WALK, WP_BACK, WP_FACE,
} from '../shared/warden.ts';
import { open, r2, r3, rand, wrap, type BotPlayer } from './bots.ts';
import { keepOut } from './pack.ts';

/** Players get the wardens within this distance (m). */
const SEND_R = 150;
/** Asleep, it wakes to anyone within WAKE_R m it can see from where its head lies (FOLDED_EYE over its ground), or
 *  within NEAR_R whether it sees them or not (it hears them). Waking, it wakes the others within CALL_R that see it, each
 *  a moment later (CALL_MS). */
export const WAKE_R = 9, NEAR_R = 3.5, CALL_R = 14;
const FOLDED_EYE = 1.1;
const CALL_MS: [number, number] = [300, 1200];
/** Awake, it sees anyone within SIGHT m it has a line of sight to (from its head to their chest); headless, it knows
 *  where they are within HEAR_R. */
export const SIGHT = 45, HEAR_R = 25;
/** Hunting: lost this long (ms) and it goes back to its post. */
export const LOSE_MS = 12_000;
/** It keeps out on a ring this far (m) round its prey, backing off from anyone within CLOSE_R; stands STAND_MS. */
export const RING: [number, number] = [7, 15];
export const CLOSE_R = 4;
const STAND_MS: [number, number] = [900, 2000];
/** It fires at someone within FIRE_R (m) with its torso turned on them within ON_TARGET (rad). The bolt leaves from
 *  its right shoulder MUZZLE m along the line to them. */
export const FIRE_R = 40;
const ON_TARGET = 0.3, MUZZLE = 1;
/** Its first shot comes no sooner than this (ms) after it takes someone on (after it has stood up): a moment to see it
 *  and get behind something. */
export const FIRST_SHOT_MS = 2000;
/** Speeding up and braking (m/s²). */
const ACCEL = 5, BRAKE = 7;
/** A summoned one lies this far (m) from whoever summoned it: just past waking. */
const SUMMON_R: [number, number] = [10, 12];
/** Out of sight, a way round to where it last saw them: a turn within VIA_R m, looked for VIA_TRIES times. */
const VIA_R = 14, VIA_TRIES = 24;
/** Its body as it walks into things: radius and height (m; it ducks a door's lintel). */
const BODY_R = 0.45, BODY_H = 2.2;
/** Walking home: given up (it curls up where it stands) when it hasn't come HOME_GAIN m nearer in HOME_STUCK_MS, or
 *  after HOME_MS. */
const HOME_STUCK_MS = 6000, HOME_GAIN = 1, HOME_MS = 60_000;
/** Its plate: hits of a gun that bites it (shared/enemies.ts armor) it takes. */
export const HULL_HP = 6;
/** A shot ending this near (m) a weak point (where it was drawn, any time in the last HIST_MS) counts for it; a hull hit
 *  within HULL_R of its middle (HULL_SLACK more) up to HULL_TOP over its ground. */
const HIT_SLACK = 1, HULL_R = 0.6, HULL_TOP = 2.5, HULL_SLACK = 0.6;
const HIST_MS = 1000;
/** A dead one lies there this long (ms); its post gets a new one REFILL_MS after it died, once nobody is within
 *  REFILL_CLEAR m of it. */
const WRECK_MS = 60_000;
export const REFILL_MS = 20 * 60_000;
const REFILL_CLEAR = 60;

/** A leg of its hunt: to (tx, tz) at `want` m/s, or stood still (`stand`); over at `until`; `back`: backing off. */
type Leg = { tx: number; tz: number; want: number; stand: boolean; back: boolean; until: number };

/** Where one lies curled up: its level, place and the way it faces; the one there now (null: none), when the last died. */
/** `y`: the height of its floor (a level's floors lie at many heights, one over another: the datacenter's hall is 66 m
 *  down under its stairs); 0 when absent. */
export type Post = { level: LevelId; x: number; y?: number; z: number; yaw: number; w: Warden | null; diedAt: number };

export type Warden = {
  id: number;
  /** Its level, where it is (its feet's height too), its hips' heading and speed; its torso's heading (turned on its
   *  waist to what it aims at). */
  level: LevelId; x: number; y: number; z: number; yaw: number; v: number; ty: number;
  st: number; stAt: number;
  /** Its post (null: summoned, it curls up wherever it gives up). */
  post: Post | null;
  /** Who it hunts (-1 nobody), when it took them on, last knew where they were and where; when it was woken by another. */
  prey: number; huntAt: number; seenAt: number; px: number; pz: number; callAt: number; caller: number;
  tx: number; tz: number; want: number; leg: Leg | null;
  /** Walking home: the nearest it has come and when. */
  homeBest: number; homeAt: number;
  /** Aiming at (lx, ly, lz); headless, the blind aim's offset round its prey and when it next wanders. */
  look: boolean; lx: number; ly: number; lz: number; bx: number; by: number; bz: number; blindAt: number;
  /** The cannon: when it started charging (-1 not), last fired. */
  chargeAt: number; firedAt: number;
  hits: number[]; broken: number; hull: number; deadAt: number;
  /** How far curled up (0 standing .. 1 its storage form). */
  fold: number;
  /** Where it was (t, x, z, torso heading, fold, ...) over the last HIST_MS: as clients draw it. */
  hist: number[];
};
const HIST = 5;

/** Killed: its level, where, by whom (for its spoils). */
export type WardenKill = { level: LevelId; x: number; z: number; by: number };
/** A bolt it fires: from (x, y, z) along unit (dx, dy, dz) (server/guardians.ts flies it in w.level). */
export type Fire = (w: Warden, x: number, y: number, z: number, dx: number, dy: number, dz: number) => void;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const pick = ([a, b]: [number, number]) => rand(a, b);
const lvl = (p: BotPlayer) => p.level ?? DESERT;
const _a = { x: 0, z: 0, ty: 0, fold: 0 };
const _p = { x: 0, y: 0, z: 0 };
const _m = { x: 0, z: 0, vx: 0, vz: 0 };

/** The ground (feet height) at (x, z) in a level, for feet that were at y. */
function groundOf(l: LevelId, x: number, z: number, y: number): number {
  const L = level(l);
  if (!L.flat) return heightAt(x, z);
  const g = L.ground(x, z, y + STEP_UP);
  return g === -Infinity ? y : g;
}

/** Does something solid of level l stand at (x, y, z) (what stops a shot)? */
function solidAt(l: LevelId, x: number, y: number, z: number): boolean {
  const L = level(l);
  return L.flat ? L.solid(x, y, z, 0.05) : shotSolid(x, y, z);
}

/** Is the line from a to b in level l clear (up to SIGHT_SHORT short of b)? */
export function sightIn(l: LevelId, ax: number, ay: number, az: number, bx: number, by: number, bz: number): boolean {
  if (!level(l).flat) return lineOfSight(ax, ay, az, bx, by, bz);
  const len = Math.hypot(bx - ax, by - ay, bz - az), reach = len - 0.25;
  for (let t = 0.3; t < reach; t += 0.2) {
    const k = t / len;
    if (solidAt(l, ax + (bx - ax) * k, ay + (by - ay) * k, az + (bz - az) * k)) return false;
  }
  return true;
}

/** Where a shot from (x, y, z) along unit (dx, dy, dz) in level l stops within `range` (m) (`range`: nothing). */
export function shotIn(l: LevelId, x: number, y: number, z: number, dx: number, dy: number, dz: number, range: number): number {
  for (let t = 0; t < range; t += 0.15) if (solidAt(l, x + dx * t, y + dy * t, z + dz * t)) return t;
  return range;
}

/** Indoors, where a warden may go: anywhere in a level of its own; in the desert, the campus's halls. */
function indoorsAt(l: LevelId, x: number, z: number): boolean {
  const L = level(l);
  if (!L.flat) return inCampusHall(x, z);
  const b = L.bounds;
  return !b || (x > b[0] && x < b[1] && z > b[4] && z < b[5]);
}

export class WardenServer {
  wardens: Warden[] = [];
  /** Whether their posts are filled at all (shared/worldState.ts wardens; server/world.ts sets it). Summons ignore it. */
  out = true;
  private posts: Post[] | null;
  private nextId = 1;

  /** `posts`: where they lie (tests); by default every level's (shared/levels.ts `wardens`), found on the first tick. */
  constructor(posts?: { level: LevelId; x: number; y?: number; z: number; yaw: number }[]) {
    this.posts = posts ? posts.map((p) => ({ ...p, w: null, diedAt: -Infinity })) : null;
  }

  private allPosts(): Post[] {
    this.posts ??= LEVELS.flatMap((L) => (L.wardens?.() ?? []).map((p) => ({ level: L.id, x: p.x, y: p.y, z: p.z, yaw: p.facing, w: null, diedAt: -Infinity })));
    return this.posts;
  }

  /** One lying curled up at (x, z) in level l facing yaw, on the floor at or under `near` (its post's, else 0: the ground
   *  under the highest point would be a roof over a deeper floor). */
  spawn(l: LevelId, x: number, z: number, yaw: number, now: number, post: Post | null = null, near = post?.y ?? 0): Warden {
    const w: Warden = {
      id: this.nextId++, level: l, x, y: groundOf(l, x, z, near), z, yaw, v: 0, ty: yaw, st: W_SLEEP, stAt: now, post,
      prey: -1, huntAt: 0, seenAt: 0, px: x, pz: z, callAt: -1, caller: -1, tx: x, tz: z, want: 0, leg: null, homeBest: 0, homeAt: 0,
      look: false, lx: 0, ly: 0, lz: 0, bx: 0, by: 0, bz: 0, blindAt: 0, chargeAt: -1, firedAt: 0,
      hits: WARDEN_HP.map(() => 0), broken: 0, hull: 0, deadAt: -1, fold: 1, hist: [],
    };
    if (post) post.w = w;
    this.wardens.push(w);
    return w;
  }

  /** Debug menu: one asleep SUMMON_R m from p, just past waking (come closer and it wakes); `headless`, one with its face
   *  already shot out, further off and hunting them at once. In p's level, wherever that is: on clear floor they can see
   *  (else any clear floor, else anywhere that far). */
  summon(p: BotPlayer, now: number, headless = false) {
    const l = lvl(p), L = level(l), [d0, d1] = headless ? [14, 16] : SUMMON_R;
    let at: { x: number; z: number } | null = null, fallback: { x: number; z: number } | null = null;
    for (let i = 0; i < 60 && !at; i++) {
      const a = rand(-Math.PI, Math.PI), d = rand(d0, d1), x = p.x + Math.sin(a) * d, z = p.z + Math.cos(a) * d;
      const y = groundOf(l, x, z, p.y);
      if (L.flat && (L.ground(x, z, p.y + STEP_UP) === -Infinity || Math.abs(y - p.y) > 0.5)) continue;
      _m.x = x;
      _m.z = z;
      _m.vx = _m.vz = 0;
      L.collide(_m, y, y, 0.6, BODY_H, STEP_UP, x, z);
      if (Math.hypot(_m.x - x, _m.z - z) > 1e-6) continue;
      if (sightIn(l, p.x, p.y + 1.6, p.z, x, y + 1, z)) at = { x, z };
      else fallback ??= { x, z };
    }
    at ??= fallback ?? { x: p.x + d0, z: p.z };
    const w = this.spawn(l, at.x, at.z, Math.atan2(p.x - at.x, p.z - at.z), now, null, p.y);
    if (!headless) return;
    w.hits[WP_FACE] = WARDEN_HP[WP_FACE];
    w.broken |= 1 << WP_FACE;
    w.fold = 0;
    this.hunt(w, p, now);
  }

  /** Advance by dt (s) at server time `now`: the posts filled, waking, hunting, moving; bolts go out through `fire`.
   *  `players`: everyone, in every level (BotPlayer.level). */
  tick(dt: number, now: number, players: BotPlayer[], storms: readonly Storm[], fire: Fire) {
    this.fill(now, players);
    const byId = new Map(players.map((p) => [p.id, p]));
    this.wardens = this.wardens.filter((w) => {
      if (w.deadAt >= 0) {
        if (now - w.deadAt < WRECK_MS) return true;
        if (w.post?.w === w) w.post.w = null;
        return false;
      }
      const here = players.filter((p) => lvl(p) === w.level);
      // Who it can go after: in its level, not just respawned, and (in the desert) not in a shelter.
      const prey = here.filter((p) => !p.safe && (level(w.level).flat || open(p)));
      if (w.level === DESERT && seized(storms, w.x, w.z, now)) {
        // Seized up by a storm front's static: it stands there, gun down, till the front has passed.
        w.want = 0;
        w.look = false;
        w.chargeAt = -1;
      } else this.think(w, now, prey, byId, fire);
      this.drive(w, dt);
      this.turn(w, dt);
      this.foldTo(w, dt);
      this.remember(w, now);
      return true;
    });
  }

  /** Every post has one asleep from the start (once they're let out); one whose warden died gets a new one REFILL_MS
   *  later, with nobody near (in its level). */
  private fill(now: number, players: BotPlayer[]) {
    if (!this.out) return;
    for (const p of this.allPosts()) {
      if (p.w || now - p.diedAt < REFILL_MS) continue;
      // (Never killed: it's been there all along. A new one doesn't come in under anyone's eyes.)
      if (p.diedAt > -Infinity && players.some((o) => lvl(o) === p.level && Math.hypot(o.x - p.x, o.z - p.z) < REFILL_CLEAR)) continue;
      this.spawn(p.level, p.x, p.z, p.yaw, now, p);
    }
  }

  private hunt(w: Warden, p: BotPlayer, now: number) {
    w.prey = p.id;
    w.huntAt = w.seenAt = now;
    w.px = p.x;
    w.pz = p.z;
    this.set(w, W_HUNT, now);
  }

  /** Woken by p: it unfolds, turning to them, then hunts them. */
  private wake(w: Warden, p: BotPlayer, now: number) {
    w.prey = p.id;
    w.seenAt = now;
    w.px = p.x;
    w.pz = p.z;
    w.callAt = -1;
    this.set(w, W_WAKE, now);
    // The others near it that see it wake a moment later.
    for (const o of this.wardens) {
      if (o === w || o.level !== w.level || o.st !== W_SLEEP || o.callAt >= 0 || o.deadAt >= 0) continue;
      if (Math.hypot(o.x - w.x, o.z - w.z) > CALL_R) continue;
      if (!sightIn(w.level, o.x, o.y + FOLDED_EYE, o.z, w.x, w.y + 1.5, w.z)) continue;
      o.callAt = now + pick(CALL_MS);
      o.caller = p.id;
    }
  }

  private set(w: Warden, st: number, now: number) {
    w.st = st;
    w.stAt = now;
    w.leg = null;
    w.chargeAt = -1;
    if (st === W_HOME) {
      w.homeBest = Infinity;
      w.homeAt = now;
    }
  }

  /** Does w see p (awake, from its head to their chest; asleep, from where its head lies)? */
  private sees(w: Warden, p: BotPlayer, range = SIGHT): boolean {
    if (wardenHeadless(w.broken)) return false;
    if (Math.hypot(p.x - w.x, p.z - w.z) > range) return false;
    const eye = w.y + (w.st === W_SLEEP ? FOLDED_EYE : WARDEN_EYE_Y);
    return sightIn(w.level, w.x, eye, w.z, p.x, p.y + 1.1, p.z);
  }

  private think(w: Warden, now: number, prey: BotPlayer[], byId: Map<number, BotPlayer>, fire: Fire) {
    w.look = false;
    if (w.st === W_SLEEP) {
      w.want = 0;
      w.chargeAt = -1;
      const caller = w.callAt >= 0 && now >= w.callAt ? byId.get(w.caller) : undefined;
      if (caller && prey.includes(caller)) return this.wake(w, caller, now);
      if (w.callAt >= 0 && now >= w.callAt) w.callAt = -1;
      for (const p of prey) {
        const d = Math.hypot(p.x - w.x, p.z - w.z);
        if (d < NEAR_R || (d < WAKE_R && this.sees(w, p, WAKE_R))) return this.wake(w, p, now);
      }
      return;
    }
    if (w.st === W_WAKE) {
      // Unfolding where it lies, its torso turning to them.
      w.want = 0;
      const p = byId.get(w.prey);
      if (p && prey.includes(p)) {
        w.look = true;
        w.lx = p.x;
        w.ly = p.y + 1.3;
        w.lz = p.z;
      }
      if (now - w.stAt >= WARDEN_WAKE_MS) {
        if (p && prey.includes(p)) this.hunt(w, p, now);
        else this.set(w, W_HOME, now);
      }
      return;
    }
    if (w.st === W_HOME) {
      w.chargeAt = -1;
      for (const p of prey) if (this.sees(w, p)) return this.hunt(w, p, now);
      this.home(w, now);
      return;
    }
    const p = byId.get(w.prey);
    const live = !!p && prey.includes(p);
    const headless = wardenHeadless(w.broken);
    const sees = live && this.sees(w, p);
    const hears = live && headless && Math.hypot(p.x - w.x, p.z - w.z) < HEAR_R;
    if (sees || hears) {
      w.seenAt = now;
      w.px = p.x;
      w.pz = p.z;
    }
    if (!live || now - w.seenAt > LOSE_MS) {
      w.prey = -1;
      return this.set(w, W_HOME, now);
    }
    const d = Math.hypot(p.x - w.x, p.z - w.z);
    if (sees || hears) {
      // Headless, it aims at a spot wandering round them.
      if (headless && now > w.blindAt) {
        const o = blindOffset(Math.random, p.x - w.x, p.z - w.z, _p);
        w.bx = o.x;
        w.by = o.y;
        w.bz = o.z;
        w.blindAt = now + rand(500, 1800);
      }
      w.look = true;
      w.lx = p.x + (headless ? w.bx : 0);
      w.ly = p.y + 1.3 + (headless ? w.by : 0);
      w.lz = p.z + (headless ? w.bz : 0);
      this.legs(w, p, now, d);
    } else this.seek(w, now);
    this.gun(w, now, d, sees || hears, fire);
  }

  /** Can it walk from where it is (or from (fx, fz)) straight to (tx, tz): indoors, nothing in the way at its knees or
   *  its chest? */
  private walkable(w: Warden, tx: number, tz: number, fx = w.x, fz = w.z): boolean {
    if (!indoorsAt(w.level, tx, tz)) return false;
    const len = Math.hypot(tx - fx, tz - fz);
    if (len < 0.5) return true;
    const sx = (tz - fz) / len, sz = -(tx - fx) / len;
    for (let t = 0.5; t <= len; t += 0.4) {
      const k = t / len, x = fx + (tx - fx) * k, z = fz + (tz - fz) * k;
      for (const side of [-BODY_R, BODY_R]) {
        const bx = x + sx * side, bz = z + sz * side;
        if (solidAt(w.level, bx, w.y + 0.5, bz) || solidAt(w.level, bx, w.y + 1.6, bz)) return false;
      }
    }
    return true;
  }

  /** Somewhere within VIA_R it can walk to straight from which (tx, tz) is straight on (round the end of a row of racks,
   *  through a door), or null: it goes no further round than one turn. */
  private via(w: Warden, tx: number, tz: number): { x: number; z: number } | null {
    for (let i = 0; i < VIA_TRIES; i++) {
      const a = rand(-Math.PI, Math.PI), r = rand(1.5, VIA_R), x = w.x + Math.sin(a) * r, z = w.z + Math.cos(a) * r;
      if (this.walkable(w, x, z) && this.walkable(w, tx, tz, x, z)) return { x, z };
    }
    return null;
  }

  /** A leg to a spot round (cx, cz) `r` m out, `a` rad round from where it stands (by its tries `spread` either way),
   *  that it can walk to straight and (`see`) from which it sees them; null: none of them. */
  private legTo(w: Warden, cx: number, cz: number, a: number, spread: number, r: [number, number], leg: Omit<Leg, 'tx' | 'tz'>, see?: BotPlayer): Leg | null {
    for (let i = 0; i < 10; i++) {
      const b = a + rand(-spread, spread), rr = pick(r), tx = cx + Math.sin(b) * rr, tz = cz + Math.cos(b) * rr;
      if (!this.walkable(w, tx, tz)) continue;
      if (see && !sightIn(w.level, tx, w.y + WARDEN_EYE_Y, tz, see.x, see.y + 1.1, see.z)) continue;
      return { tx, tz, ...leg };
    }
    return null;
  }

  /** Its legs while it sees its prey: round them on the ring, never still for long; backing off from anyone too close. */
  private legs(w: Warden, p: BotPlayer, now: number, d: number) {
    const from = Math.atan2(w.x - p.x, w.z - p.z);
    const leg = w.leg;
    const done = !leg || now > leg.until || (!leg.stand && Math.hypot(leg.tx - w.x, leg.tz - w.z) < 1);
    let next: Leg | null = null;
    if (d < CLOSE_R && !leg?.back) {
      next = this.legTo(w, p.x, p.z, from, 1.2, RING, { want: WARDEN_RUN, stand: false, back: true, until: now + 4000 }, p);
    } else if (done) {
      const k = Math.random();
      if (d > RING[1] + 6) {
        // Closing in, to the ring.
        next = this.legTo(w, p.x, p.z, from, 0.6, RING, { want: WARDEN_RUN * 0.7, stand: false, back: false, until: now + 8000 }, p);
      } else if (k < 0.35) {
        // A run part of the way round them, either way.
        next = this.legTo(w, p.x, p.z, from + (Math.random() < 0.5 ? -1 : 1) * rand(0.7, 1.4), 0.3, RING,
          { want: WARDEN_RUN * rand(0.7, 0.9), stand: false, back: false, until: now + 5000 }, p);
      } else if (k < 0.8 || leg?.stand) {
        // A walk off sideways, in or out a little.
        next = this.legTo(w, p.x, p.z, from, 0.9, [clamp(d - 3, RING[0], RING[1]), clamp(d + 4, RING[0], RING[1])],
          { want: WARDEN_WALK * rand(0.9, 1.4), stand: false, back: false, until: now + 5000 }, p);
      }
      next ??= { tx: w.x, tz: w.z, want: 0, stand: true, back: false, until: now + pick(STAND_MS) };
    }
    if (next) w.leg = next;
    const l = w.leg!;
    w.tx = l.tx;
    w.tz = l.tz;
    w.want = l.want;
  }

  /** Out of sight: to where it last saw them (straight, or round one corner on the way), and there it stands, looking. */
  private seek(w: Warden, now: number) {
    const leg = w.leg;
    if (!leg || leg.stand || now > leg.until || Math.hypot(leg.tx - w.x, leg.tz - w.z) < 1) {
      const d = Math.hypot(w.px - w.x, w.pz - w.z), go = { want: WARDEN_RUN * 0.6, stand: false, back: false, until: now + 6000 };
      const v = d > 1.5 && !this.walkable(w, w.px, w.pz) ? this.via(w, w.px, w.pz) : null;
      if (d <= 1.5) w.leg = { tx: w.x, tz: w.z, want: 0, stand: true, back: false, until: now + 1500 };
      else if (!v) w.leg = this.walkable(w, w.px, w.pz) ? { tx: w.px, tz: w.pz, ...go } : { tx: w.x, tz: w.z, want: 0, stand: true, back: false, until: now + 1000 };
      else w.leg = { tx: v.x, tz: v.z, ...go };
    }
    const l = w.leg!;
    w.tx = l.tx;
    w.tz = l.tz;
    w.want = l.want;
  }

  /** Walking back to its post (straight, sliding along what's in the way), turned its way there, it curls up; stuck,
   *  or with no post, where it stands. */
  private home(w: Warden, now: number) {
    const post = w.post;
    const d = post ? Math.hypot(post.x - w.x, post.z - w.z) : 0;
    if (d < w.homeBest - HOME_GAIN) {
      w.homeBest = d;
      w.homeAt = now;
    }
    if (!post || d < 0.6 || now - w.homeAt > HOME_STUCK_MS || now - w.stAt > HOME_MS) {
      if (post && d < 0.6) w.yaw = post.yaw;
      w.want = 0;
      w.v = 0;
      return this.set(w, W_SLEEP, now);
    }
    // Straight there, or round a corner first (kept till it gets there).
    if (!w.leg || Math.hypot(w.leg.tx - w.x, w.leg.tz - w.z) < 1 || now > w.leg.until) {
      const v = this.walkable(w, post.x, post.z) ? null : this.via(w, post.x, post.z);
      w.leg = { tx: v ? v.x : post.x, tz: v ? v.z : post.z, want: WARDEN_WALK, stand: false, back: false, until: now + 10_000 };
    }
    w.tx = w.leg.tx;
    w.tz = w.leg.tz;
    w.want = WARDEN_WALK;
  }

  /** The cannon: charged, then fired at what it aims at, every FIRE_MS while it can (it fires on the move). */
  private gun(w: Warden, now: number, d: number, can: boolean, fire: Fire) {
    const on = Math.abs(wrap(Math.atan2(w.lx - w.x, w.lz - w.z) - w.ty)) < ON_TARGET;
    if (!can || d > FIRE_R) {
      w.chargeAt = -1;
      return;
    }
    if (w.chargeAt < 0 && on && now - w.firedAt >= WARDEN_FIRE_MS - WARDEN_CHARGE_MS && now - w.huntAt >= FIRST_SHOT_MS - WARDEN_CHARGE_MS) w.chargeAt = now;
    if (w.chargeAt < 0 || now - w.chargeAt < WARDEN_CHARGE_MS) return;
    w.chargeAt = -1;
    w.firedAt = now;
    // From its right shoulder, along the line to what it aims at.
    const c = Math.cos(w.ty), s = Math.sin(w.ty), [qx, qy, qz] = WARDEN_GUN_SHOULDER;
    const sx = w.x + qx * c + qz * s, sz = w.z - qx * s + qz * c, sy = w.y + WARDEN_WAIST_Y + qy;
    let dx = w.lx - sx, dy = w.ly - sy, dz = w.lz - sz;
    const l = Math.hypot(dx, dy, dz) || 1;
    (dx /= l), (dy /= l), (dz /= l);
    fire(w, sx + dx * MUZZLE, sy + dy * MUZZLE, sz + dz * MUZZLE, dx, dy, dz);
  }

  /** Moves it dt (s) towards (tx, tz) at up to `want`, its hips turning to its path (the gait shows any way: it needn't
   *  face where it shoots), slowing to turn and to stop at the spot; pushed out of the level's solids. */
  private drive(w: Warden, dt: number) {
    if (w.deadAt >= 0 || w.st === W_SLEEP || w.st === W_WAKE) return void (w.v = 0);
    const dx = w.tx - w.x, dz = w.tz - w.z, dist = Math.hypot(dx, dz);
    let target = 0;
    if (w.want > 0 && dist > 0.3) {
      const err = wrap(Math.atan2(dx, dz) - w.yaw), rate = WARDEN_HIPS_TURN * (w.v > WARDEN_WALK * 1.5 ? 0.6 : 1);
      w.yaw = wrap(w.yaw + clamp(err, -rate * dt, rate * dt));
      target = Math.min(w.want * Math.max(0.2, Math.cos(err)), Math.sqrt(2 * 4 * dist));
    }
    w.v += clamp(target - w.v, -BRAKE * dt, ACCEL * dt);
    if (w.v <= 0) return;
    const L = level(w.level);
    _m.x = w.x + Math.sin(w.yaw) * w.v * dt;
    _m.z = w.z + Math.cos(w.yaw) * w.v * dt;
    _m.vx = Math.sin(w.yaw) * w.v;
    _m.vz = Math.cos(w.yaw) * w.v;
    L.collide(_m, w.y, w.y, BODY_R, BODY_H, STEP_UP, w.x, w.z);
    if (!L.flat) [_m.x, _m.z] = keepOut(_m.x, _m.z, 1);
    w.x = _m.x;
    w.z = _m.z;
    w.y = groundOf(w.level, w.x, w.z, w.y);
  }

  /** Its torso, turned on its waist to what it aims at (else along its hips), as clients draw it. */
  private turn(w: Warden, dt: number) {
    const want = w.look ? Math.atan2(w.lx - w.x, w.lz - w.z) : w.yaw;
    const r = WARDEN_TORSO_TURN * dt;
    w.ty = wrap(w.ty + clamp(wrap(want - w.ty), -r, r));
  }

  /** Curling up asleep, unfolding otherwise (dead it stays as it fell: its knees give, src/world/warden.ts). */
  private foldTo(w: Warden, dt: number) {
    if (w.deadAt >= 0) return;
    w.fold = w.st === W_SLEEP ? Math.min(1, w.fold + (dt * 1000) / WARDEN_FOLD_MS) : Math.max(0, w.fold - (dt * 1000) / WARDEN_WAKE_MS);
  }

  private remember(w: Warden, now: number) {
    w.hist.push(now, w.x, w.z, w.ty, w.fold);
    while (w.hist.length > HIST && w.hist[0] < now - HIST_MS - 200) w.hist.splice(0, HIST);
  }

  /** Where it was at time t, its torso's heading and fold (its history; the oldest before that), into `out`. */
  private at(w: Warden, t: number, out: { x: number; z: number; ty: number; fold: number }) {
    const h = w.hist;
    let i = h.length - HIST;
    while (i > 0 && h[i] > t) i -= HIST;
    if (i + HIST < h.length && h[i] <= t) {
      const k = (t - h[i]) / Math.max(1, h[i + HIST] - h[i]);
      out.x = h[i + 1] + (h[i + HIST + 1] - h[i + 1]) * k;
      out.z = h[i + 2] + (h[i + HIST + 2] - h[i + 2]) * k;
      out.ty = h[i + 3] + wrap(h[i + HIST + 3] - h[i + 3]) * k;
      out.fold = h[i + 4] + (h[i + HIST + 4] - h[i + 4]) * k;
    } else {
      out.x = h[i + 1];
      out.z = h[i + 2];
      out.ty = h[i + 3];
      out.fold = h[i + 4];
    }
    return out;
  }

  /** Weak point i's place (world) on w as it was at t. */
  point(w: Warden, i: number, t: number, out: { x: number; y: number; z: number }) {
    const a = this.at(w, t, _a), q = wardenPoint(i, a.fold, _p), c = Math.cos(a.ty), s = Math.sin(a.ty);
    out.x = a.x + q.x * c + q.z * s;
    out.z = a.z - q.x * s + q.z * c;
    out.y = groundOf(w.level, a.x, a.z, w.y) + q.y;
    return out;
  }

  /** A shot of `gun` from someone (`by`) ending at (ex, ey, ez) that the client says hit weak point `wi` of warden `id`
   *  (-1: its plate), in the shooter's level. A weak point hit counts ending near it as drawn lately and takes the gun's
   *  damage (all of it from a gun that kills outright); the plate turns all but the guns that pierce it. Any hit wakes it
   *  and turns it on the shooter. `seen`: it ended on it (harm or not). */
  shoot(by: BotPlayer, ex: number, ey: number, ez: number, id: unknown, wi: unknown, now: number, gun: Gun): { hit: boolean; kill: WardenKill | null; seen?: boolean } {
    const miss = { hit: false, kill: null };
    const w = this.wardens.find((o) => o.id === id && o.deadAt < 0 && o.level === lvl(by));
    if (!w || !w.hist.length) return miss;
    if (wi === -1) {
      if (!this.onHull(w, ex, ey, ez, now)) return miss;
      this.provoke(w, by, now);
      if (!bites(gun, ENEMIES.warden.armor, false)) return { ...miss, seen: true };
      w.hull += kills(gun) ? HULL_HP : gun.damage;
      return { hit: true, kill: w.hull >= HULL_HP ? this.die(w, now, by.id) : null, seen: true };
    }
    if (!Number.isInteger(wi) || (wi as number) < 0 || (wi as number) >= WARDEN_POINTS.length) return miss;
    const i = wi as number;
    if ((w.broken & (1 << i)) || !this.near(w, i, ex, ey, ez, now)) return miss;
    this.provoke(w, by, now);
    return { hit: true, kill: this.hurt(w, i, kills(gun) ? WARDEN_HP[i] : gun.damage, now, by.id) };
  }

  /** A blaster's burst at (x, y, z) in `by`'s level: each whole weak point within `rad` m of it, on every live warden,
   *  takes `dmg(d)`. `skip`, `skipPoint`: the one the beam struck itself. */
  burst(by: BotPlayer, x: number, y: number, z: number, rad: number, dmg: (d: number) => number, now: number, skip = -1, skipPoint = -1): { hit: boolean; kills: WardenKill[] } {
    const out = { hit: false, kills: [] as WardenKill[] };
    const pt = { x: 0, y: 0, z: 0 };
    for (const w of this.wardens) {
      if (w.deadAt >= 0 || w.level !== lvl(by) || !w.hist.length || Math.hypot(w.x - x, w.z - z) > rad + 3) continue;
      for (let i = 0; i < WARDEN_POINTS.length && w.deadAt < 0; i++) {
        if ((w.broken & (1 << i)) || (w.id === skip && i === skipPoint)) continue;
        const d = Math.hypot(this.point(w, i, now - BOT_DELAY_MS, pt).x - x, pt.y - y, pt.z - z);
        if (d > rad) continue;
        out.hit = true;
        this.provoke(w, by, now);
        const k = this.hurt(w, i, dmg(d), now, by.id);
        if (k) out.kills.push(k);
      }
    }
    return out;
  }

  /** Did (ex, ey, ez) end within HIT_SLACK of weak point i, as w was drawn any time lately? */
  private near(w: Warden, i: number, ex: number, ey: number, ez: number, now: number): boolean {
    const pt = { x: 0, y: 0, z: 0 };
    for (let t = now - HIST_MS; t <= now; t += 100) {
      this.point(w, i, t, pt);
      if (Math.hypot(pt.x - ex, pt.y - ey, pt.z - ez) < HIT_SLACK) return true;
    }
    return false;
  }

  private onHull(w: Warden, ex: number, ey: number, ez: number, now: number): boolean {
    for (let t = now - HIST_MS; t <= now; t += 100) {
      const a = this.at(w, t, _a), up = ey - groundOf(w.level, a.x, a.z, w.y);
      if (Math.hypot(ex - a.x, ez - a.z) < HULL_R + HULL_SLACK && up > -HULL_SLACK && up < HULL_TOP + HULL_SLACK) return true;
    }
    return false;
  }

  /** Hit: asleep, it wakes to whoever hit it; awake, it goes for them. */
  private provoke(w: Warden, by: BotPlayer, now: number) {
    if (by.safe || lvl(by) !== w.level || (!level(w.level).flat && !open(by))) return;
    if (w.st === W_SLEEP) return this.wake(w, by, now);
    if (w.st === W_WAKE) {
      w.prey = by.id;
      return;
    }
    if (w.prey !== by.id || w.st !== W_HUNT) this.hunt(w, by, now);
    w.seenAt = now;
    w.px = by.x;
    w.pz = by.z;
  }

  /** Weak point i takes `dmg` rifle hits: broken at its hp (the face: headless; the back: dead). */
  private hurt(w: Warden, i: number, dmg: number, now: number, by: number): WardenKill | null {
    w.hits[i] += dmg;
    if (w.hits[i] < WARDEN_HP[i]) return null;
    w.broken |= 1 << i;
    return wardenDead(w.broken) ? this.die(w, now, by) : null;
  }

  private die(w: Warden, now: number, by: number): WardenKill {
    w.deadAt = now;
    w.st = W_DEAD;
    w.v = 0;
    w.look = false;
    w.chargeAt = -1;
    if (w.post) w.post.diedAt = now;
    // However it died, its battery's gone (the clients blow its back).
    w.broken |= 1 << WP_BACK;
    return { level: w.level, x: w.x, z: w.z, by };
  }

  /** The 'bots' `w` for player `id` at (x, z) in level l (shared/warden.ts WARDEN_STRIDE). */
  msg(time: number, id: number, x: number, z: number, l: LevelId = DESERT): number[] {
    const out: number[] = [];
    for (const w of this.wardens) {
      if (w.level !== l || Math.hypot(w.x - x, w.z - z) > SEND_R) continue;
      out.push(w.id, r2(w.x), r2(w.z), r3(w.yaw), w.st, w.prey < 0 ? 0 : w.prey === id ? 2 : 1,
        w.look ? 1 : 0, w.look ? r2(w.lx) : 0, w.look ? r2(w.ly) : 0, w.look ? r2(w.lz) : 0,
        w.st !== W_HUNT ? -1 : w.chargeAt >= 0 ? 1 : 0, w.broken,
        w.deadAt < 0 ? 0 : Math.round((time - w.deadAt) / 100) / 10 + 0.01, r2(w.fold));
    }
    return out;
  }
}
