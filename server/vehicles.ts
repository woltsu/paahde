// Server side of vehicles (shared/vehicles.ts): the `vehicles` table, the broken vehicles lying in the world (a quad
// by the first crashed pod, HOME_BIKE, one per world and shared by everyone there: it seats two; motorcycles at the
// crash sites, FINDS.motorcycle, a new one a while after one is stood up; older worlds also kept the motorcycle each
// player found by their pod, before the quad), standing one up once its part slots are filled (its item is in box veh<id>: parts are fitted there
// like a building's, server/items.ts fit / unfit), and getting on and off: mount() puts the player on it at once
// (shared/sim.ts riding), and whoever rides it carries it with them until they get off (or die, or leave), when it
// is parked where they are. Keeps shared/vehicles.ts's list in step and broadcasts it when it changes.
// Owners (docs/cart.md "Spawn"): each player owns one vehicle, the bike or quad they drove last (`drivers`; many may own
// the same one), and with it the cart last linked to it (`towedBy`). After dying they wake beside it, brought with its
// cart to the safe area round their pod first (rescue(), shared/safeAreas.ts) unless another owner is alive: then it
// stays with them (co-op: the dead come back to the living). Each player is told which are theirs
// (`mine` in the 'vehicles' message, never who owns the others: an owner is a browser ID).
// A quad being ridden takes a passenger: board() puts someone on foot on its back (shared/sim.ts PlayerState.pillion;
// server/world.ts carries them with it), unboard() takes them off (getting off, or the rider getting off, dying or
// leaving).
//
// The cart (shared/cart.ts, docs/cart.md): one per world, anyone's to use, standing by the first crashed pod from the world's
// first start (settleCart(); a world from when every player had one keeps one of theirs, the others' boxes merged into
// it: oneCart()). Backing any bike or quad you ride slowly up to its parked coupler hitches it (tryHitch(), each tick:
// the state is set as mount() sets it, the client reconciles). It stays linked to that vehicle (`hitched`): getting off
// parks both, the cart behind (release()); whoever gets on it next tows it again (mount()); F on its tongue on foot lets
// it go (unhitch()). Its box cargo<id> rides along. Anyone unfolds it, on foot looking at it, with the cart key
// (unfold(): not linked, on sand level enough, shared/cart.ts unfoldError) and packs it with the same; backing up to it
// unfolded packs and hitches it in one go (tryHitch). Packing (and so that hitch) is refused while `packBlocked` says so
// (a machine on its table). Anyone raises its level with the wrench from the build menu (upgrade(): shared/crafting.ts
// CART_UPGRADES, ItemData.level on its item in veh<id>). Unfolded and built, it's where everyone wakes (camp()).
import { cargoBox, vehicleBox, vehicleId } from '../shared/boxes.ts';
import { bikeLevel, GEAR, isVehicle, partsOf, repaired, RIDDEN, scrapParts } from '../shared/gear.ts';
import { addUpTo, CHEST_COLS, CHEST_ROWS, findSpot as gridSpot, gridShape, makeItem, partKind, setData, type Item, type ItemData } from '../shared/items.ts';
import { CART_UPGRADES, WRENCH } from '../shared/crafting.ts';
import { coreCrashSites } from '../shared/crashsites.ts';
import { brokenParts, cartSpot, findSpot, foundData, homeBikeSpot, nearPiles, safeParking } from '../shared/lootRoll.ts';
import { inSafeArea } from '../shared/safeAreas.ts';
import { atTongue, backingUpTo, CART, CART_MAX_LEVEL, cartLevel, cartToWorld, HITCH_BACK, hitchHeading, isCamp, isCart, TOW_LENGTH, towedPose, UNFOLD_S, unfoldError } from '../shared/cart.ts';
import type { ServerMsg } from '../shared/protocol.ts';
import { carried, type PlayerState } from '../shared/sim.ts';
import { FINDS, HOME_BIKE } from '../shared/tables.ts';
import { heightAt } from '../shared/terrain.ts';
import { TEXT } from '../shared/text.ts';
import { placed } from '../shared/placed.ts';
import { inReach, parked, setVehicles, vehicles, type Vehicle } from '../shared/vehicles.ts';
import { LAB } from '../shared/world.ts';
import type { openDb } from './db.ts';
import type { ItemServer } from './items.ts';

