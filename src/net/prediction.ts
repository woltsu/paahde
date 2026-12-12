// The prediction core of the client netcode (src/net/net.ts drives it; docs/netcode.md):
// - Prediction: our own player. Every fixed tick we simulate our input at once and keep it as pending; a snapshot
//   gives the server's state for us, the inputs it acknowledged are dropped and the rest replayed (reconciliation).
//   What the replay moved us by is shown as a visual offset that decays instead of a jump.
// - Remotes: other players, drawn INTERP_MS in the past between the two snapshots around that time. The delay grows
//   by the measured jitter, so late snapshots don't freeze them and then make them jump.
// - The clock: the server's time is taken from the least-delayed snapshot (the largest offset seen), not an average,
//   so the shared clock (wind, interpolation) doesn't wobble with jitter.
import { spawnState, step, type PlayerState, type Pull } from '../../shared/sim.ts';
import { pitchFromQ } from '../../shared/dig.ts';
import { unpackPlayerPose, type PlayerAppearance, type RemotePlayerSnap } from '../../shared/network.ts';
import type { ServerMsg } from '../../shared/protocol.ts';

const INTERP_MS = 100;
/** Ceiling on the extra interpolation delay added for jitter. */
const MAX_JITTER_MS = 300;
/** Per snapshot, the clock offset creeps down this much (1 ms/s, to follow drift or a slower route)… */
const OFFSET_DECAY_MS = 0.05;
/** …and the jitter estimate decays by this factor (a ~5 s time constant at 20 Hz). */
const JITTER_DECAY = 0.99;

export type RemotePlayer = {
  id: number; color: number; x: number; y: number; z: number; facing: number; speed: number; grounded: boolean;
  look: number; // what they wear (shared/look.ts)
  vx: number; vz: number;
  sliding: boolean; // speed (Shift) slide
  crouching: boolean;
  pitch: number; // camera pitch in radians (negative = looking down)
  riding: boolean; // on the sand bike; facing is then the bike's heading
  nose: number; // the bike's pitch (PlayerState.nose)
  /** The cart they tow (PlayerState.tow: its vehicle id, 0 none) and its heading (PlayerState.hitch, shared/cart.ts). */
  tow: number;
  hitch: number;
  jumpHeld: boolean; // Space down: a wheelie while riding
  /** On a radio tower's ladder (PlayerState.climb). */
  climb: boolean;
  /** Riding a quad, not a motorcycle (PlayerState.quad); on the back of one, whose (PlayerState.pillion: 0 none). */
  quad: boolean;
  /** Riding the beginning's warehouse tug (PlayerState.tug). */
  tug: boolean;
  pillion: number;
  vy: number;
  /** Kind of the item in their hand (selected hotbar slot), null for none; the gear they wear (wornGear bits). */
  item: string | null;
  /** Dead, lying as a ragdoll thrown by this push (m/s); null when alive. */
  down: [number, number, number] | null;
  gear: number;
  /** How good that gear and the item in hand are (shared/gear.ts gearTiers); `bike` their motorcycle (PlayerState.bike). */
  tiers: number;
  bike: number;
  drinking: boolean;
  /** Filling their canteen at the pump. */
  filling: boolean;
  /** Their grinder: 0 not running, 1 the disc runs, 2 it is cutting (the 'hands' message). */
  grinding: 0 | 1 | 2;
  /** Gun raised: aiming (the 'hands' message), or a shot of theirs went off just now ('zap'). */
  aiming: boolean;
};

type Snapshot = { time: number; players: Map<number, RemotePlayerSnap> };
type Pending = { seq: number; input: number; yaw: number; drag: number; pull: Pull };

/** Our own player, predicted ahead of the server and reconciled with it. */
export class Prediction {
  /** Predicted local state (authoritative for physics on this client). */
  me: PlayerState = spawnState();
  /** The predicted state one tick before `me`: view() draws between the two. */
  prev: PlayerState = this.me;
  /** Visual offset after a correction, decays to zero so corrections don't look like teleports. */
  errorX = 0;
  errorY = 0;
  errorZ = 0;
  seq = 0;
  pending: Pending[] = [];
  /** Stop speculative movement if acknowledgments fall too far behind; resume from a fresh authoritative state. */
  resyncAfter = 0;
  /** Take the next reconciliation as a teleport (respawn). */
  snapNext = false;

  /** Acknowledgments fell too far behind: stop predicting until the server has caught up with what we sent. */
  stall() {
    this.resyncAfter = this.seq;
    this.pending = [];
    this.snapNext = true;
  }

  /** Nothing we sent will be replayed (died, left, reconnecting): drop it and don't wait for a resync. */
  drop() {
    this.pending = [];
    this.resyncAfter = 0;
  }

