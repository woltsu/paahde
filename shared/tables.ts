// Every loot table and crafting recipe in one place, to tune without hunting through the code. Plain data only: the
// code that rolls them lives where it always did (named above each table). Shared by client and server, so a change
// here reaches both on the next deploy.
//
// Tier weights are relative odds per tier (scrap, basic, quality, space): { scrap: 3, basic: 1 } is 3 to 1, and a
// tier left out or 0 never comes up. Part ids are shared/salvage.ts PartId (battery, motor, heatsink, compute,
// uranium, coil, impeller, bearing, gear, valve, relay); an item of a part is "<part>_<tier>" (shared/items.ts).
//
// Machine and wreck contents are rolled from a seed on both sides (shared/parts.ts rollParts): changing their yields
// changes what is inside every machine in the world, including half-stripped ones, which can leave a part someone has
// already taken back in place. Fine between sessions; just be aware.
import type { LootLevel, SiteLevel } from './crashsites.ts';
import type { ShelterKind } from './shelters.ts';
import type { ComponentKind, PartId, SalvageId, SalvageYield, Tier } from './salvage.ts';
import { TEXT } from './text.ts';

export type TierWeights = Partial<Record<Tier, number>>;
type Loot = { yields: SalvageYield[]; tierWeights: TierWeights };

// ---------------------------------------------------------------------------------------------------------------
// Crafting at the workbench (shared/crafting.ts). The id is the item kind it makes. An ingredient is any item of a
// part (any tier; the worst is used first) or one of a list of item kinds.

export type IngredientSpec = { label: string; n: number } & ({ part: PartId } | { kinds: string[] });

const SCRAP = (n: number): IngredientSpec => ({ label: TEXT.items.scrap, n, kinds: ['scrap'] });
const CLOTH = (n: number): IngredientSpec => ({ label: TEXT.items.cloth, n, kinds: ['cloth'] });
const WIRING = (n: number): IngredientSpec => ({ label: TEXT.items.wiring, n, kinds: ['wiring'] });

/** Scrap for taking machines apart (server/crash.ts): every step done gives `step`, a module that comes off (all its outer steps) `module`
 *  more, a piece taken apart on the ground (all its inner steps) `piece` more. The frame left when everything is out is mashed to scrap
 *  for `machine` plus `perModule` for each module it had; at the disassembly table a machine can also be scrapped unfinished, and every
 *  part still on it (destroyed) adds `perPartLeft`. Scrap is the crafting metal, so this is the economy's tap. */
export const SCRAP_REWARD = { step: 1, module: 2, piece: 2, machine: 6, perModule: 1, perPartLeft: 2 };

export const RECIPE_TABLE: Record<string, IngredientSpec[]> = {
  // (The plant bed and UV lamp aren't crafted for now: growing doesn't fit the game yet. Their code is still in
  // shared/garden.ts; to bring them back: plant_bed: [SCRAP(2), CLOTH(2)], uv_lamp: [SCRAP(2), WIRING(1)].)
  // The plain metal parts, hammered out of scrap: Scrap tier only, so better ones still come from salvage. The
  // electrics (motor, battery, relay, compute, uranium) can't be made.
  gear_scrap: [SCRAP(3)],
  bearing_scrap: [SCRAP(2)],
  valve_scrap: [SCRAP(3)],
  heatsink_scrap: [SCRAP(4)],
  // The grinder, for seams in a machine's shell: a motor spins the disc through a pair of gears, a battery drives it.
  grinder: [{ label: TEXT.parts.motor, n: 1, part: 'motor' }, { label: TEXT.parts.battery, n: 1, part: 'battery' }, { label: TEXT.parts.gear, n: 2, part: 'gear' }, SCRAP(3)],
  // (Tools, guns and the jammer aren't crafted: they're found broken and repaired, shared/gear.ts.)
};

