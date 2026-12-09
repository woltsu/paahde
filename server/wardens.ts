// Server side of the wardens (shared/warden.ts, docs/warden.md): where each one is, what it does, its shots, the hits it
// takes. Owned and ticked by server/guardians.ts (its bolts are the guardians' bolts), sent in its 'bots' (`w`). In
// memory only.
//
// Once the world lets them out (`out`: shared/worldState.ts, two bosses beaten), now and then (GAP_MIN_MS..GAP_MAX_MS)
// one is sent for someone out in the open desert (past KEEP_OUT from the start), day or night, at most MAX_OUT at once.
// It comes from COME_MIN..COME_MAX m off and, once it sees them (SIGHT, from its head), hunts them. It's a gunner that
// never stands still for long: its legs take it round them on a ring (RING: runs a quarter to half a lap round,
// walks off sideways or back, now and then stands a moment), backing off from anyone within CLOSE_R, while its torso
// turns on its waist to keep the cannon on them: it fires a guardian's bolt every FIRE_MS (charged CHARGE_MS first)
// while it sees them within FIRE_R, walking or running.
// Headless (its face shot out) it can't see, but it knows roughly where they are within HEAR_R and fires on, blind: at a
// spot wandering round them, always wide of them (shared/warden.ts blindOffset).
// It gives up (W_LEAVE) when it has lost them for LOSE_MS, after GIVE_UP_MS, or when they're dead or indoors; gone when
// nobody is within GONE_R. A storm front's static seizes it where it stands. Its back's vents broken, or its plate
// pierced HULL_HP times, it dies; its wreck lies there WRECK_MS.
import { BOT_DELAY_MS, lineOfSight } from '../shared/guardians.ts';
import { heightAt } from '../shared/terrain.ts';
import { ORIGIN } from '../shared/origin.ts';
import { seized, type Storm } from '../shared/storm.ts';
import { bites, kills, type Gun } from '../shared/rifle.ts';
import { ENEMIES } from '../shared/enemies.ts';
import {
  W_DEAD, W_HUNT, W_LEAVE, W_ROAM, blindOffset, WARDEN_CHARGE_MS, WARDEN_EYE_Y, WARDEN_FIRE_MS, WARDEN_GUN_SHOULDER, WARDEN_HIPS_TURN, WARDEN_HP,
  WARDEN_POINTS, WARDEN_RUN, WARDEN_TORSO_TURN, WARDEN_WAIST_Y, WARDEN_WALK, WP_BACK, WP_FACE, wardenDead, wardenHeadless,
} from '../shared/warden.ts';
import { open, r2, r3, rand, wrap, type BotPlayer } from './bots.ts';
import { keepOut } from './pack.ts';

/** One is sent every GAP_MIN_MS..GAP_MAX_MS (the first FIRST_MIN_MS..GAP_MIN_MS after they're let out) for someone out
 *  past KEEP_OUT m from the start; with nobody out there, it looks again after RETRY_MS. At most MAX_OUT at once. */
export const GAP_MIN_MS = 6 * 60_000, GAP_MAX_MS = 12 * 60_000;
const FIRST_MIN_MS = 3 * 60_000;
const RETRY_MS = 30_000;
const MAX_OUT = 1;
export const KEEP_OUT = 250;
/** It comes from this far off (m), and is gone with nobody within GONE_R; sent to whoever is within SEND_R. */
const COME_MIN = 200, COME_MAX = 260;
const GONE_R = 700;
const SEND_R = 500;
/** It sees anyone out in the open within SIGHT m it has a line of sight to (from its head to their chest); headless,
 *  it knows where they are within HEAR_R. */
export const SIGHT = 120, HEAR_R = 60;
/** Hunting: lost this long (ms), further than LOST_R m, or after GIVE_UP_MS, it gives up. */
const LOSE_MS = 10_000, LOST_R = 220, GIVE_UP_MS = 180_000;
/** It keeps out on a ring this far (m) round its prey, backing off from anyone within CLOSE_R; stands STAND_MS. */
export const RING: [number, number] = [22, 42];
export const CLOSE_R = 10;
const STAND_MS: [number, number] = [1200, 2500];
/** It fires at someone within FIRE_R (m) with its torso turned on them within ON_TARGET (rad). The bolt leaves from
 *  its right shoulder MUZZLE m along the line to them. */