type Db = ReturnType<typeof openDb>;

/** Slack (m) on the reach checks for the server's view of the player lagging the client's. */
const REACH_SLACK = 1.5;
/** A find stood up is replaced by another broken one this long after (ms). */
const FIND_RESPAWN_MS = 3 * 60_000;
/** The world's DB setting that says the motorcycle items were made vehicles (v12, migrate()). */
const MIGRATED = 'vehicles';
/** The world's DB setting that says its carts from when every player had one are down to one (oneCart()). */
const ONE_CART = 'one_cart';
const KIND = 'motorcycle';
/** The one by the pods. */
const HOME = 'quad';

export class VehicleServer {
  private db: Db;
  private items: ItemServer;
  private changed = false;
  /** Where each came from ('home', 'arrival', 'find', 'old'). */
  private src = new Map<number, string>();
  /** Each player's vehicle (browser ID → vehicle id): the bike or quad they drove last. */
  private drivers = new Map<string, number>();
  /** Each cart's (vehicle id) last bike or quad (vehicle id): linked to it now, or last before it was let go. Whoever
   *  owns that one owns the cart. */
  private towedBy = new Map<number, number>();
  /** Why cart `id` can't be packed now (a machine on its table, a dismantling job running: phase 3, docs/cart.md), or
   *  null. */
  packBlocked: (id: number) => string | null = () => null;
  /** When the finds stood up are replaced (ms since epoch). */
  private due: number[] = [];
  private sites = coreCrashSites();
  private piles = nearPiles();

  constructor(db: Db, items: ItemServer) {
    this.db = db;
    this.items = items;
    for (const r of db.loadDrivers()) this.drivers.set(r.player, r.vehicle);
    if (db.getSetting(MIGRATED) === undefined) this.migrate();
    const rows = db.loadVehicles().filter((r) => isVehicle(r.kind));
    // The list first (shared/storage.ts opens the boxes by it), then each one's parts from its box.
    setVehicles(rows.map((r) => ({ id: r.id, kind: r.kind, x: r.x, y: r.y, z: r.z, heading: r.heading, up: r.up, parts: [],
      ...(isCart(r) ? { open: r.open, ...(r.hitched !== null && rows.some((b) => b.id === r.hitched) ? { hitched: r.hitched } : {}) } : {}) })));
    for (const r of rows) {
      this.src.set(r.id, r.src);
      if (isCart(r) && r.towed_by !== null) this.towedBy.set(r.id, r.towed_by);
    }
    setVehicles(vehicles.map((v) => this.withParts(v)));
    db.tx(() => {
      if (!vehicles.some((v) => v.kind === HOME && this.src.get(v.id) === 'home')) this.spawnHome();
      for (let n = this.lyingFinds(); n < this.wantFinds(); n++) this.spawnFind();
    });
    this.changed = false;
  }

  /** The vehicle as its box has it: the parts fitted now (a cart's level). */
  private withParts(v: Vehicle): Vehicle {
    const it = this.items.slots('', vehicleBox(v.id))[0];
    return { ...v, parts: it ? partsOf(it) : [], ...(isCart(v) ? { level: cartLevel(it) } : {}) };
  }

  private set(list: Vehicle[]) {
    setVehicles(list);
    this.changed = true;
  }

  private update(id: number, change: Partial<Vehicle>) {
    this.set(vehicles.map((v) => (v.id === id ? { ...v, ...change } : v)));
  }

  /** A new vehicle (in the table, its item in its box with `parts`). Call inside a transaction. */
  private add(x: number, z: number, heading: number, parts: (string | null)[], up: boolean, src: string, y = heightAt(x, z), data?: ItemData, kind = KIND): Vehicle {
    const id = this.db.insertVehicle(kind, x, y, z, heading, up, src);
    const v: Vehicle = { id, kind, x, y, z, heading, up, parts: [...parts], ...(kind === CART ? { open: false, level: data?.level ?? 0 } : {}) };
    this.src.set(id, src);
    this.set([...vehicles, v]); // (its box opens with it: shared/storage.ts boxSize)
    this.items.stowNew(vehicleBox(id), kind, parts, data);
    return v;
  }

  /** The home quad's parts: HOME_BIKE.fitted, scrap tier. */
  private homeParts() {
    return GEAR[HOME].slots.map((s) => ('part' in s && HOME_BIKE.fitted.includes(s.part) ? partKind(s.part, 'scrap') : null));
  }