/** Made by hand, anywhere: no station needed (shared/crafting.ts HAND_RECIPES, listed in the Tab inventory). The id is
 *  the item kind it makes. */
export const HAND_TABLE: Record<string, IngredientSpec[]> = {
  // The wrench, the build tool (shared/crafting.ts BUILDS): a bar of scrap, bent and beaten into shape. It puts up the
  // workbench, so it can't need one.
  wrench: [SCRAP(3)],
  // The scrap mace (shared/mace.ts): a length of pipe with a lump of junk welded on its end, bristling with bolts. The
  // weapon you have before any gun.
  scrap_mace: [SCRAP(6)],
  // A bedroll (shared/placed.ts): canvas and a blanket, a couple of scrap buckles. Where you wake up after dying.
  bedroll: [CLOTH(2), SCRAP(1)],
  // A tarp (shared/tarp.ts): canvas stitched from cloth, two scrap-pipe poles, the lines and stakes from the scraps.
  // Cheap and made by hand, no wrench: it's the first shade, from the first trip's finds round the pods. Put down from
  // the hotbar like the bedroll, picked back up whole.
  tarp: [CLOTH(3), SCRAP(2)],
};

/** The buildings, put up with the wrench (shared/crafting.ts BUILDS): only base materials (scrap, cloth, wiring), used up
 *  as it goes up. The id is the placed kind (shared/placed.ts PLACEABLES). A windmill or battery station stands with its
 *  part slots empty (shared/gear.ts built): the bearings and motor or the batteries are fitted afterwards. Taken down with the wrench,
 *  all of it comes back. */
export const BUILD_TABLE: Record<string, IngredientSpec[]> = {
  // A scrap lattice tower, a rotor of sheet-metal blades, its wiring (the bearings and the motor, its generator, go in after).
  windmill: [SCRAP(20), WIRING(4)],
  // A welded rack for six cells, a charger wound with wiring, a tarp over it (the batteries go in after).
  battery_station: [SCRAP(12), WIRING(3), CLOTH(2)],
  // Lengths of scrap pipe welded up, a crossarm, an insulator (the lines between are wiring too, shared/wires.ts).
  power_pole: [SCRAP(8)],
  // A scrap mast with a lamp head, its wiring (the battery goes in after).
  beacon_light: [SCRAP(6), WIRING(2)],
  // A taller scrap mast with an arm, a floodlight on its end, its wiring (the battery goes in after).
  light_pole: [SCRAP(8), WIRING(2)],
  // Casing and riser pipe of scrap, a tank on a stand, a control box, the cable down the bore (the pump's parts go in after).
  well: [SCRAP(12), WIRING(3)],
};

/** What the buildings the cart replaced took (docs/cart.md): no longer built, but ones still standing in older worlds
 *  work, and give this back when taken down with the wrench (shared/crafting.ts buildCost). */
export const RETIRED_BUILD_TABLE: Record<string, IngredientSpec[]> = {
  // A scrap bench with a pegboard, a lamp wired in (shared/stations.ts: repairs and recipes).
  workbench: [SCRAP(6), WIRING(1)],
  // A heavy slatted steel table with a vise, a hand-cranked grinder, a tarp for the parts (shared/crash.ts tables).
  dismantle_bench: [SCRAP(8), CLOTH(1)],
  // A scrap box lined with cloth, its lid on a hinge (shared/storage.ts: CHEST_COLS × CHEST_ROWS, shared).
  storage_chest: [SCRAP(8), CLOTH(2)],
};

/** The cart's levels (shared/cart.ts, docs/cart.md), raised with the wrench by your own parked cart from the build menu
 *  (shared/crafting.ts CART_UPGRADES, server/vehicles.ts upgrade): level → its base materials, used up as it goes on.
 *  Never given back (the cart isn't taken down). */
