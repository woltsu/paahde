// Client netcode (docs/netcode.md): the connection, what we ask the server for, and the messages it answers with.
// - Our own player is predicted and reconciled, other players interpolated, on the server's clock: src/net/prediction.ts.
// - Messages are handled by kind (src/net/handlers.ts): the connection's own here (welcome, snapshots, the clock,
//   death, teleports), the rest in src/net/terrain.ts, world.ts, items.ts, bots.ts and players.ts.
// - Terrain: the server owns the edit layer (craters, the wind's healing) and sends absolute values (src/net/terrain.ts).
// - Survival: heat/canteen state comes from the server ('water'); src/survival.ts plays drink/fill and asks.
//   Dying moves us to our bedroll or our pod on the server; the next reconciliation snaps there.
// - Scrap: picked-up pieces are hidden (and lose their hitbox) as soon as we ask; the server sends the
//   piece back to us if it refuses, and our new bag if it agrees.
// - Items: moves between boxes (shared/items.ts) are applied at once with the server's own rules; its
//   'items' answer then replaces the boxes, which undoes a refused move.
//   Repairs at the workbench (fit / unfit, shared/gear.ts) work the same way.
// - Parts (shared/parts.ts): a part taken out of a machine in the disassembly mode goes in the bag at once
//   (predicted, like a move); the server checks it against the machine's roll and answers with the bag, or
//   'partRefused' (the part goes back in the machine) and the bag.
// - Loot (shared/loot.ts): what lies in the world, from the server; F asks to take it.
// - Hands: what we hold (canteen, drinking, filling, a gun raised to aim) is sent when it changes and relayed in snapshots, cosmetic only;
//   with it the selected hotbar slot.
import { grows, vehicleId } from '../../shared/boxes.ts';
import { NO_PULL, type PlayerState } from '../../shared/sim.ts';
import { level } from '../../shared/levels.ts';
import { TUG, type TugPlace } from '../../shared/levels/beginning.ts';
import type { ClientMsg, DeathCause, Hands, Obituary, ServerMsg, SummonWhat } from '../../shared/protocol.ts';
import { PROTOCOL_VERSION } from '../../shared/protocol.ts';
import { MAX_PENDING_INPUTS } from '../../shared/network.ts';
import { bagShape } from '../../shared/gear.ts';
import { boxShape, fitPart, holdsCargo, tryMove, unfitPart } from '../../shared/moves.ts';
import { debrisItem, roomFor, scrapItem, sortItems, type Slots } from '../../shared/items.ts';
import type { Loot } from '../../shared/loot.ts';
import { tools } from '../input/input';
import { scrapChanged, scrapTaken, type ScrapPiece } from '../../shared/scrap.ts';
import { crashChanged, crashTaken } from '../../shared/crash.ts';
import { growChest } from '../../shared/storage.ts';
import { CRASH_KINDS } from '../../shared/crashKinds.ts';
import type { CrashPiece } from '../../shared/crashsites.ts';
import type { SiteLink } from '../teardown/teardown';
import { serverBuild } from '../shell/update';
import { PAGE_URL } from '../desktop';
import { WORLD_ID } from '../../shared/world.ts';
import { myColor, myLook, myName, worldKey } from '../profile';
import { stormDrag, type Storm } from '../../shared/storm.ts';
import { vortexPull, vorticesNear, type Vortex } from '../../shared/vortex.ts';
import type { Gas } from '../../shared/gas.ts';
import type { Jet } from '../../shared/jets.ts';
import type { Harvester } from '../../shared/harvester.ts';
import { shiftToTimeOfDay } from '../../shared/sun.ts';
import { vehicleById } from '../../shared/vehicles.ts';
import type { PowerState } from '../../shared/power.ts';
import type { BedState } from '../../shared/garden.ts';
import { Telemetry } from './telemetry';
import { Clock, Prediction, Remotes, type RemotePlayer } from './prediction.ts';
import type { Handlers } from './handlers.ts';
import { TERRAIN } from './terrain.ts';
import { WORLD } from './world.ts';
import { ITEMS } from './items.ts';
import { BOTS, legPosts } from './bots.ts';
import { PLAYERS } from './players.ts';

export type { RemotePlayer };

/** Machine progress and table messages, handed to src/world/crash.ts and the disassembly mode (src/main.ts). */
export type SiteMsg = Extract<ServerMsg, { t: 'siteState' | 'siteDone' | 'siteTake' | 'sites' | 'siteReset' | 'bench' | 'siteTook' | 'siteRolls' }>;

/** A death by a bolt still flying on screen waits for it at most this long (ms). */
const DEATH_HOLD_MS = 1500;
/** After a shot, a player's gun stays raised this long (ms), even fired from the hip. */
const SHOT_RAISED_MS = 1500;
/** The messages Net handles itself: the connection, the clock, our own player's prediction and death. */
type Own = 'epoch' | 'version' | 'welcome' | 'snap' | 'died' | 'respawn' | 'level';
/** Every other message kind, by what it's about (one handler each: a new kind won't compile until it has one). */
const HANDLERS: Handlers<Exclude<ServerMsg['t'], Own>> = { ...TERRAIN, ...WORLD, ...ITEMS, ...BOTS, ...PLAYERS };

