// WebSocket message shapes (JSON). `t` is the message type.
import type { Vortex } from './vortex.ts';
import type { PlayerState } from './sim.ts';
import type { Slots } from './items.ts';
import type { Loot } from './loot.ts';
import type { Corpse } from './corpse.ts';
import type { MissilePath } from './missiles.ts';
import type { Storm } from './storm.ts';
import type { Gas } from './gas.ts';
import type { Jet } from './jets.ts';
import type { JetCrash } from './jetcrash.ts';
import type { Harvester } from './harvester.ts';
import type { TossPath } from './throw.ts';
import type { Placed } from './placed.ts';
import type { Vehicle } from './vehicles.ts';
import type { PowerState } from './power.ts';
import type { Wire } from './wires.ts';
import type { BedState } from './garden.ts';
import type { BossKind, BossSnap } from './bosses.ts';
import type { ChunkData, PlayerAppearance, PlayerPose } from './network.ts';

/** What the debug menu can summon ('summon'). */
export type SummonWhat = 'guardian' | 'drone' | 'jet' | 'crawlers' | 'harvester' | 'runner' | 'runnerArmed' | 'runnerWreck' | 'warden' | 'wardenHeadless' | BossKind;

/** Wire/schema compatibility, independent of the build SHA. Bump when old clients cannot safely play. */
export const PROTOCOL_VERSION = 9;