export const CART_TABLE: Record<number, IngredientSpec[]> = {
  // Shade: a tarp's worth of canvas (HAND_TABLE.tarp) on two scrap poles that swing up off the bed, the corner
  // stabilisers that let down to hold it still.
  1: [CLOTH(3), SCRAP(4)],
  // Workshop: the fold-out sides, a workbench on one and a dismantling table on the other (the two benches' scrap,
  // RETIRED_BUILD_TABLE.workbench and .dismantle_bench, less the frame they share with the cart; a tarp for the parts).
  // No wiring: the table is what gets the first wiring out of the machines (the pod's console and power box, POD_LOOT),
  // so the beginning can't need it before.
  2: [SCRAP(12), CLOTH(1)],
};

// ---------------------------------------------------------------------------------------------------------------
// Taking things apart (shared/parts.ts rollParts). Each yield rolls min..max of that part, each at a tier from
// tierWeights. Keep the order of yields: the rolls go in order, so inserting one reshuffles everything after it.

/** Salvage wrecks out in the desert (shared/salvage.ts SALVAGE), carried home. `weight`: odds of a wreck being this kind. */
export const SALVAGE_LOOT: Record<SalvageId, Loot & { weight: number }> = {
  vehicle_frame: {
    yields: [
      { part: 'battery', min: 1, max: 3 },
      { part: 'motor', min: 1, max: 2 },
      { part: 'heatsink', min: 1, max: 2 },
      { part: 'coil', min: 0, max: 2 },
    ],
    tierWeights: { scrap: 3, basic: 4, quality: 2, space: 0.2 },
    weight: 4,
  },
  water_jet: {
    yields: [
      { part: 'battery', min: 1, max: 2 },
      { part: 'motor', min: 1, max: 2 },
    ],
    tierWeights: { scrap: 6, basic: 3, quality: 0.5 },
    weight: 3,
  },
  // Rare, the valuable one.
  warp_core: {
    yields: [
      { part: 'compute', min: 1, max: 3 },
      { part: 'heatsink', min: 2, max: 3 },
      { part: 'uranium', min: 1, max: 2 },
    ],
    tierWeights: { basic: 1, quality: 4, space: 6 },
    weight: 0.6,
  },
  ai_control: {
    yields: [
      { part: 'heatsink', min: 1, max: 3 },
      { part: 'compute', min: 2, max: 4 },
      { part: 'coil', min: 0, max: 1 },
    ],
    tierWeights: { scrap: 1, basic: 3, quality: 4, space: 1.5 },
    weight: 2,
  },
};

