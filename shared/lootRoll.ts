// The dice of the loot in the world, as plain functions of a `rand` (() => [0, 1)): what a cache, stash or broken find
// holds, where finds and caches are laid out, and what a killed enemy, a downed jet, a harvester or a boss leaves. The
// server rolls them with Math.random (server/loot.ts, server/world.ts); the economy simulator (tools/econsim) rolls the
// same ones with seeded streams, so the two can't drift apart. Tables in shared/tables.ts.
import { LAB_SPAWN } from './lab.ts';
import { ORIGIN } from './origin.ts';
import { overShelter, shelterLootSpot, type Shelter } from './shelters.ts';
import { solarLootSpot, type SolarFarm } from './solarfarms.ts';
import { GEAR, GEAR_KINDS } from './gear.ts';
import { JAMMER } from './jammer.ts';
import { RECEIVERS, RELICS, receiverBoss, type BossKind } from './bosses.ts';
import { chargeOf, CLOTH, partKind, SCRAP, setFitted, WIRING, type ItemData } from './items.ts';
import type { CrashSite, SiteLevel } from './crashsites.ts';
import { SCRAP_CELL, scrapPieces } from './scrap.ts';
import { PART_IDS, partOf, pickTier } from './parts.ts';
import { BLASTER, GUNS, PISTOL, RIFLE } from './rifle.ts';
import { rocksNear } from './rocks.ts';
import { stonesNear } from './stones.ts';
import { POD_LOOT_SPOTS, POD_MACHINE_SPOT, PODS, podLootSpot } from './pods.ts';
import { nearPod, onPodGround, POD_BIKE_SPOTS, podToWorld } from './podSpot.ts';
import type { JetKind } from './jetbreak.ts';
import {
  BOSS_SPOILS, BROKEN_GEAR, CACHES, DRONE_JET_SPOILS, FINDS, HARVESTER_SCRAP, HARVESTER_SPOILS, JET_RELIC_ODDS, JET_SCRAP,
  KILL_SPOILS, RARE_FINDS, RECEIVER_DROPS, RELIC_DROPS, RUNNER_GUN_SPOILS, RUNNER_SPOILS, WARDEN_SPOILS, SHELTER_STASHES, SOLAR_STASHES, SPIDERLING_SCRAP_ODDS, SPIDERLING_SPOILS,
  POD_LOOT, TOWER_PARTS, WIRING_DROPS, type TierWeights,
} from './tables.ts';

export type Rand = () => number;
/** Something laid on the sand: an item kind, and the parts in it if it's broken gear. */
export type Drop = { kind: string; parts?: (string | null)[] };

/** The odds a level-0 find lies at a scrap pile (shared/scrap.ts) within PILE_FIND_R m of the origin instead of a crash site. */
export const PILE_ODDS = 0.45;
export const PILE_FIND_R = 600;
/** How far from the origin caches lie (m). */
export const CACHE_MIN_R = 80, CACHE_MAX_R = 1200;

export const CACHE_PARTS = PART_IDS.filter((p) => !CACHES.noParts.includes(p));
export const RARE_PARTS = PART_IDS.filter((p) => !RARE_FINDS.noParts.includes(p));
/** Broken gear a cache can hold (not the jammer or the receivers; the guns have their own odds: CACHES.contents.pistol
 *  and .rifle). */
export const CACHE_GEAR = GEAR_KINDS.filter((k) => !(k in GUNS) && k !== JAMMER && !receiverBoss(k) && !GEAR[k].built && !GEAR[k].fixture && k !== 'cart');

const between = (rand: Rand, a: number, b: number) => a + rand() * (b - a);
export const pick = <T>(a: readonly T[], rand: Rand) => a[Math.floor(rand() * a.length)];

/** A key of `odds`, picked by its relative odds. */
export function pickOdds<K extends string>(odds: Record<K, number>, rand: Rand): K {
  const ks = Object.keys(odds) as K[];
  let r = rand() * ks.reduce((a, k) => a + odds[k], 0);
  for (const k of ks) if ((r -= odds[k]) < 0) return k;
  return ks[0];
}