export type ClientMsg =
  // First message after connecting. browserId is a random UUID kept in localStorage.
  // spawn: 'pod' starts beside a crashed pod's hatch instead of the saved position, 'crash' next to the nearest
  // crash site with a large machine, 'field' at the edge of the nearest scrap field, 'shelter' outside the nearest
  // shelter's door, 'canyon' on the floor of the nearest deep canyon (dev helpers, ?spawn=pod / crash / field / shelter /
  // canyon). name and color: yours, chosen in character creation on your first join (src/shell/lobby.ts); a name that fails
  // shared/names.ts checkName is refused (closed with 4422), a color that isn't 24-bit RGB keeps the one you had.
  // look: what you wear (shared/look.ts packLook), chosen on the main menu; not a look keeps the plain one.
  // spawn 'datacenter' (dev, ?spawn=datacenter): once loaded, the server moves you into that level (shared/levels.ts) the
  // way a door does, so the transition is what gets tested.
  | { t: 'hello'; protocol: number; browserId: string; name: string; color?: number; look?: number; spawn?: 'pod' | 'crash' | 'field' | 'shelter' | 'canyon' | 'datacenter' | 'beginning' }
  // F at a level's way in (shared/levels.ts entrances) or out (Level.exits): the server checks you are at one and moves
  // you ('level'), else nothing.
  | { t: 'enter' }
  // The beginning (docs/levels/tutorial.md, server/tutorial.ts): F at the pod's hatch (the relay into its panel, then in
  // and down), F at the warehouse tug (on it: shared/levels/beginning.ts TUG), or the Esc menu's skip (straight to the
  // pod in the desert).
  | { t: 'tutorial'; what: 'hatch' | 'tug' | 'skip' }
  // Debug menu (F3 → Go to level): into level `key` (shared/levels.ts LEVELS) at a spawn, or back out to the desert,
  // through the same move as a door.
  | { t: 'debugLevel'; key: string }
  // One per fixed tick: input bitmask + quantized camera yaw and pitch (shared/dig.ts quantizePitch),
  // with an increasing sequence number.
  | { t: 'input'; seq: number; input: number; yaw: number; pitch: number }
  // Pick up scrap piece i of cell (ix, iz) (shared/scrap.ts). Sent after the input it was aimed with.
  | { t: 'pickup'; ix: number; iz: number; i: number }
  // Plant or harvest the plant bed with this placed id (shared/garden.ts, shared/placed.ts).
  | { t: 'tend'; bed: number }
  // Put down the placeable item in bag slot `slot` (shared/placed.ts) at floor point (x, z) with turn rot
  // (0/1). The server checks the item, reach and placeError(), then answers 'items' (bag) and broadcasts
  // 'placed'; a refusal gets a 'notice'.
  | { t: 'place'; slot: number; x: number; z: number; rot: number }
  // String a power line (shared/wires.ts) from placed thing `a`'s connector to `b`'s with the wiring in bag slot `slot`
  // in hand (what it takes by its length comes out of the bag), or take down the wire between them (the wiring back). Answered with 'items' (bag) and a broadcast 'wires', or a 'notice'.
  | { t: 'wire'; slot: number; a: number; b: number }
  // Pick a placed thing back up into the bag (reach, room in the bag), or take a building down with the wrench (what it
  // was built of, its parts and its wires' wiring into the bag, all of it or nothing). A bed's crop is lost.
  | { t: 'unplace'; id: number }
  // F on a bedroll in reach: it becomes your spawn point, or stops being it (server/placed.ts toggleSpawn).
  | { t: 'spawnToggle'; id: number }
  // Put up building `kind` (shared/crafting.ts BUILDS) with the wrench, its materials from the bag. Answered like 'place'.
  | { t: 'build'; kind: string; x: number; z: number; rot: number }
  // Set beacon `id`'s light to colour `color` (shared/placed.ts BEACON_COLORS index; in reach). Answered with a broadcast
  // 'placed' (and its box), or a 'notice'.
  | { t: 'beaconColor'; id: number; color: number }
  // Vehicles (shared/vehicles.ts): stand up broken vehicle `id` once every part slot is filled (in reach), or start
  // getting on working vehicle `id` (in reach, nobody on it): the server moves you onto it and starts the mount
  // (shared/sim.ts). Answered with 'vehicles', or a 'notice'.
  | { t: 'repairVehicle'; id: number }
  | { t: 'mount'; id: number }
  // Let the cart `id` go from the bike or quad it's linked to (shared/cart.ts): on foot, at its tongue. Answered with
  // 'vehicles', or a 'notice'. (Hitching has no message: backing the bike up to it does, server/vehicles.ts tryHitch.)
  | { t: 'unhitch'; id: number }
  // The parked cart `id` (anyone's; in reach, on foot): unfold it (`open`; not while it's linked to a bike) or pack it, the
  // cart key looking at it; or raise it a level with the wrench in the bag (the build menu; shared/crafting.ts
  // CART_UPGRADES, its materials from the bag). Answered with 'vehicles' (and the bag), or a 'notice'.
  | { t: 'unfoldCart'; id: number; open: boolean }
  | { t: 'upgradeCart'; id: number }
  // Craft a recipe at the workbench (shared/crafting.ts RECIPES id): reach checked, ingredients used up from
  // the bag, answered with 'items' (got: what was made) or a 'notice'.
  | { t: 'craft'; recipe: string }
  // Debug menu: move the shared day/night clock by changing the wall-clock epoch.
  // epoch null = back to the real clock.
  | { t: 'setEpoch'; epoch: number | null }
  // Survival (shared/water.ts): one sip from the canteen finished (sent when the ~1.2 s drink completes).
  // The server checks sips > 0, the drink cooldown and that you are not mid-respawn, then answers 'water'.
  | { t: 'drink' }
  // Refill the canteen at a pump or a running well (sent when the fill completes). The server checks you are at one
  // (shared/wells.ts waterAt with FILL_SLACK) and answers 'water'.
  | { t: 'fill' }
  // What's in your hands (Hands below), sent when it changes and after every 'welcome'. Cosmetic: other
  // players see it on your avatar; the drink/fill checks don't depend on it.
  // slot: the selected hotbar slot (-1 none).
  // aim: a gun (or the jammer) in hand is raised to aim; others see it shouldered along the pitch.
  | { t: 'hands'; hands: Hands; slot?: number; aim?: boolean }
  // Stall tracing (src/net/telemetry.ts → server/telemetry.ts): stalls seen since the last one, and a summary a minute.
  | { t: 'telemetry'; ev: StallEvent[]; sum?: NetSummary }
  // Debug menu: a sandstorm right here (shared/storm.ts), after the usual warning; `front`: a mega-storm front at once;
  // `gas`: poison gas (shared/gas.ts) creeping in at once, by day too.
  | { t: 'storm'; front?: boolean; gas?: boolean; vortex?: boolean }
  // Inventory (shared/items.ts, shared/storage.ts): move n (default all) of the stack in box `from` slot fi
  // to box `to` slot ti (ti -1: anywhere in it). Boxes: 'bag', 'chest<i>', 'cargo<id>', ... The server checks
  // you can open both, applies moveItem() and answers with 'items' for each box that changed.
  // `r`: lay it down turned 90° (shared/items.ts Item.r); left out, as it lies.
  | { t: 'move'; from: string; fi: number; to: string; ti: number; n?: number; r?: boolean }
  // Tidy a box (sortItems; the bag's hotbar stays put).
  | { t: 'sort'; box: string }
  // Repairs at the workbench (shared/gear.ts fitPart / unfitPart): fit the part at box `from` slot fi into
  // part slot `slot` of the item on the bench (what was there comes out), or take one out into box `to`
  // slot ti (-1: anywhere). `at`: a building's box ('bld<id>') in reach instead of the bench. Answered with
  // 'items' for each box involved (and 'placed' for a building).
  | { t: 'fit'; from: string; fi: number; slot: number; at?: string }
  | { t: 'unfit'; slot: number; to: string; ti: number; at?: string }
  // Drop one of the item in box `box` slot `slot` (not 'equip' or 'bench') on the sand in front of you: it becomes
  // loot (src 'drop') anyone can pick up. Answered with 'items' for the box (and a 'notice' if refused, e.g. in a shelter).
  | { t: 'drop'; box: string; slot: number }
  // Pick up loot (shared/loot.ts) in reach. Answered with 'items' (or a 'notice' when the bag is full).
  | { t: 'lootTake'; id: number }
  // Debug menu: bring the nearest guardian 90 m from you, a searchlight drone over you for a minute (by day too), or
  // a fixed-wing drone past you in about 15 s, a harvester crawling past (shared/harvester.ts), or a boss
  // (shared/bosses.ts) near you.
  | { t: 'summon'; what: SummonWhat }
  // A shot of the gun in hand (shared/rifle.ts GUNS) from (x, y, z) to where it stopped, (ex, ey, ez). `g`/`i`: the client
  // found it hit weak point i of walker g (i -1: just its body); `d`: it hit drone d; `j`: fixed-wing
  // drone j (shared/jets.ts); `h`/`hi`: intake core hi of harvester h (shared/harvester.ts; hi -1: its hull);
  // `b`/`bi`: weak point bi of boss b (shared/bosses.ts; bi -1: its hull); `n`: a solar farm nest's spiderling n
  // (shared/nest.ts); `r`/`ri`: weak point ri of runner r (shared/runner.ts RP_*; ri -1: its hull); `w`/`wi`: weak point wi of
  // warden w (shared/warden.ts WP_*; wi -1: its plate). A hull's plate turns every gun but the graviton pistol (shared/rifle.ts bites): a hull hit only
  // angers, or with that gun kills. The server checks the gun is in hand, its reach, the rate and that the shot ended at
  // what it claims, deals the gun's damage (the blaster's burst too, round the end point), and shows the shot to everyone
  // near ('zap').
  // Holding the jammer (shared/jammer.ts) on jet or drone `id` from the eye (x, y, z) along (dx, dy, dz), about every
  // JAM_SEND_MS while the use button is down; the server adds up the lock and brings the target down at JAM_MS.
  | { t: 'jam'; kind: 'jet' | 'drone'; id: number; x: number; y: number; z: number; dx: number; dy: number; dz: number }
  // Use button on the repaired receiver in hand (shared/bosses.ts RECEIVERS): its cell is spent and its boss called
  // ('called'), unless that boss is already about.
  | { t: 'call' }
  // A guardian's foot (client IK) came down on you (shared/guardians.ts FOOT_CRUSH_R); the server checks guardian `g`
  // is alive and near enough, and kills you ('died', cause 'guardian').
  | { t: 'stomped'; g: number }
  | { t: 'fire'; x: number; y: number; z: number; ex: number; ey: number; ez: number; g?: number; i?: number; d?: number; j?: number; h?: number; hi?: number; b?: number; bi?: number; n?: number; r?: number; ri?: number; w?: number; wi?: number }
  // Throw the scrap item in hotbar slot `slot` (shared/throw.ts) from the eye (x, y, z) along unit (dx, dy, dz). `n`:
  // the client's count of its throws, echoed in the 'toss' so it can tie its own flying junk to the server's.
  | { t: 'throw'; slot: number; n: number; x: number; y: number; z: number; dx: number; dy: number; dz: number }
  // A blow of the scrap mace in hand (shared/mace.ts) landing at (x, y, z) (or swung through the air to there). `g`/`i`:
  // the client found it landed on walker g, breaking weak point i (-1: just its body); `n`: on a solar farm nest's
  // spiderling n (shared/nest.ts). The server checks the mace, the
  // rate and the reach, breaks the point and shows the blow to everyone near ('swing').
  | { t: 'swing'; x: number; y: number; z: number; g?: number; i?: number; n?: number }
  // Debug menu: repaired gear of every kind, every part of `tier` (0 Scrap .. 3 Space-grade; for testing).
  | { t: 'debugGear'; tier?: number }
  // Debug menu: `n` of any item `kind` into the bag; gear comes with every part of `tier` (0 Scrap .. 3 Space-grade), or
  // broken (no parts) when `tier` is -1.
  | { t: 'debugGive'; kind: string; n?: number; tier?: number }
  // Debug menu: a killing blow (a guardian's laser), to try the shield plate on.
  | { t: 'debugHit' }
  // Debug menu: a motorcycle (a `quad`) on the ground 3 m in front of you, broken (found parts) or `working` (stood up,
  // Scrap parts).
  | { t: 'debugBike'; working?: boolean; quad?: boolean }
  | { t: 'debugVortexVisit' }
  | { t: 'debugSolarVisit' }
  | { t: 'debugTowerVisit' }
  | { t: 'debugCampusVisit' }
  | { t: 'debugTowerFix' }
  | { t: 'debugHeat'; off: boolean }
  // Debug menu: no random sandstorms in this world (shared by everyone) while on.
  | { t: 'debugWeather'; off: boolean }
  // Debug menu → Scenarios (world-state snapshots, server/snapshot.ts; the dev server's test world only): the snapshots
  // there are ('snapshots'); the world as it is now saved as snapshot `id` (scenarios/<id>.json), you its protagonist;
  // the world replaced by snapshot `id`, you its protagonist (everyone is sent off with 4012 and reloads).
  | { t: 'snapshotList' }
  | { t: 'snapshotSave'; id: string; label: string; note: string }
  | { t: 'snapshotLoad'; id: string }
  // Crash-site machines (shared/crash.ts). Carry a small one home: the server checks reach and that it is still
  // there, puts it in your bag as an item (of the component's kind) and answers 'items'.
  | { t: 'crashTake'; id: string }
  // Put a carried machine (item kind) on dismantling table `at` (its session id, shared/crash.ts tables) to take it
  // apart: if the table is free, uses one up from the bag (checked against the table's reach), picks the machine's
  // seed and tells everyone ('bench'); answers 'items' either way.
  | { t: 'crashUse'; kind: string; at: string }
  // Scrap the machine on the disassembly table, finished or not (shared/machineSteps.ts frameScrap: more if parts are still on it,
  // which are destroyed): the scrap goes in your bag, if it all fits, and the table is free ('bench' to everyone, 'items' to you).
  | { t: 'benchScrap'; at: string }
  // Mash the frame of a stripped field machine to scrap (siteScrap, below): the server checks that nothing is left on it, pays and
  // the site is spent ('crashSpent'). Not allowed on a machine with parts or steps left.
  // Large crash sites, and the table (id 'bench'), are worked on together. Join/leave the session; report a step
  // done or take a part (first one wins: its item goes in your bag, answered with
  // 'siteTook' and 'items'). Step numbers are indexes into the machine the seed builds (src/teardown/junk.ts),
  // part numbers into machineParts() (shared/machine.ts), the same on every client and the server.
  // Dev test lab only (shared/lab.ts): put a lab machine (or, without an id, all of them) back together.
  | { t: 'labReset'; id?: string }
  | { t: 'siteJoin'; id: string }
  | { t: 'siteLeave'; id: string }
  | { t: 'siteDone'; id: string; i: number }
  | { t: 'siteTake'; id: string; i: number }
  | { t: 'siteScrap'; id: string }
  // A chat line (Enter, src/ui/chat.ts). The server trims it to CHAT_MAX, drops empty ones and rate-limits, then sends
  // it to everyone as 'chat'.
  | { t: 'chat'; text: string }
  // Loaded: visible to others and mortal from now on (src/shell/joinGate.ts). Sent again after every 'welcome'.
  | { t: 'ready' };