  /** The server's state for us, fresh (welcome): numbering starts over. */
  start(state: PlayerState) {
    this.me = this.prev = state;
    this.seq = 0;
    this.resyncAfter = 0;
  }

  /** We are somewhere else now: what we predicted from here on is void, and no correction glides us there. */
  teleport(state: PlayerState) {
    this.drop();
    this.me = this.prev = state;
    this.errorX = this.errorY = this.errorZ = 0;
    this.snapNext = true;
  }

  /** Simulate one tick of our input now and keep it for replay; returns its sequence number. */
  step(input: number, yaw: number, drag: number, pull: Pull, legPosts: readonly number[]): number {
    this.seq++;
    this.prev = this.me;
    this.me = step(this.me, input, yaw, drag, legPosts, pull);
    this.pending.push({ seq: this.seq, input, yaw, drag, pull });
    return this.seq;
  }

  /** Take the server's state for us, replaying what it hasn't acknowledged yet. True if it has us in another level
   *  than we predicted (a respawn out of one): nothing pending replays there. */
  reconcile(server: PlayerState, ack: number, legPosts: readonly number[]): boolean {
    if (this.resyncAfter && ack >= this.resyncAfter) { this.resyncAfter = 0; this.snapNext = true; }
    const moved = (server.level ?? 0) !== this.me.level;
    if (moved) {
      this.pending = [];
      this.snapNext = true;
    }
    this.pending = this.pending.filter((p) => p.seq > ack);
    let s: PlayerState = {
      x: server.x, y: server.y, z: server.z, vx: server.vx, vy: server.vy, vz: server.vz, facing: server.facing,
      grounded: server.grounded, airJumps: server.airJumps, jumpHeld: server.jumpHeld, landTicks: server.landTicks,
      sliding: server.sliding, crouching: server.crouching, slideCool: server.slideCool, slideSpent: server.slideSpent,
      riding: server.riding, bikeHeld: server.bikeHeld, heading: server.heading, bike: server.bike,
      nose: server.nose ?? 0, noseSpin: server.noseSpin ?? 0, level: server.level ?? 0, gates: server.gates ?? 0,
      tow: server.tow ?? 0, hitch: server.hitch ?? 0, climb: server.climb ?? false,
      ...(server.quad ? { quad: true } : {}), ...(server.tug ? { tug: true } : {}), ...(server.pillion ? { pillion: server.pillion } : {}),
      ...(server.effects ? { effects: server.effects } : {}),
    };
    for (const p of this.pending) s = step(s, p.input, p.yaw, p.drag, legPosts, p.pull);
    this.errorX += this.me.x - s.x;
    this.errorY += this.me.y - s.y;
    this.errorZ += this.me.z - s.z;
    // Big jumps (respawn, long lag) should snap, not glide.
    if (this.snapNext || Math.hypot(this.errorX, this.errorY, this.errorZ) > 3) this.errorX = this.errorY = this.errorZ = 0;
    this.snapNext = false;
    // Move the previous tick with the correction, so view() between them doesn't jump either.
    const p = this.prev;
    this.prev = { ...p, x: p.x + s.x - this.me.x, y: p.y + s.y - this.me.y, z: p.z + s.z - this.me.z, heading: p.heading + s.heading - this.me.heading,
      tow: s.tow, hitch: p.tow === s.tow ? p.hitch + s.hitch - this.me.hitch : s.hitch };
    this.me = s;
    return moved;
  }

  /** Where to draw us: `alpha` of the way from the previous tick to the latest, plus the decaying correction. */
  view(alpha: number) {
    const a = this.prev, b = this.me;
    return {
      x: a.x + (b.x - a.x) * alpha + this.errorX,
      y: a.y + (b.y - a.y) * alpha + this.errorY,
      z: a.z + (b.z - a.z) * alpha + this.errorZ,
      heading: a.riding === b.riding ? lerpAngle(a.heading, b.heading, alpha) : b.heading, // mounting sets it
      facing: lerpAngle(a.facing, b.facing, alpha),
      nose: a.riding === b.riding ? a.nose + (b.nose - a.nose) * alpha : b.nose,
      hitch: a.tow === b.tow ? lerpAngle(a.hitch, b.hitch, alpha) : b.hitch, // hitching sets it
    };
  }

  /** Decay the visual error for this render frame. */
  decay(dtSeconds: number) {
    const k = Math.exp(-dtSeconds * 15);
    this.errorX *= k;
    this.errorY *= k;
    this.errorZ *= k;
  }
}

/** The server's clock as seen through its snapshots, and the interpolation delay that its jitter asks for. */
export class Clock {
  offset?: number; // serverTime - localTime
  /** Recent worst snapshot delay beyond the best one (ms), and the eased interpolation delay. */
  private jitter = 0;
  private interpMs = INTERP_MS;