export const FIRE_R = 90;
const ON_TARGET = 0.3, MUZZLE = 1;
/** Its first shot comes no sooner than this (ms) after it takes someone on: a moment to see it and move. */
export const FIRST_SHOT_MS = 2500;
/** Speeding up and braking (m/s²). */
const ACCEL = 5, BRAKE = 7;
/** Its plate: hits of a gun that bites it (shared/enemies.ts armor) it takes. */
export const HULL_HP = 6;
/** A shot ending this near (m) a weak point (where it was drawn, any time in the last HIST_MS) counts for it; a hull hit
 *  within HULL_R of its middle (HULL_SLACK more) up to HULL_TOP over its ground. */
const HIT_SLACK = 1, HULL_R = 0.6, HULL_TOP = 2.5, HULL_SLACK = 0.6;
const HIST_MS = 1000;
/** A dead one lies there this long (ms). */
const WRECK_MS = 60_000;

/** A leg of its hunt: to (tx, tz) at `want` m/s, or stood still (`stand`); over at `until`; `back`: backing off. */
type Leg = { tx: number; tz: number; want: number; stand: boolean; back: boolean; until: number };

export type Warden = {
  id: number;
  /** Where it is, its hips' heading and speed; its torso's heading (turned on its waist to what it aims at). */
  x: number; z: number; yaw: number; v: number; ty: number;
  st: number; stAt: number;
  /** Who it was sent for, who it hunts (-1 nobody), when it took them on, last knew where they were and where. */
  mark: number; prey: number; huntAt: number; seenAt: number; px: number; pz: number;
  tx: number; tz: number; want: number; leg: Leg | null;
  /** Aiming at (lx, ly, lz); headless, the blind aim's offset round its prey and when it next wanders. */
  look: boolean; lx: number; ly: number; lz: number; bx: number; by: number; bz: number; blindAt: number;
  /** The cannon: when it started charging (-1 not), last fired. */
  chargeAt: number; firedAt: number;
  hits: number[]; broken: number; hull: number; deadAt: number;
  /** Where it was (t, x, z, torso heading, ...) over the last HIST_MS: as clients draw it. */
  hist: number[];
};

/** Killed: where, by whom (for its spoils). */
export type WardenKill = { x: number; z: number; by: number };
/** A bolt it fires: from (x, y, z) along unit (dx, dy, dz) (server/guardians.ts flies it). */
export type Fire = (w: Warden, x: number, y: number, z: number, dx: number, dy: number, dz: number) => void;

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const pick = ([a, b]: [number, number]) => rand(a, b);
const _a = { x: 0, z: 0, ty: 0 };

export class WardenServer {
  wardens: Warden[] = [];
  /** Whether they're sent out at all (shared/worldState.ts wardens; server/world.ts sets it). Summons ignore it. */
  out = true;
  private nextId = 1;
  private nextAt: number;

  constructor(now = performance.now()) {
    this.nextAt = now + rand(FIRST_MIN_MS, GAP_MIN_MS);
  }

  /** One coming for p from `d` m off (debug: 40 m and hunting them at once). */
  spawn(p: BotPlayer, now: number, d = rand(COME_MIN, COME_MAX), hunting = false): Warden {
    const a = rand(-Math.PI, Math.PI);
    const [x, z] = keepOut(p.x + Math.sin(a) * d, p.z + Math.cos(a) * d, 3);
    const yaw = Math.atan2(p.x - x, p.z - z);
    const w: Warden = {
      id: this.nextId++, x, z, yaw, v: 0, ty: yaw, st: W_ROAM, stAt: now,
      mark: p.id, prey: -1, huntAt: 0, seenAt: 0, px: p.x, pz: p.z, tx: p.x, tz: p.z, want: WARDEN_RUN, leg: null,
      look: false, lx: 0, ly: 0, lz: 0, bx: 0, by: 0, bz: 0, blindAt: 0, chargeAt: -1, firedAt: 0,
      hits: WARDEN_HP.map(() => 0), broken: 0, hull: 0, deadAt: -1, hist: [],
    };
    this.wardens.push(w);
    if (hunting) this.hunt(w, p, now);
    return w;
  }

  /** Debug menu: one 40 m from p, hunting them (`headless`: its face already shot out). */
  summon(p: BotPlayer, now: number, headless = false) {
    const w = this.spawn(p, now, 40, true);
    if (headless) {
      w.hits[WP_FACE] = WARDEN_HP[WP_FACE];
      w.broken |= 1 << WP_FACE;
    }
  }