/** Broken: a few low-tier parts already in (never a rare slot's), at least one slot empty. */
export function brokenParts(kind: string, rand: Rand): (string | null)[] {
  const slots = GEAR[kind].slots;
  const parts = slots.map((s): string | null =>
    !s.rare && rand() < BROKEN_GEAR.filled ? ('part' in s ? partKind(s.part, pickTier(BROKEN_GEAR.tierWeights, rand)) : pick(s.scrap, rand)) : null);
  if (!parts.includes(null)) parts[Math.floor(rand() * parts.length)] = null;
  return parts;
}

/** A radio tower's fixtures as first found (TOWER_PARTS; shared/towers.ts SPOT_ITEMS, in order): for each, its parts
 *  (null where gone) and their data (a battery's flat). `far`: 0 near the start .. 1 far out. Never all there. */
export function towerParts(kinds: readonly string[], far: number, rand: Rand): { parts: (string | null)[]; data?: ItemData }[] {
  const keep = TOWER_PARTS.near + (TOWER_PARTS.far - TOWER_PARTS.near) * Math.max(0, Math.min(1, far));
  const out = kinds.map((kind) => {
    const parts = GEAR[kind].slots.map((s): string | null =>
      rand() < keep ? ('part' in s ? partKind(s.part, pickTier(TOWER_PARTS.tierWeights, rand)) : pick(s.scrap, rand)) : null);
    return { kind, parts };
  });
  // At least one part gone (a battery doesn't count: a flat one wants changing anyway).
  const gone = out.some((o) => o.parts.some((p, i) => !p && !batterySlot(o.kind, i)));
  if (!gone) {
    const o = out[Math.floor(rand() * out.length)], open = o.parts.map((_, i) => i).filter((i) => !batterySlot(o.kind, i));
    o.parts[open[Math.floor(rand() * open.length)]] = null;
  }
  return out.map((o) => {
    const it: { parts: (string | null)[]; data?: ItemData } = { parts: o.parts };
    if (o.parts.some((p, i) => p && batterySlot(o.kind, i))) setFitted(it, o.parts.map((p, i) => (p && batterySlot(o.kind, i) ? { charge: 0 } : null)));
    return it;
  });
}
const batterySlot = (kind: string, i: number) => { const s = GEAR[kind].slots[i]; return 'part' in s && s.part === 'battery'; };

/** A piece of broken gear of `kind`. */
export const broken = (kind: string, rand: Rand): Drop => ({ kind, parts: brokenParts(kind, rand) });

/**
 * A found item's own state (shared/items.ts ItemData), rolled as it's laid out or taken off a machine: a battery,
 * loose or fitted in broken gear, holds a random part of its charge. Undefined when there's nothing of its own.
 * (Rolled apart from the drops above, so their dice, and the economy simulator's, stay as they were.)
 */
export function foundData(kind: string, parts: readonly (string | null)[] | undefined, rand: Rand): ItemData | undefined {
  const own = (k: string | null): ItemData | null => (k && chargeOf({ kind: k }) !== null ? { charge: rand() } : null);
  if (!parts) return own(kind) ?? undefined;
  const it: { data?: ItemData } = {};
  setFitted(it, parts.map(own));
  return it.data;
}

/** A random boss receiver kind (shared/bosses.ts RECEIVERS). */
export const randomReceiver = (rand: Rand) => pick(Object.values(RECEIVERS), rand);

