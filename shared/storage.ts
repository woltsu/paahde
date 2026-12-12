// Storage: the item boxes a player can reach besides their bag (shared/items.ts). Chests put up with the wrench anywhere
// (shared/placed.ts CHEST, box 'store<id>') are shared by everyone, CHEST_COLS × CHEST_ROWS; the packs the dead leave
// ('corpse<id>', shared/corpse.ts) never fill up (growChest). A vehicle
// standing in the world (shared/vehicles.ts) keeps its item in a box of its own ('veh<id>', to fit its parts) and has a
// cargo grid ('cargo<id>'), both shared and open in reach of it while nobody rides it. A building standing in the world keeps its item in a box of its own ('bld<id>',
// shared/boxes.ts buildingBox), shared too, open within reach of it, to swap its parts. Every player also has their equipment ('equip', shared/gear.ts),
// always open, and a slot on the workbench ('bench') for the item they are repairing, open beside any workbench. The client lists whatever is open next to the bag in the Tab
// inventory (src/ui/inventory.ts); the server checks the same thing, with slack, before every move.
import { level } from './levels.ts';
import { lootReach } from './loot.ts';
import { corpseId, corpsesNear } from './corpse.ts';
import { boxKind, buildingId, cargoId, storeId, towerBox, towerOfBox, vehicleId, type BoxKind } from './boxes.ts';
import { SPOT_ITEMS, SPOTS, spotNear, towerById } from './towers.ts';
import { EQUIP_SLOTS, isBuilding } from './gear.ts';
import { BAG_SLOTS, BIKE_COLS, BIKE_ROWS, CHEST_COLS, CHEST_ROWS, coverage, gridShape, ITEMS, MAX_SIDE, type Slots } from './items.ts';
import { CHEST, placed, PLACED_REACH, placedReach } from './placed.ts';
import type { PlayerState } from './sim.ts';
import { vehicleById, vehiclesNear } from './vehicles.ts';
import { isCart } from './cart.ts';
import { nearStation } from './stations.ts';
import { TEXT } from './text.ts';

/** A chest opens within this reach (m) of the eye. */
export const STORAGE_REACH = 2.5;
/** A radio tower's fixture opens within this (m) of where you stand to work on it (shared/towers.ts SPOTS). */
export const TOWER_REACH_SPOT = 2.2;

/** Box ids: 'bag', 'equip' and 'bench' are the player's own; the chests ('store<id>'), the packs left by the dead
 *  ('corpse<id>', shared/corpse.ts), the buildings' ('bld<id>') and the vehicles' ('veh<id>', 'cargo<id>') are shared. */
export type BoxId = 'bag' | 'equip' | 'bench' | `store${number}` | `corpse${number}` | `bld${number}` | `veh${number}` | `cargo${number}` | `twr${number}`;
/** The player's own boxes. */
export const OWN_BOXES = ['bag', 'equip', 'bench'];

/** How many slots a box has to start with (0: there's no such box, or it isn't there now). */
export function boxSize(box: string): number {
  const k = boxKind(box);
  return k ? SIZES[k.kind](box) : 0;
}
const SIZES: Record<BoxKind, (box: string) => number> = {
  bag: () => BAG_SLOTS,
  equip: () => EQUIP_SLOTS.length,
  bench: () => 1,
  store: (box) => (storeChest(box) ? CHEST_COLS * CHEST_ROWS : 0),
  corpse: (box) => (corpseId(box) >= 0 ? CHEST_COLS * CHEST_ROWS : 0),
  bld: (box) => (building(box) ? 1 : 0),
  veh: (box) => (vehicleById(vehicleId(box)) ? 1 : 0),
  cargo: (box) => {
    const v = vehicleById(cargoId(box));
    return !v?.up ? 0 : isCart(v) ? CHEST_COLS * CHEST_ROWS : BIKE_COLS * BIKE_ROWS; // (a cart's box is a chest's size)
  },
  twr: (box) => (towerSpot(box) ? 1 : 0),
};

/**
 * Growing boxes (a dead player's pack) are endless: resize its grid to MAX_SIDE empty rows past the lowest item (so
 * anything fits, turned if need be), at least CHEST_ROWS, in place. Run after anything changes one, on the server and in the client's
 * prediction alike, so both agree on its size.
 */
export function growChest(slots: Slots) {
  const cov = coverage(slots, gridShape(CHEST_COLS, Math.ceil(slots.length / CHEST_COLS)));
  let used = cov.length;
  while (used > 0 && cov[used - 1] < 0) used--;
  const n = Math.max(CHEST_ROWS, Math.ceil(used / CHEST_COLS) + MAX_SIDE) * CHEST_COLS;
  const old = slots.length;
  slots.length = n;
  if (n > old) slots.fill(null, old);
}