export class Net {
  status = 'connecting';
  /** Stall tracing (src/net/telemetry.ts): fed here and by the frame loop, reports to the server. */
  readonly telemetry = new Telemetry((msg) => this.connected && this.ws?.readyState === WebSocket.OPEN && (this.send(msg), true));
  id = 0;
  color = 0xffffff;
  /** The ids of the vehicles that are ours (shared/vehicles.ts; stood up by us, server/vehicles.ts). */
  myVehicles: ReadonlySet<number> = new Set();
  /** Your spawn point: the bedroll you wake up at after dying (its placed id, where it lies), or null: you wake up where
   *  players arrive, and the locator's home is there. */
  spawn: { id: number; x: number; y: number; z: number } | null = null;
  onSpawn?: () => void;
  /** Where the beginning's warehouse tug stands parked, as the server last said ('tug'; a new object each time). */
  tug: TugPlace = { ...TUG };
  /** Our own player, predicted (src/net/prediction.ts); other players, interpolated; the server's clock. */
  private readonly prediction = new Prediction();
  private readonly remotes = new Remotes();
  private readonly clock = new Clock();
  /** Predicted local state (authoritative for physics on this client). */
  get me(): PlayerState { return this.prediction.me; }
  /** Visual offset after a correction, decays to zero so corrections don't look like teleports. */
  get errorX() { return this.prediction.errorX; }
  get errorY() { return this.prediction.errorY; }
  get errorZ() { return this.prediction.errorZ; }

  private ws?: WebSocket;
  private stopped = false;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private epoch?: number; // wall-clock ms at server time 0
  private retryMs = 500;
  private browserId: string;
  private joinedOnce = false;
  /** What's in our hands, and what the server last heard (-1: tell it again, after a (re)join). */
  private hands: Hands = 0;
  private sentHands = -1;
  private handsAt = 0;
  private sentSlot = -1;
  private aim = false;
  private sentAim = false;
  /** When each player (us too) last fired (performance.now() ms): the gun stays up a moment after a shot ('zap'). */
  readonly shotAt = new Map<number, number>();

  /** Loot in the world by id (shared/loot.ts), from the server. */
  loot = new Map<number, Loot>();
  onLoot?: () => void;

  /** The packs left by the dead changed (shared/corpse.ts CORPSES). */
  onCorpses?: () => void;

  /** Item boxes we can see (shared/storage.ts BoxId → slots): bag, equip, bench, bike and chests, from the server. */
  boxes: Record<string, Slots> = {};
  /** A box changed (server update or our own predicted move); `got` names a scrap pickup's item kind. */
  onItems?: (box: string, got?: string) => void;
  /** Ids for stacks split off by a predicted move, until the server's answer brings the real ones. */
  private tempId = 0;

  /** Shared large-site sessions: the events for the disassembly mode (src/main.ts hands them to it). */
  onSite?: (msg: SiteMsg) => void;
  /** Scrap was paid for taking a machine apart (`dropped` of it left on the ground: the bag was full). */
  onScrapGot?: (n: number, dropped: number) => void;