  /** The broken quad by the first crashed pod, once in a world (HOME_BIKE). An older world's home motorcycle may lie
   *  on its spot: then a little way off. */
  private spawnHome() {
    let { x, z } = homeBikeSpot();
    if (vehicles.some((v) => Math.hypot(v.x - x, v.z - z) < 3)) {
      x += 3.5;
      z += 1.5;
    }
    this.add(x, z, 0.6, this.homeParts(), false, 'home', undefined, undefined, HOME);
  }

  /**
   * At the world's start, before anyone is in (server/world.ts, once the crash tables and the loot are up): its carts
   * from when every player had one are down to one (oneCart(), once), and a world without one gets its cart, level 0
   * and its box empty, by the first crashed pod (in the lab, by its spawn: shared/lootRoll.ts cartSpot).
   * `takeMachine(id)` takes the machine off cart `id`'s table (its kind, or null); `drop` leaves an item on the sand.
   */
  settleCart(takeMachine: (id: number) => string | null, drop: (x: number, z: number, item: Item) => void) {
    if (this.db.getSetting(ONE_CART) === undefined) this.oneCart(takeMachine, drop);
    if (!vehicles.some(isCart)) {
      this.db.tx(() => {
        const at = cartSpot(0, [...vehicles, ...placed]);
        this.add(at.x, at.z, at.heading, [], true, 'world', undefined, undefined, CART);
      });
    }
    this.changed = false;
  }