/** What a cache or stash holds, picked by its table's odds (CACHES, SHELTER_STASHES, SOLAR_STASHES). */
export function stashContents(t: { contents: Record<'part' | 'scrap' | 'cloth' | 'pistol' | 'rifle' | 'blaster' | 'gear' | 'receiver', number>; tierWeights: TierWeights }, rand: Rand): Drop {
  const what = pickOdds(t.contents, rand);
  if (what === 'part') return { kind: partKind(pick(CACHE_PARTS, rand), pickTier(t.tierWeights, rand)) };
  if (what === 'scrap') return { kind: SCRAP };
  if (what === 'cloth') return { kind: CLOTH };
  const kind = what === 'pistol' ? PISTOL : what === 'rifle' ? RIFLE : what === 'blaster' ? BLASTER : what === 'receiver' ? randomReceiver(rand) : pick(CACHE_GEAR, rand);
  return broken(kind, rand);
}
export const cacheContents = (rand: Rand) => stashContents(CACHES, rand);
export const shelterStash = (rand: Rand) => stashContents(SHELTER_STASHES, rand);
export const solarStash = (rand: Rand) => stashContents(SOLAR_STASHES, rand);

/** A loose rare part, as found on guardian ground (RARE_FINDS). */
export const rarePart = (rand: Rand): Drop => ({ kind: partKind(pick(RARE_PARTS, rand), pickTier(RARE_FINDS.tierWeights, rand)) });

// ---- where things lie --------------------------------------------------------------------------------------------

/** The scrap piles within PILE_FIND_R of the origin (shared/origin.ts): centre and how far their pieces reach. */
export function nearPiles() {
  const out: { x: number; z: number; r: number }[] = [];
  const lo = (c: number) => Math.floor((c - PILE_FIND_R) / SCRAP_CELL), hi = (c: number) => Math.floor((c + PILE_FIND_R) / SCRAP_CELL);
  for (let iz = lo(ORIGIN.z); iz <= hi(ORIGIN.z); iz++) for (let ix = lo(ORIGIN.x); ix <= hi(ORIGIN.x); ix++) {
    const ps = scrapPieces(ix, iz);
    if (!ps.length) continue;
    const x = ps.reduce((a, p) => a + p.x, 0) / ps.length, z = ps.reduce((a, p) => a + p.z, 0) / ps.length;
    if (Math.hypot(x - ORIGIN.x, z - ORIGIN.z) > PILE_FIND_R) continue;
    out.push({ x, z, r: Math.max(...ps.map((p) => Math.hypot(p.x - x, p.z - z))) });
  }
  return out;
}

/** Clear sand for a bike lying broken: no rock, stone or scrap pile's pieces near (x, z). */
function clearSand(x: number, z: number): boolean {
  if (rocksNear(x, z, 3) || stonesNear(x, z, 2)) return false;
  const ix = Math.floor(x / SCRAP_CELL), iz = Math.floor(z / SCRAP_CELL);
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    if (scrapPieces(ix + dx, iz + dz).some((p) => Math.hypot(p.x - x, p.z - z) < 4)) return false;
  }
  return true;
}

/** Where the home bike lies: by the first crashed pod (shared/pods.ts, POD_BIKE_SPOTS), on clear sand in plain view;
 *  with no pods (the dev lab), out in front of where you start, off the middle a little. The same spot every time. */
export function homeBikeSpot() {
  if (PODS.length) for (const [lx, lz] of POD_BIKE_SPOTS) {
    const p = podToWorld(PODS[0], lx, lz);
    if (clearSand(p.x, p.z)) return p;
  }
  for (const d of [22, 28, 34, 16, 42]) for (const a of [0.35, -0.35, 0.6, -0.6, 0, 0.9, -0.9]) {
    const x = LAB_SPAWN.x + Math.sin(a) * d, z = LAB_SPAWN.z + Math.cos(a) * d;
    if (clearSand(x, z)) return { x, z };
  }
  return { x: LAB_SPAWN.x + 8, z: LAB_SPAWN.z + 20 };
}

/** How far apart the arrivals' bikes lie from each other and from anything else lying or standing there (m). */
const ARRIVAL_BIKE_GAP = 3.5;