/** Crash-site machines (shared/salvage.ts COMPONENTS). Their tierWeights are then scaled by the site's LEVEL_TIERS. */
export const COMPONENT_LOOT: Record<ComponentKind, Loot> = {
  pump_housing: {
    yields: [
      { part: 'motor', min: 1, max: 1 },
      { part: 'bearing', min: 1, max: 2 },
      { part: 'valve', min: 0, max: 1 },
      { part: 'relay', min: 0, max: 1 },
    ],
    tierWeights: { scrap: 5, basic: 3, quality: 1, space: 0.1 },
  },
  jet_engine: {
    yields: [
      { part: 'motor', min: 1, max: 1 },
      { part: 'gear', min: 1, max: 2 },
      { part: 'bearing', min: 1, max: 2 },
      { part: 'compute', min: 1, max: 1 },
      { part: 'heatsink', min: 0, max: 1 },
      { part: 'coil', min: 1, max: 1 },
      { part: 'valve', min: 1, max: 1 },
      { part: 'relay', min: 0, max: 1 },
    ],
    tierWeights: { scrap: 2, basic: 4, quality: 3, space: 0.6 },
  },
  robot_arm: {
    yields: [
      { part: 'motor', min: 1, max: 1 },
      { part: 'gear', min: 2, max: 3 },
      { part: 'bearing', min: 1, max: 2 },
      { part: 'compute', min: 1, max: 1 },
      { part: 'heatsink', min: 0, max: 1 },
      { part: 'coil', min: 0, max: 1 },
      { part: 'relay', min: 0, max: 1 },
    ],
    tierWeights: { scrap: 1, basic: 3, quality: 4, space: 1.5 },
  },
  control_cabinet: {
    yields: [
      { part: 'relay', min: 1, max: 2 },
      { part: 'compute', min: 1, max: 1 },
      { part: 'heatsink', min: 0, max: 1 },
      { part: 'coil', min: 1, max: 1 },
      { part: 'battery', min: 1, max: 1 },
    ],
    tierWeights: { scrap: 3, basic: 4, quality: 2, space: 0.3 },
  },
  // The starter machines of the scrap fields (level 0): between them everything the first gear needs (canteen:
  // valve; telescope: gear, bearing; backpack: gear; laser pistol: coil).
  winch: {
    yields: [
      { part: 'gear', min: 1, max: 2 },
      { part: 'bearing', min: 1, max: 1 },
    ],
    tierWeights: { scrap: 6, basic: 3, quality: 0.3 },
  },
  solenoid_valve: {
    yields: [
      { part: 'valve', min: 1, max: 1 },
      { part: 'coil', min: 0, max: 1 },
    ],
    tierWeights: { scrap: 6, basic: 3, quality: 0.3 },
  },
  beacon: {
    yields: [
      { part: 'battery', min: 1, max: 1 },
      { part: 'coil', min: 1, max: 1 },
    ],
    tierWeights: { scrap: 6, basic: 3, quality: 0.3 },
  },  // Torn out of the crashed pod (POD_LOOT): the first wiring (coils unwind into it, shared/parts.ts UNTIERED) and the
  // first bike's battery. Taken apart on the cart's dismantling table, which needs no wiring.
  pod_console: {
    yields: [
      { part: 'coil', min: 1, max: 2 },
    ],
    tierWeights: { scrap: 6, basic: 3, quality: 0.3 },
  },
  pod_powerbox: {
    yields: [
      { part: 'battery', min: 1, max: 1 },
      { part: 'coil', min: 1, max: 1 },
    ],
    tierWeights: { scrap: 6, basic: 3, quality: 0.3 },
  },
  // The pod's equipment bay (shared/pods.ts podSites), stripped where it lies: what the quad by the pods is missing (its
  // battery and bearing, HOME_BIKE) and the first wiring. Keep the order: battery, bearing, coil.
  pod_bay: {
    yields: [
      { part: 'battery', min: 1, max: 1 },
      { part: 'bearing', min: 1, max: 1 },
      { part: 'coil', min: 1, max: 2 },
    ],
    tierWeights: { scrap: 6, basic: 3, quality: 0.3 },
  },
};

/** Which machines lie at each crash-site loot level (0 scrap fields, 0.5 outposts: crawler ground out among the scrap
 *  fields, 1 crawler ground, 2 guardian ground; shared/crashsites.ts LootLevel), relative odds.
 *  Each site has one large machine (carry: false) and a few small ones; each is picked from its own size. */
export const LEVEL_KINDS: Record<LootLevel, Partial<Record<ComponentKind, number>>> = {
  0: { winch: 3, solenoid_valve: 3, beacon: 3 },
  // Outposts: the starter machines still lie about, with now and then a crawler-ground one.
  0.5: { pump_housing: 3, winch: 2, solenoid_valve: 2, beacon: 2, control_cabinet: 1, robot_arm: 0.5 },
  1: { control_cabinet: 3, robot_arm: 2, beacon: 1, pump_housing: 3 },
  // (jet engines come off downed jets, shared/jetcrash.ts; hardly ever lie at a crash site)
  2: { robot_arm: 3, control_cabinet: 2, jet_engine: 0.15, pump_housing: 1 },
};