  /** Advance by dt (s) at server time `now`: sending them out, their hunting, moving; bolts go out through `fire`. */
  tick(dt: number, now: number, players: BotPlayer[], storms: readonly Storm[], fire: Fire) {
    const exposed = players.filter(open);
    this.send(now, exposed);
    const byId = new Map(exposed.map((p) => [p.id, p]));
    const near = (w: Warden) => players.some((p) => Math.hypot(p.x - w.x, p.z - w.z) < GONE_R);
    this.wardens = this.wardens.filter((w) => {
      if (w.deadAt >= 0) return now - w.deadAt < WRECK_MS && near(w);
      if (!near(w)) return false;
      if (seized(storms, w.x, w.z, now)) {
        // Seized up: it stands there, gun down, till the front has passed.
        w.want = 0;
        w.look = false;
        w.chargeAt = -1;
      } else this.think(w, now, players, exposed, byId, fire);
      this.drive(w, dt);
      this.turn(w, dt);
      this.remember(w, now);
      return w.st !== W_LEAVE || now - w.stAt < 90_000;
    });
  }

  /** Now and then one is sent for someone out in the open. */
  private send(now: number, exposed: BotPlayer[]) {
    if (now < this.nextAt) return;
    if (!this.out) {
      this.nextAt = now + rand(FIRST_MIN_MS, GAP_MIN_MS);
      return;
    }
    const out = exposed.filter((p) => Math.hypot(p.x - ORIGIN.x, p.z - ORIGIN.z) > KEEP_OUT);
    if (!out.length || this.wardens.filter((w) => w.deadAt < 0).length >= MAX_OUT) {
      this.nextAt = now + RETRY_MS;
      return;
    }
    this.spawn(out[Math.floor(Math.random() * out.length)], now);
    this.nextAt = now + rand(GAP_MIN_MS, GAP_MAX_MS);
  }

  private hunt(w: Warden, p: BotPlayer, now: number) {
    w.prey = p.id;
    w.huntAt = w.seenAt = now;
    w.px = p.x;
    w.pz = p.z;
    this.set(w, W_HUNT, now);
  }

  private set(w: Warden, st: number, now: number) {
    w.st = st;
    w.stAt = now;
    w.leg = null;
    w.chargeAt = -1;
  }

  private sees(w: Warden, p: BotPlayer): boolean {
    if (wardenHeadless(w.broken)) return false;
    if (Math.hypot(p.x - w.x, p.z - w.z) > SIGHT) return false;
    return lineOfSight(w.x, heightAt(w.x, w.z) + WARDEN_EYE_Y, w.z, p.x, p.y + 1.1, p.z);
  }