/** The spots round pod `pod` (shared/pods.ts) where something may lie, ring by ring outward from 6 m, ahead of the pod
 *  first (in view from its hatch, alternating left and right): on clear sand off the pod's hull and furrow, its machine
 *  and its loot. Each with the heading it lies at. None with no pods (the dev lab). */
function* podRing(pod: number): Generator<{ x: number; z: number; heading: number }> {
  if (!PODS.length) return;
  const p = PODS[((pod % PODS.length) + PODS.length) % PODS.length];
  const offPod = (lx: number, lz: number) => Math.hypot(lx - POD_MACHINE_SPOT[0], lz - POD_MACHINE_SPOT[1]) > 4 &&
    POD_LOOT_SPOTS.every(([sx, sz]) => Math.hypot(lx - sx, lz - sz) > 2.5);
  for (let ring = 0; ring < 9; ring++) {
    const r = 6 + ring * 2.5, n = Math.floor((2 * Math.PI * r) / ARRIVAL_BIKE_GAP);
    for (let i = 0; i < n; i++) {
      // From straight ahead (+Z, pod-local), alternating left and right round the ring.
      const k = Math.ceil(i / 2) * (i % 2 ? 1 : -1), a = (k * 2 * Math.PI) / n + (ring % 2) * (Math.PI / n);
      const lx = Math.sin(a) * r, lz = Math.cos(a) * r;
      const w = podToWorld(p, lx, lz);
      if (nearPod(w.x, w.z, 2) || onPodGround(w.x, w.z, 0.5) || !offPod(lx, lz) || !clearSand(w.x, w.z)) continue;
      yield { ...w, heading: a + 1.3 };
    }
  }
}

/** Where a newly arrived player's own broken motorcycle lies (HOME_BIKE; the first player's is the home bike itself):
 *  round their pod `pod` (shared/pods.ts podOf, podRing), ARRIVAL_BIKE_GAP from everything in `taken` (the vehicles and
 *  placed things there now). Null with no pods (the dev lab). The same spot for the same `taken`. */
export function arrivalBikeSpot(pod: number, taken: { x: number; z: number }[]): { x: number; z: number; heading: number } | null {
  const free = (x: number, z: number) => taken.every((t) => Math.hypot(t.x - x, t.z - z) >= ARRIVAL_BIKE_GAP);
  let last: { x: number; z: number } | null = null;
  for (const w of podRing(pod)) {
    last = w;
    if (free(w.x, w.z)) return w;
  }
  return last && { x: last.x, z: last.z, heading: 0.6 };
}

/** Where a dead player's vehicle is brought to stand, in the safe area round their pod `pod` (shared/safeAreas.ts,
 *  server/vehicles.ts rescue): as an arrival's bike lies (podRing), with the spot `trail` m behind it (its cart's axle;
 *  0: no cart) on clear sand off the pod too, both ARRIVAL_BIKE_GAP from everything in `taken`; with no pods (the dev
 *  lab), round where you start. Null with nowhere free. */
export function safeParking(pod: number, taken: { x: number; z: number }[], trail: number): { x: number; z: number; heading: number } | null {
  const free = (x: number, z: number) => taken.every((t) => Math.hypot(t.x - x, t.z - z) >= ARRIVAL_BIKE_GAP);
  const fits = (w: { x: number; z: number; heading: number }) => {
    if (!free(w.x, w.z)) return false;
    if (!trail) return true;
    const x = w.x + Math.sin(w.heading) * trail, z = w.z + Math.cos(w.heading) * trail; // (forward is (−sin, −cos))
    return clearSand(x, z) && !nearPod(x, z, 2) && !onPodGround(x, z, 0.5) && free(x, z);
  };
  for (const w of podRing(pod)) if (fits(w)) return w;
  if (PODS.length) return null;
  for (const d of [8, 12, 16, 20, 24]) for (let i = 0; i < 16; i++) {
    const a = Math.ceil(i / 2) * (i % 2 ? 0.4 : -0.4) + Math.PI; // (behind where you start first: the lab's rows are ahead)
    const x = LAB_SPAWN.x + Math.sin(a) * d, z = LAB_SPAWN.z + Math.cos(a) * d;
    const w = { x, z, heading: a + Math.PI / 2 };
    if (clearSand(x, z) && fits(w)) return w;
  }
  return null;
}