/** Multipliers on a machine's tierWeights by crash-site loot level. Machines carried home roll at level 1. */
export const LEVEL_TIERS: Record<LootLevel, Record<Tier, number>> = {
  0: { scrap: 1, basic: 1, quality: 0.2, space: 0 },
  0.5: { scrap: 1, basic: 1, quality: 0.5, space: 0.1 },
  1: { scrap: 1, basic: 1, quality: 1, space: 1 },
  2: { scrap: 0.2, basic: 0.6, quality: 2.5, space: 5 },
};

// ---------------------------------------------------------------------------------------------------------------
// Things lying in the world (server/loot.ts).

/** Broken gear lying around at once, and the crash-site loot level it lies at (level-0 finds also lie at scrap piles;
 *  outposts hold none). Vehicles (the motorcycle, shared/vehicles.ts) lie there as vehicles, repaired where they lie
 *  (server/vehicles.ts): as many broken ones as this, a new one coming a while after one is stood up. */
export const FINDS: Record<string, { n: number; level: SiteLevel }> = {
  canteen: { n: 7, level: 0 }, spyglass: { n: 5, level: 0 }, backpack: { n: 7, level: 0 },
  motorcycle: { n: 3, level: 1 }, storm_detector: { n: 2, level: 1 }, wristpad: { n: 2, level: 1 },
  // The shield plate (shared/gear.ts): out where things first try to kill you.
  shield: { n: 3, level: 1 },
  // The guns (shared/rifle.ts): the pistol near home, as common as the bottle (its heat sink is hammered out of scrap,
  // its wiring comes off the pod), so the first gun comes early; the rifle out on crawler ground, for the guardians.
  laser_pistol: { n: 8, level: 0 }, laser_rifle: { n: 8, level: 1 },
  // The blaster (shared/rifle.ts BLASTER), after the rifle: out on guardian ground, where the packs and the drones are
  // thickest. (The graviton pistol is in no table at all: never found.)
  blaster: { n: 4, level: 2 },
  // The piercer (shared/rifle.ts PIERCER), after the rifle too: out on guardian ground, for the walkers' plate.
  piercer: { n: 3, level: 2 },
  // The jammer (shared/jammer.ts): out where the roaming drones and the jets first come after you.
  jammer: { n: 5, level: 1 },
  // The receivers that call the bosses (shared/bosses.ts): out on guardian ground.
  receiver_carrier: { n: 1, level: 2 }, receiver_queen: { n: 1, level: 2 }, receiver_colossus: { n: 1, level: 2 },
  receiver_worm: { n: 1, level: 2 },
};

/** One broken quad lies on the sand by the first crashed pod (server/vehicles.ts, shared/lootRoll.ts homeBikeSpot), so
 *  wheels are in sight from the first step out: one for everyone there, seating two (a rider and a passenger; before
 *  the quad, each player found a motorcycle of their own by their pod, and older worlds keep those). It has these
 *  slots fitted (scrap tier). Its battery and bearing come out of the pod's equipment bay, stripped where it lies by the pod
 *  (COMPONENT_LOOT pod_bay, shared/pods.ts podSites), so the quad can be the first thing put right. (A bearing can also be
 *  hammered out of scrap at the cart's workbench, RECIPE_TABLE bearing_scrap.) Repaired where it lies, it is whoever
 *  stood it up's (like any bike). */
export const HOME_BIKE = { fitted: ['motor'] as PartId[] };