  /** Heat meter, canteen sips, whether heat is building up, felt °C and shade (server 'water', shared/water.ts). */
  water = { heat: 0, sips: 0, maxSips: 0, rising: false, temp: 20, shade: true, at: 0 };
  onWater?: (w: { heat: number; sips: number; rising: boolean; temp: number; shade: boolean }) => void;
  /** We died (heatstroke, a drone's beam or a guardian): we lie where we fell until the server respawns us. */
  onDied?: (cause: DeathCause) => void;
  /** The world's shared lives left (shared/world.ts) and the boss kinds beaten (shared/bosses.ts bossBit), on join,
   *  after every death and after a boss kind's first kill. */
  onLives?: (n: number, beaten: number) => void;
  /** The world turned us away for good: its lives are spent ('over'), it doesn't exist ('missing'), it wants a
   *  password we have no key for ('locked'), it's full ('full') or it won't have our name ('name'). */
  onEnded?: (why: 'over' | 'missing' | 'locked' | 'full' | 'name') => void;
  /** The server needs a different wire schema; stop gameplay and offer a deliberate update/reload. */
  onIncompatible?: () => void;
  /** Dead and lying as a ragdoll: the push (m/s) that threw the body (shared/ragdoll.ts); null when alive. */
  down: [number, number, number] | null = null;
  /** True if guardian bolt `id` is still flying on screen (src/world/bolts.ts): a death by it waits for boltArrived. */
  holdDeath?: (id: number) => boolean;
  /** A death held for its bolt to arrive, and the timer that lets it happen anyway. */
  private dying: Extract<ServerMsg, { t: 'died' }> | null = null;
  private dyingTimer?: ReturnType<typeof setTimeout>;
  /** Plant bed stages and growth by placed id (shared/garden.ts), from the server. Beds without one are empty. */
  garden = new Map<number, BedState>();
  /** Electricity (shared/power.ts), from the server every couple of seconds. */
  power: PowerState = { gen: {}, store: {} };
  onPower?: () => void;
  /** The radio towers alive now (server/towers.ts). */
  towersAlive = new Set<number>();
  onTowers?: () => void;
  /** Placed things changed (shared/placed.ts keeps the list), or a bed's stage did. */
  onPlaced?: () => void;
  /** The vehicles changed (shared/vehicles.ts). */
  onVehicles?: () => void;
  /** A short message from the server for the HUD (a refused place, pickup or craft). */
  onNotice?: (text: string) => void;
  /** Sandstorms announced and not over yet (shared/storm.ts), times on the server clock. */
  storms: Storm[] = [];
  /** Poison gas clouds out (shared/gas.ts), times on the server clock. */
  gas: Gas[] = [];
  /** Sand vortices summoned from the debug menu (shared/vortex.ts), sent with the storms; the world's own roam everywhere
   *  (vorticesNear), on the wall clock whose zero (server ms) comes with them. */
  vortices: Vortex[] = [];
  vortexZero = NaN;
  private nearMe: Vortex[] = [];
  /** Fixed-wing drone flights in the air (shared/jets.ts), times on the server clock. */
  jets: Jet[] = [];
  /** Harvesters out (shared/harvester.ts), times on the server clock. */
  harvesters: Harvester[] = [];
  /** Recent 'bots' messages (guardians and drones, shared/guardians.ts), oldest first; src/bots/frames.ts
   *  interpolates them. */
  bots: Extract<ServerMsg, { t: 'bots' }>[] = [];
  /** Recent 'bosses' messages (shared/bosses.ts), oldest first, and the one-offs not yet handled (src/bots/bosses.ts). */
  bosses: Extract<ServerMsg, { t: 'bosses' }>[] = [];
  bossFx: Extract<ServerMsg, { t: 'bossFx' }>[] = [];
  /** Where every live boss is, wherever we are (the receivers' needles, src/held/receiver.ts). */
  called: Extract<ServerMsg, { t: 'called' }>['b'] = [];
  /** The guardians' planted feet in the latest 'bots' (src/net/bots.ts legPosts), worked out once per message. */
  private postsOf?: Extract<ServerMsg, { t: 'bots' }>;
  private posts: number[] = [];
  /** A guardian's laser bolt was fired or burst (src/world/bolts.ts). */
  onBolt?: (msg: Extract<ServerMsg, { t: 'shot' | 'boom' | 'missile' | 'blast' }>) => void;
  /** A chat line from player `id` (us too), src/ui/chat.ts. */
  onChat?: (msg: Extract<ServerMsg, { t: 'chat' }>) => void;
  /** Other players' names by public id ('' unnamed), for the tags over their heads. */
  names = new Map<number, string>();
  /** Loaded: the server shows us to others and lets us die. Resent after every reconnect's welcome. */
  isReady = false;
  onObituary?: (msg: Obituary) => void;
  /** Someone came into the world (us too), src/ui/chat.ts. */
  onJoined?: (msg: Extract<ServerMsg, { t: 'joined' }>) => void;
  /** The world's latest deaths, oldest first, as we join (src/ui/chat.ts). */
  onObituaries?: (list: Obituary[]) => void;
  /** Someone's shield plate took a killing blow (src/held/shieldFx.ts). */
  onShieldBreak?: (msg: Extract<ServerMsg, { t: 'shieldBreak' }>) => void;
  /** Another player's laser rifle shot (src/held/rifle.ts draws it). */
  onZap?: (msg: Extract<ServerMsg, { t: 'zap' }>) => void;
  /** Thrown scrap flying, bouncing off a drone or landed (src/held/throw.ts). */
  onToss?: (msg: Extract<ServerMsg, { t: 'toss' | 'tossEnd' }>) => void;
  onSwing?: (msg: Extract<ServerMsg, { t: 'swing' }>) => void;
  /** A bed we tended was planted or harvested. */
  onTended?: (what: 'planted' | 'harvested') => void;

  constructor(browserId: string) {
    this.browserId = browserId;
    this.connect();
    // Leaving the page (tab closed, reload, navigated away) says goodbye at once, so the server takes our character
    // out of the world now instead of leaving it standing to be killed. Back from the back/forward cache, the close
    // handler's reconnect brings us in again.
    addEventListener('pagehide', () => this.ws?.close(1000, 'page hidden'));
  }

  get connected() {
    return this.id !== 0;
  }