/** Where the world's cart stands (shared/cart.ts, server/vehicles.ts settleCart: pod 0, the first) or, before there was
 *  one cart, a player's: by the pod as an arrival's bike lay (arrivalBikeSpot, clear of `taken`: the vehicles and placed
 *  things there now, the home quad among them); with no pods (the dev lab), round where you start, behind you,
 *  ARRIVAL_BIKE_GAP from everything taken. */
export function cartSpot(pod: number, taken: { x: number; z: number }[]): { x: number; z: number; heading: number } {
  const at = arrivalBikeSpot(pod, taken);
  if (at) return at;
  const free = (x: number, z: number) => taken.every((t) => Math.hypot(t.x - x, t.z - z) >= ARRIVAL_BIKE_GAP + 1);
  for (const d of [7, 11, 15, 19]) for (let i = 0; i < 12; i++) {
    const a = Math.ceil(i / 2) * (i % 2 ? 0.45 : -0.45);
    const x = LAB_SPAWN.x + Math.sin(a) * d, z = LAB_SPAWN.z + Math.cos(a) * d;
    if (clearSand(x, z) && free(x, z)) return { x, z, heading: Math.PI + a };
  }
  return { x: LAB_SPAWN.x + 6, z: LAB_SPAWN.z + 6, heading: Math.PI };
}

/** Where a find of FINDS level `level` lies: among the debris of a crash site of that level (`sites`: the ones finds lie
 *  at), or for level 0 now and then among the pieces of a scrap pile near the origin (`piles`, nearPiles). */
export function findSpot(level: SiteLevel, sites: CrashSite[], piles: { x: number; z: number; r: number }[], rand: Rand) {
  const atLevel = sites.filter((s) => s.loot === level);
  let x = 0, z = 0;
  if (level === 0 && piles.length && rand() < PILE_ODDS) {
    const p = pick(piles, rand);
    const a = between(rand, 0, Math.PI * 2), d = between(rand, 1, p.r + 1.5);
    x = p.x + Math.sin(a) * d;
    z = p.z + Math.cos(a) * d;
  } else for (let tries = 0; tries < 20; tries++) {
    const site = pick(atLevel.length ? atLevel : sites, rand);
    const a = between(rand, 0, Math.PI * 2), d = between(rand, site.radius * 0.4, site.radius + 8);
    x = site.x + Math.sin(a) * d;
    z = site.z + Math.cos(a) * d;
    if (!overShelter(x, z, 6)) break;
  }
  return { x, z };
}

/** Where a cache lies: out in the open desert CACHE_MIN_R..CACHE_MAX_R from the origin, off the pods. */
export function cacheSpot(rand: Rand) {
  let x = 0, z = 0;
  for (let tries = 0; tries < 20; tries++) {
    const a = between(rand, 0, Math.PI * 2), d = between(rand, CACHE_MIN_R, CACHE_MAX_R);
    x = ORIGIN.x + Math.sin(a) * d;
    z = ORIGIN.z + Math.cos(a) * d;
    if (!overShelter(x, z, 10) && !nearPod(x, z, 10) && !rocksNear(x, z, 3) && !stonesNear(x, z, 1.5)) break;
  }
  return { x, z };
}

/** The shelter a new stash goes to: the one furthest short of its SHELTER_STASHES.perShelter (`lying`: stashes on
 *  each shelter's floor by id), and the spot on its floor. */
export function stashSpot(shelters: Shelter[], lying: Map<number, number>, rand: Rand) {
  const short = (s: Shelter) => SHELTER_STASHES.perShelter[s.kind] - (lying.get(s.id) ?? 0);
  const most = Math.max(...shelters.map(short));
  const s = pick(shelters.filter((s) => short(s) === most), rand);
  return { shelter: s, ...shelterLootSpot(s, rand) };
}