/** Lying about the crashed pods players arrive in (shared/pods.ts, server/loot.ts): a starter kit, kept whole. `kit`: how
 *  many of each lie about them at once: enough scrap and cloth for the wrench, the cart's levels 1 and 2 (its shade, then
<<<<<<< Updated upstream
 *  its workshop: a workbench and a dismantling table, CART_TABLE), a tarp and a bedroll (HAND_TABLE), and the pod's
 *  console and power box (COMPONENT_LOOT), carried machines whose coils are the first wiring and whose battery is the
 *  first bike's. The order: wrench, the cart's levels, those two taken apart on its table, the bike (its bearing hammered
 *  out at its workbench). `once`: what lies there once per world, never laid out again when taken: all of it (nothing at
 *  spawn comes back; the scrap piles further out are where more is), as the world's one cart is built once: whoever comes
 *  later finds it built (its workbench, its table) and wakes by it, and makes their own wrench from the scrap piles. `n` and `contents` (the kit's shares, as odds) are
=======
 *  its workshop: a workbench and a dismantling table, CART_TABLE), a tarp and a bedroll (HAND_TABLE). Nothing else lies
 *  there: the parts at the pods are in their equipment bays (shared/pods.ts podSites), and an older world's console, power
 *  box and starter machine lying there are cleared on load (server/loot.ts). `once`: what lies there once per world, never laid out again when taken: all of it (nothing at
 *  spawn comes back; the scrap piles further out are where more is). `n` and `contents` (the kit's shares, as odds) are
>>>>>>> Stashed changes
 *  for whoever doesn't count what's lying (the economy simulator). */
const POD_KIT = { scrap: 22, cloth: 9 };
export const POD_LOOT = {
  kit: POD_KIT,
  n: Object.values(POD_KIT).reduce((a, b) => a + b, 0),
  contents: POD_KIT as Record<keyof typeof POD_KIT, number>,
  once: Object.keys(POD_KIT) as (keyof typeof POD_KIT)[],
};

/** Parts that only an engine gives (nothing uses them yet): never found loose. */
const ROTORS: PartId[] = ['fanrotor', 'comprotor', 'turbinerotor', 'turbinedisc', 'fuelmanifold'];

/** Loose rare parts (any part, uranium too) lying at guardian ground at once, and their tiers. */
/** `noParts`: never found this way. The impeller isn't dropped anywhere: nothing uses it. */
export const RARE_FINDS = { n: 10, noParts: ['impeller', ...ROTORS] as PartId[], tierWeights: { quality: 3, space: 1 } satisfies TierWeights };

/** Broken gear (finds and caches): each part slot is filled with these odds, by a part of these tiers (or scrap that
 *  fits); at least one slot is always left empty. */
export const BROKEN_GEAR = { filled: 0.5, tierWeights: { scrap: 7, basic: 3 } satisfies TierWeights };

/** Caches lying out in the desert: how many at once, and what is inside
 *  (relative odds: a part, some scrap, some cloth, a broken laser pistol, rifle or blaster, a piece of other broken gear, a broken boss
 *  receiver: any of shared/bosses.ts RECEIVERS). */
export const CACHES = {
  n: 60,
  contents: { part: 0.57, scrap: 0.15, cloth: 0.1, pistol: 0.04, rifle: 0.03, blaster: 0, gear: 0.11, receiver: 0.01 },
  /** A cache part: any part but these, at these tiers. */
  noParts: ['uranium', 'impeller', ...ROTORS] as PartId[],
  tierWeights: { scrap: 5, basic: 3, quality: 1.2, space: 0.25 } satisfies TierWeights,
};

/** Stashes left on the floors of the shelters (shared/shelters.ts): how many lie in each shelter by its kind (every
 *  shelter is stocked; a taken one comes back in whichever shelter is shortest), and what they are, like CACHES but
 *  richer: more gear, better parts. */
export const SHELTER_STASHES = {
  perShelter: { small: 2, deep: 3, long: 3 } satisfies Record<ShelterKind, number>,
  contents: { part: 0.36, scrap: 0.06, cloth: 0.1, pistol: 0.1, rifle: 0.06, blaster: 0, gear: 0.29, receiver: 0.03 },
  tierWeights: { scrap: 1, basic: 3, quality: 2.5, space: 0.6 } satisfies TierWeights,
};