/** A death, as chat shows it (ServerMsg 'obituary'). */
/** How a world is doing, for the main menu's lists and the lobby (server/index.ts): its name, public (in the browser)
 *  or not, locked (password), most players at once, and for your own games (POST api/worlds/mine) your name and colour there
 *  and how long you've played (ms). */
export type WorldStats = {
  id: string; name: string; public: boolean; locked: boolean; max: number; created: number; // Date.now() it was made
  lives: number; beaten: number; players: number; online: number;
  you?: string; color?: number; played?: number;
};
export type Obituary = { t: 'obituary'; id: number; color: number; name: string; cause: DeathCause; at: number };
/** Deaths sent to a player as they join (the newest). */
export const OBITUARY_KEEP = 12;

/** Longest chat line (characters). */
export const CHAT_MAX = 160;
/** Longest player name (characters). */
export const NAME_MAX = 20;

/** The job on the disassembly table: which carried machine, its seed (picked by the server), progress so far. */
export type BenchJob = { kind: string; seed: number; done: number[]; taken: number[] };

// 0 empty hands, 1 holding the canteen, 2 drinking from it, 3 filling it at the pump,
// 4 the grinder's disc running, 5 the grinder cutting (touching something hard); others hear it (src/audio/grinderSound.ts).
export type Hands = 0 | 1 | 2 | 3 | 4 | 5;