/** The solar farm a new stash goes to: the one furthest short of SOLAR_STASHES.perFarm (`lying`: stashes at each farm by
 *  id), and the spot there. */
export function solarStashSpot(farms: SolarFarm[], lying: Map<number, number>, rand: Rand) {
  const short = (f: SolarFarm) => SOLAR_STASHES.perFarm - (lying.get(f.id) ?? 0);
  const most = Math.max(...farms.map(short));
  const f = pick(farms.filter((f) => short(f) === most), rand);
  return { farm: f, ...solarLootSpot(f, rand) };
}

/** Something lying about the crashed pods (POD_LOOT): what its kit is shortest of, given how many of each kit entry lie
 *  there (`lying`, by podKitKey; ties and no count: by the kit's shares): scrap, cloth, the pod's
 *  console or its power box (carried machines, whole). */
export type PodKitKey = keyof typeof POD_LOOT.kit;
const POD_KEYS = Object.keys(POD_LOOT.kit) as PodKitKey[];
export const podFind = (rand: Rand, lying?: Partial<Record<string, number>>): Drop => {
  let what: PodKitKey;
  if (lying) {
    const short = (k: PodKitKey) => POD_LOOT.kit[k] - (lying[k] ?? 0);
    const most = Math.max(...POD_KEYS.map(short));
    what = pickOdds(Object.fromEntries(POD_KEYS.filter((k) => short(k) === most).map((k) => [k, POD_LOOT.kit[k]])) as Record<PodKitKey, number>, rand);
  } else what = pickOdds(POD_LOOT.contents, rand);
  return { kind: what === 'cloth' ? CLOTH : what === 'scrap' ? SCRAP : what };
};
/** What an item lying about the pods counts as: its POD_LOOT kit entry, or its own kind (left from an older kit: wiring,
 *  a canteen, a battery or bearing; not the kit's, so it's surplus, server/loot.ts). */
export const podKitKey = (kind: string): string => (partOf(kind) ? partOf(kind)!.part : kind);
/** Is `key` (podKitKey) an entry of the pods' kit? */
export const inPodKit = (key: string): key is PodKitKey => key in POD_LOOT.kit;
export const podFindSpot = (rand: Rand) => podLootSpot(rand);

/** A find of FINDS kind `kind` (a broken piece of gear), or a loose rare part. */
export const findContents = (kind: string, rand: Rand): Drop => (kind in FINDS ? broken(kind, rand) : rarePart(rand));

// ---- what killed things leave -------------------------------------------------------------------------------------

/** `sp.min..sp.max` parts of a Spoils table (with its odds), plus `extra`. */
function spoils(sp: { odds: number; min: number; max: number; parts: string[]; tierWeights: TierWeights }, rand: Rand, extra = 0): Drop[] {
  const n = rand() < sp.odds ? sp.min + Math.floor(rand() * (sp.max - sp.min + 1)) + extra : 0;
  const out: Drop[] = [];
  for (let i = 0; i < n; i++) out.push({ kind: partKind(pick(sp.parts, rand) as never, pickTier(sp.tierWeights, rand)) });
  return out;
}

const scrapHeap = (r: { min: number; max: number }, rand: Rand): Drop[] =>
  Array.from({ length: r.min + Math.floor(rand() * (r.max - r.min + 1)) }, () => ({ kind: SCRAP }));

/** The wiring a killed `kind` always leaves (WIRING_DROPS); no dice. */
const wiring = (kind: keyof typeof WIRING_DROPS): Drop[] => Array.from({ length: WIRING_DROPS[kind] }, () => ({ kind: WIRING }));

/** A killed walker or downed drone (KILL_SPOILS): its own part maybe (RELIC_DROPS), a broken receiver now and then, its spoils,
 *  its wiring. */