  /**
   * Once per world (settings 'one_cart'): every player had a cart; now the world has one. The one kept is the highest
   * level, then the one with the most in its box, then the oldest; it stays where it stands, nobody's. Every other
   * cart's box goes into its box (stacks topped up first), the machine on its table too, whole again (as
   * server/bunkerGone.ts gives back the bunker table's: the parts already taken were given out); what doesn't fit lies
   * on the sand behind it, an item at a time, as dropped loot. Then the others are deleted (nothing tows them: nobody's
   * in yet), their levels gone with them.
   */
  private oneCart(takeMachine: (id: number) => string | null, drop: (x: number, z: number, item: Item) => void) {
    const log: string[] = [];
    this.db.tx(() => {
      const carts = vehicles.filter(isCart);
      const held = (c: Vehicle) => this.items.slots('', cargoBox(c.id)).filter(Boolean).length;
      const keep = [...carts].sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || held(b) - held(a) || a.id - b.id)[0];
      if (keep) {
        this.db.ownVehicle(keep.id, null);
        const loose: Item[] = [];
        for (const c of carts) {
          if (c.id === keep.id) continue;
          const box = cargoBox(c.id), slots = this.items.slots('', box);
          const stacks = slots.filter((it): it is Item => !!it);
          loose.push(...stacks);
          this.items.change('', [box], () => slots.fill(null));
          const machine = takeMachine(c.id);
          if (machine) this.items.change('', [], (newId) => loose.push(makeItem(newId(), { kind: machine })));
          this.items.unstow(vehicleBox(c.id));
          this.db.deleteVehicle(c.id);
          this.src.delete(c.id);
          log.push(`cart ${c.id} (level ${c.level ?? 0}: ${stacks.length} stacks${machine ? `, the ${machine} on its table` : ''});`);
        }
        const into = this.items.slots('', cargoBox(keep.id)), shape = gridShape(CHEST_COLS, CHEST_ROWS);
        let dropped = 0;
        const out = (it: Item) => drop(...this.behind(keep, dropped++), it);
        this.items.change('', [cargoBox(keep.id)], (newId) => {
          for (const it of loose) {
            // Plain stacks top up what's there; anything of its own (parts, data) goes in whole.
            if (!it.parts && !it.data) {
              for (let k = addUpTo(into, it.kind, it.n, newId, shape); k < it.n; k++) out(makeItem(newId(), { kind: it.kind }));
              continue;
            }
            const spot = gridSpot(into, shape, it.kind, !!it.r);
            if (spot) into[spot.i] = makeItem(it.id, { ...it, r: spot.r });
            else out(it);
          }
        });
        if (log.length) log.unshift(`kept cart ${keep.id} (level ${keep.level ?? 0}); merged into it:`);
        if (dropped) log.push(`${dropped} things that didn't fit on the sand behind it`);
        this.set(vehicles.filter((v) => !isCart(v) || v.id === keep.id));
      }
      this.db.setSetting(ONE_CART, 1);
    });
    if (log.length) console.log(`one cart: ${log.join(' ')}`);
  }

  /** The `k`th spot behind cart `c` (its tongue ahead) for what doesn't fit in its box: rows across, clear of its
   *  unfolded benches and canopy lines. */
  private behind(c: Vehicle, k: number): [number, number] {
    const p = cartToWorld(c, ((k % 7) - 3) * 0.45, 2.4 + Math.floor(k / 7) * 0.45);
    return [p.x, p.z];
  }

  /** Debug menu: a motorcycle (a `quad`) at `x`, `z` facing `heading`, broken (parts as found) or `working` (stood up
   *  with Scrap parts, nobody's until ridden). Returns it. */
  debugSpawn(x: number, z: number, heading: number, working: boolean, quad = false): Vehicle {
    const kind = quad ? HOME : KIND;
    return this.db.tx(() => (working
      ? this.add(x, z, heading, scrapParts(kind), true, 'debug', undefined, undefined, kind)
      : this.add(x, z, heading, brokenParts(kind, Math.random), false, 'debug', undefined, undefined, kind)));
  }

  /** Finds wanted lying broken at the crash sites at once (none in the lab: no desert). */
  private wantFinds() {
    return LAB ? 0 : (FINDS[KIND]?.n ?? 0);
  }

  /** Finds lying broken now, and those due back. */
  private lyingFinds() {
    return vehicles.filter((v) => this.src.get(v.id) === 'find' && !v.up).length + this.due.length;
  }

  /** A broken one at a crash site of its level (FINDS), like the gear found there (shared/lootRoll.ts). */
  private spawnFind(): Vehicle {
    const { x, z } = findSpot(FINDS[KIND]?.level ?? 1, this.sites, this.piles, Math.random);
    const parts = brokenParts(KIND, Math.random);
    return this.add(x, z, Math.random() * Math.PI * 2, parts, false, 'find', undefined, foundData(KIND, parts, Math.random));
  }

  /**
   * v12: the motorcycle was an item (in the bag, the Vehicle slot, the chests, dropped on the sand) with a cargo box
   * of its own per player ('bike'). Each becomes a vehicle: one dropped on the sand where it lay, the others in a row
   * by the home bike's spot; a player's old cargo goes into their bike's (or a working one of their own if they had none).
   */
  private migrate() {
    this.db.tx(() => {
      const { bikes, cargo } = this.db.takeOldBikes();
      const dropped = this.db.loadDropped().filter((r) => r.kind === KIND);
      const home = homeBikeSpot();
      let row = 0;
      const lined = () => {
        row++;
        return { x: home.x + 3 * row, z: home.z - 2 };
      };
      const mine = new Map<string, Vehicle>();
      for (const b of bikes) {
        const parts = b.parts ?? scrapParts(KIND);
        const { x, z } = lined();
        const v = this.add(x, z, 0.6, parts, repaired({ id: 0, kind: KIND, n: 1, parts }), 'old');
        if (b.owner && (!mine.has(b.owner) || v.up)) mine.set(b.owner, v);
      }
      for (const d of dropped) {
        this.db.deleteDropped(d.id);
        this.add(d.x, d.z, Math.random() * Math.PI * 2, d.parts ?? scrapParts(KIND), false, 'old');
      }
      for (const owner of cargo) {
        let v = mine.get(owner);
        if (!v?.up) {
          const { x, z } = lined();
          v = this.add(x, z, 0.6, scrapParts(KIND), true, 'old');
          mine.set(owner, v);
        }
        this.db.moveBox(owner, 'bike', '', cargoBox(v.id));
      }
      for (const [owner, v] of mine) if (v.up) this.drive(owner, v.id);
      this.db.setSetting(MIGRATED, 1);
      if (bikes.length || dropped.length || cargo.length) {
        console.log(`vehicles: ${bikes.length + dropped.length} motorcycles and ${cargo.length} cargo boxes are in the world now`);
      }
    });
  }

  /** The vehicles' boxes, for a joining player: each one's item, and a working one's cargo. */
  boxes(): string[] {
    return vehicles.flatMap((v) => (v.up ? [vehicleBox(v.id), cargoBox(v.id)] : [vehicleBox(v.id)]));
  }

  /** A vehicle's box changed (parts fitted or taken out): its parts in the list follow. */
  refresh(box: string) {
    const id = vehicleId(box);
    if (vehicles.some((v) => v.id === id)) this.set(vehicles.map((v) => (v.id === id ? this.withParts(v) : v)));
  }

  /** May a part come out of this box? Not out of a working vehicle (only swapped for another). */
  canUnfit(box: string): boolean {
    const id = vehicleId(box);
    return id < 0 || !vehicles.find((v) => v.id === id)?.up;
  }

  /** Player `browserId` drove vehicle `id` last: it's theirs from now on (and the cart last linked to it). */
  private drive(browserId: string, id: number) {
    if (this.drivers.get(browserId) === id) return;
    this.db.setDriver(browserId, id);
    this.drivers.set(browserId, id);
    this.changed = true;
  }

  /** Player `browserId`'s vehicle, the bike or quad they drove last, if it's still there. */
  private ownedBy(browserId: string): Vehicle | undefined {
    const id = this.drivers.get(browserId);
    return id === undefined ? undefined : vehicles.find((v) => v.id === id && RIDDEN.includes(v.kind) && v.up);
  }

  /** Who owns vehicle `id` (browser IDs): everyone who drove it last. */
  private owners(id: number): string[] {
    return [...this.drivers].flatMap(([player, v]) => (v === id ? [player] : []));
  }

  /** The cart last linked to bike or quad `bike` (linked to it now, or let go since and linked to nothing else). */
  private cartOf(bike: number): Vehicle | undefined {
    return vehicles.find((c) => isCart(c) && this.towedBy.get(c.id) === bike);
  }

  /**
   * Player `browserId` comes back after dying (server/world.ts homeOf, docs/cart.md "Spawn"): their vehicle and its
   * cart (cartOf) are brought to the safe area round their pod `pod` (shared/safeAreas.ts, shared/lootRoll.ts
   * safeParking), the cart packed and linked behind it, unless they stand in one already, or another of its owners is
   * `alive` (in the game, not lying dead): then they stay where they are, with them. One being ridden (or towed)
   * by someone stays where it is; so does an unfolded cart that can't be packed now (packBlocked), alone. Returns their
   * vehicle where it stands now, or undefined: none, someone's riding it, or no room for it in the safe area.
   */
  rescue(browserId: string, pod: number, alive: (browserId: string) => boolean): Vehicle | undefined {
    const v = this.ownedBy(browserId);
    if (!v || !parked(v)) return undefined;
    if (this.owners(v.id).some((o) => o !== browserId && alive(o))) return v;
    // Its cart comes along if it can be packed, when it's linked to it (they move together) or isn't safe yet.
    const c = this.cartOf(v.id);
    const movable = c && parked(c) && !(c.open && this.packBlocked(c.id));
    const cart = movable && (c.hitched === v.id || !inSafeArea(c.x, c.z)) ? c : undefined;
    if (inSafeArea(v.x, v.z) && (!cart || inSafeArea(cart.x, cart.z))) return v;
    const others = vehicles.filter((o) => o.id !== v.id && o.id !== c?.id);
    const at = safeParking(pod, [...others, ...placed], cart ? HITCH_BACK + TOW_LENGTH : 0);
    if (!at) return undefined;
    const y = heightAt(at.x, at.z);
    this.db.moveVehicle(v.id, at.x, y, at.z, at.heading);
    this.update(v.id, { x: at.x, y, z: at.z, heading: at.heading });
    if (cart) {
      this.pack(cart);
      const to = towedPose({ ...at, hitch: at.heading }), ty = heightAt(to.x, to.z);
      this.db.moveVehicle(cart.id, to.x, ty, to.z, to.heading);
      this.hitch(cart.id, v.id);
      this.update(cart.id, { x: to.x, y: ty, z: to.z, heading: to.heading, pitching: undefined });
    }
    return vehicles.find((q) => q.id === v.id);
  }

  /** The world's camp: its cart, parked, unfolded and built (shared/cart.ts isCamp), or undefined. Everyone wakes up
   *  beside it (server/world.ts homeOf). */
  camp(): Vehicle | undefined {
    return vehicles.find(isCamp);
  }

  /** Player `browserId`'s vehicles' ids: the one they drove last, and its cart. */
  mine(browserId: string): number[] {
    const v = this.ownedBy(browserId), c = v && this.cartOf(v.id);
    return v ? (c ? [v.id, c.id] : [v.id]) : [];
  }

  /** A player at `s` stands broken vehicle `id` up (every part slot filled, in reach). Returns it, or why not. (It's
   *  theirs once they drive it.) */
  repair(s: PlayerState, id: unknown): Vehicle | string {
    const v = vehicles.find((q) => q.id === id);
    if (!v || v.up) return TEXT.notice.alreadyGone;
    if (!parked(v) || !inReach(s, v, REACH_SLACK)) return TEXT.notice.tooFar;
    if (!repaired(this.items.slots('', vehicleBox(v.id))[0])) return TEXT.notice.missingParts;
    this.db.standVehicle(v.id);
    this.update(v.id, { up: true });
    // A find stood up: another broken one comes after a while.
    if (this.src.get(v.id) === 'find') this.due.push(Date.now() + FIND_RESPAWN_MS);
    return vehicles.find((q) => q.id === v.id)!;
  }

  /**
   * Player `rider` (public id; browser ID `browserId`) at `s` gets on vehicle `id`, at once: it must be working, in
   * reach and nobody's on it. It's theirs now (the one they drove last), and the cart last linked to it. Returns their
   * state moved onto it, riding (shared/sim.ts), or why not.
   */
  mount(rider: number, browserId: string, s: PlayerState, id: unknown): PlayerState | string {
    const v = vehicles.find((q) => q.id === id);
    if (!v || !RIDDEN.includes(v.kind)) return TEXT.notice.alreadyGone;
    if (s.pillion) return TEXT.notice.getOffFirst;
    if (s.riding || this.ridden(rider)) return TEXT.notice.getOffFirst;
    if (!parked(v)) return TEXT.notice.someoneOnIt;
    if (!inReach(s, v, REACH_SLACK)) return TEXT.notice.tooFar;
    const bike = bikeLevel(this.items.slots('', vehicleBox(v.id))[0]);
    if (!v.up || !bike) return TEXT.notice.broken;
    this.update(v.id, { rider });
    this.drive(browserId, v.id);
    // The cart linked to it: whoever rides it tows it.
    const cart = this.cartOn(v.id);
    const tow = cart && parked(cart) ? cart : undefined;
    if (tow) this.update(tow.id, { rider });
    return {
      ...s, x: v.x, y: v.y, z: v.z, vx: 0, vy: 0, vz: 0, sliding: false, crouching: false,
      riding: true, heading: v.heading, bike, nose: 0, noseSpin: 0, tow: tow?.id ?? 0, hitch: tow?.heading ?? 0,
      ...(v.kind === HOME ? { quad: true } : {}),
    };
  }

  /**
   * Player `id` at `s` (on foot) gets on the back of quad `vid` behind whoever rides it (at `riding`, their state): it
   * must have its back seat free and be within reach of them. Returns their state on it (shared/sim.ts PlayerState.pillion,
   * where the rider is: server/world.ts carries them from then on), or why not.
   */
  board(id: number, s: PlayerState, vid: unknown, riding: PlayerState | undefined): PlayerState | string {
    const v = vehicles.find((q) => q.id === vid);
    if (!v || v.kind !== HOME || v.rider === undefined || !riding?.riding) return TEXT.notice.alreadyGone;
    if (s.riding || s.pillion || this.ridden(id)) return TEXT.notice.getOffFirst;
    if (v.passenger !== undefined) return TEXT.notice.someoneOnIt;
    if (!inReach(s, riding, REACH_SLACK)) return TEXT.notice.tooFar;
    this.update(v.id, { passenger: id });
    return { ...carried(s, riding), sliding: false, crouching: false, climb: undefined, tow: 0, pillion: v.rider };
  }

  /** Player `id` is off the back of whatever quad they rode on (if any). */
  unboard(id: number) {
    const v = vehicles.find((q) => q.passenger === id);
    if (v) this.update(v.id, { passenger: undefined });
  }

  /** The passenger on the back of the quad player `rider` rides, if any (their public id). */
  passengerOf(rider: number): number | undefined {
    return this.ridden(rider)?.passenger;
  }

  /** The cart linked to bike or quad `bike` (vehicle id), if any. */
  private cartOn(bike: number): Vehicle | undefined {
    return vehicles.find((c) => isCart(c) && c.hitched === bike);
  }

  /** Cart `id` linked to bike or quad `bike` from now on (undefined: to none; it stays that one's: towedBy). */
  private hitch(id: number, bike: number | undefined) {
    this.db.hitchVehicle(id, bike ?? null);
    if (bike !== undefined) this.towedBy.set(id, bike);
    this.update(id, { hitched: bike });
  }

  /**
   * Each tick, for player `rider` at `s` riding a bike or quad that tows nothing: backing it slowly up to a parked
   * cart's coupler hitches it (shared/cart.ts backingUpTo; one unfolded is packed first; not one linked to a vehicle
   * being ridden). Returns their state towing it (as mount() returns theirs riding), or null.
   */
  tryHitch(rider: number, s: PlayerState): PlayerState | null {
    if (!s.riding || s.tow || !s.grounded) return null;
    const bike = this.ridden(rider);
    if (!bike || this.cartOn(bike.id)) return null;
    for (const c of vehicles) {
      if (!isCart(c) || !parked(c) || !backingUpTo(s, c)) continue;
      const linked = c.hitched === undefined ? undefined : vehicles.find((b) => b.id === c.hitched);
      if (linked && !parked(linked)) continue;
      const hitch = hitchHeading(s, c);
      if (hitch === null || this.pack(c)) continue; // (packed first: refused while its benches are busy)
      this.hitch(c.id, bike.id);
      this.update(c.id, { rider });
      return { ...s, tow: c.id, hitch };
    }
    return null;
  }

  /** A player at `s` (on foot) lets cart `id` go from the vehicle it's linked to, F on its tongue. Returns true, or why
   *  not. */
  unhitch(s: PlayerState, id: unknown): true | string {
    const c = vehicles.find((q) => q.id === id);
    if (!c || !isCart(c)) return TEXT.notice.alreadyGone;
    if (s.riding || !parked(c)) return TEXT.notice.getOffFirst;
    if (!atTongue(s, c, REACH_SLACK)) return TEXT.notice.tooFar;
    if (c.hitched !== undefined) this.hitch(c.id, undefined);
    return true;
  }

  /** Parked cart `id`, in reach of `s` on foot, or why not. */
  private cartBy(s: PlayerState, id: unknown): Vehicle | string {
    const c = vehicles.find((q) => q.id === id);
    if (!c || !isCart(c)) return TEXT.notice.alreadyGone;
    if (s.riding || !parked(c)) return TEXT.notice.getOffFirst;
    if (!inReach(s, c, REACH_SLACK)) return TEXT.notice.tooFar;
    return c;
  }

  /** A player at `s` (on foot) unfolds (`open`) or packs parked cart `id` (the cart key, looking at it). Unfolding
   *  refuses while it's linked to a vehicle or on sand too uneven (shared/cart.ts unfoldError); packing while
   *  packBlocked says so. Returns true, or why not. */
  unfold(s: PlayerState, id: unknown, open: unknown): true | string {
    const c = this.cartBy(s, id);
    if (typeof c === 'string') return c;
    if (open !== true) return this.pack(c) ?? true;
    if (c.open) return true;
    const why = unfoldError(c);
    if (why) return why === 'hitched' ? TEXT.notice.unhitchFirst : TEXT.notice.tooSteep;
    this.db.openVehicle(c.id, true);
    this.update(c.id, { open: true });
    this.pitch(c.id);
    return true;
  }

  /** Cart `id`'s canopy is being put up (drawn over UNFOLD_S): it shades and is solid once that's done
   *  (shared/cart.ts canopyUp). */
  private pitch(id: number) {
    this.update(id, { pitching: true });
    setTimeout(() => {
      if (vehicles.some((v) => v.id === id && v.pitching)) this.update(id, { pitching: undefined });
    }, UNFOLD_S * 1000);
  }

  /** Cart `c` packed (to be hitched), or why not (packBlocked). */
  private pack(c: Vehicle): string | null {
    if (!c.open) return null;
    const why = this.packBlocked(c.id);
    if (why) return why;
    this.db.openVehicle(c.id, false);
    this.update(c.id, { open: false });
    return null;
  }

  /** Player `browserId` at `s`, the wrench in their bag, raises parked cart `id` a level (shared/crafting.ts
   *  CART_UPGRADES), using up its materials from their bag. Returns the new level, or why not. */
  upgrade(browserId: string, s: PlayerState, id: unknown): number | string {
    const c = this.cartBy(s, id);
    if (typeof c === 'string') return c;
    if (!this.items.has(browserId, WRENCH)) return TEXT.notice.cantPlace;
    const box = vehicleBox(c.id);
    const level = cartLevel(this.items.slots('', box)[0]) + 1;
    if (level > CART_MAX_LEVEL || !CART_UPGRADES[level]) return TEXT.notice.fullyBuilt;
    const ok = this.db.tx(() => {
      if (!this.items.useUp(browserId, CART_UPGRADES[level])) return false;
      this.items.edit('', box, 0, (it) => (setData(it, 'level', level), true));
      return true;
    });
    if (!ok) return TEXT.notice.missingMaterials;
    this.refresh(box);
    if (level === 1 && c.open) this.pitch(c.id);
    return level;
  }

  /** The bike (or quad) player `rider` is riding, if any. */
  ridden(rider: number): Vehicle | undefined {
    return vehicles.find((v) => v.rider === rider && RIDDEN.includes(v.kind));
  }

  /** The cart player `rider` is towing, if any. */
  private towed(rider: number): Vehicle | undefined {
    return vehicles.find((v) => v.rider === rider && isCart(v));
  }

  /**
   * Player `rider` is off their vehicle: after riding it (`s`: where they got off), it's parked there; without `s`, it
   * stays where it stood.
   */
  release(rider: number, s?: PlayerState) {
    this.unboard(rider); // (riding on someone's back: off it)
    // The cart they tow first: parked behind the bike, where the state has it (shared/cart.ts towedPose), still linked.
    const c = this.towed(rider);
    if (c && !s) this.update(c.id, { rider: undefined });
    else if (c && s) {
      const at = towedPose(s), y = heightAt(at.x, at.z);
      this.db.moveVehicle(c.id, at.x, y, at.z, at.heading);
      this.update(c.id, { x: at.x, y, z: at.z, heading: at.heading, rider: undefined });
    }
    const v = this.ridden(rider);
    if (!v) return;
    // Its passenger is off with it (server/world.ts carryPassengers puts them down beside it).
    if (!s) return this.update(v.id, { rider: undefined, passenger: undefined });
    // In the air (died, left mid-jump): down on the ground under them.
    const y = s.grounded ? s.y : Math.min(s.y, heightAt(s.x, s.z));
    this.db.moveVehicle(v.id, s.x, y, s.z, s.heading);
    this.update(v.id, { x: s.x, y, z: s.z, heading: s.heading, rider: undefined, passenger: undefined });
  }

  /**
   * Player `rider` (at `s`) is still on their vehicle: writes where it is now (and the cart they tow), so a server that
   * stops without them getting off (a crash, a kill) brings it back near where they were, not where they got on.
   */
  persist(rider: number, s: PlayerState) {
    const c = this.towed(rider);
    if (c) {
      const at = towedPose(s);
      this.db.moveVehicle(c.id, at.x, heightAt(at.x, at.z), at.z, at.heading);
    }
    const v = this.ridden(rider);
    if (v) this.db.moveVehicle(v.id, s.x, s.grounded ? s.y : Math.min(s.y, heightAt(s.x, s.z)), s.z, s.heading);
  }

  /** Every few seconds: the finds stood up a while ago are replaced by broken ones. Returns the new ones' ids. */
  respawn(): number[] {
    const now = Date.now();
    const n = this.due.filter((t) => t <= now).length;
    if (!n) return [];
    this.due = this.due.filter((t) => t > now);
    return this.db.tx(() => Array.from({ length: n }, () => this.spawnFind().id));
  }

  /** The list for player `browserId`, with which are theirs. */
  joinMessage(browserId: string): ServerMsg {
    return { t: 'vehicles', list: vehicles, mine: this.mine(browserId) };
  }

  /** Changed since the last flush: the message for each player (joinMessage), or null. */
  flush(): ((browserId: string) => ServerMsg) | null {
    if (!this.changed) return null;
    this.changed = false;
    return (browserId) => this.joinMessage(browserId);
  }
}