/** The placed chest whose box this is, or undefined. */
export const storeChest = (box: string) => {
  const id = storeId(box);
  return id < 0 ? undefined : placed.find((p) => p.id === id && p.kind === CHEST);
};

/** The radio tower and spot whose fixture's box this is (shared/towers.ts), or null. */
export function towerSpot(box: string): { tower: number; spot: number } | null {
  const t = towerOfBox(box);
  return t && t.spot < SPOTS.length && towerById(t.tower) ? t : null;
}

/** The building standing in the world whose box this is, or undefined. */
export const building = (box: string) => {
  const id = buildingId(box);
  return id < 0 ? undefined : placed.find((p) => p.id === id && isBuilding(p.kind));
};

export function boxLabel(box: string): string {
  const k = boxKind(box);
  return k ? LABELS[k.kind](box) : '';
}
const LABELS: Record<BoxKind, (box: string) => string> = {
  bag: () => TEXT.boxes.bag,
  equip: () => TEXT.boxes.equip,
  bench: () => TEXT.boxes.bench,
  store: () => TEXT.boxes.chest,
  corpse: () => TEXT.boxes.corpse,
  bld: (box) => ITEMS[building(box)?.kind ?? '']?.label ?? '',
  veh: (box) => ITEMS[vehicleById(vehicleId(box))?.kind ?? '']?.label ?? '',
  cargo: (box) => (isCart(vehicleById(cargoId(box))) ? TEXT.items.cart : TEXT.boxes.cargo),
  twr: (box) => ITEMS[SPOT_ITEMS[towerSpot(box)?.spot ?? 0]]?.label ?? '',
};

/** Boxes open to a player standing at `s` besides the bag, nearest chest first. */
export function openBoxes(s: PlayerState, slack = 0): BoxId[] {
  const out: BoxId[] = [];
  if (!level(s.level).things) return out; // the chests, packs, buildings and bikes are the desert's (shared/levels.ts)
  if (nearStation(s, 'workbench', slack)) out.push('bench');
  // Chests in reach, nearest first.
  const stores = placed.filter((p) => p.kind === CHEST).map((p) => ({ p, d: placedReach(s, p) }))
    .filter((c) => c.d < STORAGE_REACH + slack)
    .sort((a, b) => a.d - b.d);
  for (const c of stores) out.push(`store${c.p.id}`);
  for (const b of corpsesNear(s, slack)) out.push(b as BoxId);
  // Buildings in reach, nearest first.
  const near2 = placed.filter((p) => isBuilding(p.kind)).map((p) => ({ p, d: placedReach(s, p) }))
    .filter((b) => b.d < PLACED_REACH + slack)
    .sort((a, b) => a.d - b.d);
  for (const b of near2) out.push(`bld${b.p.id}`);
  // A radio tower's fixture where you stand (its cabinet, the dish deck's junction box, the top deck's feed box).
  const spot = spotNear(s.x, s.y, s.z, TOWER_REACH_SPOT + slack);
  if (spot) out.push(towerBox(spot.t.id, spot.i) as BoxId);
  // Vehicles in reach that nobody rides: their parts, and a working one's cargo (a cart's box: it has no parts to fit,
  // and none while it's towed).
  if (!s.riding) {
    for (const v of vehiclesNear(s, slack)) {
      if (!isCart(v)) out.push(`veh${v.id}`);
      if (v.up) out.push(`cargo${v.id}`);
    }
  }
  return out;
}

/** Can a player at `s` use this box? */
export const canOpen = (s: PlayerState, box: string, slack = 0) => box === 'bag' || box === 'equip' || openBoxes(s, slack).includes(box as BoxId);

/** The loot lying in reach of a player at `s` (shared/loot.ts lootReach), oldest first. */
export function lootNear<L extends { id: number; x: number; z: number }>(s: PlayerState, loot: Iterable<L>): L[] {
  return [...loot].filter((l) => lootReach(s, l)).sort((a, b) => a.id - b.id);
}

/** Everything in reach of a player at `s` that the open inventory (src/ui/inventory.ts) draws from: every box open to
 *  them and the loot lying in reach, as one key, whatever the view shows of it (a vehicle's repair view shows no
 *  ground). The inventory redraws when it changes and only then: kept from what one view showed, loot in reach
 *  looked new every frame, and the redraw replaced the panel under every click (the bike's Repair did nothing). */
export function reachKey(s: PlayerState, loot: Iterable<{ id: number; x: number; z: number }>): string {
  return `${openBoxes(s).join()}|${lootNear(s, loot).map((l) => l.id).join()}`;
}