  /** A snapshot stamped `time` (server ms) arrived now. */
  sample(time: number) {
    // A snapshot can arrive late but never early: the largest offset is the least-delayed one. Creep
    // down slowly so clock drift and a slower route are still followed.
    const offset = time - performance.now();
    this.offset = this.offset === undefined ? offset : Math.max(offset, this.offset - OFFSET_DECAY_MS);
    this.jitter = Math.max(this.offset - offset, this.jitter * JITTER_DECAY);
  }

  /** A restarted server has a new clock. */
  reset() {
    this.offset = undefined;
    this.jitter = 0;
  }

  /** Server clock in ms (local clock until the first snapshot). */
  now(): number {
    return performance.now() + (this.offset ?? 0);
  }

  /** The server time to draw remote players at this frame: the delay eases towards the target so they slow down or
   *  speed up a little instead of jumping. */
  renderTime(dtSeconds: number): number {
    const target = INTERP_MS + Math.min(this.jitter, MAX_JITTER_MS);
    this.interpMs += (target - this.interpMs) * (1 - Math.exp(-dtSeconds * 2));
    return this.now() - this.interpMs;
  }
}

/** Other players: the recent snapshots of them, and their looks (sent only when they change). */
export class Remotes {
  private snapshots: Snapshot[] = [];
  private appearances = new Map<number, PlayerAppearance>();

  /** Forget everyone (reconnecting, stopped, moved elsewhere). */
  clear() {
    this.snapshots = [];
    this.appearances.clear();
  }

  /** Keep only the latest snapshot (we are in another level than predicted: nothing older to blend with). */
  keepLast() {
    this.snapshots = this.snapshots.slice(-1);
  }

  add(msg: Extract<ServerMsg, { t: 'snap' }>) {
    for (const a of msg.appearance ?? []) this.appearances.set(a.id, a);
    const players = new Map(msg.players.map((p) => [p[0], unpackPlayerPose(p, this.appearances.get(p[0]) ?? { id: p[0], color: 0xffffff })]));
    for (const id of this.appearances.keys()) if (!players.has(id)) this.appearances.delete(id);
    this.snapshots.push({ time: msg.time, players });
    while (this.snapshots.length > 30) this.snapshots.shift();
  }

  /** Everyone but `self` at server time `renderTime`; `firing(id)`: their gun is up after a shot. */
  interpolate(renderTime: number, self: number, firing: (id: number) => boolean): RemotePlayer[] {
    const snaps = this.snapshots;
    if (snaps.length === 0) return [];
    let i = snaps.length - 1;
    while (i > 0 && snaps[i - 1].time > renderTime) i--;
    const b = snaps[i];
    const a = snaps[i - 1] ?? b;
    const t = b.time === a.time ? 1 : Math.min(1, Math.max(0, (renderTime - a.time) / (b.time - a.time)));
    const out: RemotePlayer[] = [];
    for (const pb of b.players.values()) {
      if (pb.id === self) continue;
      const pa = a.players.get(pb.id) ?? pb;
      const pick = t < 0.5 ? pa : pb; // discrete fields come from the nearer snapshot
      out.push({
        id: pb.id, color: pb.color, look: pb.look ?? 0,
        x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t, z: pa.z + (pb.z - pa.z) * t,
        facing: lerpAngle(pa.facing, pb.facing, t), speed: Math.hypot(pick.vx, pick.vz), vx: pick.vx, vz: pick.vz, grounded: pick.grounded, sliding: pick.sliding ?? false, crouching: pick.crouching ?? false,
        riding: pick.riding ?? false, nose: (pa.nose ?? 0) + ((pb.nose ?? 0) - (pa.nose ?? 0)) * t,
        tow: pick.tow ?? 0, hitch: (pa.tow ?? 0) === (pb.tow ?? 0) ? lerpAngle(pa.hitch ?? 0, pb.hitch ?? 0, t) : (pick.hitch ?? 0), jumpHeld: pick.jumpHeld ?? false, climb: pick.climb ?? false, quad: pick.quad ?? false, tug: pick.tug ?? false, pillion: pick.pillion ?? 0, vy: pick.vy, item: pick.item ?? null, gear: pick.gear ?? 0, tiers: pick.tiers ?? 0, bike: pick.bike ?? 0, drinking: pick.hands === 2, filling: pick.hands === 3, grinding: pick.hands === 5 ? 2 : pick.hands === 4 ? 1 : 0,
        aiming: pick.aim === 1 || firing(pb.id),
        pitch: pitchFromQ(pa.pitch ?? 32768) * (1 - t) + pitchFromQ(pb.pitch ?? 32768) * t, down: pb.down ?? null,
      });
    }
    return out;
  }
}

function lerpAngle(a: number, b: number, t: number): number {
  const d = Math.atan2(Math.sin(b - a), Math.cos(b - a));
  return a + d * t;
}