/** Stashes left at the solar farms (shared/solarfarms.ts): how many lie at each farm (in its control shed, at the tower's
 *  foot, under its broken heliostats; a taken one comes back at whichever farm is shortest), and what they are: the
 *  richest out there, far from the start and kept by a nest of spiderlings (shared/nest.ts), the one stash a broken
 *  blaster turns up in. The farms' own stuff runs to the electrics. */
export const SOLAR_STASHES = {
  perFarm: 6,
  contents: { part: 0.46, scrap: 0.06, cloth: 0.04, pistol: 0.06, rifle: 0.07, blaster: 0.03, gear: 0.24, receiver: 0.04 },
  tierWeights: { scrap: 0.5, basic: 2, quality: 3, space: 1 } satisfies TierWeights,
};

/** A radio tower's fixtures as they're first found (shared/towers.ts, server/towers.ts): the odds each part is still
 *  fitted, near the start (`near`, the first km or two) and far out (`far`, 6 km on), and their tiers. Its battery, if
 *  there, is flat. At least one part is always gone. */
export const TOWER_PARTS = { near: 0.6, far: 0.25, tierWeights: { scrap: 6, basic: 3, quality: 0.6 } satisfies TierWeights };

// ---------------------------------------------------------------------------------------------------------------
// What a killed enemy leaves on the sand (server/world.ts dropSpoils): with `odds`, min..max parts, each a random
// one of `parts` at a tier from tierWeights.

type Spoils = { odds: number; min: number; max: number; parts: PartId[]; tierWeights: TierWeights };
const SPOILS: PartId[] = ['coil', 'battery', 'compute', 'relay', 'motor', 'bearing'];

export const KILL_SPOILS: Record<'guardian' | 'crawler' | 'drone', Spoils> = {
  guardian: { odds: 1, min: 2, max: 3, parts: SPOILS, tierWeights: { quality: 2, space: 1 } },
  crawler: { odds: 0.35, min: 1, max: 1, parts: SPOILS, tierWeights: { scrap: 1, basic: 1 } },
  drone: { odds: 1, min: 1, max: 1, parts: SPOILS, tierWeights: { basic: 1, quality: 1 } },
};

/** A killed runner (shared/runner.ts; server/world.ts dropRunnerSpoils): its drive parts, better than a crawler's; the
 *  armed one's gun gives up a coil or a battery more (RUNNER_GUN_SPOILS). Its relic, receiver and wiring odds are with
 *  the others' (RELIC_DROPS, RECEIVER_DROPS, WIRING_DROPS). */
export const RUNNER_SPOILS: Spoils = { odds: 1, min: 1, max: 2, parts: ['motor', 'bearing', 'battery', 'compute', 'relay', 'heatsink'], tierWeights: { basic: 2, quality: 2, space: 0.3 } };
export const RUNNER_GUN_SPOILS: Spoils = { odds: 0.6, min: 1, max: 1, parts: ['coil', 'battery'], tierWeights: { basic: 1, quality: 2, space: 0.5 } };

/** A killed warden (shared/warden.ts; server/world.ts dropWardenSpoils): its joints' motors and bearings, its back's
 *  battery, the cannon's coil, its brain; as good as a runner's. Relic, receiver and wiring odds with the others'. */
export const WARDEN_SPOILS: Spoils = { odds: 1, min: 2, max: 3, parts: ['motor', 'bearing', 'battery', 'coil', 'compute', 'relay'], tierWeights: { basic: 2, quality: 2, space: 0.4 } };

/** A solar farm nest's spiderling (shared/nest.ts), of which there are dozens: now and then a small part or a bit of
 *  scrap off it, no wiring (server/world.ts dropNestSpoils). */
export const SPIDERLING_SPOILS: Spoils = { odds: 0.12, min: 1, max: 1, parts: SPOILS, tierWeights: { scrap: 2, basic: 1 } };
export const SPIDERLING_SCRAP_ODDS = 0.2;