export function killDrops(kind: 'guardian' | 'crawler' | 'drone', rand: Rand): Drop[] {
  const out: Drop[] = [];
  if (rand() < RELIC_DROPS[kind].odds) out.push({ kind: RELIC_DROPS[kind].kind });
  if (rand() < RECEIVER_DROPS[kind]) out.push(broken(randomReceiver(rand), rand));
  return [...out, ...spoils(KILL_SPOILS[kind], rand), ...wiring(kind)];
}

/** A killed runner: its relic maybe (RELIC_DROPS), a broken receiver now and then, its drive parts (RUNNER_SPOILS), the
 *  armed one's gun parts maybe (RUNNER_GUN_SPOILS), its wiring. */
export function runnerDrops(armed: boolean, rand: Rand): Drop[] {
  const out: Drop[] = [];
  if (rand() < RELIC_DROPS.runner.odds) out.push({ kind: RELIC_DROPS.runner.kind });
  if (rand() < RECEIVER_DROPS.runner) out.push(broken(randomReceiver(rand), rand));
  out.push(...spoils(RUNNER_SPOILS, rand));
  if (armed) out.push(...spoils(RUNNER_GUN_SPOILS, rand));
  return [...out, ...wiring('runner')];
}

/** A killed warden: its relic maybe (RELIC_DROPS), a broken receiver now and then, its parts (WARDEN_SPOILS), its
 *  wiring. */
export function wardenDrops(rand: Rand): Drop[] {
  const out: Drop[] = [];
  if (rand() < RELIC_DROPS.warden.odds) out.push({ kind: RELIC_DROPS.warden.kind });
  if (rand() < RECEIVER_DROPS.warden) out.push(broken(randomReceiver(rand), rand));
  out.push(...spoils(WARDEN_SPOILS, rand));
  return [...out, ...wiring('warden')];
}

/** A nest's spiderling: a small part now and then (SPIDERLING_SPOILS), a bit of scrap sometimes. */
export function spiderlingDrops(rand: Rand): Drop[] {
  const out = spoils(SPIDERLING_SPOILS, rand);
  if (rand() < SPIDERLING_SCRAP_ODDS) out.push({ kind: SCRAP });
  return out;
}

/** A downed jet's loose things (its engines are machines, shared/jetcrash.ts): the drone's parts (one more if `soft`: jammed
 *  down whole), the transponder maybe, a broken receiver now and then, scrap off the airframe, its wiring. */
export function jetDrops(kind: JetKind, soft: boolean, rand: Rand): Drop[] {
  const out: Drop[] = kind === 'drone' ? spoils({ ...DRONE_JET_SPOILS, odds: 1 }, rand, soft ? 1 : 0) : [];
  if (rand() < JET_RELIC_ODDS) out.push({ kind: RELIC_DROPS.drone.kind });
  if (rand() < RECEIVER_DROPS.jet) out.push(broken(randomReceiver(rand), rand));
  return [...out, ...scrapHeap(JET_SCRAP, rand), ...wiring('jet')];
}

/** A killed harvester's burst hopper: ore and drive parts, a heap of scrap, a broken receiver now and then, its wiring. */
export function harvesterDrops(rand: Rand): Drop[] {
  const out = [...spoils({ ...HARVESTER_SPOILS, odds: 1 }, rand), ...scrapHeap(HARVESTER_SCRAP, rand)];
  if (rand() < RECEIVER_DROPS.jet) out.push(broken(randomReceiver(rand), rand));
  return [...out, ...wiring('harvester')];
}

/** A killed boss: its own part (RELICS), its spoils and its wiring. */
export function bossDrops(kind: BossKind, rand: Rand): Drop[] {
  const relic = RELICS[kind];
  return [...(relic ? [{ kind: relic }] : []), ...spoils({ ...BOSS_SPOILS[kind], odds: 1 }, rand), ...wiring(kind)];
}