// pitch: the player's quantized camera pitch (pitchFromQ in shared/dig.ts), so remote avatars can
// tilt their heads.
// hands: what they're holding (Hands), omitted when empty.
// item: the kind of the item in their selected hotbar slot (drawn in their hand), omitted when empty.
// aim: their gun (or jammer) is raised to aim (the 'hands' message), omitted when not.
// gear: the gear they wear and carry (shared/gear.ts wornGear | carriedGear bits), omitted when none.
// tiers: how good that gear and the item in hand are, for the look (shared/gear.ts gearTiers), omitted when all Scrap.
// down: dead, lying as a ragdoll until the respawn (shared/ragdoll.ts); the push (m/s) that threw the body, [0, 0, 0] if none.
// look: what they wear (shared/look.ts), omitted when the plain look (0).
export type PlayerSnap = PlayerState & { id: number; color: number; look?: number; pitch: number; hands?: Hands; aim?: 1; item?: string; gear?: number; tiers?: number; down?: [number, number, number] };

/** A stall the client saw (src/net/telemetry.ts), `ago` ms before it was sent, lasting `ms`:
 *  - down: no snapshots, though the server sent them on time (the network, server → us); `n` came in the burst after
 *  - up: snapshots on time, but our inputs weren't reaching the server (the network, us → server)
 *  - server: the snapshots' own server times were that far apart (the world's loop was late)
 *  - frame: our own frame took that long (the browser's main thread was busy)
 *  - reconnect: the socket closed (close `code`) and we were offline that long */