  private think(w: Warden, now: number, players: BotPlayer[], exposed: BotPlayer[], byId: Map<number, BotPlayer>, fire: Fire) {
    w.look = false;
    if (w.st === W_ROAM || w.st === W_LEAVE) {
      w.chargeAt = -1;
      for (const p of exposed) if (this.sees(w, p)) return this.hunt(w, p, now);
      if (w.st === W_LEAVE) {
        // Away from whoever is nearest, walking.
        const near = players.reduce<BotPlayer | null>((a, p) => (!a || Math.hypot(p.x - w.x, p.z - w.z) < Math.hypot(a.x - w.x, a.z - w.z) ? p : a), null);
        const away = near ? Math.atan2(w.x - near.x, w.z - near.z) : w.yaw;
        w.tx = w.x + Math.sin(away) * 100;
        w.tz = w.z + Math.cos(away) * 100;
        w.want = WARDEN_WALK * 1.5;
        return;
      }
      const m = byId.get(w.mark);
      if (!m) return this.set(w, W_LEAVE, now);
      w.tx = m.x;
      w.tz = m.z;
      w.want = Math.hypot(m.x - w.x, m.z - w.z) > 120 ? WARDEN_RUN : WARDEN_WALK * 1.5;
      return;
    }
    const p = byId.get(w.prey);
    const headless = wardenHeadless(w.broken);
    const sees = !!p && this.sees(w, p);
    if (p && (sees || (headless && Math.hypot(p.x - w.x, p.z - w.z) < HEAR_R))) {
      w.seenAt = now;
      w.px = p.x;
      w.pz = p.z;
    }
    if (!p || now - w.seenAt > LOSE_MS || Math.hypot(w.px - w.x, w.pz - w.z) > LOST_R || now - w.huntAt > GIVE_UP_MS) {
      w.prey = -1;
      return this.set(w, W_LEAVE, now);
    }
    const d = Math.hypot(p.x - w.x, p.z - w.z);
    // Headless, it aims at a spot wandering round them.
    if (headless && now > w.blindAt) {
      const o = blindOffset(Math.random, p.x - w.x, p.z - w.z, { x: 0, y: 0, z: 0 });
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
    this.gun(w, now, d, sees || headless, fire);
  }

  /** Its legs: round its prey on the ring, never still for long; backing off from anyone too close. */
  private legs(w: Warden, p: BotPlayer, now: number, d: number) {
    const from = Math.atan2(w.x - p.x, w.z - p.z);
    const leg = w.leg;
    const done = !leg || now > leg.until || (!leg.stand && Math.hypot(leg.tx - w.x, leg.tz - w.z) < 1.5);
    if (d < CLOSE_R && !leg?.back) {
      const a = from + rand(-0.6, 0.6), r = pick(RING);
      w.leg = { tx: p.x + Math.sin(a) * r, tz: p.z + Math.cos(a) * r, want: WARDEN_RUN, stand: false, back: true, until: now + 6000 };
    } else if (done) {
      const k = Math.random();
      if (d > RING[1] + 20) {
        // Closing in, to the ring.
        const a = from + rand(-0.4, 0.4), r = pick(RING);
        w.leg = { tx: p.x + Math.sin(a) * r, tz: p.z + Math.cos(a) * r, want: d > 80 ? WARDEN_RUN : WARDEN_RUN * 0.7, stand: false, back: false, until: now + 15_000 };
      } else if (k < 0.4) {
        // A run a quarter to half a lap round them, either way.
        const a = from + (Math.random() < 0.5 ? -1 : 1) * rand(0.8, 1.8), r = pick(RING);
        w.leg = { tx: p.x + Math.sin(a) * r, tz: p.z + Math.cos(a) * r, want: WARDEN_RUN * rand(0.75, 1), stand: false, back: false, until: now + 10_000 };
      } else if (k < 0.8 || leg?.stand) {
        // A walk off sideways, in or out a little.
        const a = from + rand(-0.9, 0.9), r = clamp(d + rand(-6, 8), RING[0], RING[1]);
        w.leg = { tx: p.x + Math.sin(a) * r, tz: p.z + Math.cos(a) * r, want: WARDEN_WALK * rand(0.9, 1.4), stand: false, back: false, until: now + 8000 };
      } else w.leg = { tx: w.x, tz: w.z, want: 0, stand: true, back: false, until: now + pick(STAND_MS) };
    }
    const l = w.leg!;
    w.tx = l.tx;
    w.tz = l.tz;
    w.want = l.want;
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
    const sx = w.x + qx * c + qz * s, sz = w.z - qx * s + qz * c, sy = heightAt(w.x, w.z) + WARDEN_WAIST_Y + qy;
    let dx = w.lx - sx, dy = w.ly - sy, dz = w.lz - sz;
    const l = Math.hypot(dx, dy, dz) || 1;
    (dx /= l), (dy /= l), (dz /= l);
    fire(w, sx + dx * MUZZLE, sy + dy * MUZZLE, sz + dz * MUZZLE, dx, dy, dz);
  }

  /** Moves it dt (s) towards (tx, tz) at up to `want`, its hips turning to its path (the gait shows any way: it needn't
   *  face where it shoots), slowing to turn and to stop at the spot. */
  private drive(w: Warden, dt: number) {
    if (w.deadAt >= 0) return void (w.v = 0);
    const dx = w.tx - w.x, dz = w.tz - w.z, dist = Math.hypot(dx, dz);
    let target = 0;
    if (w.want > 0 && dist > 0.5) {
      const err = wrap(Math.atan2(dx, dz) - w.yaw), rate = WARDEN_HIPS_TURN * (w.v > WARDEN_WALK * 1.5 ? 0.6 : 1);
      w.yaw = wrap(w.yaw + clamp(err, -rate * dt, rate * dt));
      target = Math.min(w.want * Math.max(0.2, Math.cos(err)), Math.sqrt(2 * 4 * dist));
    }
    w.v += clamp(target - w.v, -BRAKE * dt, ACCEL * dt);
    const [x, z] = keepOut(w.x + Math.sin(w.yaw) * w.v * dt, w.z + Math.cos(w.yaw) * w.v * dt, 2);
    w.x = x;
    w.z = z;
  }

  /** Its torso, turned on its waist to what it aims at (else along its hips), as clients draw it. */
  private turn(w: Warden, dt: number) {
    const want = w.look ? Math.atan2(w.lx - w.x, w.lz - w.z) : w.yaw;
    const r = WARDEN_TORSO_TURN * dt;
    w.ty = wrap(w.ty + clamp(wrap(want - w.ty), -r, r));
  }

  private remember(w: Warden, now: number) {
    w.hist.push(now, w.x, w.z, w.ty);
    while (w.hist.length > 4 && w.hist[0] < now - HIST_MS - 200) w.hist.splice(0, 4);
  }

  /** Where it was at time t, its torso's heading (its history; the oldest before that), into `out`. */
  private at(w: Warden, t: number, out: { x: number; z: number; ty: number }) {
    const h = w.hist;
    let i = h.length - 4;
    while (i > 0 && h[i] > t) i -= 4;
    if (i + 4 < h.length && h[i] <= t) {
      const k = (t - h[i]) / Math.max(1, h[i + 4] - h[i]);
      out.x = h[i + 1] + (h[i + 5] - h[i + 1]) * k;
      out.z = h[i + 2] + (h[i + 6] - h[i + 2]) * k;
      out.ty = h[i + 3] + wrap(h[i + 7] - h[i + 3]) * k;
    } else {
      out.x = h[i + 1];
      out.z = h[i + 2];
      out.ty = h[i + 3];
    }
    return out;
  }

  /** Weak point i's place (world) on w as it was at t. */
  point(w: Warden, i: number, t: number, out: { x: number; y: number; z: number }) {
    const a = this.at(w, t, _a), q = WARDEN_POINTS[i], c = Math.cos(a.ty), s = Math.sin(a.ty);
    out.x = a.x + q.x * c + q.z * s;
    out.z = a.z - q.x * s + q.z * c;
    out.y = heightAt(a.x, a.z) + WARDEN_WAIST_Y + q.y;
    return out;
  }

  /** A shot of `gun` from someone (`by`) ending at (ex, ey, ez) that the client says hit weak point `wi` of warden `id`
   *  (-1: its plate). A weak point hit counts ending near it as drawn lately and takes the gun's damage (all of it from
   *  a gun that kills outright); the plate turns all but the guns that pierce it. Any hit turns it on the shooter.
   *  `seen`: it ended on it (harm or not). */
  shoot(by: BotPlayer, ex: number, ey: number, ez: number, id: unknown, wi: unknown, now: number, gun: Gun): { hit: boolean; kill: WardenKill | null; seen?: boolean } {
    const miss = { hit: false, kill: null };
    const w = this.wardens.find((o) => o.id === id && o.deadAt < 0);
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

  /** A blaster's burst at (x, y, z): each whole weak point within `rad` m of it, on every live warden, takes `dmg(d)`.
   *  `skip`, `skipPoint`: the one the beam struck itself. */
  burst(by: BotPlayer, x: number, y: number, z: number, rad: number, dmg: (d: number) => number, now: number, skip = -1, skipPoint = -1): { hit: boolean; kills: WardenKill[] } {
    const out = { hit: false, kills: [] as WardenKill[] };
    const pt = { x: 0, y: 0, z: 0 };
    for (const w of this.wardens) {
      if (w.deadAt >= 0 || !w.hist.length || Math.hypot(w.x - x, w.z - z) > rad + 3) continue;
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
      const a = this.at(w, t, _a), up = ey - heightAt(a.x, a.z);
      if (Math.hypot(ex - a.x, ez - a.z) < HULL_R + HULL_SLACK && up > -HULL_SLACK && up < HULL_TOP + HULL_SLACK) return true;
    }
    return false;
  }

  /** Hit: it goes for whoever hit it. */
  private provoke(w: Warden, by: BotPlayer, now: number) {
    if (!open(by)) return;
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
    // However it died, its battery's gone (the clients blow its back).
    w.broken |= 1 << WP_BACK;
    return { x: w.x, z: w.z, by };
  }

  /** The 'bots' `w` for player `id` at (x, z) (shared/warden.ts WARDEN_STRIDE). */
  msg(time: number, id: number, x: number, z: number): number[] {
    const out: number[] = [];
    for (const w of this.wardens) {
      if (Math.hypot(w.x - x, w.z - z) > SEND_R) continue;
      out.push(w.id, r2(w.x), r2(w.z), r3(w.yaw), w.st, w.prey < 0 ? 0 : w.prey === id ? 2 : 1,
        w.look ? 1 : 0, w.look ? r2(w.lx) : 0, w.look ? r2(w.ly) : 0, w.look ? r2(w.lz) : 0,
        w.st !== W_HUNT ? -1 : w.chargeAt >= 0 ? 1 : 0, w.broken,
        w.deadAt < 0 ? 0 : Math.round((time - w.deadAt) / 100) / 10 + 0.01);
    }
    return out;
  }
}