/** A downed jet's crash site (server/world.ts jetCame): the flying wing's engines are machines to take apart (shared/jetcrash.ts); the drone has
 *  none, its avionics and engine parts lie about instead (DRONE_JET_SPOILS, one more if it was jammed down whole). Besides, either leaves its drone
 *  transponder (what the carrier's receiver takes) with JET_RELIC_ODDS, and some scrap off the airframe. */
export const DRONE_JET_SPOILS: Spoils = { odds: 1, min: 2, max: 3, parts: ['compute', 'relay', 'coil', 'battery', 'motor', 'bearing'], tierWeights: { basic: 2, quality: 2, space: 0.3 } };
export const JET_RELIC_ODDS = 0.2;
export const JET_SCRAP = { min: 2, max: 4 };

/** A killed harvester (shared/harvester.ts; server/world.ts dropHarvesterSpoils): its burst ore hopper spills what it
 *  sifted out of the sand (uranium mostly) and its drive train lies about it; lots of scrap off the hull. */
export const HARVESTER_SPOILS: Spoils = { odds: 1, min: 4, max: 6, parts: ['uranium', 'uranium', 'uranium', 'motor', 'bearing', 'heatsink', 'relay', 'battery'], tierWeights: { basic: 2, quality: 2, space: 0.6 } };
export const HARVESTER_SCRAP = { min: 8, max: 14 };

/** Besides its spoils, a killed enemy leaves its own part with these odds: what its boss's receiver takes (shared/gear.ts). */
export const RELIC_DROPS: Record<'guardian' | 'crawler' | 'drone' | 'runner' | 'warden', { kind: string; odds: number }> = {
  guardian: { kind: 'servo_heart', odds: 0.5 },
  runner: { kind: 'servo_heart', odds: 0.15 },
  warden: { kind: 'servo_heart', odds: 0.2 },
  crawler: { kind: 'brood_gland', odds: 0.1 },
  drone: { kind: 'drone_transponder', odds: 0.1 },
};

/** Odds a killed enemy (or a downed jet) also leaves a broken boss receiver, any of shared/bosses.ts RECEIVERS. */
export const RECEIVER_DROPS: Record<'guardian' | 'crawler' | 'drone' | 'jet' | 'runner' | 'warden', number> = {
  guardian: 0.1, crawler: 0.03, drone: 0, jet: 0.05, runner: 0.05, warden: 0.05,
};

/** Wiring every killed enemy always leaves besides the rest (torn out of it: what the buildings and power lines take,
 *  BUILD_TABLE), more the bigger it is; a downed jet of either kind. Rolls no dice, so it can't reshuffle the others. */
export const WIRING_DROPS: Record<'crawler' | 'drone' | 'guardian' | 'jet' | 'harvester' | 'runner' | 'warden' | 'worm' | 'carrier' | 'colossus' | 'queen', number> = {
  crawler: 1, drone: 1, guardian: 2, jet: 2, harvester: 3, runner: 2, warden: 2, worm: 4, carrier: 3, colossus: 4, queen: 3,
};

/** A killed boss (shared/bosses.ts): min..max parts scattered over its wreck (`odds` unused: always), a uranium cell
 *  among them likely; its own part too (shared/bosses.ts RELICS). */
const BOSS_PARTS: PartId[] = [...SPOILS, 'uranium'];
export const BOSS_SPOILS: Record<'worm' | 'carrier' | 'colossus' | 'queen', Spoils> = {
  worm: { odds: 1, min: 5, max: 7, parts: BOSS_PARTS, tierWeights: { quality: 2, space: 2 } },
  carrier: { odds: 1, min: 5, max: 7, parts: BOSS_PARTS, tierWeights: { quality: 2, space: 2 } },
  colossus: { odds: 1, min: 6, max: 8, parts: BOSS_PARTS, tierWeights: { quality: 1, space: 3 } },
  queen: { odds: 1, min: 5, max: 7, parts: BOSS_PARTS, tierWeights: { quality: 2, space: 2 } },
};