export type StallEvent = { k: 'down' | 'up' | 'server' | 'frame' | 'reconnect'; ago: number; ms: number; n?: number; code?: number };
/** The last minute on a client: round trip (input → its ack) p50/p95/max, worst snapshot gap, worst frame, average fps
 *  (all ms but fps); `hidden`: the tab was hidden some of it. */
export type NetSummary = { rtt50: number; rtt95: number; rttMax: number; gapMax: number; frameMax: number; fps: number; hidden?: boolean };

export type ServerMsg =
  // First message on every connection: the build the server is serving (dist/version.txt, 'dev' if
  // none). A client built from another SHA reloads the page to pick up the new build.
  | { t: 'version'; build: string; protocol: number }
  /** Deaths left in this world (shared/world.ts LIVES), on join, after every death and after a boss kind's first kill;
   *  0 is game over. beaten: the boss kinds killed so far (shared/bosses.ts bossBit), all of them: the world is won. */
  | { t: 'lives'; n: number; beaten: number }
  // id is a public per-connection id; the browserId is never sent to other players.
  // epoch = wall-clock ms (Unix) at server time 0, so the time of day survives server restarts.
  | { t: 'welcome'; id: number; state: PlayerState; color: number; epoch: number }
  // ack = last input seq consumed or discarded for this client; time = server clock in ms.
  // state is the complete owner simulation state. Remote poses omit private simulation fields; appearance is sent on change.
  // Sent right after the tick's terrainEdit, so terrain changes up to `ack` have already arrived.
  | { t: 'snap'; time: number; ack: number; state: PlayerState; players: PlayerPose[]; appearance?: PlayerAppearance[] }
  // Terrain: nearby whole chunks on join and entry, paced before welcome/snapshots. data is 1024 offsets or
  // [runLength, mm, ...] when rle=1. reset/done replace a prior connection's window; remove evicts far chunks.
  // Live changes group [localVertexIndex, absoluteMm, ...] by chunk. Live edits/heals may interleave with
  // a baseline; each full chunk reads current values at send time, so an older value cannot overwrite a newer edit.
  | { t: 'terrainChunks'; chunks: ({ cx: number; cz: number } & ChunkData)[]; remove?: [number, number][]; reset?: boolean; done?: boolean }
  | { t: 'terrainEdit'; chunks: [cx: number, cz: number, cells: number[]][] }
  // The wind's healing pass (shared/dig.ts heal) just ran on the server: run it on your copy too. Its changes aren't
  // sent (they touch every edited vertex every pass); it's deterministic, and later edits come as absolute values.
  | { t: 'terrainHeal' }
  // Scrap pieces picked up (taken) or respawned (back), as flat [ix, iz, i, ...] triples. On join, before
  // 'welcome', with reset: the full taken list, replacing whatever the client had. Sent before the
  // snapshot, like terrainEdit. A rejected pickup gets its piece back in a message to that player only.
  | { t: 'scrap'; taken: number[]; back: number[]; reset?: boolean }
  // The contents of an item box (shared/storage.ts BoxId): your 'bag' and 'equip' after 'welcome' and when
  // they change, every 'chest<i>' on join and to everyone when it changes. `got`: a pickup (scrap, a
  // carried machine, a part out of a machine) added this kind (for the HUD toast).
  | { t: 'items'; box: string; slots: Slots; got?: string }
  // Loot in the world (shared/loot.ts): added or changed, and removed (ids). On join, before
  // 'welcome', with reset: everything there is.
  | { t: 'loot'; add: Loot[]; remove: number[]; reset?: boolean }
  // Packs left where players died (shared/corpse.ts): new ones, and ones emptied or gone (ids), to everyone. On join,
  // with reset: all of them, each one's contents following as 'items' (box 'corpse<id>').
  | { t: 'corpses'; add: Corpse[]; remove: number[]; reset?: boolean }
  // Small crash sites whose machine has been carried off (ids), or are back. On join, before 'welcome', with reset:
  // the full taken list.
  | { t: 'crash'; taken: string[]; back: string[]; reset?: boolean }
  // Crash sites (shared/crashsites.ts ids) whose large machine has been stripped: they stop smoking and stay that
  // way. On join (with reset: the full list), then each newly spent one.
  | { t: 'crashSpent'; spent: number[]; reset?: boolean }
  // Crash sites (shared/crashsites.ts ids) someone has picked something up from (server/crash.ts visit): their smoke
  // tapers out and stays out, for everyone. On join (with reset: the full list), then each newly visited one.
  | { t: 'crashVisited'; visited: number[]; reset?: boolean }
  // A shared session was joined: what is already done (step indexes) and taken (part indexes) at that site.
  | { t: 'siteState'; id: string; done: number[]; taken: number[] }
  // On join, before 'welcome': the progress of every large site's machine that has been worked on. Kept for
  // good (server/crash.ts machine_progress); siteDone / siteTake keep it up to date, for everyone.
  | { t: 'sites'; sites: { id: string; done: number[]; taken: number[] }[] }
  // A site's machine is whole again (dev reset): forget its progress.
  | { t: 'siteReset'; id: string }
  // Scrap paid out for what you took apart (server/crash.ts): `n` in all, `dropped` of them left on the ground by the machine (your bag was full).
  | { t: 'scrapGot'; n: number; dropped: number }
  // Machines pushed along (shared/machineBoxes.ts pushedMachine): how far round their own axis (a, rad) and how far shoved (x, z, m from
  // where they lay) each that has been is, on join (with reset: all of them) and whenever one moves.
  | { t: 'siteRolls'; rolls: { id: string; a: number; x: number; z: number }[]; reset?: boolean }
  // The machine on dismantling table `id` (its session id, shared/crash.ts tables; null: the table is free). On join
  // (every table with one), and to everyone when a job starts or ends. Its steps and takes come as siteDone / siteTake
  // with the table's id.
  | { t: 'bench'; id: string; job: BenchJob | null }
  // Your siteTake was answered: ok, the part's item (`kind`, shared/items.ts) is in your bag ('items' follows);
  // or refused because your bag is full (the part stays on the machine). Lost races get siteTake instead.
  | { t: 'siteTook'; id: string; i: number; ok: boolean; reason?: 'full'; kind?: string }
  | { t: 'siteDone'; id: string; i: number }
  // Step i is done, part i went to player `by` (the public id; -1 if from before a restart). Sent to everyone.
  // Whoever is carrying the part and isn't `by` has lost it.
  | { t: 'siteTake'; id: string; i: number; by: number }
  // Every placed thing in the world (shared/placed.ts), on join (before 'welcome') and whenever it changes
  // (before the snapshot, like terrainEdit, so prediction collides with it from the same tick on).
  | { t: 'placed'; list: Placed[] }
  // Your spawn point: the bedroll you wake up at after dying (shared/placed.ts; anyone's), its id and where it lies, or
  // null for none (you wake up where players arrive). On join and whenever it changes.
  | { t: 'spawn'; id: number | null; at: { x: number; y: number; z: number } | null }
  // Every vehicle in the world (shared/vehicles.ts), on join (before 'welcome') and whenever it changes, and the ids
  // of those that are yours (stood up by you, server/vehicles.ts).
  | { t: 'vehicles'; list: Vehicle[]; mine: number[] }
  // Electricity (shared/power.ts), every POWER_SEND_MS: each windmill's output and each station's charge.
  | ({ t: 'power' } & PowerState)
  /** The radio towers alive now (shared/towers.ts ids; server/towers.ts): on join and whenever it changes. */
  | { t: 'towers'; alive: number[] }
  // Every power line (shared/wires.ts), on join and whenever one goes up or comes down.
  | { t: 'wires'; list: Wire[] }
  // Every plant bed's stage and growth (shared/garden.ts), on join and whenever one changes.
  | { t: 'garden'; beds: BedState[] }
  // A short message for this player's HUD toast (a refused place, pickup or craft).
  | { t: 'notice'; text: string }
  // A bed this player tended was planted or harvested, for the HUD toast.
  | { t: 'tended'; what: 'planted' | 'harvested' }
  // The shared clock's epoch changed (debug menu), or a setEpoch was refused and this is the real one.
  | { t: 'epoch'; epoch: number }
  // Your heat meter (0..HEAT_MAX, rounded to 0.01; full = heatstroke), canteen sips left (0..CANTEEN_SIPS),
  // whether heat is building up right now, the felt temperature (°C, 0.1; shared/temperature.ts) and
  // whether you're out of direct sun (shade, night or a shelter; shared/shade.ts). Sent after 'welcome',
  // after every drink/fill (also refused ones, so the client resyncs), when heat starts or stops building
  // or shade flips, when temp moves by 0.5 °C, and about twice a second while the meter moves.
  // maxSips: what the water bottle in your bag holds (shared/gear.ts bottleSips), 0 without one.
  | { t: 'water'; heat: number; sips: number; maxSips: number; rising: boolean; temp: number; shade: boolean }
  // You died: you lie where you fell as a ragdoll for DOWN_MS (shared/ragdoll.ts; your input is ignored), then
  // 'respawn' says the server has moved you beside the cart, to your bedroll or your pod (the next snapshot snaps you there) with no heat and a
  // full canteen; a 'water' follows. For the death screen. push: the blast's launch velocity for the body (m/s).
  // 'heat': heatstroke; 'guardian': one walked over you; 'laser': a guardian's cannon got you; 'missile': one called
  // down by a drone's searchlight landed on you (shared/missiles.ts); 'crawler': bitten once too often.
  /** `bolt`: the guardian's bolt ('shot' id) that killed, which the client draws reaching you before you fall. */
  | { t: 'died'; cause: DeathCause; push?: [number, number, number]; bolt?: number }
  /** `facing`: woken by the cart (docs/cart.md "Spawn"), the way to face it (PlayerState.facing): the camera turns there. */
  | { t: 'respawn'; facing?: number }
  // You are somewhere else now: in level `level` (shared/levels.ts), standing as `state`. A teleport (src/net/net.ts drops
  // its prediction); the client switches the stage (src/levels/stage.ts) behind a fade.
  | { t: 'level'; level: number; state: PlayerState }
  // The beginning's warehouse tug (shared/levels/beginning.ts TUG, server/tutorial.ts): where yours stands parked, on
  // entering the level and each time you get off it (while you ride it, it is where you are).
  | { t: 'tug'; x: number; z: number; heading: number }
  // The test world's snapshots (server/snapshot.ts SnapshotInfo), after 'snapshotList' or a save (`saved`: its id).
  | { t: 'snapshots'; list: { id: string; label: string; note: string; savedAt: string }[]; saved?: string }
  // A loaded snapshot's protagonist is back in: hold hotbar slot `slot` (-1: empty hands), as they did.
  | { t: 'snapshot'; slot: number }
  // Every sandstorm announced and not yet over (shared/storm.ts; times on the server clock, like snap.time), and every
  // poison gas cloud out (shared/gas.ts). Sent before 'welcome' on join and to everyone whenever a list changes.
  | { t: 'storms'; storms: Storm[]; gas: Gas[]; vortices?: Vortex[]; vortexZero?: number }
  // Every fixed-wing drone flight in the air (shared/jets.ts; times on the server clock). Like 'storms': before
  // 'welcome' on join and to everyone whenever the list changes.
  | { t: 'jets'; jets: Jet[] }
  | { t: 'jetCrashes'; list: JetCrash[]; reset?: boolean }
  // Every harvester out (shared/harvester.ts; times on the server clock): before 'welcome' on join and to everyone
  // whenever the list changes (a new one, a change of pace, a core shot out, its death).
  | { t: 'harvesters'; harvesters: Harvester[] }
  // Guardians and night drones (shared/guardians.ts) within reach, about 10 times a second, at server time `time`.
  // g: [id, kind, legs, x, z, yaw, hunt, ax, ay, az, gun, broken, dead, cracked] per walker (kind: shared/guardians.ts KINDS
  // index; (ax, ay, az) where its cannon aims; gun -1 idle, 0 aiming, 1 charging; a crawler's gun is its lunge,
  // shared/guardians.ts LUNGE_*; broken: bit i set once weak point i
  // is shot (shared/rifle.ts); dead: 0 alive, else seconds since it died + 0.01; cracked: bit i set while weak point i
  // is hit but whole (a guardian's take GUARDIAN_POINT_HP hits: it blinks));
  // d: [id, x, y, z, yaw, dx, dy, dz, lock, hurt, down, jammed] per drone ((dx, dy, dz) the searchlight's unit direction;
  // hurt: rifle hits taken (shared/rifle.ts DRONE_HP); down: 0 flying, else seconds since it was shot down + 0.01;
  // jammed: 1 brought down by a jammer (shared/jammer.ts), sinking gently instead of falling).
  // hunt / lock: 0 nobody, 1 someone else, 2 you.
  // f: [id, leg, x, y, z, left] per foot of each living guardian (shared/guardians.ts F_STRIDE): where the server has
  // planted it (y its sole), or is swinging it to with `left` s to go (0 planted). Planted feet block players.
  // n: the solar farms' nests' spiderlings near you (shared/nest.ts NEST_STRIDE: id, x, z, yaw, state, since, perch).
  // r: the runners near you (shared/runner.ts RUNNER_STRIDE). w: the wardens near you (shared/warden.ts WARDEN_STRIDE).
  // lv: the level they're all in (absent: the desert); in a level other than the desert only its wardens are sent.
  | { t: 'bots'; time: number; g: number[]; d: number[]; f?: number[]; n?: number[]; r?: number[]; w?: number[]; lv?: number }
  // Guardian `g` (or, with `r`, runner r's rail gun, with `w`, warden w's cannon; g -1) fired laser bolt `id` from (x, y, z) along unit (dx, dy, dz) at server time `time`; it flies at
  // BOLT_SPEED (shared/guardians.ts) until it bursts ('boom': on the ground, a player, or out of range).
  | { t: 'shot'; id: number; g: number; r?: number; w?: number; time: number; x: number; y: number; z: number; dx: number; dy: number; dz: number }
  | { t: 'boom'; id: number; x: number; y: number; z: number; ground: boolean }
  // Guardian `g` launched missile `id` at server time `time` on the arc from (x0, y0, z0) to the impact (x1, y1, z1),
  // landing `flight` seconds later (shared/missiles.ts missileAt); 'blast' when it does. Sent to everyone near the
  // impact.
  | ({ t: 'missile'; id: number; g: number; time: number } & MissilePath)
  | { t: 'blast'; id: number; x: number; y: number; z: number }
  // Player `by` fired a laser rifle (or `gun`, another gun's item kind: shared/rifle.ts GUNS) from (x, y, z) to (ex, ey, ez);
  // `hit`: it broke a weak point there.
  // Player `id` (public id; `color` their avatar's, `name` theirs or '') said `text` in chat at `at` (ms since epoch),
  // to everyone (also back to the sender).
  | { t: 'chat'; id: number; color: number; name: string; text: string; at: number }
  // Player `id` (`color` their avatar's) came into the world at `at` (ms since epoch), to everyone once they've loaded
  // (server/world.ts onReady): a line in chat.
  | { t: 'joined'; id: number; color: number; name: string; at: number }
  // Players' names ([public id, name], '' unnamed) for the tags over their heads: everyone on join (reset), then
  // a player's to everyone when they join or name themselves.
  | { t: 'names'; names: [number, string][]; reset?: boolean }
  // Player `id` (`color` their avatar's) died of `cause` at `at` (ms since epoch), to everyone: a line in chat that
  // stays (src/ui/chat.ts says how). Deaths are kept in the world's DB; 'obituaries' sends the last OBITUARY_KEEP on join.
  | Obituary
  | { t: 'obituaries'; list: Obituary[] }
  // Player `id`'s shield plate (shared/gear.ts) took a killing blow at (x, y, z) and broke; `push` the blow's (m/s),
  // `tier` the plate's (tierOf), `ms` how long its field still keeps them safe (shieldGraceMs). To everyone near: the
  // flash, the crack, the shards, the field.
  // A shield plate took player `id`'s killing blow (server/world.ts shielded); `held`: it holds for more (no break).
  | { t: 'shieldBreak'; id: number; x: number; y: number; z: number; push: [number, number, number]; tier: number; ms: number; held?: true }
  | { t: 'zap'; by: number; x: number; y: number; z: number; ex: number; ey: number; ez: number; hit: boolean; gun?: string }
  // Thrown scrap `id` (shared/throw.ts tossAt), item `kind`, thrown by player `by` (their throw `n`), flying from
  // (x, y, z) with velocity (vx, vy, vz) at server time `time`; sent again with `hit` as it bounces off a drone, and
  // 'tossEnd' where it lands (it becomes loot there) or is lost.
  | ({ t: 'toss'; id: number; by: number; n: number; kind: string; hit?: true } & TossPath)
  // Someone's scrap mace swung (shared/mace.ts), its blow at (x, y, z): `hit` on a walker, else air or sand.
  | { t: 'swing'; by: number; x: number; y: number; z: number; hit?: true }
  | { t: 'tossEnd'; id: number; x: number; y: number; z: number }
  // The bosses (shared/bosses.ts) within BOSS_SEND_R, about 10 times a second, at server time `time`.
  | { t: 'bosses'; time: number; b: BossSnap[] }
  // Where every live boss is, wherever you are, every second and when one is called: for the receivers' needles.
  | { t: 'called'; b: { k: BossKind; x: number; z: number }[] }
  // Something boss `id` did once at (x, y, z) at server time `time` (`e` names it, its view knows what it means;
  // `a`: any numbers it goes with), to everyone within BOSS_SEND_R.
  | { t: 'bossFx'; id: number; e: string; time: number; x: number; y: number; z: number; a?: number[] };

export type DeathCause = 'heat' | 'guardian' | 'laser' | 'missile' | 'crawler' | 'worm' | 'stomp' | 'bomb' | 'queen' | 'harvester' | 'runner' | 'storm' | 'gas' | 'vortex' | 'fall';