  /** Permanent shutdown (for example a lost graphics device): leave the server and cancel reconnects. */
  stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.dyingTimer);
    this.id = 0;
    this.isReady = false;
    this.prediction.pending = [];
    this.remotes.clear();
    this.status = 'stopped';
    this.ws?.close(1000, 'client stopped');
  }

  /** Called once per fixed tick with the sampled input and quantized camera yaw and pitch. */
  tick(input: number, yaw: number, pitch: number) {
    const pr = this.prediction;
    if (!this.connected || !this.isReady || this.down || pr.resyncAfter) return;
    if (pr.pending.length >= MAX_PENDING_INPUTS || (this.ws?.bufferedAmount ?? 0) > 64 * 1024) return pr.stall();
    // No weather reaches into a level without it (shared/levels.ts; step() ignores it there too).
    const weather = level(this.me.level).weather;
    const drag = weather ? stormDrag(this.storms, this.me.x, this.me.y, this.me.z, this.serverTime()) : 0;
    const near = weather ? vorticesNear(this.me.x, this.me.z, 500, this.vortexZero, this.vortices, this.nearMe) : [];
    const pull = weather ? vortexPull(near, this.me.x, this.me.y, this.me.z, this.serverTime(), { x: 0, z: 0 }) : NO_PULL;
    const seq = pr.step(input, yaw, drag, pull, this.legPosts());
    this.send({ t: 'input', seq, input, yaw, pitch });
    this.telemetry.sent(seq);
  }

  /** Pick up a scrap piece: hidden now, confirmed (items) or put back by the server. False if the bag is full. */
  pickup(pc: ScrapPiece): boolean {
    if (!this.connected || scrapTaken.has(pc.key)) return true;
    if (!roomFor(this.boxes.bag ?? [], scrapItem(pc.kind), bagShape(this.boxes.equip))) return false;
    this.send({ t: 'pickup', ix: pc.ix, iz: pc.iz, i: pc.i });
    scrapTaken.add(pc.key);
    scrapChanged();
    return true;
  }

  /**
   * Move a stack between boxes (shared/gear.ts tryMove), turned if `r` (default: as it lies): applied now, the
   * server answers with both boxes. False if refused.
   */
  moveItem(from: string, fi: number, to: string, ti: number, n?: number, r?: boolean): boolean {
    if (!this.connected) return false;
    if (!tryMove(this.boxes, from, fi, to, ti, n, () => --this.tempId, r)) return false;
    this.growChests(from, to);
    this.send({ t: 'move', from, fi, to, ti, ...(n !== undefined ? { n } : {}), ...(r !== undefined ? { r } : {}) });
    this.onItems?.(from);
    if (to !== from) this.onItems?.(to);
    return true;
  }

  /** Fit a part into slot `slot` of the item on the workbench, or in a building's box `at` (shared/gear.ts fitPart).
   *  False if refused. */
  fit(from: string, fi: number, slot: number, at = 'bench'): boolean {
    if (!this.connected || !fitPart(this.boxes, from, fi, slot, () => --this.tempId, at)) return false;
    this.growChests(from);
    this.send({ t: 'fit', from, fi, slot, ...(at !== 'bench' ? { at } : {}) });
    for (const box of new Set([from, 'bag', at])) this.onItems?.(box);
    return true;
  }

  /** Take a part out of the workbench item (or a building's or vehicle's, in box `at`) into box `to` slot ti (-1:
   *  anywhere). False if refused (also out of a working vehicle: its parts are only swapped). */
  unfit(slot: number, to: string, ti: number, at = 'bench'): boolean {
    if (!this.connected || vehicleById(vehicleId(at))?.up) return false;
    if (!unfitPart(this.boxes, slot, to, ti, () => --this.tempId, at)) return false;
    this.growChests(to);
    this.send({ t: 'unfit', slot, to, ti, ...(at !== 'bench' ? { at } : {}) });
    for (const box of new Set([to, at])) this.onItems?.(box);
    return true;
  }

  /** Chests are endless (shared/storage.ts growChest): resize the ones a predicted change touched, like the server does. */
  private growChests(...boxes: string[]) {
    for (const b of boxes) if (grows(b) && this.boxes[b]) growChest(this.boxes[b]);
  }

  /** Tidy a box's grid (the bag's hotbar stays put). False if it wouldn't all fit packed again (nothing changes). */
  sortBox(box: string): boolean {
    const slots = this.boxes[box];
    if (!this.connected || !slots || box === 'equip' || box === 'bench') return false;
    if (!sortItems(slots, boxShape(box, this.boxes))) return false;
    this.growChests(box);
    this.send({ t: 'sort', box });
    this.onItems?.(box);
    return true;
  }

  /** Drop one of the item at `box`[slot] on the sand (applied now; the server answers with the box and the loot). */
  dropItem(box: string, slot: number): boolean {
    const slots = this.boxes[box];
    const it = slots?.[slot];
    if (!this.connected || !it || holdsCargo(this.boxes, box, slot)) return false;
    slots[slot] = it.n > 1 ? { ...it, n: it.n - 1 } : null;
    this.growChests(box);
    this.send({ t: 'drop', box, slot });
    this.onItems?.(box);
    return true;
  }

  /** Pick up loot (shared/loot.ts): hidden now, confirmed (the bag) or put back by the server. False if the bag is full. */
  lootTake(id: number): boolean {
    const l = this.loot.get(id);
    if (!this.connected || !l) return true;
    if (!roomFor(this.boxes.bag ?? [], l.kind, bagShape(this.boxes.equip))) return false;
    this.send({ t: 'lootTake', id });
    this.loot.delete(id);
    this.onLoot?.();
    return true;
  }

  /** Dev test lab: put one machine (or all) back together (shared/lab.ts). */
  labReset(id?: string) {
    if (this.connected) this.send({ t: 'labReset', id });
  }

  /** Debug menu: repaired gear of every kind. */
  debugGear(tier = 0) {
    if (this.connected) this.send({ t: 'debugGear', tier });
  }

  /** Debug menu: `n` of any item into the bag; gear repaired with parts of `tier`, or broken (-1). */
  debugGive(kind: string, n = 1, tier = 0) {
    if (this.connected) this.send({ t: 'debugGive', kind, n, tier });
  }

  /** Debug menu: no heat build-up for this player. */
  debugHeat(off: boolean) {
    if (this.connected) this.send({ t: 'debugHeat', off });
  }

  /** Debug menu: no random sandstorms in this world. */
  debugWeather(off: boolean) {
    if (this.connected) this.send({ t: 'debugWeather', off });
  }

  /** Debug menu: a killing blow, to try the shield plate on. */
  debugHit() {
    if (this.connected) this.send({ t: 'debugHit' });
  }

  /** Debug menu: a motorcycle (a `quad`) in front of us, broken or `working`. */
  debugBike(working: boolean, quad = false) {
    if (this.connected) this.send({ t: 'debugBike', working, ...(quad ? { quad } : {}) });
  }

  /** Carry off the small machine at a crash site: hidden now, confirmed (it lands in the bag) or put back by the server. */
  crashTake(id: string) {
    if (!this.connected || crashTaken.has(id)) return;
    this.send({ t: 'crashTake', id });
    crashTaken.add(id);
    crashChanged();
  }

  /** Pick up a crash debris piece (shared/crashsites.ts), the same way as a wreck. False if the bag is full. */
  debrisTake(pc: CrashPiece): boolean {
    if (!this.connected || !pc.id || crashTaken.has(pc.id)) return true;
    if (!roomFor(this.boxes.bag ?? [], debrisItem(CRASH_KINDS[pc.kind].node), bagShape(this.boxes.equip))) return false;
    this.crashTake(pc.id);
    return true;
  }

  /** Put a carried machine (its item kind) on dismantling table `at` (its session id); the server uses one up and
   *  answers with the bag. */
  crashUse(at: string, kind: string) {
    if (this.connected) this.send({ t: 'crashUse', kind, at });
  }

  /** Scrap the machine on dismantling table `at` (the server answers with 'bench' and the bag). */
  benchScrap(at: string) {
    if (this.connected) this.send({ t: 'benchScrap', at });
  }

  /** The shared session of a large crash site, or of the disassembly table ('bench') (see SiteLink in src/teardown/teardown.ts). */
  siteLink(id: string): SiteLink {
    return {
      join: () => this.send({ t: 'siteJoin', id }),
      leave: () => this.send({ t: 'siteLeave', id }),
      done: (i) => this.send({ t: 'siteDone', id, i }),
      take: (i) => this.send({ t: 'siteTake', id, i }),
      scrap: () => this.send({ t: 'siteScrap', id }),
    };
  }

  /** Say something in chat; it comes back as 'chat' to everyone. */
  chat(text: string) {
    if (this.connected) this.send({ t: 'chat', text });
  }

  /** The game is loaded: become visible and mortal (src/shell/joinGate.ts). */
  ready() {
    this.isReady = true;
    if (this.connected) this.send({ t: 'ready' });
  }

  /** One sip finished (src/survival.ts); the server answers with 'water'. */
  drink() {
    this.send({ t: 'drink' });
  }

  /** Player `id` (ours: this.id) fired in the last moment: their gun stays raised that long (SHOT_RAISED_MS). */
  justFired(id: number) {
    return performance.now() - (this.shotAt.get(id) ?? -Infinity) < SHOT_RAISED_MS;
  }

  /** The receiver in hand sends its signal: its boss is called (shared/bosses.ts). */
  call() {
    this.send({ t: 'call' });
  }

  /** Holding the jammer on a jet or drone (shared/jammer.ts), from the eye along the aim. */
  jam(kind: 'jet' | 'drone', id: number, x: number, y: number, z: number, dx: number, dy: number, dz: number) {
    this.send({ t: 'jam', kind, id, x, y, z, dx, dy, dz });
  }

  /** A laser rifle shot from (x, y, z) to (ex, ey, ez); `hit`: weak point i of walker g, as we saw it (shared/rifle.ts). */
  fire(x: number, y: number, z: number, ex: number, ey: number, ez: number, hit?: { g: number; i: number } | { d: number } | { j: number } | { h: number; hi: number } | { b: number; bi: number } | { n: number } | { r: number; ri: number } | { w: number; wi: number }) {
    const r = (n: number) => Math.round(n * 100) / 100;
    this.shotAt.set(this.id, performance.now());
    this.send({ t: 'fire', x: r(x), y: r(y), z: r(z), ex: r(ex), ey: r(ey), ez: r(ez), ...hit });
  }

  /** Throw the scrap in hotbar slot `slot` from (x, y, z) along unit (dx, dy, dz); `n` our count of throws. */
  throwScrap(slot: number, n: number, x: number, y: number, z: number, dx: number, dy: number, dz: number) {
    const r = (v: number) => Math.round(v * 1000) / 1000;
    this.send({ t: 'throw', slot, n, x: r(x), y: r(y), z: r(z), dx: r(dx), dy: r(dy), dz: r(dz) });
  }

  /** A blow of the scrap mace in hand landing at (x, y, z) (shared/mace.ts), on walker `g`'s weak point `i` (-1: its body),
   *  or on nest spiderling `n` (shared/nest.ts). */
  swing(x: number, y: number, z: number, on?: { g: number; i: number } | { n: number }) {
    const r = (n: number) => Math.round(n * 100) / 100;
    this.send({ t: 'swing', x: r(x), y: r(y), z: r(z), ...on });
  }

  /** Guardian `g`'s foot came down on us (src/bots/guardians.ts). */
  stomped(g: number) {
    this.send({ t: 'stomped', g });
  }

  /** Canteen refill finished at a pump or a well; the server answers with 'water'. */
  fill() {
    this.send({ t: 'fill' });
  }

  /**
   * What we're holding, for other players' view of us; sent when it changes. Call every frame. The server
   * shows others the item in the selected slot; `hands` adds drinking from the canteen or filling it.
   */
  setHands(held: string, drinking: boolean, filling: boolean, aim: boolean, grinding: 0 | 1 | 2 = 0) {
    this.hands = held === 'canteen' ? (drinking ? 2 : filling ? 3 : 1) : held === 'grinder' && grinding ? (grinding === 2 ? 5 : 4) : 0;
    this.aim = aim;
    // (the disc touching and not touching can flicker along an edge: a change of that alone waits a moment)
    const now = performance.now();
    if (this.hands >= 4 && this.sentHands >= 4 && this.hands !== this.sentHands && now - this.handsAt < 100) return;
    if (this.connected && (this.hands !== this.sentHands || tools.slot !== this.sentSlot || aim !== this.sentAim)) {
      this.handsAt = now;
      this.send({ t: 'hands', hands: this.hands, slot: tools.slot, ...(aim ? { aim } : {}) });
      this.sentHands = this.hands;
      this.sentSlot = tools.slot;
      this.sentAim = aim;
    }
  }

  /** Stand up broken vehicle `id` (shared/vehicles.ts), its part slots all filled; the server answers 'vehicles'. */
  repairVehicle(id: number) {
    if (this.connected) this.send({ t: 'repairVehicle', id });
  }

  /** Get on working vehicle `id`: the server puts us on it (shared/sim.ts riding). */
  mount(id: number) {
    if (this.connected) this.send({ t: 'mount', id });
  }

  /** Let our cart `id` go from the bike it's linked to (shared/cart.ts); the server answers 'vehicles' or a 'notice'. */
  unhitch(id: number) {
    if (this.connected) this.send({ t: 'unhitch', id });
  }

  /** Unfold (`open`) or pack our parked cart `id` (shared/cart.ts); the server answers 'vehicles' or a 'notice'. */
  unfoldCart(id: number, open: boolean) {
    if (this.connected) this.send({ t: 'unfoldCart', id, open });
  }

  /** Raise our parked cart `id` a level with the wrench (shared/crafting.ts CART_UPGRADES); answered 'vehicles' and the
   *  bag, or a 'notice'. */
  upgradeCart(id: number) {
    if (this.connected) this.send({ t: 'upgradeCart', id });
  }

  /** Plant or harvest a plant bed (its placed id); the server answers with 'garden' (and 'tended' to us). */
  tend(bed: number) {
    if (this.connected) this.send({ t: 'tend', bed });
  }

  /** Put down the placeable in bag slot `slot` (shared/placed.ts); the server answers 'placed' or a notice. */
  place(slot: number, x: number, z: number, rot: number) {
    if (this.connected) this.send({ t: 'place', slot, x, z, rot });
  }

  /** Make bedroll `id` our spawn point, or stop it being that (the server answers 'spawn'). */
  spawnToggle(id: number) {
    if (this.connected) this.send({ t: 'spawnToggle', id });
  }

  /** Pick a placed thing back up into the bag (a building: take it down with the wrench). */
  unplace(id: number) {
    if (this.connected) this.send({ t: 'unplace', id });
  }

  /** Put up building `kind` with the wrench (shared/crafting.ts BUILDS); the server answers 'placed' or a notice. */
  build(kind: string, x: number, z: number, rot: number) {
    if (this.connected) this.send({ t: 'build', kind, x, z, rot });
  }

  /** Set beacon `id`'s light to colour `color` (shared/placed.ts BEACON_COLORS); the server answers 'placed' or a notice. */
  beaconColor(id: number, color: number) {
    if (this.connected) this.send({ t: 'beaconColor', id, color });
  }

  /** String a power line from `a` to `b` with the wiring in bag slot `slot`, or take down the one between them. */
  wire(slot: number, a: number, b: number) {
    if (this.connected) this.send({ t: 'wire', slot, a, b });
  }

  /** Craft at the workbench (shared/crafting.ts); the bag comes back with what was made, or a notice. */
  craft(recipe: string) {
    if (this.connected) this.send({ t: 'craft', recipe });
  }

  /** Server clock in ms (local clock until the first snapshot), for effects all players should share. */
  serverTime(): number {
    return this.clock.now();
  }

  /** Shared wall clock (Unix ms) on the server's time, for the day/night cycle. Local clock until welcome. */
  worldTime(): number {
    return this.epoch === undefined || this.clock.offset === undefined ? Date.now() : this.serverTime() + this.epoch;
  }

  /** Debug menu: move the shared clock so the time of day becomes `tod` for everyone (the server may refuse). */
  shareTimeOfDay(tod: number) {
    if (this.epoch === undefined) return;
    this.epoch += shiftToTimeOfDay(this.worldTime(), tod);
    this.send({ t: 'setEpoch', epoch: this.epoch });
  }

  /** Debug menu: the nearest guardian, or a drone, brought to us (shared/guardians.ts). */
  summonBot(what: SummonWhat) {
    this.send({ t: 'summon', what });
  }

  /** Debug menu: a sandstorm where we stand, for everyone; `front`: a mega-storm front over everyone at once; 'gas':
   *  poison gas creeping in over everyone. */
  summonStorm(front: boolean | 'gas' | 'vortex' | 'vortexVisit' | 'solarVisit' | 'towerVisit' | 'campusVisit' | 'towerFix' = false) {
    if (front === 'vortexVisit') return this.send({ t: 'debugVortexVisit' });
    if (front === 'solarVisit') return this.send({ t: 'debugSolarVisit' });
    if (front === 'towerVisit') return this.send({ t: 'debugTowerVisit' });
    if (front === 'campusVisit') return this.send({ t: 'debugCampusVisit' });
    if (front === 'towerFix') return this.send({ t: 'debugTowerFix' });
    this.send({ t: 'storm', ...(front === 'gas' ? { gas: true } : front === 'vortex' ? { vortex: true } : front ? { front } : {}) });
  }

  /** Debug menu: put the shared clock back to real time. */
  resetSharedTime() {
    this.send({ t: 'setEpoch', epoch: null });
  }

  /**
   * Where to draw us: `alpha` (the leftover fraction of a tick, 0..1) of the way from the previous predicted
   * tick to the latest, plus the decaying correction. At 60 Hz ticks and a 120 Hz screen (or a frame that
   * runs two ticks) drawing the latest tick alone moves in uneven steps, which shows on the bike's 26 m/s.
   */
  view(alpha: number) {
    return this.prediction.view(alpha);
  }

  /** Decay the visual error and interpolate remote players for this render frame. */
  frame(dtSeconds: number): RemotePlayer[] {
    this.prediction.decay(dtSeconds);
    return this.remotes.interpolate(this.clock.renderTime(dtSeconds), this.id, (id) => this.justFired(id));
  }

  /** The guardians' planted feet as posts we can't walk through (shared/sim.ts collideLegs), from the latest 'bots'. */
  private legPosts(): number[] {
    const latest = this.bots.at(-1);
    if (latest !== this.postsOf) {
      this.postsOf = latest;
      this.posts = legPosts(latest);
    }
    return this.posts;
  }

  private connect() {
    if (this.stopped) return;
    const url = new URL('ws', PAGE_URL.replace(/^http/, 'ws'));
    // k: the key to a locked game (src/shell/lobby.ts got it with the password; server/index.ts checks it).
    const key = worldKey(WORLD_ID);
    url.search = `?w=${WORLD_ID}${key ? `&k=${encodeURIComponent(key)}` : ''}`;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      if (this.stopped) return ws.close(1000, 'client stopped');
      this.status = 'joining';
      // ?spawn=pod / crash / field / shelter / canyon: start beside your pod's hatch, the nearest crash site, scrap field,
      // shelter or canyon floor (only on the first join; a reconnect keeps where you are).
      const spawn = this.joinedOnce ? null : new URLSearchParams(location.search).get('spawn');
      const me = { t: 'hello', protocol: PROTOCOL_VERSION, browserId: this.browserId, name: myName(), color: myColor(), look: myLook() } as const;
      this.send(spawn === 'pod' || spawn === 'crash' || spawn === 'field' || spawn === 'shelter' || spawn === 'canyon' || spawn === 'datacenter' || spawn === 'beginning' ? { ...me, spawn } : me);
    };
    ws.onmessage = (e) => this.onMessage(JSON.parse(e.data) as ServerMsg);
    ws.onclose = (e) => {
      this.telemetry.closed(e.code);
      this.id = 0;
      this.prediction.drop();
      this.remotes.clear();
      this.clock.reset(); // a restarted server has a new clock
      this.dying = null; // the server's welcome says whether we're alive
      clearTimeout(this.dyingTimer);
      if (this.stopped) return;
      if (e.code === 4406) { this.stop(); this.onIncompatible?.(); return; }
      // A world-state snapshot was loaded (server/snapshot.ts): the world is another now, so the page starts over in it.
      if (e.code === 4012) { this.stop(); setTimeout(() => location.reload(), 600); return; }
      this.status = 'reconnecting';
      // Game over, no such world, locked, full or a name it won't take (server/world.ts, server/index.ts): retrying won't help.
      const ended = ({ 4410: 'over', 4404: 'missing', 4403: 'locked', 4429: 'full', 4422: 'name' } as const)[e.code as 4410];
      if (ended) return this.onEnded?.(ended);
      // Reconnect with backoff; deploys restart the server, so this is expected to happen.
      // Jitter spreads everyone's reconnects out after a restart.
      this.retryTimer = setTimeout(() => this.connect(), this.retryMs * (0.5 + Math.random()));
      this.retryMs = Math.min(this.retryMs * 2, 5000);
    };
  }

  private onMessage(msg: ServerMsg) {
    if (this.stopped) return;
    switch (msg.t) {
      case 'epoch':
        this.epoch = msg.epoch;
        return;
      case 'version':
        if (msg.protocol !== PROTOCOL_VERSION) { this.stop(); this.onIncompatible?.(); return; }
        return serverBuild(msg.build);
      case 'welcome': return this.welcome(msg);
      case 'snap': return this.snap(msg);
      case 'died':
        // Killed by a bolt still flying on our screen (late after a stall): fall when it gets here, not before.
        if (msg.bolt !== undefined && this.holdDeath?.(msg.bolt)) {
          this.dying = msg;
          this.dyingTimer = setTimeout(() => this.boltArrived(msg.bolt!), DEATH_HOLD_MS);
          return;
        }
        return this.fall(msg);
      case 'respawn':
        if (this.dying) this.fall(this.dying);
        this.down = null;
        this.prediction.snapNext = true; // the next snapshot has us back at the bedroll or our pod: jump there, don't glide
        if (msg.facing !== undefined) this.onFace?.(msg.facing); // (woken by our cart, facing it)
        return;
      case 'level': return this.teleport(msg.state);
      default: return (HANDLERS[msg.t] as (net: Net, msg: ServerMsg) => void)(this, msg);
    }
  }

  private welcome(msg: Extract<ServerMsg, { t: 'welcome' }>) {
    this.id = msg.id;
    this.joinedOnce = true;
    this.down = null;
    this.color = msg.color;
    this.epoch = msg.epoch;
    this.prediction.start(msg.state);
    this.telemetry.opened();
    this.sentHands = -1;
    this.sentSlot = -1;
    this.retryMs = 500;
    this.status = 'online';
    if (this.isReady) this.send({ t: 'ready' });
  }

  private snap(msg: Extract<ServerMsg, { t: 'snap' }>) {
    this.clock.sample(msg.time);
    this.remotes.add(msg);
    this.telemetry.snap(msg.time, msg.ack);
    // In another level than we predicted (a respawn out of one): the others we drew are in the old place.
    if (this.prediction.reconcile(msg.state, msg.ack, this.legPosts())) this.remotes.keepLast();
  }

  /** We are somewhere else now (another level, shared/levels.ts): what we predicted from here on is void, and the others
   *  we were drawing are in the old place. main.ts sees net.me.level change and switches the stage. */
  private teleport(state: PlayerState) {
    this.prediction.teleport(state);
    this.remotes.clear();
    this.onTeleport?.(state);
  }
  /** Put somewhere else by the server (a door): main.ts turns the camera the way we now face. */
  onTeleport?: (state: PlayerState) => void;
  /** Turned by the server to face `facing` (woken by our cart): main.ts turns the camera. */
  onFace?: (facing: number) => void;

  /** F at a level's way in or out (the server checks we are at one, and moves us: 'level'). */
  enter() {
    this.send({ t: 'enter' });
  }

  /** The beginning (server/tutorial.ts): F at the pod's hatch, F at the warehouse tug, or the Esc menu's skip. */
  tutorial(what: 'hatch' | 'tug' | 'skip') {
    if (this.connected) this.send({ t: 'tutorial', what });
  }

  /** Debug menu: into level `key` (shared/levels.ts), or back out to the desert. */
  debugLevel(key: string) {
    this.send({ t: 'debugLevel', key });
  }

  /** Debug menu → Scenarios (world-state snapshots, server/snapshot.ts; the dev server's test world only): ask for the
   *  list, save the world as snapshot `id`, or load one (the page reloads into it). */
  snapshotList() {
    if (this.connected) this.send({ t: 'snapshotList' });
  }
  snapshotSave(id: string, label: string, note: string) {
    if (this.connected) this.send({ t: 'snapshotSave', id, label, note });
  }
  snapshotLoad(id: string) {
    if (this.connected) this.send({ t: 'snapshotLoad', id });
  }
  /** The snapshots there are (`saved`: the one just saved). */
  onSnapshotList?: (list: { id: string; label: string; note: string; savedAt: string }[], saved?: string) => void;
  /** Back in a loaded snapshot as its protagonist: main.ts puts hotbar slot `slot` in hand. */
  onSnapshot?: (slot: number) => void;

  /** The bolt `id` reached us on screen (src/world/bolts.ts): a death it caused, held till now, happens. */
  boltArrived(id: number) {
    if (this.dying?.bolt === id) this.fall(this.dying);
  }

  private fall(msg: Extract<ServerMsg, { t: 'died' }>) {
    this.dying = null;
    clearTimeout(this.dyingTimer);
    this.down = msg.push ?? [0, 0, 0];
    this.prediction.drop(); // the server drops whatever we sent after dying, so don't replay it
    this.onDied?.(msg.cause);
  }

  private send(msg: ClientMsg) {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    if (this.ws.bufferedAmount > 128 * 1024) { this.ws.close(4008, 'resync'); this.id = 0; this.prediction.pending = []; return; }
    this.ws.send(JSON.stringify(msg));
  }
}

export { getBrowserId } from '../profile';
