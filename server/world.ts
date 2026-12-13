// Authoritative game server for one world (WORLD_ID, shared/world.ts): forked by server/index.ts, which hands
// it the world's WebSocket connections over a local port. Simulates every player with shared/sim.ts and
// broadcasts snapshots; exits when nobody has been on for a while (server/index.ts starts it again).
import { buildingBox, cargoBox, isShared, storeBox, vehicleBox } from '../shared/boxes.ts';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { WebSocketServer, type WebSocket } from 'ws';
import { carried, DT, INPUT_MASK, isSlipFace, levelSpawn, NO_LEGS, NO_PULL, pillionOff, PLAYER_HEIGHT, PLAYER_RADIUS, quantizeYaw, spawnPoint, spawnState, STEP_UP, step, TICK_RATE, YAW_STEPS, yawFromQ, type PlayerState } from '../shared/sim.ts';
import { clientMessage } from './messages.ts';
import { InputQueue } from './inputQueue.ts';
import { sendJson, sendStream, SOFT_BACKLOG_BYTES } from './outgoing.ts';
import { packPlayerPose, PLAYER_VIEW_RADIUS, type PlayerAppearance } from '../shared/network.ts';
import { podOf } from '../shared/pods.ts';
import { PITCH_STEPS, quantizePitch } from '../shared/dig.ts';
import { bottleSips, equipped, GEAR_KINDS, isBuilding, standsInWorld, shieldGraceMs, tierOf, gunCooldown, jamMs, quality, repaired, scrapParts } from '../shared/gear.ts';
import { carriedGear, gearTiers, wornGear } from '../shared/gearBits.ts';
import { scrapKey, scrapTaken } from '../shared/scrap.ts';
import { CLOTH, HOTBAR, ITEMS, levelOnlyItems, RETIRED, SCRAP, scrapItem, stackOf, withData, WIRING } from '../shared/items.ts';
import { foundData, type Drop } from '../shared/lootRoll.ts';
import { ENEMIES } from '../shared/enemies.ts';
import { worldState } from '../shared/worldState.ts';
import { allBeaten, BOSS_KINDS, BOSS_LIVES, BOSS_SEND_R, BOSSES, bossBit, receiverBoss, RELICS, type BossKind } from '../shared/bosses.ts';
import { boxSize, OWN_BOXES } from '../shared/storage.ts';
import { cartTableId, crashTaken, isTableId, tableId } from '../shared/crash.ts';
import { BEDROLL, CHEST, placed, TABLE } from '../shared/placed.ts';
import { canyonFloorNear } from '../shared/canyons.ts';
import { indoors, overShelter, shelterAt, shelterSolid, sheltersNear } from '../shared/shelters.ts';
import { FIELD, solarFarmsNear } from '../shared/solarfarms.ts';
import { CLIMB_D, RUNG_A, towersNear, towerToWorld } from '../shared/towers.ts';
import { campus, campusToWorld } from '../shared/campus.ts';
import { crashSitesNear } from '../shared/crashsites.ts';
import { BLAST_R, CRATER_MM, CRATER_R, GUARDIAN } from '../shared/guardians.ts';
import { BLAST_R as MISSILE_BLAST_R } from '../shared/missiles.ts';
import { GRAVITON, GUNS, RIFLE, PLASMA_SPEED, blastDamage, type Gun } from '../shared/rifle.ts';
import { effectsOf } from '../shared/effects.ts';
import { inCone, JAM_BLEED, JAM_MS, JAM_SEND_MS, JAMMER } from '../shared/jammer.ts';
import { THROW_MS, THROWABLE } from '../shared/throw.ts';
import { MACE, MACE_MS, MACE_REACH, MACE_SLACK } from '../shared/mace.ts';
import { EYE_HEIGHT } from '../shared/dig.ts';
import type { ClientMsg, DeathCause, Hands, NetSummary, ServerMsg, StallEvent } from '../shared/protocol.ts';
import { CHAT_MAX, OBITUARY_KEEP, PROTOCOL_VERSION, type Obituary } from '../shared/protocol.ts';
import { checkName, isColor, PLAYER_NAME } from '../shared/names.ts';
import { isLook } from '../shared/look.ts';
import { openDb } from './db.ts';
import { trace } from './telemetry.ts';
import { GardenServer } from './garden.ts';
import { PlacedServer } from './placed.ts';
import { bunkerGone } from './bunkerGone.ts';
import { podsLanded } from './podsLanded.ts';
import { VehicleServer } from './vehicles.ts';
import { vehicles } from '../shared/vehicles.ts';
import { campWakeSpot, CART } from '../shared/cart.ts';
import { vehicleWakeSpot } from '../shared/safeAreas.ts';
import { PowerServer } from './power.ts';
import { TowerServer } from './towers.ts';
import { WireServer } from './wires.ts';
import { ItemServer } from './items.ts';
import { grantKits } from './grants.ts';
import { BEGINNING_DONE, TUTORIAL, TutorialServer, tickTriggers } from './tutorial.ts';
import { BEAT_STARTS, GATE } from '../shared/levels/beginning.ts';
import { LootServer } from './loot.ts';
import { CorpseServer } from './corpses.ts';
import { canDropAt } from '../shared/loot.ts';
import { ScrapServer } from './scrap.ts';
import { StormServer } from './storm.ts';
import { inVortexCore, vortexCentre, vortexPull, type Vortex } from '../shared/vortex.ts';
/** Reused for the vortices near someone (shared/vortex.ts vorticesNear). */
const nearScratch: Vortex[] = [];
import { JetServer } from './jets.ts';
import { JetCrashes } from './jetcrash.ts';
import { BREAK_S, breakup, type Breakup, type JetKind } from '../shared/jetbreak.ts';
import { jetImpact, type Jet } from '../shared/jets.ts';
import { jetCrashList } from '../shared/jetcrash.ts';
import { HarvesterServer, type Furrow, type HarvesterKill } from './harvesters.ts';
import type { RunnerKill } from './runners.ts';
import type { WardenKill } from './wardens.ts';
import { BossServer, type BossKill, type BossOut } from './bosses.ts';
import { type BotPlayer, GuardianServer, SEND_R as BOT_SEND_R, TICK_HZ as BOT_HZ, type Kill } from './guardians.ts';
import { CrashServer } from './crash.ts';
import { LAB } from '../shared/lab.ts';
import { ThrowServer, type TossEvent } from './throws.ts';
import { newTerrainView, TerrainServer, type TerrainView } from './terrain.ts';
import { drink, fill, newHeat, revive, setBottle, tickHeat, waterMsg, type Heat } from './water.ts';
import { HEALTH_MAX, KILL } from '../shared/health.ts';
import { TIERS } from '../shared/salvage.ts';
import type { Caster } from '../shared/shade.ts';
import { heightAt, onRock } from '../shared/terrain.ts';
import { blastPush, DOWN_MS } from '../shared/ragdoll.ts';
import { WIND } from '../shared/dunes.ts';
import { CHOKE_RECOVER, CHOKE_S, frontExposure, stormAt, stormDrag, toolsDown } from '../shared/storm.ts';
import { GAS_GRACE_S, GAS_RECOVER, GAS_S, gasExposure } from '../shared/gas.ts';
import { NEW_WORLD_TOD, shiftToTimeOfDay, timeOfDayAt } from '../shared/sun.ts';
import { isTrophy, trophyFree } from '../shared/trophies.ts';
import { CALM, LIVES, SNAPSHOT_ID_RE, TEST, WORLD_ID } from '../shared/world.ts';
import { dumpDb, listSnapshots, readSnapshot, restoreDb, setPending, takePending, writeSnapshot } from './snapshot.ts';
import type { StormsSnapshot } from './storm.ts';
import type { WalkersSnapshot } from './guardians.ts';
import { TEXT } from '../shared/text.ts';
import { pickupLimit, type PickupLimit } from './pickupLimit.ts';
import { DESERT, desertArrival, doorAt, level, levelByKey, type Level } from '../shared/levels.ts';

/** Nobody on for this long: the world saves and exits until someone comes back. */
const EMPTY_EXIT_MS = 10 * 60_000;
const NEVER_JOINED_EXIT_MS = 60_000;
const SNAPSHOT_RATE = 20; // Hz; clients interpolate remote players between snapshots
const RELAX_RATE = 30; // Hz; sand avalanche passes (shared/dig.ts Relaxer)
const SAVE_INTERVAL_MS = 5000;
/** Bound catch-up after a server stall instead of letting one late tick spiral into more late ticks. */
const MAX_SIM_STEPS = 6;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const db = openDb(process.env.DB_PATH ?? `data/worlds/${WORLD_ID}.db`);
/** Deaths left in this world, shared by everyone; at 0 the game is over. The lab and the test world have endless lives:
 *  they never run down there, and one that ran out before that is given them back. */
let lives = LAB || TEST ? Math.max(db.getSetting('lives') ?? LIVES, LIVES) : (db.getSetting('lives') ?? LIVES);
/** Boss kinds killed at least once (shared/bosses.ts bossBit); each first kill gave BOSS_LIVES lives. */
let beaten = db.getSetting('bosses_beaten') ?? 0;
const terrain = new TerrainServer(db);
const scrap = new ScrapServer(db);
const items = new ItemServer(db);
const crash = new CrashServer(db, (msg) => {
  for (const p of players.values()) send(p.ws, msg);
});
const placedThings = new PlacedServer(db, items); // before the garden: it loads the beds
const newWorld = db.getSetting('pods_landed') === undefined; // read before podsLanded sets it: the world's first start
bunkerGone(db, items, placedThings, beaten); // once: what was in the old bunker comes out (before the vehicles and the garden)
podsLanded(db, items, placedThings); // once: nothing left in the pods' way, the first bike by them (before the vehicles)
const vehicleSrv = new VehicleServer(db, items); // before the loot: it turns motorcycles dropped as items into vehicles
// A cart doesn't pack (nor so hitch) while a machine is on its dismantling side (a job there: docs/cart.md).
vehicleSrv.packBlocked = (id) => (crash.busyTable(cartTableId(id)) ? TEXT.notice.benchInUse : null);
const wiring = new WireServer(db, items); // after the placed list: it drops wires to things gone
const garden = new GardenServer(db);
const loot = new LootServer(db);
// The world's one cart (docs/cart.md): by the first pod in a new world; a world from when every player had one keeps one,
// the others' boxes and the machines on their tables merged into it (once). Before anyone is in.
vehicleSrv.settleCart((id) => crash.takeBench(cartTableId(id)), (x, z, item) => loot.dropItem(x, z, item));
const corpses = new CorpseServer(db, items, (msg) => {
  const json = JSON.stringify(msg);
  for (const p of players.values()) if (p.ws.readyState === p.ws.OPEN) sendJson(p.ws, json);
});

const storms = new StormServer(performance.now());
const jets = new JetServer(performance.now());
const jetCrashes = new JetCrashes(db);
const harvesters = new HarvesterServer(performance.now());
const bosses = new BossServer();
const guardians = new GuardianServer();
/** What the world does now, from the bosses beaten (shared/worldState.ts): at start and on each kind's first kill. */
function applyWorldState() {
  const w = worldState(beaten);
  guardians.runners.out = w.runners;
  guardians.wardens.out = w.wardens;
}
applyWorldState();
const throws = new ThrowServer(guardians);
/** Heat per second from drone searchlights by player id, from the last bot tick. */

type Player = {
  id: number;
  browserId: string;
  color: number;
  look: number; // what they wear (shared/look.ts), as sent with 'hello': not kept, the browser sends it every join
  state: PlayerState;
  yaw: number; // last quantized camera yaw, reused while idle
  pitch: number; // last quantized camera pitch (shared/dig.ts)
  inputs: InputQueue;
  terrainView: TerrainView;
  syncing: boolean; // Initial terrain must finish before welcome/readiness.
  terrainStreaming: boolean;
  readyWanted: boolean;
  appearances: Map<number, string>; // Last appearance actually sent to this connection, by visible player id.
  pickups: PickupLimit; // server/pickupLimit.ts
  input: number; // last input bitmask (0 while idle), for sprint drain
  heat: Heat; // server/water.ts
  health: number; // shared/health.ts: what blows take off (hurt); 0 is death
  choke: number; // seconds of a mega-storm breathed out in the open (shared/storm.ts frontExposure); CHOKE_S kills
  gassed: number; // seconds of poison gas breathed (shared/gas.ts gasExposure); GAS_S kills
  lastTend: { at: number };
  ws: WebSocket;
  heardAt: number; // performance.now() of the last message or pong from them (the heartbeat drops a silent socket)
  hands: Hands; // what the client says it holds, relayed in snapshots
  slot: number; // selected hotbar slot (-1 none)
  aim: boolean; // gun raised to aim (cosmetic, relayed in snapshots)
  /** Dead and lying where they fell until `until` (Date.now ms), thrown by `push` (shared/ragdoll.ts). */
  down: { until: number; push: [number, number, number] } | null;
  shieldUntil: number; // Date.now() ms: their shield plate just broke, nothing hurts them till then (shielded)
  firedAt: number; // last laser rifle shot, throw or swing (performance.now() ms)
  chatAt: number; // last chat line (performance.now() ms)
  traceAt: number; // last 'telemetry' taken (performance.now() ms)
  backlogAt: number; // last traced their sends piling up (performance.now() ms)
  name: string; // shown in chat and over their head (from 'hello', shared/names.ts)
  /** Loaded the game ('ready', src/shell/joinGate.ts): until then unseen by others, unhurtable and out of the heat. */
  ready: boolean;
  /** Last time their play time was added up (Date.now() ms; save). */
  savedAt: number;
  /** The jammer's lock (shared/jammer.ts): on which target, built up how far (ms), last told when (performance.now). */
  jam: { kind: 'jet' | 'drone'; id: number; acc: number; at: number } | null;
  /** ?spawn=<level> (dev): moved into that level once loaded, through moveTo like a door. */
  levelWanted: number | null;
  /** The last moveTo (performance.now() ms). */
  movedAt: number;
};

// --- Levels (shared/levels.ts, docs/levels.md): the gate that keeps the desert's systems to the levels they belong in,
// by property. A player's position is in their level's frame, so anything that asks "near (x, z)?" must ask the level too.
const levelOf = (p: Player): Level => level(p.state.level);
/** Players weather reaches (storms, gas fronts, vortices). */
const outside = (list: Iterable<Player>) => [...list].filter((p) => levelOf(p).weather);
/** Players among the desert's things (Level.things): what's placed and what shades them is theirs to bump into. */
const withThings = (list: Iterable<Player>) => [...list].filter((p) => levelOf(p).things);
/** Players the walkers, drones, jets, harvesters and bosses can hunt. */
const hunted = (list: Iterable<Player>) => [...list].filter((p) => levelOf(p).enemies);
/** `o` is in the same level as `s` and within r (m) of it on the ground plane. */
const sameNear = (o: Player, s: PlayerState, r: number) => o.state.level === s.level && Math.hypot(o.state.x - s.x, o.state.z - s.z) < r
  && (!level(s.level).private || o.state === s); // (in a private level only they themselves)
/** `o` is someone `p` may see: in the same level, and not in a private one (each player has their own: Level.private). */
const seenBy = (p: Player, o: Player) => o === p || (o.state.level === p.state.level && !levelOf(p).private);
/** What a player in a level without the world's things (Level.things) may still send: the rest asks about the
 *  desert's layout or the things lying about by position, and must not reach them through the shared coordinates. */
const IN_LEVEL = new Set<ClientMsg['t']>(['input', 'ready', 'hands', 'telemetry', 'chat', 'siteLeave', 'drink', 'move', 'sort', 'fire', 'swing',
  'setEpoch', 'enter', 'debugGear', 'debugGive', 'debugHeat', 'debugWeather', 'debugHit', 'debugLevel', 'snapshotList', 'snapshotSave', 'snapshotLoad']);

const players = new Map<WebSocket, Player>();
let nextId = 1;
let everJoined = false;

const BUILD = (() => {
  try {
    return readFileSync('dist/version.txt', 'utf8').trim();
  } catch {
    return 'dev';
  }
})();

// Only server/index.ts connects here: it passes the players' WebSocket upgrades through.
const http = createServer((_req, res) => {
  res.statusCode = 404;
  res.end();
});
const wss = new WebSocketServer({ server: http, path: '/ws', maxPayload: 1024 });

wss.on('connection', (ws) => {
  // Invalid frames (including maxPayload violations) emit an error as ws closes the connection.
  // Keep that connection's protocol error from becoming an uncaught error in the whole world.
  ws.on('error', () => {});
  send(ws, { t: 'version', build: BUILD, protocol: PROTOCOL_VERSION });
  send(ws, { t: 'lives', n: lives, beaten });
  if (lives <= 0) return ws.close(4410, 'game over');
  ws.on('pong', () => {
    const p = players.get(ws);
    if (p) p.heardAt = performance.now();
  });
  ws.on('message', (data) => {
    const heard = players.get(ws);
    if (heard) heard.heardAt = performance.now();
    let msg: unknown;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return ws.close(1003, 'bad json');
    }
    if (!clientMessage(msg)) {
      return ws.close(1003, 'bad message');
    }
    const p = players.get(ws);
    if (frozen) return; // (a snapshot is loading: this world is over)
    if (msg.t === 'hello' && !p) {
      if (msg.protocol !== PROTOCOL_VERSION) return ws.close(4406, 'incompatible protocol');
      return void join(ws, msg.browserId, msg.spawn, msg.name, msg.color, msg.look).catch((error) => {
        console.error('join failed', error);
        ws.close(1011, 'join failed');
      });
    }
    // Loading is a server state, not an invulnerability mode for gameplay actions.
    if (p && !p.ready && !['ready', 'hands', 'telemetry', 'chat'].includes(msg.t)) return;
    if (p?.down && !['input', 'ready', 'hands', 'telemetry', 'chat', 'siteLeave'].includes(msg.t)) return;
    // The beginning's cabinet (server/tutorial.ts): its session is the player's own, in a level without the world's things.
    if (p && (msg.t === 'siteJoin' || msg.t === 'siteDone' || msg.t === 'siteTake' || msg.t === 'siteLeave') && tutorial.isSite(msg.id)) return onTutorialSite(p, msg);
    if (msg.t === 'tutorial' && p) return onTutorial(p, msg.what);
    // (A warden may be summoned anywhere: they keep indoors, server/wardens.ts.)
    const wardenSummon = msg.t === 'summon' && (msg.what === 'warden' || msg.what === 'wardenHeadless');
    if (p && !levelOf(p).things && !IN_LEVEL.has(msg.t) && !wardenSummon) return refuseInLevel(p, msg);
    if (msg.t === 'enter' && p) return onEnter(p);
    if (msg.t === 'debugLevel' && p) return onDebugLevel(p, msg.key);
    if (msg.t === 'snapshotList' && p) return send(p.ws, { t: 'snapshots', list: TEST ? listSnapshots(WORLD_ID) : [] });
    if (msg.t === 'snapshotSave' && p) return onSnapshotSave(p, msg.id, msg.label, msg.note);
    if (msg.t === 'snapshotLoad' && p) return onSnapshotLoad(p, msg.id);
    if (msg.t === 'input' && p) return onInput(p, msg.seq, msg.input, msg.yaw, msg.pitch);
    if (msg.t === 'pickup' && p) return onPickup(p, msg.ix, msg.iz, msg.i);
    if (msg.t === 'tend' && p) return onTend(p, msg.bed);
    if (msg.t === 'place' && p) return onPlace(p, msg.slot, msg.x, msg.z, msg.rot);
    if (msg.t === 'unplace' && p) return onUnplace(p, msg.id);
    if (msg.t === 'spawnToggle' && p) return onSpawnToggle(p, msg.id);
    if (msg.t === 'build' && p) return onBuild(p, msg.kind, msg.x, msg.z, msg.rot);
    if (msg.t === 'beaconColor' && p) return onBeaconColor(p, msg.id, msg.color);
    if (msg.t === 'mount' && p) return onMount(p, msg.id);
    if (msg.t === 'unhitch' && p) return onUnhitch(p, msg.id);
    if (msg.t === 'unfoldCart' && p) return onUnfoldCart(p, msg.id, msg.open);
    if (msg.t === 'upgradeCart' && p) return onUpgradeCart(p, msg.id);
    if (msg.t === 'repairVehicle' && p) return onRepairVehicle(p, msg.id);
    if (msg.t === 'wire' && p) return onWire(p, msg.slot, msg.a, msg.b);
    if (msg.t === 'craft' && p) return onCraft(p, msg.recipe);
    if (msg.t === 'setEpoch' && p) return onSetEpoch(ws, msg.epoch);
    if ((msg.t === 'storm' || msg.t === 'summon') && LAB) stirred = true;
    if (msg.t === 'storm' && p && msg.vortex) return storms.summonVortex(p.state.x, p.state.z, 600, performance.now());
    if (msg.t === 'storm' && p && msg.gas) return storms.spawnGas(outside(players.values()).map((o) => o.state), performance.now());
    if (msg.t === 'storm' && p && msg.front) return storms.spawnFront(outside(players.values()).map((o) => o.state), performance.now());
    if (msg.t === 'storm' && p) return storms.spawn(p.state.x, p.state.z, 0, performance.now());
    if (msg.t === 'summon' && msg.what === 'jet' && p) return jets.spawn(p.state.x, p.state.z, 0, performance.now(), true);
    if (msg.t === 'summon' && msg.what === 'harvester' && p) return void harvesters.spawn(p.state.x, p.state.z, performance.now(), true);
    if (msg.t === 'summon' && BOSS_KINDS.includes(msg.what as BossKind) && p) return bosses.summon(msg.what, { id: p.id, x: p.state.x, y: p.state.y, z: p.state.z, safe: false }, performance.now());
    // A warden anywhere but a private level (its frame is every copy's); the rest only in the desert's.
    if (msg.t === 'summon' && p && (msg.what === 'warden' || msg.what === 'wardenHeadless') && !levelOf(p).private) {
      return guardians.summon(msg.what, { id: p.id, x: p.state.x, y: p.state.y, z: p.state.z, safe: false, level: p.state.level }, performance.now());
    }
    if (msg.t === 'summon' && p) return guardians.summon(msg.what, { id: p.id, x: p.state.x, y: p.state.y, z: p.state.z, safe: false }, performance.now());
    if (msg.t === 'fire' && p) return onFire(p, msg);
    if (msg.t === 'jam' && p) return onJam(p, msg);
    if (msg.t === 'call' && p) return onCall(p);
    if (msg.t === 'throw' && p) return onThrow(p, msg);
    if (msg.t === 'swing' && p) return onSwing(p, msg);
    if (msg.t === 'stomped' && p) return onStomped(p, msg.g);
    if (msg.t === 'drink' && p) return onDrink(p);
    if (msg.t === 'fill' && p) return onFill(p);
    if (msg.t === 'move' && p) return onMove(p, msg.from, msg.fi, msg.to, msg.ti, msg.n, msg.r);
    if (msg.t === 'sort' && p) return onSort(p, msg.box);
    if (msg.t === 'fit' && p) return onFit(p, msg.from, msg.fi, msg.slot, msg.at ?? 'bench');
    if (msg.t === 'unfit' && p) return onUnfit(p, msg.slot, msg.to, msg.ti, msg.at ?? 'bench');
    if (msg.t === 'lootTake' && p) return onLootTake(p, msg.id);
    if (msg.t === 'drop' && p) return onDrop(p, msg.box, msg.slot);
    if (msg.t === 'debugGear' && p) return onDebugGear(p, msg.tier);
    if (msg.t === 'debugGive' && p) return onDebugGive(p, msg.kind, msg.n, msg.tier);
    if (msg.t === 'debugHit' && p) return hurt(p, 'laser', KILL, [0, 3, 6]);
    if (msg.t === 'debugBike' && p) {
      const f = p.state.facing, v = vehicleSrv.debugSpawn(p.state.x - Math.sin(f) * 3, p.state.z - Math.cos(f) * 3, f, msg.working === true, msg.quad === true);
      sendShared(vehicleBox(v.id));
      if (v.up) sendShared(cargoBox(v.id));
      return;
    }
    if (msg.t === 'debugVortexVisit' && p && !p.down && !p.state.riding) {
      // Out on the sand 600 m from the nearest sand vortex (just outside its pull), on the side you're on.
      const now = performance.now();
      let best: { x: number; z: number } | null = null, bd = Infinity;
      for (const v of storms.vorticesNear(p.state.x, p.state.z, 9000)) {
        const c = vortexCentre(v, now, { x: 0, z: 0 }), d = Math.hypot(c.x - p.state.x, c.z - p.state.z);
        if (d < bd) (best = c), (bd = d);
      }
      if (!best) return;
      const ux = bd > 1 ? (p.state.x - best.x) / bd : 1, uz = bd > 1 ? (p.state.z - best.z) / bd : 0;
      const x = best.x + ux * 600, z = best.z + uz * 600;
      p.state = { ...p.state, x, z, y: heightAt(x, z) + 0.5, vx: 0, vy: 0, vz: 0, grounded: false };
      return;
    }
    if (msg.t === 'debugSolarVisit' && p && !p.down && !p.state.riding) {
      // At the edge of the nearest solar farm's field, on the side you're on, facing its tower.
      const f = solarFarmsNear(p.state.x, p.state.z, 20000).sort((a, b) => Math.hypot(a.x - p.state.x, a.z - p.state.z) - Math.hypot(b.x - p.state.x, b.z - p.state.z))[0];
      if (!f) return;
      const bd = Math.hypot(p.state.x - f.x, p.state.z - f.z);
      const ux = bd > 1 ? (p.state.x - f.x) / bd : 1, uz = bd > 1 ? (p.state.z - f.z) / bd : 0;
      const x = f.x + ux * (FIELD.r1 + 25), z = f.z + uz * (FIELD.r1 + 25);
      p.state = { ...p.state, x, z, y: heightAt(x, z) + 0.5, vx: 0, vy: 0, vz: 0, grounded: false, facing: Math.atan2(ux, uz) };
      return;
    }
    if (msg.t === 'debugTowerVisit' && p && !p.down && !p.state.riding) {
      // At the foot of the nearest radio tower's ladder, a step back from it, facing its rungs (F climbs).
      const t = towersNear(p.state.x, p.state.z, 20000).sort((a, b) => Math.hypot(a.x - p.state.x, a.z - p.state.z) - Math.hypot(b.x - p.state.x, b.z - p.state.z))[0];
      if (!t) return;
      const [ox, oz] = towerToWorld(t, RUNG_A + CLIMB_D + 0.8, 0), x = t.x + ox, z = t.z + oz;
      p.state = { ...p.state, x, z, y: heightAt(x, z) + 0.5, vx: 0, vy: 0, vz: 0, grounded: false, facing: Math.atan2(t.ux, t.uz), climb: false };
      return;
    }
    if (msg.t === 'debugCampusVisit' && p && !p.down && !p.state.riding) {
      // Outside the entrance's porch (the way in), facing it, the walkway and the atrium's pyramid beyond.
      const c = campus();
      if (!c) return;
      const [ox, oz] = campusToWorld(c, c.door.a, c.door.b), x = c.x + ox, z = c.z + oz, [fx, fz] = campusToWorld(c, 1, 0);
      p.state = { ...p.state, x, z, y: heightAt(x, z) + 0.5, vx: 0, vy: 0, vz: 0, grounded: false, facing: Math.atan2(fx, fz), climb: false };
      return;
    }
    if (msg.t === 'debugTowerFix' && p) {
      for (const box of towers.debugFix(p.state.x, p.state.z)) sendShared(box);
      return;
    }
    if (msg.t === 'debugWeather' && p) {
      storms.off = msg.off === true;
      return;
    }
    if (msg.t === 'debugHeat' && p) {
      p.heat.off = msg.off === true;
      if (p.heat.off) p.heat.heat = 0;
      send(p.ws, waterMsg(p.heat));
      return;
    }
    if (msg.t === 'chat' && p) return onChat(p, msg.text);
    if (msg.t === 'ready' && p) return onReady(p);
    if (msg.t === 'telemetry' && p) return onTelemetry(p, msg.ev, msg.sum);
    if (msg.t === 'hands' && p) {
      p.hands = msg.hands === 1 || msg.hands === 2 || msg.hands === 3 || msg.hands === 4 || msg.hands === 5 ? msg.hands : 0;
      p.aim = msg.aim === true;
      const slot = Number.isInteger(msg.slot) && (msg.slot as number) >= 0 && (msg.slot as number) < HOTBAR ? (msg.slot as number) : -1;
      p.slot = slot;
      return;
    }
    if (p) return onCrash(p, msg);
  });
  ws.on('close', () => leave(ws));
  // Drop clients that never say hello.
  setTimeout(() => players.has(ws) || ws.close(1008, 'no hello'), 5000);
});

/** They're gone: out of the world at once (no longer seen, targeted or hurt), saved, their bike left where it stands.
 *  On the socket's close, or sooner: when their close frame arrives (the tick loop), or the heartbeat gives up on them. */
function leave(ws: WebSocket) {
  const p = players.get(ws);
  if (!p) return;
  corpses.expire(playingOwners());
  save(p);
  crash.leaveAll(p.id);
  tutorial.forget(p.id);
  vehicleSrv.release(p.id, p.state.riding ? p.state : undefined); // the bike stays where they left
  players.delete(ws);
  if (p.ready) leftAt.set(p.browserId, performance.now());
  if (![...players.values()].some((o) => o.browserId === p.browserId)) {
    items.forget(p.browserId);
  }
}

async function join(ws: WebSocket, browserId: unknown, spawn: unknown, wanted: unknown, wantedColor: unknown, wantedLook: unknown) {
  if (typeof browserId !== 'string' || !UUID.test(browserId)) return ws.close(1008, 'bad browserId');
  const row = db.getPlayer(browserId);
  // Your name and colour in a world are chosen once, on your first join (the lobby shows them locked after that).
  // Before that a name is a must, and one fit to show (the client checks too: this is someone going round it).
  const named = row?.name ? { ok: true as const, name: row.name } : checkName(typeof wanted === 'string' ? wanted.replace(/[\p{Cc}\p{Cf}]/gu, ' ') : wanted, PLAYER_NAME);
  if (!named.ok) return ws.close(4422, 'bad name');
  const color = row?.name ? row.color : isColor(wantedColor) ? wantedColor : (row?.color ?? Math.floor(Math.random() * 0xffffff));
  // Where they left (heights aren't saved: on the sand there), or beside their pod's hatch (the lab's floor in the dev
  // test lab).
  const atPod = spawn === 'pod';
  const pod = spawnPoint(podOf(browserId));
  let state = row && !atPod ? spawnState(row.x, row.z) : spawnState(pod.x, pod.z);
  // Someone who left in a level (shared/levels.ts) is back where they stood in it (its frame's x, y, z).
  if (row && !atPod && row.level !== DESERT) {
    // A level that is no more (a row from another build): out at the desert's door, not at the level's x, z in the desert.
    if (level(row.level).id === row.level) state = { ...spawnState(row.x, row.z, row.y, row.level), gates: row.gates ?? 0 };
    else {
      const o = desertArrival(row.level);
      if (o) state = spawnState(o.x, o.z, heightAt(o.x, o.z), DESERT, o.facing);
      else state = spawnState(pod.x, pod.z);
    }
  }
  // Someone who left in a shelter starts outside its door.
  const left = row && !atPod && state.level === DESERT && overShelter(row.x, row.z, 0.5) ? shelterAt(row.x, row.z) : null;
  if (left) state = spawnState(left.x + left.dx * 4, left.z + left.dz * 4);
  if (spawn === 'shelter') {
    // Dev helper: 6 m outside the door of the nearest shelter.
    const s = sheltersNear(state.x, state.z, 6000).sort((a, b) => Math.hypot(a.x - state.x, a.z - state.z) - Math.hypot(b.x - state.x, b.z - state.z))[0];
    if (s) state = spawnState(s.x + s.dx * 6, s.z + s.dz * 6);
  }
  if (spawn === 'crash') {
    // Dev helper: 7 m from the large machine of the nearest crash site, on its far side from the wreck.
    const m = crashSitesNear(state.x, state.z, 3000).find((s) => s.level > 0)?.machines[0];
    if (m) state = spawnState(m.x + m.dx * 7, m.z + m.dz * 7);
  }
  if (spawn === 'field') {
    // Dev helper: just outside the nearest scrap field, on the side we're on, looking at it.
    const s = crashSitesNear(state.x, state.z, 3000).find((o) => o.level === 0);
    if (s) {
      const d = Math.hypot(state.x - s.x, state.z - s.z) || 1;
      state = spawnState(s.x + ((state.x - s.x) / d) * (s.radius + 6), s.z + ((state.z - s.z) / d) * (s.radius + 6));
    }
  }
  if (spawn === 'canyon') {
    // Dev helper: on the floor of the nearest deep canyon.
    const c = canyonFloorNear(state.x, state.z);
    if (c) state = spawnState(c.x, c.z);
  }
  // Someone new to this world (never here, never through it) begins aboard the falling datacenter (docs/levels/tutorial.md),
  // not in the lab or the art bench, and not with a dev spawn asked for (?spawn=pod skips it; ?spawn=beginning goes in
  // every time, on ready, like any level).
  if (!row && !CALM && !TEST && spawn === undefined && !db.hasGrant(browserId, BEGINNING_DONE)) state = levelSpawn(TUTORIAL);
  // Whatever of a level's own is in the bag outside it goes (a crash mid-level, a level left some other way).
  if (state.level !== TUTORIAL) stripLevelItems(browserId, level(TUTORIAL).key);
  grantKits(items, db, browserId);
  const p: Player = {
    id: nextId++, browserId, color, look: isLook(wantedLook) ? wantedLook : 0, state, yaw: 0, pitch: quantizePitch(0), inputs: new InputQueue(), terrainView: newTerrainView(), syncing: true, terrainStreaming: false, readyWanted: false, appearances: new Map(),
    pickups: pickupLimit(), lastTend: { at: 0 }, input: 0,
    heat: newHeat(row?.heat, row?.sips, bottleSips(items.slots(browserId, 'bag'))), choke: 0, gassed: 0, health: HEALTH_MAX, ws, heardAt: performance.now(), hands: 0, slot: -1, aim: false, down: null, shieldUntil: 0, firedAt: -Infinity, chatAt: 0, traceAt: -Infinity, backlogAt: -Infinity, name: named.name, ready: false, savedAt: Date.now(), jam: null,
    levelWanted: typeof spawn === 'string' ? (levelByKey(spawn)?.id ?? null) : null, movedAt: -Infinity,
  };
  // Their first minutes in the desert are eased (shared/water.ts arrivalEase): from waking by the pod after the
  // beginning (finishBeginning; a reconnect keeps the time it was granted), or from now for someone new straight here.
  if (!LAB && state.level === DESERT) p.heat.arrivedAt = db.grantAt(browserId, BEGINNING_DONE) ?? (row ? -Infinity : Date.now());
  players.set(ws, p);
  everJoined = true;
  const loading = setTimeout(() => { if (!p.ready) ws.close(1008, 'loading timeout'); }, 180_000);
  loading.unref();
  ws.once('close', () => clearTimeout(loading));
  save(p);
  if (LAB) {
    // No heat in the lab; and a first visit brings the full kit: every gear kind repaired, the grinder.
    p.heat.off = true;
    if (!db.hasGrant(browserId, 'lab_kit')) {
      db.markGrant(browserId, 'lab_kit');
      onDebugGear(p, 0);
    }
  }
  db.setName(browserId, p.name);
  // Terrain first, so the client never sees its spawn without the holes.
  // (In a level the desert's terrain is streamed once they come out: broadcast's needsView.)
  if (level(state.level).things && !await sendStream(ws, terrain.viewMessages(p.terrainView, state.x, state.z))) return;
  send(ws, scrap.joinMessage());
  send(ws, crash.joinMessage());
  send(ws, crash.progressMessage());
  send(ws, placedThings.joinMessage()); // (before the tables' jobs: a placed table's place comes from it)
  for (const m of crash.benchMessages()) send(ws, m);
  send(ws, crash.spentMessage());
  send(ws, crash.rollsMessage());
  sendSpawn(p);
  send(ws, vehicleSrv.joinMessage(browserId));
  send(ws, wiring.joinMessage());
  send(ws, power.msg());
  send(ws, towers.msg());
  send(ws, garden.joinMessage());
  send(ws, storms.msg());
  send(ws, jets.msg());
  send(ws, { t: 'jetCrashes', list: jetCrashList(), reset: true });
  send(ws, harvesters.msg());
  send(ws, loot.joinMessage());
  send(ws, { t: 'welcome', id: p.id, state, color, epoch });
  if (state.level === TUTORIAL) send(ws, { t: 'tug', ...tutorial.tug(p.id) });
  send(ws, { t: 'names', names: [...players.values()].filter((o) => o.ready).map((o) => [o.id, o.name]), reset: true });
  send(ws, { t: 'obituaries', list: db.lastObituaries(OBITUARY_KEEP) });
  recall(p);
  send(ws, corpses.joinMessage());
  for (const box of [...OWN_BOXES, ...corpses.boxes(), ...placedThings.boxes(), ...vehicleSrv.boxes(), ...towers.boxes()]) send(ws, boxMsg(browserId, box));
  send(ws, waterMsg(p.heat));
  p.syncing = false;
  if (p.readyWanted) onReady(p);

}

// --- Moving between levels (docs/levels.md "Getting in and out"). Only the server changes PlayerState.level.

/** Where someone in level `from` comes out into the desert: on the sand in front of the desert's door that leads there
 *  (shared/levels.ts desertArrival); their pod's hatch if there is none. */
function levelDoor(p: Player, from = p.state.level): PlayerState {
  const o = desertArrival(from);
  if (o) return spawnState(o.x, o.z, heightAt(o.x, o.z), DESERT, o.facing);
  const pod = spawnPoint(podOf(p.browserId));
  return spawnState(pod.x, pod.z);
}

/** No second move this soon after one (ms): an F pressed twice, or the debug menu clicked fast (each move saves). */
const MOVE_GAP_MS = 1000;

/** Put `p` at `to` (another level, or back out): a teleport. Off the bike (it stays parked where they were), out of
 *  any machine they were taking apart, their queued inputs dropped; the client is told with 'level' and switches stage. */
function moveTo(p: Player, to: PlayerState): boolean {
  if (p.down || !p.ready || performance.now() - p.movedAt < MOVE_GAP_MS) return false;
  p.movedAt = performance.now();
  const from = levelOf(p);
  // The client forgot who it was drawing (src/net/net.ts teleport): the looks of whoever is there come whole again.
  p.appearances.clear();
  vehicleSrv.release(p.id, p.state.riding ? p.state : undefined);
  crash.leaveAll(p.id);
  p.inputs.clear();
  p.input = 0;
  p.jam = null;
  p.state = to; // (with its own gates: 0 from every spawn, the beginning's debug beats aside)
  // Out of a level: what was its own is taken back (the beginning's relay), and it forgets them.
  if (from.id !== to.level) {
    if (stripLevelItems(p.browserId, from.key)) sendBox(p, 'bag');
    if (from.id === TUTORIAL) tutorial.forget(p.id);
  }
  save(p);
  send(p.ws, { t: 'level', level: to.level, state: round(p.state) });
  if (to.level === TUTORIAL) send(p.ws, { t: 'tug', ...tutorial.tug(p.id) });
  return true;
}

/** Take the items of level `key` (shared/items.ts levelOnly) out of their bag. True if there were any. */
function stripLevelItems(browserId: string, key: string): boolean {
  let any = false;
  for (const kind of levelOnlyItems(key)) while (items.take(browserId, kind)) any = true;
  return any;
}

// --- The beginning (docs/levels/tutorial.md, server/tutorial.ts): one per player, ending in the pod's ride down.
const tutorial = new TutorialServer();

/** The cabinet's disassembly, the player's own session. */
function onTutorialSite(p: Player, msg: ClientMsg & { t: 'siteJoin' | 'siteDone' | 'siteTake' | 'siteLeave' }) {
  const r = tutorial.site(p.id, p.state, msg, () => items.give(p.browserId, 'tut_relay'));
  for (const a of r.answers) send(p.ws, a);
  if (r.gates !== p.state.gates) p.state = { ...p.state, gates: r.gates };
  if (r.answers.some((a) => a.t === 'siteTook' && a.ok)) sendBox(p, 'bag', 'tut_relay');
}

/** F at the pod's hatch (the relay in, then in and down), or Esc menu → skip: straight to the pod in the desert. */
function onTutorial(p: Player, what: unknown) {
  if (p.state.level !== TUTORIAL || p.down) return;
  if (what === 'skip') return void finishBeginning(p);
  if (what === 'tug') {
    const on = tutorial.mountTug(p.id, p.state);
    if (on) p.state = on; // the client takes it with the next snapshot (src/net/prediction.ts reconcile)
    return;
  }
  if (what !== 'hatch') return;
  const gates = tutorial.hatch(p.id, p.state, () => items.take(p.browserId, 'tut_relay'), performance.now());
  if (gates === null) return;
  if (!(p.state.gates & GATE.powered) && gates & GATE.powered) sendBox(p, 'bag'); // (the relay used up)
  p.state = { ...p.state, gates, vx: 0, vz: 0 };
}

/** Out of the beginning, for good in this world: beside their pod's hatch in the desert, as a new player starts. */
function finishBeginning(p: Player) {
  const pod = spawnPoint(podOf(p.browserId));
  if (!moveTo(p, spawnState(pod.x, pod.z))) return;
  db.markGrant(p.browserId, BEGINNING_DONE);
  p.heat.arrivedAt = Date.now(); // (the first minutes' heat eased: shared/water.ts arrivalEase)
}

/** How far outside a level's exit box (m) F still counts: the client asks from where it predicts it is. */
const EXIT_SLACK = 0.6;

/** F at one of the level's doors (Level.doors): into the level it leads to, at a spawn there, or out to the desert in
 *  front of the door back. On the bike: off it, the bike stays parked at the door. */
function onEnter(p: Player) {
  const s = p.state, d = doorAt(levelOf(p), s.x, s.y, s.z, EXIT_SLACK);
  if (d) moveTo(p, d.to === DESERT ? levelDoor(p) : levelSpawn(d.to, p.id));
}

/** Debug menu (F3 → Go to level): into level `key` at a spawn, or out to the desert, the way a door does it. */
function onDebugLevel(p: Player, key: unknown) {
  // "beginning:<n>": at the start of the beginning's beat n, the gates before it open (shared/levels/beginning.ts).
  const beat = typeof key === 'string' ? /^beginning:(\d)$/.exec(key) : null;
  const b = beat ? BEAT_STARTS[Number(beat[1])] : undefined;
  if (b) return void moveTo(p, { ...spawnState(b.x, b.z, b.y, TUTORIAL, b.facing), gates: b.gates });
  const L = typeof key === 'string' ? levelByKey(key) : undefined;
  if (!L || L.id === p.state.level) return;
  moveTo(p, L.id === DESERT ? levelDoor(p) : levelSpawn(L.id, p.id));
}

// --- World-state snapshots (server/snapshot.ts, docs/scenarios.md): gameplay test scenarios, the dev server's test world
// only (TEST). The database holds what a restart keeps; this is the rest a scenario needs.
type LiveState = {
  /** Server time it was taken at: the times in it are on that clock. */
  savedNow: number;
  /** Time of day (0..1): the clock is set to it on load. */
  tod: number;
  walkers: WalkersSnapshot;
  storms: StormsSnapshot;
  /** The saver (PROTAGONIST): their player id then, facing, health and the hotbar slot in hand. */
  saver: { id: number; facing: number; health: number; slot: number };
};

/** Debug menu → Scenarios → Save: the whole world as it is now, to scenarios/<id>.json, with `p` as its protagonist. */
function onSnapshotSave(p: Player, id: string, label: string, note: string) {
  if (!TEST || !SNAPSHOT_ID_RE.test(id)) return;
  flushAll(); // (everything into the database first, as on the way out)
  const now = performance.now();
  const live: LiveState = {
    savedNow: now, tod: timeOfDayAt(now + epoch), walkers: guardians.snapshot(), storms: storms.snapshot(),
    saver: { id: p.id, facing: p.state.facing, health: p.health, slot: p.slot },
  };
  writeSnapshot({ id, label: label || id, note, world: WORLD_ID, savedAt: new Date().toISOString(), live, tables: dumpDb(db.raw, p.browserId) });
  send(p.ws, { t: 'snapshots', list: listSnapshots(WORLD_ID), saved: id });
}

/** Set once a snapshot is loading: nothing more is taken from anyone or saved (the database is the snapshot's now). */
let frozen = false;

/** Debug menu → Scenarios → Load: the world replaced by snapshot `id`, `p` its protagonist. Everyone is sent off (4012:
 *  their page reloads), the rows go in, and this process ends without saving; the next one is built from them and takes
 *  the live state as it starts and when `p` is back in (restoreLive). */
function onSnapshotLoad(p: Player, id: string) {
  const snap = TEST && !frozen ? readSnapshot(id) : null;
  if (!snap || snap.world !== WORLD_ID) return;
  frozen = true;
  process.send?.({ t: 'closing' }); // (server/index.ts: whoever comes next waits for the next process, built from the rows)
  for (const o of players.values()) o.ws.close(4012, 'snapshot');
  // (The close frames on their way; anything written meanwhile is wiped with the rest.)
  setTimeout(() => {
    restoreDb(db.raw, snap.tables, p.browserId);
    db.setName(p.browserId, p.name); // (playing the protagonist, under their own name)
    setPending(db.raw, snap.live, p.browserId);
    process.exit(0);
  }, 250);
}

/** A snapshot just loaded (onSnapshotLoad), taken as this process starts: the clock and the weather now, the walkers
 *  and the protagonist once they're in (restoreLive), the first time only. */
let pending = TEST ? takePending<LiveState>(db.raw) : null;

/** The loaded snapshot's protagonist is in: the walkers as they were (prey on them kept), and them facing the way they
 *  faced, as hurt as they were, with the same slot in hand. */
function restoreLive(p: Player) {
  if (!pending || p.browserId !== pending.loader) return;
  const { live } = pending;
  pending = null; // (once: a reload or a second tab later finds the world as it has gone on since)
  const now = performance.now();
  guardians.restore(live.walkers, live.savedNow, now, (id) => (id === live.saver.id ? p.id : -1));
  p.health = live.saver.health;
  moveTo(p, { ...p.state, facing: live.saver.facing });
  p.yaw = quantizeYaw(live.saver.facing);
  send(p.ws, { t: 'snapshot', slot: live.saver.slot });
}

/** A message a level without the world's things doesn't take (IN_LEVEL): refused, with what the client needs to undo its
 *  guess (a dropped item back in its box, a placed one back in the bag). */
function refuseInLevel(p: Player, msg: ClientMsg) {
  if (msg.t === 'drop') {
    send(p.ws, { t: 'notice', text: TEXT.notice.cantDropHere });
    if (typeof msg.box === 'string' && boxSize(msg.box)) send(p.ws, boxMsg(p.browserId, msg.box));
  } else if (msg.t === 'place' || msg.t === 'build' || msg.t === 'unplace' || msg.t === 'wire') {
    send(p.ws, { t: 'notice', text: TEXT.notice.cantPlace });
    sendBox(p, 'bag');
  } else if (msg.t === 'throw' || msg.t === 'fit' || msg.t === 'unfit') sendBox(p, 'bag');
}

// Sips and refills: the client plays the animation, then asks. Refused ones still get the real state.
// No repaired water bottle in the bag (left in a chest, or still broken), no drinking or filling (maxSips 0).
function onDrink(p: Player) {
  drink(p.heat, Date.now());
  send(p.ws, waterMsg(p.heat));
}

function onFill(p: Player) {
  const at = fill(p.heat, p.state, Date.now());
  if (at && at.well) power.pump(at.well.id);
  send(p.ws, waterMsg(p.heat));
}

/** A player's items changed: their water bottle follows, on every connection. */
function gearChanged(browserId: string) {
  const sips = bottleSips(items.slots(browserId, 'bag'));
  for (const o of players.values()) {
    if (o.browserId === browserId && setBottle(o.heat, sips)) send(o.ws, waterMsg(o.heat));
  }
}

// Vehicles (server/vehicles.ts): standing a broken one up, getting on and off.
function onRepairVehicle(p: Player, id: unknown) {
  if (p.down) return;
  const r = vehicleSrv.repair(p.state, id);
  if (typeof r === 'string') return send(p.ws, { t: 'notice', text: r });
  sendShared(cargoBox(r.id)); // its cargo opens
}

function onMount(p: Player, id: unknown) {
  if (p.down || !p.ready) return;
  // A quad someone rides: on its back, behind them.
  const v = vehicles.find((q) => q.id === id);
  const rider = v?.rider !== undefined ? playerById(v.rider) : undefined;
  const r = v?.rider !== undefined ? vehicleSrv.board(p.id, p.state, id, rider && !rider.down ? rider.state : undefined)
    : vehicleSrv.mount(p.id, p.browserId, p.state, id);
  if (typeof r === 'string') return send(p.ws, { t: 'notice', text: r });
  p.state = r; // the client takes it with the next snapshot (src/net/prediction.ts reconcile)
}

/** After a step (`before`: the state it started from): off the bike (the bike key): it's parked where they got off
 *  (and the cart they tow behind it). Still on it, towing nothing: backing it up to the cart hitches it. */
function offBike(p: Player, before: PlayerState) {
  // Off the beginning's tug: parked where they got off, and the client told (it predicted as much already).
  if (before.tug && !p.state.tug) return void send(p.ws, { t: 'tug', ...tutorial.parkTug(p.id, p.state) });
  if (before.pillion && !p.state.pillion) vehicleSrv.unboard(p.id); // off the back of a quad (the bike key)
  if (before.bike && !p.state.bike) vehicleSrv.release(p.id, before.riding ? p.state : undefined);
  else if (p.state.riding && !p.state.tow) {
    const towing = vehicleSrv.tryHitch(p.id, p.state);
    if (towing) p.state = towing; // the client takes it with the next snapshot (src/net/prediction.ts reconcile)
  }
}

/** On foot at the cart's tongue: F lets it go from the bike or quad (server/vehicles.ts unhitch). */
function onUnhitch(p: Player, id: unknown) {
  if (p.down || !p.ready) return;
  const r = vehicleSrv.unhitch(p.state, id);
  if (r !== true) send(p.ws, { t: 'notice', text: r });
}

/** The parked cart unfolded or packed, the cart key looking at it (server/vehicles.ts unfold). */
function onUnfoldCart(p: Player, id: unknown, open: unknown) {
  if (p.down || !p.ready) return;
  const r = vehicleSrv.unfold(p.state, id, open);
  if (r !== true) send(p.ws, { t: 'notice', text: r });
}

/** The parked cart a level up with the wrench, from the build menu (server/vehicles.ts upgrade). */
function onUpgradeCart(p: Player, id: unknown) {
  if (p.down || !p.ready) return;
  const r = vehicleSrv.upgrade(p.browserId, p.state, id);
  if (typeof r === 'string') return send(p.ws, { t: 'notice', text: r });
  sendBox(p, 'bag');
  gearChanged(p.browserId);
}

/** What casts shade on players besides the world (shared/shade.ts): everyone standing (shorter crouched) or riding
 *  (the bike as a low capsule along its heading), and the bikes standing or lying on the sand. Rebuilt every CASTERS_MS. */
let casters: Caster[] = [];
let castersAt = -Infinity;
const CASTERS_MS = 250;
function shadeCasters(now: number): Caster[] {
  if (now - castersAt < CASTERS_MS) return casters;
  castersAt = now;
  casters = [];
  for (const o of players.values()) {
    const s = o.state;
    if (o.down || !o.ready || !levelOf(o).things) continue; // (someone in a level stands in its frame, not on the sand)
    casters.push({ x: s.x, z: s.z, ax: 1, az: 0, half: 0, r: 0.28, y0: s.y, y1: s.y + (s.crouching ? 1.2 : 1.8), id: o.id });
    if (s.riding) casters.push({ x: s.x, z: s.z, ax: -Math.sin(s.heading), az: -Math.cos(s.heading), half: 0.55, r: 0.35, y0: s.y, y1: s.y + 1, id: o.id });
  }
  for (const v of vehicles) {
    if (v.rider !== undefined) continue;
    if (v.kind === CART) casters.push({ x: v.x, z: v.z, ax: -Math.sin(v.heading), az: -Math.cos(v.heading), half: 0.9, r: 0.75, y0: -Infinity, y1: v.y + 1 });
    else if (v.up) casters.push({ x: v.x, z: v.z, ax: -Math.sin(v.heading), az: -Math.cos(v.heading), half: 0.55, r: 0.35, y0: -Infinity, y1: v.y + 1 });
    else casters.push({ x: v.x, z: v.z, ax: 1, az: 0, half: 0, r: 0.7, y0: -Infinity, y1: v.y + 0.6 });
  }
  return casters;
}

// Heat builds up in the sun (server/water.ts); STROKE_S after the meter is full the player dies of heatstroke and respawns
// at their bedroll or their pod, recovered.
// The next snapshot carries the new position, which the client snaps to (src/net/prediction.ts reconcile).
function heat(p: Player, dt: number, tod: number, serverNow: number) {
  const now = Date.now();
  // No weather in here (shared/levels.ts): no storm's shade, front or gas, and no vortex; the heat follows the level's climate.
  const weather = levelOf(p).weather;
  const storm = weather ? stormAt(storms.storms, p.state.x, p.state.z, serverNow) : 0;
  const r = tickHeat(p.heat, dt, p.state, p.input, tod, storm, now, { casters: shadeCasters(now), self: p.id });
  if (r === 'died') {
    die(p, 'heat');
  } else if (r === 'send') {
    send(p.ws, waterMsg(p.heat));
  }
  // Out in the open in a mega-storm front you choke; under cover it wears off.
  const choking = weather ? frontExposure(storms.storms, p.state.x, p.state.y, p.state.z, serverNow) : 0;
  p.choke = Math.max(0, p.choke + (choking > 0 ? choking : -CHOKE_RECOVER) * dt);
  if (p.choke >= CHOKE_S && !p.down) die(p, 'storm', [WIND.x * 4, 1, WIND.z * 4]); // bowled over downwind
  // With your head in poison gas (in a shelter too) you choke; out of it, it wears off. Not just after respawning.
  const grace = Date.now() - p.heat.diedAt < DOWN_MS + GAS_GRACE_S * 1000;
  const gassed = grace || !weather ? 0 : gasExposure(storms.gas, p.state.x, p.state.y, p.state.z, serverNow);
  p.gassed = Math.max(0, p.gassed + (gassed > 0 ? gassed : -GAS_RECOVER) * dt);
  if (p.gassed >= GAS_S && !p.down) die(p, 'gas'); // slumps where they stand
  // In a sand vortex's core: torn off your feet and thrown high, spinning out of it.
  const v = p.down || !weather ? null : inVortexCore(storms.vorticesNear(p.state.x, p.state.z, 100, nearScratch), p.state.x, p.state.y, p.state.z, serverNow);
  if (v) {
    const c = vortexCentre(v, serverNow, { x: 0, z: 0 });
    const dx = p.state.x - c.x, dz = p.state.z - c.z, d = Math.hypot(dx, dz) || 1;
    const r2 = (n: number) => Math.round(n * 100) / 100;
    die(p, 'vortex', [r2((-dz / d) * FLING_ROUND + (dx / d) * FLING_OUT), FLING_UP, r2((dx / d) * FLING_ROUND + (dz / d) * FLING_OUT)]);
  }
}

/** A sand vortex's throw (m/s): round it, out of it and up. */
const FLING_ROUND = 18;
const FLING_OUT = 5;
const FLING_UP = 32;

/** A blow of `damage` (shared/health.ts): a shield plate takes it whole (shielded), else it comes off their health
 *  and they die of it at 0. `push` and `bolt` as for die(). */
function hurt(p: Player, cause: DeathCause, damage: number, push: [number, number, number] = [0, 0, 0], bolt?: number) {
  if (p.down || !p.ready || lives <= 0 || !levelOf(p).mortal || shielded(p, push)) return;
  p.health = Math.max(0, p.health - damage);
  if (p.health <= 0) die(p, cause, push, bolt);
}

/** Their health is gone: by a blow (hurt), or all at once by heatstroke, choking or a vortex, which no shield stops.
 *  Drop where they stand (off the bike, stopped) for DOWN_MS, as a ragdoll thrown by `push`; then respawn().
 *  `bolt`: the guardian's bolt that did it, which the client lets reach them first. */
function die(p: Player, cause: DeathCause, push: [number, number, number] = [0, 0, 0], bolt?: number) {
  if (p.down || !p.ready || lives <= 0 || !levelOf(p).mortal) return; // (nothing kills in an immortal level: Level.mortal)
  p.health = 0;
  p.down = { until: Date.now() + DOWN_MS, push };
  p.inputs.clear();
  p.input = 0;
  crash.leaveAll(p.id);
  p.choke = 0;
  p.gassed = 0;
  vehicleSrv.release(p.id, p.state.riding ? p.state : undefined); // the bike falls where they did
  p.state = { ...p.state, vx: 0, vy: 0, vz: 0, riding: false, bike: 0, quad: undefined, pillion: 0, sliding: false, crouching: false };
  revive(p.heat, Date.now());
  send(p.ws, { t: 'died', cause, push, ...(bolt !== undefined ? { bolt } : {}) });
  const obit: Obituary = { t: 'obituary', id: p.id, color: p.color, name: p.name, cause, at: Date.now() };
  db.putObituary(obit);
  for (const o of players.values()) send(o.ws, obit);
  // The bag past the hotbar stays where they fell (shared/corpse.ts); in a level without the world's things, at its
  // door out in the desert (the packs' table has no level yet: docs/levels.md phase 5).
  const fell = levelOf(p).things ? p.state : levelDoor(p);
  const pack = corpses.leave(p.browserId, p.color, fell.x, fell.z);
  if (pack) {
    sendBox(p, pack);
    sendBox(p, 'bag');
    gearChanged(p.browserId);
  }
  if (LAB || TEST) return; // (endless lives in the lab and the test world)
  lives--;
  db.setSetting('lives', lives);
  for (const o of players.values()) send(o.ws, { t: 'lives', n: lives, beaten });
  if (lives <= 0) gameOver();
}

/** A blow (hurt) on someone wearing a shield plate: it takes the whole blow, its last one (shared/gear.ts
 *  shieldSaves) breaking it (SHIELD_BREAKS), and for a moment after nothing else can hurt them (shieldGraceMs). True
 *  if they live. */
function shielded(p: Player, push: [number, number, number]): boolean {
  const now = Date.now();
  if (now < p.shieldUntil) return true;
  const plate = equipped(items.slots(p.browserId, 'equip'), 'armor');
  if (!plate) return false;
  const ms = Math.round(shieldGraceMs(quality(plate))), tier = tierOf(plate); // before it breaks
  p.shieldUntil = now + ms;
  const broke = items.wearShield(p.browserId);
  sendBox(p, 'equip');
  const s = p.state;
  const msg: ServerMsg = { t: 'shieldBreak', id: p.id, x: round4(s.x), y: round4(s.y), z: round4(s.z), push, tier, ms, ...(broke ? {} : { held: true as const }) };
  for (const o of players.values()) if (sameNear(o, s, BOT_SEND_R)) send(o.ws, msg);
  return true;
}

/** The last life is gone: everyone sees how it ended, then the world closes for good (new joins are turned away). */
function gameOver() {
  console.log(`world ${WORLD_ID}: game over`);
  setTimeout(() => {
    for (const p of players.values()) {
      save(p);
      p.ws.close(4410, 'game over');
    }
  }, DOWN_MS);
}

/** The client saw a guardian's foot come down on it (the feet are client IK). */
function onStomped(p: Player, g: number) {
  const s = p.state;
  if (!p.down && p.ready && guardians.stomp(g, { id: p.id, x: s.x, y: s.y, z: s.z, safe: Date.now() - p.heat.diedAt < BOT_GRACE_MS }, performance.now())) hurt(p, 'guardian', KILL);
}

/** Where `p` comes back after dying (docs/cart.md "Spawn"): beside their own vehicle (the bike or quad they drove last),
 *  brought with its cart to the safe area round their pod first unless another owner is alive (server/vehicles.ts
 *  rescue: so this moves them, once), facing it, if nobody's riding it and there's a free spot by it (shared/safeAreas.ts vehicleWakeSpot); else beside
 *  the world's cart if it's the camp (parked, unfolded, level ≥ 1: shared/cart.ts isCamp; everyone's) and there's a
 *  free spot by it (campWakeSpot), facing it; else at their spawn point, a bedroll (anyone's, server/placed.ts
 *  spawnOf), if they have one and it's still down; else beside the hatch of the pod they first came down in (podOf).
 *  The camp beats the bedroll: unfolding it is making camp. */
function homeOf(p: Player): { x: number; y?: number; z: number; facing?: number } {
  const own = vehicleSrv.rescue(p.browserId, podOf(p.browserId), alive);
  const byOwn = own && vehicleWakeSpot(own, (x, z) => clearToWake(x, z, own.y));
  if (byOwn) return { ...byOwn, y: heightAt(byOwn.x, byOwn.z) };
  const camp = vehicleSrv.camp();
  const by = camp && campWakeSpot(camp, (x, z) => clearToWake(x, z, camp.y));
  if (by) return { ...by, y: heightAt(by.x, by.z) };
  const b = placedThings.spawnOf(p.browserId);
  return b ? { x: b.x, y: b.y + 0.2, z: b.z } : spawnPoint(podOf(p.browserId));
}

/** Is player `browserId` alive: in the game (here, ready) and not lying dead. */
function alive(browserId: string): boolean {
  for (const o of players.values()) if (o.browserId === browserId && o.ready && !o.down) return true;
  return false;
}

/** Can a player wake up standing at (x, z) on the desert's sand, `nearY` the cart's (or their vehicle's) height: the sand there about as high,
 *  not a rock or a slip face, no shelter, nothing over it (a canopy's or tarp's canvas, a deck, a roof) and nothing to
 *  be pushed out of (the cart's own capsules, what's built, scrap, machines: the level's collide, a body a little wider
 *  than a player's). */
function clearToWake(x: number, z: number, nearY: number): boolean {
  const L = level(DESERT), y = heightAt(x, z);
  if (Math.abs(y - nearY) > 1 || onRock(x, z) || isSlipFace(x, z) || overShelter(x, z, 1)) return false;
  if (L.ground(x, z, Infinity) > y + 0.05 || L.ceiling(x, z, y, PLAYER_HEIGHT, PLAYER_RADIUS) < y + 0.05) return false;
  const c = { x, z, vx: 0, vz: 0 };
  const top = L.collide(c, y, y, PLAYER_RADIUS + 0.15, PLAYER_HEIGHT, 0, x, z);
  return c.x === x && c.z === z && top <= y + STEP_UP;
}

/** Tell `p` which bedroll is their spawn point (its lantern, the locator's home: src/world/placed.ts, src/ui/locator.ts), or none. */
function sendSpawn(p: Player) {
  const b = placedThings.spawnOf(p.browserId);
  send(p.ws, { t: 'spawn', id: b?.id ?? null, at: b ? { x: b.x, y: b.y, z: b.z } : null });
}

/** F on a bedroll: it becomes your spawn point, or stops being it (server/placed.ts toggleSpawn). */
function onSpawnToggle(p: Player, id: unknown) {
  const r = p.down ? TEXT.notice.cantPlace : placedThings.toggleSpawn(p.browserId, p.state, id);
  if (r) send(p.ws, { t: 'notice', text: r });
  sendSpawn(p);
}

/** Back by their vehicle, the cart, at their bedroll or their pod, cooled down, with a full canteen. */
function respawn(p: Player) {
  p.down = null;
  p.inputs.clear();
  const home = homeOf(p);
  p.state = spawnState(home.x, home.z, home.y, DESERT, home.facing);
  // Facing their vehicle or the cart (the client turns its camera there: the respawn's `facing`).
  if (home.facing !== undefined) p.yaw = quantizeYaw(home.facing);
  p.health = HEALTH_MAX;
  revive(p.heat, Date.now());
  save(p);
  send(p.ws, home.facing !== undefined ? { t: 'respawn', facing: home.facing } : { t: 'respawn' });
  send(p.ws, waterMsg(p.heat));
}

/** Respawned this recently (ms): the guardians and drones leave you alone. */
const BOT_GRACE_MS = 5000;
let botAccum = 0;
function tickBots(elapsed: number, now: number, tod: number) {
  botAccum += elapsed;
  // A little early is fine (dt is what passed): six ~16.7 ms ticks make a tenth, not seven (~9 Hz, uneven).
  if (botAccum < 1 / BOT_HZ - 0.005) return;
  const dt = Math.min(botAccum, 0.5);
  botAccum = 0;
  const wall = Date.now();
  // Only the players in a level they hunt in (shared/levels.ts `enemies`): one indoors is lost at the door.
  const prey = hunted(players.values());
  const botOf = (p: Player): BotPlayer => ({ id: p.id, x: p.state.x, y: p.state.y, z: p.state.z, safe: !p.ready || !!p.down || wall - p.heat.diedAt < BOT_GRACE_MS, level: p.state.level });
  const list = prey.map(botOf);
  // The wardens keep indoors wherever that is (a level's posts, server/wardens.ts): everyone but those in a level of
  // their own (Level.private: its frame is shared by every copy of it).
  const indoors = [...players.values()].filter((p) => !levelOf(p).enemies && !levelOf(p).private);
  const everyone = [...list, ...indoors.map(botOf)];
  guardians.storms = storms.storms;
  // The vortices near anyone: the drones only fly near players (they drag them in from 700 m).
  const near = new Map<number, Vortex>();
  for (const p of list) for (const v of storms.vorticesNear(p.x, p.z, 1500, nearScratch)) near.set(v.id, v);
  guardians.vortices = [...near.values()];
  const furrows: Furrow[] = [];
  const crushed = harvesters.tick(now, list, furrows, storms.storms);
  for (const f of furrows) terrain.crater(f.x, f.z, f.r, f.mm, false);
  const r = guardians.tick(dt, now, tod, list, everyone);
  for (const k of guardians.crashes()) dropSpoils(k);
  // The bolts go out before the deaths they cause, so the client has the bolt to hold the death for (src/net/net.ts).
  for (const p of prey) {
    for (const e of r.events) if ((e.level ?? DESERT) === DESERT && Math.hypot(e.x - p.state.x, e.z - p.state.z) < BOT_SEND_R) send(p.ws, e.msg);
    send(p.ws, guardians.msg(now, p.id, p.state.x, p.state.z));
  }
  // Indoors in a level: its wardens and their bolts only.
  for (const p of indoors) {
    for (const e of r.events) if (e.level === p.state.level && Math.hypot(e.x - p.state.x, e.z - p.state.z) < BOT_SEND_R) send(p.ws, e.msg);
    send(p.ws, guardians.levelMsg(now, p.id, p.state.x, p.state.z, p.state.level));
    if (r.shot.includes(p.id)) {
      const hit = boltPush(p, r.events.filter((e) => e.level === p.state.level), 'boom', BLAST_R);
      hurt(p, 'laser', KILL, hit.push, hit.id);
    }
  }
  for (const p of prey) {
    const c = crushed.find((o) => o.id === p.id);
    if (c) hurt(p, 'harvester', KILL, c.push);
    else if (r.shot.includes(p.id)) {
      const hit = boltPush(p, r.events.filter((e) => (e.level ?? DESERT) === DESERT), 'boom', BLAST_R);
      hurt(p, 'laser', KILL, hit.push, hit.id);
    } else if (r.blasted.includes(p.id)) hurt(p, 'missile', KILL, boltPush(p, r.events, 'blast', MISSILE_BLAST_R).push);
    else if (r.mauled.includes(p.id)) hurt(p, 'runner', KILL, runnerPush(p));
    else if (r.bitten.has(p.id)) hurt(p, 'crawler', r.bitten.get(p.id)!);
  }
  for (const e of r.events) if ((e.level ?? DESERT) === DESERT && ((e.msg.t === 'boom' && e.msg.ground) || e.msg.t === 'blast')) terrain.crater(e.msg.x, e.msg.z, CRATER_R, CRATER_MM);
  const b = bosses.tick(dt, now, list);
  for (const p of prey) {
    const k = b.kills.find((o) => o.id === p.id);
    if (k) hurt(p, k.cause, KILL, k.push);
    // msgs tracks visibility transitions: do not advance that state when this snapshot would be skipped.
    if (p.ws.bufferedAmount <= SOFT_BACKLOG_BYTES) for (const m of bosses.msgs(now, p.id, p.state.x, p.state.z)) send(p.ws, m);
  }
  bossOut(b);
  if (now - whereSentAt > 1000) {
    whereSentAt = now;
    sendAll(bosses.whereMsg());
  }
}

let whereSentAt = 0;

/** A message to everyone. */
function sendAll(msg: ServerMsg) {
  const json = JSON.stringify(msg);
  for (const o of players.values()) if (o.ws.readyState === o.ws.OPEN) sendJson(o.ws, json);
}

/** Settings key of a called boss: the hits it has taken + 1 while it's about, 0 once it's dead (none called). */
const calledKey = (kind: BossKind) => `called_${kind}`;

/** The receiver in hand (shared/bosses.ts RECEIVERS), repaired: spend its cell and call its boss, some way off. */
function onCall(p: Player) {
  const held = p.slot < 0 ? undefined : items.slots(p.browserId, 'bag')[p.slot];
  const kind = receiverBoss(held?.kind);
  const s = p.state;
  if (p.down || !kind || !repaired(held) || bosses.alive(kind) || toolsDown(storms.storms, s.x, s.y, s.z, performance.now())) return;
  if (!bosses.call(kind, { id: p.id, x: s.x, y: s.y, z: s.z, safe: false }, performance.now())) return;
  items.spendPart(p.browserId, p.slot, 0); // the uranium cell (shared/gear.ts: first slot)
  sendBox(p, 'bag');
  db.setSetting(calledKey(kind), 1);
  saveBossPlaces();
  console.log(`world ${WORLD_ID}: ${kind} called`);
  sendAll(bosses.whereMsg());
}

/** Called bosses keep their location and damage across restarts; only transient attacks reset. */
function recall(p: Player) {
  const s = p.state;
  for (const kind of BOSS_KINDS) {
    const v = db.getSetting(calledKey(kind)) ?? 0;
    const x = db.getSetting(`${calledKey(kind)}_x`), z = db.getSetting(`${calledKey(kind)}_z`), yaw = db.getSetting(`${calledKey(kind)}_yaw`);
    const at = x !== undefined && z !== undefined && yaw !== undefined && [x, z, yaw].every(Number.isFinite) ? { x, z, yaw } : undefined;
    if (v > 0 && !bosses.alive(kind)) bosses.call(kind, { id: p.id, x: s.x, y: s.y, z: s.z, safe: false }, performance.now(), v - 1, at);
  }
  saveBossPlaces();
  send(p.ws, bosses.whereMsg());
}

function saveBossPlaces() {
  db.tx(() => {
    for (const b of bosses.bosses) if (b.called && b.deadAt < 0) {
      db.setSetting(`${calledKey(b.kind)}_x`, b.x);
      db.setSetting(`${calledKey(b.kind)}_z`, b.z);
      db.setSetting(`${calledKey(b.kind)}_yaw`, b.yaw);
    }
  });
}

/** The sand marks and one-off effects of the bosses (server/bosses.ts). */
function bossOut(b: BossOut) {
  for (const c of b.craters) terrain.crater(c.x, c.z, c.r, c.mm, false);
  for (const e of b.events) {
    const json = JSON.stringify(e.msg);
    for (const p of hunted(players.values())) if (Math.hypot(e.x - p.state.x, e.z - p.state.z) < BOSS_SEND_R && p.ws.readyState === p.ws.OPEN) sendJson(p.ws, json);
  }
}

/** The nearest bolt burst ('boom') or missile blast throws a player it killed; `id` is that bolt's or missile's. */
function boltPush(p: Player, events: { msg: ServerMsg }[], t: 'boom' | 'blast', r: number): { push: [number, number, number]; id?: number } {
  let best: Extract<ServerMsg, { t: 'boom' | 'blast' }> | null = null;
  for (const { msg: m } of events) {
    if (m.t === t && (!best || Math.hypot(m.x - p.state.x, m.z - p.state.z) < Math.hypot(best.x - p.state.x, best.z - p.state.z))) best = m;
  }
  return best ? { push: blastPush(best.x, best.y, best.z, p.state.x, p.state.y, p.state.z, r), id: best.id } : { push: [0, 0, 0] };
}

/** A shot may start this far (m) from the eye: the third-person camera backs off up to 4.5 m along the view ray. */
const SHOT_FROM = 6;
/** A blaster's beam ending this high (m) over the sand still bursts there: on a low wall, a wreck or scrap. */
const BURST_UP = 6;
/** How fast (m/s) a shooter may have gone on moving while their plasma bolt flew: a slide's. */
const BOLT_MOVE = 16;
/** A shot of any gun (shared/rifle.ts GUNS): the gun in hand and charged, within its reach, from the shooter's eye.
 *  Shown to everyone near. */
function onFire(p: Player, m: Extract<ClientMsg, { t: 'fire' }>) {
  const now = performance.now();
  // Where nothing hunts (shared/levels.ts), a shot hits no walker, drone, jet, harvester or boss: they are the desert's.
  // Only the wardens keep indoors in a level too (server/wardens.ts: one in another level isn't hit).
  const hunted = levelOf(p).enemies;
  if (!hunted) m = { t: 'fire', x: m.x, y: m.y, z: m.z, ex: m.ex, ey: m.ey, ez: m.ez, ...(m.w !== undefined ? { w: m.w, wi: m.wi } : {}) };
  const nums = [m.x, m.y, m.z, m.ex, m.ey, m.ez];
  if (!nums.every((v) => typeof v === 'number' && Number.isFinite(v))) return;
  const held = p.slot < 0 ? undefined : items.slots(p.browserId, 'bag')[p.slot];
  const kind = held?.kind;
  const gun = kind ? GUNS[kind] : undefined;
  if (p.down || !kind || !gun || !repaired(held)) return;
  // A little slack for network jitter bunching two clicks together. A plasma bolt (shared/rifle.ts PLASMA_SPEED) is
  // claimed where it lands, up to its whole flight after the trigger: two can land that much closer together, and
  // the shooter has gone on moving meanwhile (from where it was fired, up to a slide's speed for the flight).
  const flight = gun.bolt ? gun.range / PLASMA_SPEED : 0;
  if (now - p.firedAt < gunCooldown(gun.cooldown, quality(held)) * 0.8 - flight * 1000) return;
  if (Math.hypot(m.ex - m.x, m.ey - m.y, m.ez - m.z) > gun.range + 5) return;
  p.firedAt = now;
  const s = p.state;
  if (Math.hypot(m.x - s.x, m.y - (s.y + EYE_HEIGHT), m.z - s.z) > SHOT_FROM + flight * BOLT_MOVE) return;
  const wall = Date.now();
  const by = { id: p.id, x: s.x, y: s.y, z: s.z, safe: wall - p.heat.diedAt < BOT_GRACE_MS, level: s.level };
  // What the beam struck, by the client's claim (shared/protocol.ts 'fire'), as the server checks it; each takes the
  // gun's damage through its armour (shared/rifle.ts bites).
  let hit = false, seen = false;
  if (m.b !== undefined) {
    const out: BossOut = { kills: [], craters: [], events: [] };
    const r = bosses.shoot(by, m.x, m.y, m.z, m.ex, m.ey, m.ez, m.b, m.bi ?? -1, now, out, gun);
    bossOut(out);
    if (r.boss?.called) db.setSetting(calledKey(r.boss.kind), r.kill ? 0 : BOSSES[r.boss.kind].hp - r.boss.hp + 1);
    if (r.kill) dropBossSpoils(r.kill);
    (hit = r.hit), (seen = !!r.seen);
  } else if (m.r !== undefined) {
    const r = guardians.runners.shoot(by, m.ex, m.ey, m.ez, m.r, m.ri ?? -1, now, gun);
    if (r.kill) dropRunnerSpoils(r.kill);
    (hit = r.hit), (seen = !!r.seen);
  } else if (m.w !== undefined) {
    const r = guardians.wardens.shoot(by, m.ex, m.ey, m.ez, m.w, m.wi ?? -1, now, gun);
    if (r.kill) dropWardenSpoils(r.kill);
    (hit = r.hit), (seen = !!r.seen);
  } else if (m.n !== undefined) {
    const r = guardians.nests.shoot(m.ex, m.ey, m.ez, m.n, now, gun);
    if (r.kill) dropNestSpoils(r.kill);
    hit = r.hit;
  } else if (m.h !== undefined) {
    const r = harvesters.shoot(m.x, m.z, m.ex, m.ey, m.ez, m.h, m.hi, now, gun);
    if (r.kill) dropHarvesterSpoils(r.kill);
    (hit = r.hit), (seen = !!r.seen);
  } else if (m.j !== undefined) hit = jets.shoot(m.x, m.y, m.z, m.ex, m.ey, m.ez, m.j, now, gun);
  else if (m.d !== undefined) hit = guardians.shootDrone(m.x, m.y, m.z, m.ex, m.ey, m.ez, m.d, now, p.id, gun);
  else if (m.g !== undefined) {
    const r = guardians.shoot(by, m.x, m.y, m.z, m.ex, m.ey, m.ez, m.g, m.i, now, gun);
    if (r.kill) dropSpoils(r.kill);
    (hit = r.hit), (seen = !!r.seen);
  }
  // The blaster's bolt bursts where it stopped: on what it struck, or on the sand, rock or a shelter's wall there; spent
  // at its whole reach on nothing, it just goes out (as the clients draw it, src/held/rifle.ts heavyImpact).
  const spent = Math.hypot(m.ex - m.x, m.ey - m.y, m.ez - m.z) >= gun.range - 1 && heightAt(m.ex, m.ez) <= m.ey - 0.3;
  if (gun.blast && hunted && (hit || seen || (!spent && stopsOnGround(m.ex, m.ey, m.ez)))) hit = burst(by, gun, m) || hit;
  const zap: ServerMsg = { t: 'zap', by: p.id, x: m.x, y: m.y, z: m.z, ex: m.ex, ey: m.ey, ez: m.ez, hit, ...(kind !== RIFLE ? { gun: kind } : {}) };
  for (const o of players.values()) if (o !== p && sameNear(o, s, BOT_SEND_R)) send(o.ws, zap);
}

/** Could a beam end at (x, y, z) on something solid of the desert: the sand or rock (within BURST_UP over heightAt:
 *  low walls, wrecks and scrap sit on it), or in a shelter? */
function stopsOnGround(x: number, y: number, z: number): boolean {
  return y <= heightAt(x, z) + BURST_UP || shelterSolid(x, y, z) !== null;
}

/**
 * A blaster's burst (shared/rifle.ts BLASTER) where shot `m` stopped: everything damageable within gun.blast of it takes
 * blastDamage: drones, jets, the nests' spiderlings, the harvesters' cores and the walkers' weak points (where the
 * server reckons them, server/guardians.ts pointAt); hulls of plate take none of it, the bosses (their weak points are
 * only where the client draws them) and players none at all. The thing the beam struck itself already took its hit
 * (a jet, a spiderling, a harvester's core: skipped; a walker's point or a drone it broke or downed is gone). Kills drop
 * as from a shot. Returns whether it hurt anything.
 */
function burst(by: BotPlayer, gun: Gun, m: Extract<ClientMsg, { t: 'fire' }>): boolean {
  const now = performance.now(), r = gun.blast ?? 0, { ex, ey, ez } = m, dmg = (d: number) => blastDamage(gun, d);
  const walkers = guardians.burst(by, ex, ey, ez, r, dmg, now);
  for (const k of walkers.kills) dropSpoils(k);
  const drones = guardians.drones.burst(ex, ey, ez, r, dmg, now, by.id);
  const jetsHurt = jets.burst(ex, ey, ez, r, dmg, now, m.j ?? -1);
  const lings = guardians.nests.burst(ex, ey, ez, r, dmg, now, m.n ?? -1);
  for (const k of lings.kills) dropNestSpoils(k);
  const cores = harvesters.burst(ex, ey, ez, r, dmg, now, m.h ?? -1, m.hi ?? -1);
  for (const k of cores.kills) dropHarvesterSpoils(k);
  const runs = guardians.runners.burst(by, ex, ey, ez, r, dmg, now, m.r ?? -1, m.ri ?? -1);
  for (const k of runs.kills) dropRunnerSpoils(k);
  const wards = guardians.wardens.burst(by, ex, ey, ez, r, dmg, now, m.w ?? -1, m.wi ?? -1);
  for (const k of wards.kills) dropWardenSpoils(k);
  return walkers.hit || drones > 0 || jetsHurt > 0 || lings.n > 0 || cores.hit || runs.hit || wards.hit;
}

/** The jammer held on a jet or drone (shared/jammer.ts): with the jammer in hand and the target in the cone from the
 *  eye, the lock builds by the time since the last word (at most a little over the client's send interval: it can't
 *  run ahead), bleeding off for any gap beyond; a new target starts over. At JAM_MS the target goes down, gliding. */
function onJam(p: Player, m: Extract<ClientMsg, { t: 'jam' }>) {
  const now = performance.now();
  const nums = [m.x, m.y, m.z, m.dx, m.dy, m.dz];
  if (!nums.every((v) => typeof v === 'number' && Number.isFinite(v)) || !Number.isInteger(m.id) || (m.kind !== 'jet' && m.kind !== 'drone')) return;
  const held = p.slot < 0 ? undefined : items.slots(p.browserId, 'bag')[p.slot];
  const s = p.state, len = Math.hypot(m.dx, m.dy, m.dz);
  if (held?.kind !== JAMMER || !repaired(held) || p.down || len < 0.5 || Math.hypot(m.x - s.x, m.y - (s.y + EYE_HEIGHT), m.z - s.z) > SHOT_FROM) return;
  if (toolsDown(storms.storms, s.x, s.y, s.z, now)) return; // dead in a storm's static
  // A jet moves fast: the client sees it where it was some ping ago, so any of the last half second will do.
  const seen = (at: { x: number; y: number; z: number } | null) => !!at && inCone(m.x, m.y, m.z, m.dx / len, m.dy / len, m.dz / len, at.x, at.y, at.z, 0.1);
  if (m.kind === 'jet' ? ![0, 150, 300, 500].some((ago) => seen(jets.where(m.id, now, ago))) : !seen(guardians.droneAt(m.id))) return;
  const j = p.jam && p.jam.kind === m.kind && p.jam.id === m.id ? p.jam : (p.jam = { kind: m.kind, id: m.id, acc: 0, at: now });
  const gap = now - j.at, step = Math.min(gap, JAM_SEND_MS * 1.5);
  j.acc = Math.max(0, j.acc - (gap - step) * JAM_BLEED) + step;
  j.at = now;
  if (j.acc < jamMs(JAM_MS, quality(held))) return;
  p.jam = null;
  if (m.kind === 'jet') jets.jam(m.id, now);
  else guardians.jamDrone(m.id, now);
}

/** Thrown scrap (shared/throw.ts): a throwable in that hotbar slot, not too soon after the last, from the thrower's
 *  eye and out in the open. It leaves the bag and flies (server/throws.ts), shown to everyone near. */
function onThrow(p: Player, m: Extract<ClientMsg, { t: 'throw' }>) {
  const now = performance.now();
  const nums = [m.x, m.y, m.z, m.dx, m.dy, m.dz];
  if (!nums.every((v) => typeof v === 'number' && Number.isFinite(v)) || !Number.isInteger(m.n)) return;
  if (!Number.isInteger(m.slot) || m.slot < 0 || m.slot >= HOTBAR || p.down) return;
  const s = p.state, len = Math.hypot(m.dx, m.dy, m.dz);
  if (s.riding || len < 0.5 || now - p.firedAt < THROW_MS * 0.8 || indoors(s.x, s.y, s.z)) return;
  if (Math.hypot(m.x - s.x, m.y - (s.y + EYE_HEIGHT), m.z - s.z) > SHOT_FROM) return;
  const kind = items.slots(p.browserId, 'bag')[m.slot]?.kind;
  if (!kind || !THROWABLE.has(kind) || !db.tx(() => items.takeAt(p.browserId, m.slot, kind))) return sendBox(p, 'bag');
  p.firedAt = now;
  sendBox(p, 'bag');
  tossEvents([throws.launch(p.id, p.browserId, m.n, kind, m.x, m.y, m.z, m.dx / len, m.dy / len, m.dz / len, now)]);
}

/** A blow of the scrap mace (shared/mace.ts): the mace in hand, not too soon after the last, landing within reach of
 *  the eye; on a walker within reach of the swinger it breaks the point (as a shot). Shown to everyone near. */
function onSwing(p: Player, m: Extract<ClientMsg, { t: 'swing' }>) {
  const now = performance.now();
  if (!levelOf(p).enemies) m = { t: 'swing', x: m.x, y: m.y, z: m.z };
  if (![m.x, m.y, m.z].every((v) => typeof v === 'number' && Number.isFinite(v))) return;
  const held = p.slot < 0 ? undefined : items.slots(p.browserId, 'bag')[p.slot];
  const s = p.state;
  if (held?.kind !== MACE || p.down || s.riding || now - p.firedAt < MACE_MS * 0.8) return;
  if (Math.hypot(m.x - s.x, m.y - (s.y + EYE_HEIGHT), m.z - s.z) > MACE_REACH + SHOT_FROM) return;
  p.firedAt = now;
  const by = { id: p.id, x: s.x, y: s.y, z: s.z, safe: Date.now() - p.heat.diedAt < BOT_GRACE_MS };
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const swing: ServerMsg = { t: 'swing', by: p.id, x: r2(m.x), y: r2(m.y), z: r2(m.z), ...(m.g !== undefined || m.n !== undefined ? { hit: true as const } : {}) };
  for (const o of players.values()) if (o !== p && sameNear(o, s, BOT_SEND_R)) send(o.ws, swing);
  if (m.n !== undefined) {
    // A nest's spiderling (shared/nest.ts): one blow.
    const k = guardians.nests.smash(by, m.n, MACE_REACH + MACE_SLACK, now).kill;
    if (k) dropNestSpoils(k);
    return;
  }
  const r = m.g === undefined ? { hit: false, kill: null } : guardians.smash(by, m.g, m.i, MACE_REACH + MACE_SLACK, now);
  if (r.kill) dropSpoils(r.kill);
}

/** Thrown scrap launched, bouncing or landed: to everyone near it. */
function tossEvents(events: TossEvent[]) {
  for (const e of events) {
    const json = JSON.stringify(e.msg);
    for (const o of players.values()) if (levelOf(o).things && Math.hypot(o.state.x - e.x, o.state.z - e.z) < BOT_SEND_R && o.ws.readyState === o.ws.OPEN) sendJson(o.ws, json);
  }
}

/** Fly the thrown scrap on; what lands lies there (or, over a shelter, goes back to the thrower). */
function tickThrows(dt: number, now: number) {
  const r = throws.tick(dt, now);
  tossEvents(r.events);
  for (const l of r.landed) {
    if (l.ok) loot.dropAt(l.x, l.z, l.kind, 0.1);
    else if (items.give(l.owner, l.kind)) {
      const p = [...players.values()].find((o) => o.browserId === l.owner);
      if (p) sendBox(p, 'bag');
    }
  }
}

/** Chat lines no closer together than this (ms). */
const CHAT_GAP_MS = 400;
/** A chat line: one line of printable text, at most CHAT_MAX long, to everyone. */
function onChat(p: Player, text: unknown) {
  if (typeof text !== 'string') return;
  const now = performance.now();
  if (now - p.chatAt < CHAT_GAP_MS) return;
  const clean = text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim().slice(0, CHAT_MAX);
  if (!clean) return;
  p.chatAt = now;
  const json = JSON.stringify({ t: 'chat', id: p.id, color: p.color, name: p.name, text: clean, at: Date.now() } satisfies ServerMsg);
  for (const o of players.values()) if (o.ws.readyState === o.ws.OPEN) sendJson(o.ws, json);
}

/** The client has loaded: from now on others see them and they can die. */
function onReady(p: Player) {
  if (p.syncing) { p.readyWanted = true; return; }
  if (p.ready) return;
  corpses.expire(playingOwners());
  p.ready = true;
  p.savedAt = Date.now();
  sendName(p);
  if (p.levelWanted !== null && p.levelWanted !== p.state.level) moveTo(p, levelSpawn(p.levelWanted, p.id));
  p.levelWanted = null;
  restoreLive(p);
  // In chat for everyone, unless they've only dropped and come straight back (or are in already, in another tab).
  const back = performance.now() - (leftAt.get(p.browserId) ?? -Infinity) < REJOIN_QUIET_MS;
  if (!back && ![...players.values()].some((o) => o !== p && o.ready && o.browserId === p.browserId)) {
    const json = JSON.stringify({ t: 'joined', id: p.id, color: p.color, name: p.name, at: Date.now() } satisfies ServerMsg);
    for (const o of players.values()) if (o.ws.readyState === o.ws.OPEN) sendJson(o.ws, json);
  }
}

/** A player back within this long of leaving (a dropped connection) isn't announced again (ms). */
const REJOIN_QUIET_MS = 60_000;
/** When each player who had loaded last left (performance.now() ms), by browser id. */
const leftAt = new Map<string, number>();

/** p's name to everyone else, for the tag over their head. */
function sendName(p: Player) {
  const json = JSON.stringify({ t: 'names', names: [[p.id, p.name]] } satisfies ServerMsg);
  for (const o of players.values()) if (o !== p && o.ws.readyState === o.ws.OPEN) sendJson(o.ws, json);
}

/** Lay a rolled drop (shared/lootRoll.ts) on the sand within `spread` m of (x, z). */
const lay = (x: number, z: number, d: Drop, spread?: number) => {
  const data = foundData(d.kind, d.parts, Math.random); // a battery's charge, loose or fitted
  return d.parts ? loot.dropBroken(x, z, d.kind, spread, d.parts, data) : loot.dropAt(x, z, d.kind, spread, data);
};

/** What a killed walker or downed drone leaves on the sand (shared/enemies.ts). */
function dropSpoils(k: Kill) {
  for (const d of ENEMIES[k.kind === GUARDIAN ? 'guardian' : k.kind === 'drone' ? 'drone' : 'crawler'].drops(Math.random)) lay(k.x, k.z, d);
}

/** What a runner leaves where it fell (shared/enemies.ts runner). */
function dropRunnerSpoils(k: RunnerKill) {
  for (const d of ENEMIES.runner.drops(Math.random, { armed: k.kind === 'armed' })) lay(k.x, k.z, d);
}

/** What a warden leaves where it fell (shared/enemies.ts warden). In a level where things can't lie (Level.things, not
 *  yet: docs/levels.md phase 5) they go into its killer's bag, and what doesn't fit lies outside the level's door. */
function dropWardenSpoils(k: WardenKill) {
  const drops = ENEMIES.warden.drops(Math.random);
  if (level(k.level).things) {
    for (const d of drops) lay(k.x, k.z, d);
    return;
  }
  const p = [...players.values()].find((o) => o.id === k.by), door = desertArrival(k.level);
  for (const d of drops) {
    const data = foundData(d.kind, d.parts, Math.random);
    if (p && items.giveItem(p.browserId, { kind: d.kind, ...(d.parts ? { parts: d.parts } : {}), ...(data ? { data } : {}) })) continue;
    if (door) lay(door.x, door.z, d, 3);
  }
  if (p) sendBox(p, 'bag');
}

/** A runner's bite throws its victim along the way it was going (the nearest one charging them). */
function runnerPush(p: Player): [number, number, number] {
  let best: { yaw: number } | null = null, near = Infinity;
  for (const r of guardians.runners.runners) {
    const d = Math.hypot(r.x - p.state.x, r.z - p.state.z);
    if (r.deadAt < 0 && d < near) (near = d), (best = r);
  }
  return best ? [Math.sin(best.yaw) * 7, 3, Math.cos(best.yaw) * 7] : [0, 3, 0];
}

/** What a nest's spiderling leaves (shared/enemies.ts spiderling). */
function dropNestSpoils(k: { x: number; z: number }) {
  for (const d of ENEMIES.spiderling.drops(Math.random)) lay(k.x, k.z, d);
}

/** A jet's nose met the sand (shared/jets.ts): it comes apart (shared/jetbreak.ts: every client flies the same pieces from the same impact), the sand is
 *  dug up where they land when they land, and when they have come to rest the crash site is made (jetCame). */
const jetsBreaking: { due: number; jet: number; kind: JetKind; soft: boolean; bk: Breakup; lx: number; lz: number }[] = [];
const jetCraters: { at: number; x: number; z: number; r: number; mm: number }[] = [];
function jetLanded(j: Jet) {
  const d = j.down!;
  const bk = breakup(jetImpact(j), j.id, j.kind);
  jetCraters.push({ at: d.land, x: d.lx, z: d.lz, r: 7.5, mm: 2800 });
  for (const e of bk.events) jetCraters.push({ at: d.land + e.t * 1000, x: e.x, z: e.z, r: e.r, mm: e.mm });
  jetsBreaking.push({ due: d.land + BREAK_S * 1000, jet: j.id, kind: j.kind, soft: !!d.soft, bk, lx: d.lx, lz: d.lz });
}

/** The pieces of a jet have come to rest: its crash site is made (shared/jetcrash.ts: they stay, the wing's engines that lie whole are machines to
 *  take apart), the drone's parts (it has no engine to salvage), its transponder maybe, a broken receiver now and then, and some scrap off the
 *  airframe, strewn about where its nose went in. */
function jetCame(b: { jet: number; kind: JetKind; soft: boolean; bk: Breakup; lx: number; lz: number }): ServerMsg {
  const { crash: c, gone } = jetCrashes.add(b.jet, b.kind, b.bk.final, b.bk.fates);
  for (const d of ENEMIES.jet.drops(Math.random, { jet: b.kind, soft: b.soft })) {
    // A broken receiver by the nose; the rest strewn about it.
    if (d.parts) lay(b.lx + 4, b.lz, d, 4);
    else {
      const a = Math.random() * Math.PI * 2, r = 3 + Math.random() * 16;
      lay(b.lx + Math.cos(a) * r, b.lz + Math.sin(a) * r, d);
    }
  }
  return { t: 'jetCrashes', list: gone.length ? jetCrashList() : [c], reset: gone.length > 0 };
}

/** A harvester's burst hopper (shared/tables.ts HARVESTER_SPOILS): ore and drive parts and a heap of scrap, spilled
 *  out round its sides and out of its maw (not under it: the wreck stays there a while). */
function dropHarvesterSpoils(k: HarvesterKill) {
  const fx = Math.sin(k.yaw), fz = Math.cos(k.yaw);
  for (const d of ENEMIES.harvester.drops(Math.random)) {
    // A broken receiver behind it; the rest in a ring round the hull: along it -22..+22 m, out 16..22 m to either side,
    // or out of its maw ahead.
    if (d.parts) {
      lay(k.x - fx * 20, k.z - fz * 20, d, 4);
      continue;
    }
    const front = Math.random() < 0.35, along = front ? 30 + Math.random() * 8 : -22 + Math.random() * 44;
    const side = front ? (Math.random() - 0.5) * 22 : (Math.random() < 0.5 ? 1 : -1) * (16 + Math.random() * 6);
    lay(k.x + fx * along + fz * side, k.z + fz * along - fx * side, d);
  }
}

/** A boss's parts, scattered over its wreck; its kind's first kill counts toward the win and gives the world lives. */
function dropBossSpoils(k: BossKill) {
  if (!(beaten & bossBit(k.kind))) {
    beaten |= bossBit(k.kind);
    lives += BOSS_LIVES;
    db.setSetting('bosses_beaten', beaten);
    db.setSetting('lives', lives);
    applyWorldState();
    for (const o of players.values()) send(o.ws, { t: 'lives', n: lives, beaten });
    console.log(`world ${WORLD_ID}: ${k.kind} beaten${allBeaten(beaten) ? ', world won' : ''}`);
  }
  // Its own part where it fell, the rest scattered over the wreck.
  for (const d of ENEMIES[k.kind].drops(Math.random)) {
    if (d.kind === RELICS[k.kind]) loot.dropAt(k.x, k.z, d.kind);
    else {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * k.r;
      lay(k.x + Math.cos(a) * r, k.z + Math.sin(a) * r, d);
    }
  }
}

function onPickup(p: Player, ix: unknown, iz: unknown, i: unknown) {
  let full = false;
  const kind = scrap.pickup(p.state, ix, iz, i, p.pickups, (k) => items.give(p.browserId, scrapItem(k)) || ((full = true), false));
  if (kind !== null) return sendBox(p, 'bag', scrapItem(kind));
  // No room (the client's bag lagged a quick second pickup): say so, as a find does (onLootTake).
  if (full) send(p.ws, { t: 'notice', text: TEXT.notice.bagFull });
  // Refused: the client already hid the piece. If it is still there, tell this client to show it again.
  if (typeof ix === 'number' && typeof iz === 'number' && typeof i === 'number' && !scrapTaken.has(scrapKey(ix, iz, i))) {
    send(p.ws, { t: 'scrap', taken: [], back: [ix, iz, i] });
  }
}

function boxMsg(browserId: string, box: string, got?: string): ServerMsg {
  return { t: 'items', box, slots: items.slots(browserId, box), ...(got !== undefined ? { got } : {}) };
}

/** A shared box changed (one nobody in particular changed): to everyone. */
function sendShared(box: string) {
  const json = JSON.stringify(boxMsg('', box));
  for (const o of players.values()) if (o.ws.readyState === o.ws.OPEN) sendJson(o.ws, json);
}

/** A box changed: shared ones go to everyone, a player's own to each of their connections. */
function sendBox(p: Player, box: string, got?: string) {
  const json = JSON.stringify(boxMsg(p.browserId, box, got));
  for (const o of players.values()) {
    if ((isShared(box) || o.browserId === p.browserId) && o.ws.readyState === o.ws.OPEN) sendJson(o.ws, json);
  }
}

// Moves and sorts: the client already applied its guess, so it always gets the boxes back.
function onMove(p: Player, from: unknown, fi: unknown, to: unknown, ti: unknown, n: unknown, r: unknown) {
  const changed = !p.down && items.move(p.browserId, p.state, from, fi, to, ti, n, r);
  for (const box of new Set([from, to])) {
    if (typeof box !== 'string' || !boxSize(box)) continue;
    if (changed) sendBox(p, box);
    else send(p.ws, boxMsg(p.browserId, box));
  }
  if (changed) gearChanged(p.browserId);
  if (changed) corpses.check(from);
}

// Parts fitted into (or taken out of) the item on the workbench, or a building's (`at`: its box, shared/gear.ts
// buildingBox), whose look follows in the placed list.
function onFit(p: Player, from: unknown, fi: unknown, slot: unknown, at: unknown) {
  // A battery station's live charge into its batteries first: one swapped out takes what it holds (server/power.ts).
  if (typeof at === 'string') power.flush(at);
  const changed = !p.down && items.fit(p.browserId, p.state, from, fi, slot, at);
  if (changed && typeof at === 'string') power.refit(at);
  for (const box of new Set([at, 'bag', from])) {
    if (typeof box !== 'string' || !boxSize(box)) continue;
    if (changed) sendBox(p, box);
    else send(p.ws, boxMsg(p.browserId, box));
  }
  if (changed && typeof at === 'string') placedThings.refresh(at);
  if (changed && typeof at === 'string') vehicleSrv.refresh(at);
  if (changed) gearChanged(p.browserId);
  if (changed) corpses.check(from);
}

function onUnfit(p: Player, slot: unknown, to: unknown, ti: unknown, at: unknown) {
  if (typeof at === 'string') power.flush(at);
  const changed = !p.down && items.unfit(p.browserId, p.state, slot, to, ti, at, (box) => vehicleSrv.canUnfit(box));
  if (changed && typeof at === 'string') power.refit(at);
  for (const box of new Set([at, to])) {
    if (typeof box !== 'string' || !boxSize(box)) continue;
    if (changed) sendBox(p, box);
    else send(p.ws, boxMsg(p.browserId, box));
  }
  if (changed && typeof at === 'string') placedThings.refresh(at);
  if (changed && typeof at === 'string') vehicleSrv.refresh(at);
  if (changed) gearChanged(p.browserId);
}

function onLootTake(p: Player, id: unknown) {
  const l = typeof id === 'number' ? loot.loot.get(id) : undefined;
  const kind = loot.take(p.state, id, (l) => items.giveItem(p.browserId, l));
  if (kind === 'full') send(p.ws, { t: 'notice', text: TEXT.notice.bagFull });
  else if (kind) {
    if (l && l.src !== 'drop') crash.visitAt(l.x, l.z); // (a find lying at a crash site: it has been visited)
    sendBox(p, 'bag', kind);
    return gearChanged(p.browserId);
  }
  // Not taken: the client already hid it. If it still lies there (and they may see it), show it to them again.
  const back = loot.back(id);
  if (back) send(p.ws, back);
}

// Drop an item on the sand (shared/loot.ts canDropAt: not in a shelter).
function onDrop(p: Player, box: unknown, slot: unknown) {
  if (typeof box !== 'string' || !boxSize(box)) return;
  const s = p.state;
  const inside = !canDropAt(s.x, s.z);
  const item = inside || p.down ? null : db.tx(() => {
    const it = items.drop(p.browserId, s, box, slot);
    if (it) loot.drop(s, it);
    return it;
  });
  if (!item) {
    if (inside) send(p.ws, { t: 'notice', text: TEXT.notice.cantDropHere });
    return send(p.ws, boxMsg(p.browserId, box));
  }
  sendBox(p, box);
  gearChanged(p.browserId);
  corpses.check(box);
}

// Debug menu: one of each piece of gear (the guns too), repaired with Scrap parts, into the bag (what fits) and the
// equipment slots (if free).
function onDebugGear(p: Player, tier: unknown) {
  const t = TIERS[Number.isInteger(tier) ? (tier as number) : 0] ?? 'scrap';
  // The tools and materials first: the bag can't hold every gear kind too, and what doesn't fit is left out (the lab's
  // floor has every one: shared/lab.ts).
  items.give(p.browserId, 'grinder'); // (the grinder and the wrench are made, not found: shared/tables.ts RECIPE_TABLE)
  items.give(p.browserId, 'wrench');
  // and some of each base material, to build with (shared/tables.ts BUILD_TABLE)
  for (const kind of [SCRAP, CLOTH, WIRING]) items.give(p.browserId, kind, stackOf(kind));
  // (Not the graviton pistol, shared/rifle.ts GRAVITON: the end of the game, given only by name.)
  for (const kind of GEAR_KINDS.filter((k) => !standsInWorld(k) && k !== GRAVITON)) {
    const parts = scrapParts(kind, t);
    if (!items.equip(p.browserId, { kind, parts })) items.giveItem(p.browserId, { kind, parts });
  }
  for (const box of ['bag', 'equip']) sendBox(p, box);
  gearChanged(p.browserId);
}

function onDebugGive(p: Player, kind: unknown, n: unknown, tier: unknown) {
  // (Every item, even what's never carried in play: a building, a tower's fixture.)
  if (typeof kind !== 'string' || !(kind in ITEMS) || RETIRED.has(kind)) return;
  const t = Number.isInteger(tier) ? (tier as number) : 0;
  if (GEAR_KINDS.includes(kind) && t >= 0) items.giveItem(p.browserId, { kind, parts: scrapParts(kind, TIERS[t] ?? 'scrap') });
  else items.give(p.browserId, kind, Math.max(1, Math.min(Number.isInteger(n) ? (n as number) : 1, stackOf(kind) * 10)));
  sendBox(p, 'bag');
  gearChanged(p.browserId);
}

function onSort(p: Player, box: unknown) {
  if (!p.down && items.sort(p.browserId, p.state, box)) sendBox(p, box as string);
  else if (typeof box === 'string' && boxSize(box)) send(p.ws, boxMsg(p.browserId, box));
}

// Crash sites (shared/crash.ts): carry a small machine home (it becomes an item in the bag), put it on the
// disassembly table (the item is used up), and the shared sessions of large sites and the table.
function onCrash(p: Player, msg: ClientMsg) {
  if (msg.t === 'crashTake') {
    let full = false;
    const kind = crash.carry(p.state, msg.id, p.pickups, (k) => items.give(p.browserId, k) || ((full = true), false));
    if (kind) {
      sendBox(p, 'bag', kind);
      gearChanged(p.browserId);
      return;
    }
    // No room for the machine (the client doesn't check a wreck's or site's first): say so, as a find does.
    if (full) send(p.ws, { t: 'notice', text: TEXT.notice.bagFull });
    if (typeof msg.id === 'string' && !crashTaken.has(msg.id)) send(p.ws, { t: 'crash', taken: [], back: [msg.id] });
  } else if (msg.t === 'crashUse') {
    crash.use(p.state, msg.at, msg.kind, () => items.take(p.browserId, msg.kind));
    sendBox(p, 'bag');
    if (isTableId(msg.at)) send(p.ws, crash.benchMessage(msg.at)); // refused (the table was taken): what is on it
    gearChanged(p.browserId);
  } else if (msg.t === 'benchScrap') {
    if (crash.scrapBench(p.state, msg.at, (n) => items.give(p.browserId, SCRAP, n))) sendBox(p, 'bag');
  } else if (msg.t === 'siteScrap') {
    crash.scrapFrame(p.id, p.state, msg.id, (n, x, z) => payScrap(p, n, x, z));
  } else if (msg.t === 'labReset') {
    crash.labReset(msg.id);
  } else if (msg.t === 'siteJoin') {
    const state = crash.join(p.id, p.state, msg.id);
    if (state) send(p.ws, state);
  } else if (msg.t === 'siteLeave') crash.leave(p.id, msg.id);
  else if (msg.t === 'siteDone') crash.done(p.id, p.state, msg.id, msg.i, (n, x, z) => payScrap(p, n, x, z));
  else if (msg.t === 'siteTake') {
    const answer = crash.takePart(p.id, p.state, msg.id, msg.i, (kind) => items.giveItem(p.browserId, { kind, ...withData(foundData(kind, undefined, Math.random)) }));
    if (answer) send(p.ws, answer);
    if (answer?.t === 'siteTook' && answer.ok) sendBox(p, 'bag', answer.kind);
  }
}

/** Scrap for taking a machine apart: into the bag as far as it fits (a stack at a time), the rest left on the ground by the machine. */
function payScrap(p: Player, n: number, x: number, z: number) {
  const got = db.tx(() => {
    const got = items.giveUpTo(p.browserId, SCRAP, n);
    for (let k = got; k < n; k++) loot.dropAt(x, z, SCRAP, 1.4);
    return got;
  });
  const dropped = n - got;
  if (got) sendBox(p, 'bag');
  send(p.ws, { t: 'scrapGot', n, dropped });
}

function onTend(p: Player, bed: unknown) {
  const what = garden.tend(p.state, bed, p.lastTend);
  if (what) send(p.ws, { t: 'tended', what });
}

// Placing things from the bag on a shelter's floor or the sand and picking them up (server/placed.ts), crafting at
// the workbench (shared/crafting.ts). Refusals get a notice (and the bag back, in case the client guessed). A
// building's box goes to everyone as it opens; when it's picked up, the placed list closes it.
function onPlace(p: Player, slot: unknown, x: unknown, z: unknown, rot: unknown) {
  const r = placedThings.place(p.browserId, p.state, slot, x, z, rot, withThings(players.values()).map((o) => o.state));
  if (typeof r === 'string') send(p.ws, { t: 'notice', text: r });
  else if (isBuilding(r.kind)) sendBox(p, buildingBox(r.id));
  sendBox(p, 'bag');
  if (typeof r !== 'string') gearChanged(p.browserId);
  if (typeof r !== 'string' && r.kind === BEDROLL) sendSpawn(p);
}

// A building put up with the wrench from the base materials in the bag (server/placed.ts build).
function onBuild(p: Player, kind: unknown, x: unknown, z: unknown, rot: unknown) {
  // A boss's trophy only once its kind is beaten, and one of each (shared/trophies.ts).
  const r = p.down || (typeof kind === 'string' && isTrophy(kind) && !trophyFree(kind, beaten, placed)) ? TEXT.notice.cantPlace : placedThings.build(p.browserId, p.state, kind, x, z, rot, withThings(players.values()).map((o) => o.state));
  if (typeof r === 'string') send(p.ws, { t: 'notice', text: r });
  else if (isBuilding(r.kind)) sendBox(p, buildingBox(r.id));
  else if (r.kind === CHEST) sendBox(p, storeBox(r.id));
  sendBox(p, 'bag');
  if (typeof r !== 'string') gearChanged(p.browserId);
}

// A beacon's light to another colour (server/placed.ts recolor): its box to everyone, the placed list follows.
function onBeaconColor(p: Player, id: unknown, color: unknown) {
  const r = p.down ? TEXT.notice.cantPlace : placedThings.recolor(p.state, id, color);
  if (r) return send(p.ws, { t: 'notice', text: r });
  sendBox(p, buildingBox(id as number));
}

function onUnplace(p: Player, id: unknown) {
  // Its wires come down with it, their wiring into the bag too; a battery station's batteries with their charge.
  if (typeof id === 'number') power.flush(buildingBox(id));
  // A dismantling table holding a machine, or a chest with things in it, stays up.
  const q = placed.find((o) => o.id === id);
  if (q?.kind === TABLE && crash.busyTable(tableId(q.id))) return send(p.ws, { t: 'notice', text: TEXT.notice.benchInUse });
  if (q?.kind === CHEST && items.slots('', storeBox(q.id)).some(Boolean)) return send(p.ws, { t: 'notice', text: TEXT.notice.emptyItFirst });
  const r = placedThings.unplace(p.browserId, p.state, id, (q) => wiring.refund(q.id));
  if (typeof r === 'string') return send(p.ws, { t: 'notice', text: r });
  wiring.takeDown(r.id);
  if (r.kind === 'plant_bed') garden.remove(r.id);
  // Whoever woke up at this bedroll has no spawn point now.
  for (const o of players.values()) if (r.unspawned?.includes(o.browserId)) sendSpawn(o);
  sendBox(p, 'bag', r.kind);
  gearChanged(p.browserId);
}

// Stringing a power line, or taking one down (server/wires.ts).
function onWire(p: Player, slot: unknown, a: unknown, b: unknown) {
  const r = p.down ? TEXT.notice.cantConnect : wiring.connect(p.browserId, p.state, slot, a, b);
  if (r !== 'up' && r !== 'down') send(p.ws, { t: 'notice', text: r });
  sendBox(p, 'bag');
  gearChanged(p.browserId);
}

function onCraft(p: Player, recipe: unknown) {
  const r = items.craft(p.browserId, p.state, recipe);
  if (typeof r === 'string') {
    send(p.ws, { t: 'notice', text: r });
    send(p.ws, boxMsg(p.browserId, 'bag'));
  } else sendBox(p, 'bag', r.made);
}

function onInput(p: Player, seq: unknown, input: unknown, yaw: unknown, pitch: unknown) {
  if (!Number.isSafeInteger(seq) || !Number.isSafeInteger(input)) return;
  if (!Number.isInteger(yaw) || (yaw as number) < 0 || (yaw as number) >= YAW_STEPS) return;
  if (!Number.isInteger(pitch) || (pitch as number) < 0 || (pitch as number) >= PITCH_STEPS) return;
  p.inputs.receive({ seq: seq as number, input: (input as number) & INPUT_MASK, yaw: yaw as number, pitch: pitch as number }, performance.now());
  if (p.down) p.inputs.clear();
}

/** The player with public id `id`, if they're here. */
function playerById(id: number): Player | undefined {
  for (const p of players.values()) if (p.id === id) return p;
  return undefined;
}

/** Each tick, after the steps: every passenger (shared/sim.ts PlayerState.pillion) goes where the quad they ride on is.
 *  The quad gone from under them (its rider off it, down or gone): down beside it on foot. */
function carryPassengers() {
  for (const p of players.values()) {
    if (!p.state.pillion) continue;
    const rider = playerById(p.state.pillion);
    if (!p.down && rider && !rider.down && rider.state.riding && vehicleSrv.passengerOf(rider.id) === p.id) {
      p.state = carried(p.state, rider.state);
      continue;
    }
    vehicleSrv.unboard(p.id);
    p.state = pillionOff(p.state); // the client takes it with the next snapshot (src/net/prediction.ts reconcile)
  }
}

function simulate(p: Player, now: number) {
  const command = p.inputs.take(now);
  p.input = command?.input ?? 0;
  if (command) { p.yaw = command.yaw; p.pitch = command.pitch; }
  const L = levelOf(p);
  // In the pod going down: nothing moves them; landed, they wake in the desert.
  if (tutorial.landed(p.id, now)) return finishBeginning(p);
  if (tutorial.riding(p.id)) return;
  const drag = L.weather ? stormDrag(storms.storms, p.state.x, p.state.y, p.state.z, now) : 0;
  const pull = L.weather ? vortexPull(storms.vorticesNear(p.state.x, p.state.z, 500, nearScratch), p.state.x, p.state.y, p.state.z, now, { x: 0, z: 0 }) : NO_PULL;
  // Gear effects from their bag and hand (shared/effects.ts: the piercer in hand is bulky), read by step() on foot.
  const effects = p.down ? 0 : effectsOf(items.slots(p.browserId, 'bag'), p.slot);
  if (effects !== (p.state.effects ?? 0)) p.state = { ...p.state, effects: effects || undefined };
  const before = p.state;
  p.state = tickTriggers(step(p.state, p.input, p.yaw, drag, L.enemies ? guardians.posts : NO_LEGS, pull));
  offBike(p, before);
  // Landed from too high (Level.fatalFall: over the datacenter's stairwell parapet).
  if (L.fatalFall && !before.grounded && p.state.grounded && p.state.level === before.level && -before.vy >= L.fatalFall) die(p, 'fall');
  if (L.things) crash.push(p.state, p.input, yawFromQ(p.yaw)); // push expects radians, not the wire's quantized angle
}

// Fixed server time owns physics. Packets only queue intent; silence, bursts and hidden tabs cannot change gravity or speed.
let last = performance.now();
let simAccum = 0;
let snapAccum = 0;
let relaxAccum = 0;
setInterval(() => {
  const now = performance.now();
  const elapsed = (now - last) / 1000;
  last = now;
  // Something blocked the event loop: every player's snapshots and bots are late by this much.
  if (elapsed > LATE_TICK_S) trace('tick', { ms: Math.round(elapsed * 1000), players: players.size });
  const tod = timeOfDayAt(now + epoch);
  // A closing socket (their close frame came, or we sent ours) can take a while to finish closing (ws waits up to 30 s
  // for the TCP close): they've left already, so nothing should see or hit their character meanwhile.
  for (const ws of players.keys()) if (ws.readyState !== ws.OPEN) leave(ws);
  for (const p of players.values()) {
    if (p.down) {
      if (Date.now() >= p.down.until) respawn(p);
      continue;
    }
    if (p.ready && !CALM) heat(p, elapsed, tod, now);
  }
  simAccum = Math.min(MAX_SIM_STEPS * DT, simAccum + Math.max(0, elapsed));
  while (simAccum + 1e-9 >= DT) {
    simAccum -= DT;
    for (const p of players.values()) if (p.ready && !p.down) simulate(p, now - simAccum * 1000);
  }
  carryPassengers();
  if (stirred) tickBots(elapsed, now, tod); // (no walkers, drones or bosses in the lab or the art bench until stirred)
  tickThrows(elapsed, now);
  relaxAccum += elapsed;
  if (relaxAccum >= 1 / RELAX_RATE) {
    relaxAccum %= 1 / RELAX_RATE;
    terrain.relax();
  }
  snapAccum += elapsed;
  if (snapAccum >= 1 / SNAPSHOT_RATE) {
    snapAccum %= 1 / SNAPSHOT_RATE;
    broadcast(now);
  }
}, 1000 / TICK_RATE);

// The wall-clock ms at server time 0 drives the day/night cycle. The debug menu (F3) can move it for everyone,
// in production too (a game jam: the team wants it). Any client can send it, so lock it down if this goes public.
// The shift from the real clock is stored, since node --watch restarts the server on every code edit.
// A new world starts at dawn (NEW_WORLD_TOD); a world that never had the shift stored keeps the real clock.
const realEpoch = performance.timeOrigin;
if (newWorld) db.setSetting('clockShift', shiftToTimeOfDay(realEpoch + performance.now(), NEW_WORLD_TOD));
let epoch = realEpoch + (db.getSetting('clockShift') ?? 0);
if (pending) {
  // A snapshot just loaded: its time of day, and its weather as it was.
  epoch += shiftToTimeOfDay(performance.now() + epoch, pending.live.tod);
  db.setSetting('clockShift', epoch - realEpoch);
  storms.restore(pending.live.storms, pending.live.savedNow, performance.now());
}

// Electricity (server/power.ts): the windmills charge the battery stations every second; everyone hears how it stands.
const power = new PowerServer(db, performance.now() + epoch, items);
const towers = new TowerServer(items, (box) => sendShared(box));
const POWER_SEND_MS = 2000;
let powerSent = 0;
setInterval(() => {
  const now = performance.now();
  power.tick(now + epoch, (x, z) => stormAt(storms.storms, x, z, now));
  // The radio towers (server/towers.ts): their fixtures made as players come near, the live ones' batteries drained.
  if (towers.tick([...players.values()].filter((p) => p.ready && level(p.state.level).things).map((p) => p.state), 1, now)) {
    const msg = JSON.stringify(towers.msg());
    for (const p of players.values()) if (p.ws.readyState === p.ws.OPEN) sendJson(p.ws, msg);
  }
  if (now - powerSent < POWER_SEND_MS) return;
  powerSent = now;
  const json = JSON.stringify(power.msg());
  for (const p of players.values()) if (p.ws.readyState === p.ws.OPEN) sendJson(p.ws, json);
}, 1000);

function onSetEpoch(ws: WebSocket, wanted: unknown) {
  const ok = wanted === null || (typeof wanted === 'number' && Number.isFinite(wanted));
  if (!ok) return send(ws, { t: 'epoch', epoch });
  epoch = wanted === null ? realEpoch : (wanted as number);
  db.setSetting('clockShift', epoch - realEpoch);
  for (const p of players.values()) send(p.ws, { t: 'epoch', epoch });
}

/** The lab and the art bench are calm (CALM: no walkers, drones, bosses, jets or weather) until something is summoned
 *  from the debug menu in the lab: from then on those tick there as anywhere. */
let stirred = !CALM;

function broadcast(time: number) {
  // Terrain and scrap changes go out before the snapshot, so a client seeing ack N has every edit up to N.
  // (The lab and the art bench have no storms and no jets until stirred.)
  // (Weather and the hunters only see the players their level lets them reach: the level gate, shared/levels.ts.)
  const active = [...players.values()].filter((p) => p.ready && !p.down);
  const prey = hunted(active);
  const weather = !stirred ? null : storms.tick(time, outside(active).map((p) => p.state), timeOfDayAt(time + epoch),
    bosses.engaged(time, prey.map((p) => ({ id: p.id, ...p.state, safe: Date.now() - p.heat.diedAt < BOT_GRACE_MS }))));
  const flights = !stirred ? null : jets.tick(time, prey.map((p) => p.state));
  const crashed: ServerMsg[] = [];
  if (stirred) {
    for (const j of jets.landed(time)) jetLanded(j);
    for (let i = jetCraters.length - 1; i >= 0; i--) {
      if (jetCraters[i].at > time) continue;
      const k = jetCraters.splice(i, 1)[0];
      terrain.crater(k.x, k.z, k.r, k.mm, false);
    }
    for (let i = jetsBreaking.length - 1; i >= 0; i--) {
      if (jetsBreaking[i].due <= time) crashed.push(jetCame(jetsBreaking.splice(i, 1)[0]));
    }
  }
  const terrainDelta = terrain.flush();
  for (const msg of [scrap.flush(), crash.flush(), crash.flushSpent(), crash.flushVisited(), crash.flushRolls(), placedThings.flush(), wiring.flush(), garden.flush(), weather, flights, harvesters.flush(), ...crashed]) {
    if (!msg) continue;
    const json = JSON.stringify(msg);
    for (const p of players.values()) if (p.ws.readyState === p.ws.OPEN) sendJson(p.ws, json);
  }
  const vehiclesMsg = vehicleSrv.flush(); // each player's own: which are theirs
  if (vehiclesMsg) for (const p of players.values()) send(p.ws, vehiclesMsg(p.browserId));
  const lootMsg = loot.flush();
  if (lootMsg) for (const p of players.values()) send(p.ws, lootMsg);
  const all = [...players.values()].map((p) => {
    const item = p.slot >= 0 ? items.slots(p.browserId, 'bag')[p.slot]?.kind : undefined;
    const gear = wornGear(items.slots(p.browserId, 'equip')) | carriedGear(items.slots(p.browserId, 'bag'), p.slot);
    const tiers = gearTiers(items.slots(p.browserId, 'equip'), items.slots(p.browserId, 'bag'), p.slot);
    const appearance: PlayerAppearance = {
      id: p.id, color: p.color, ...(p.look ? { look: p.look } : {}), ...(p.hands ? { hands: p.hands } : {}), ...(p.aim ? { aim: 1 as const } : {}),
      ...(item ? { item } : {}), ...(gear ? { gear } : {}), ...(tiers ? { tiers } : {}), ...(p.down ? { down: p.down.push } : {}),
    };
    return { player: p, pose: packPlayerPose(p.id, p.state, p.pitch), appearance, key: JSON.stringify(appearance) };
  });
  for (const p of players.values()) {
    // Full chunks when entering an area, followed by absolute changes, always precede owner reconciliation.
    // (The desert's terrain only round players in it: a level's frame is not the desert's.)
    if (!p.syncing && !p.terrainStreaming && levelOf(p).things && terrain.needsView(p.terrainView, p.state.x, p.state.z)) {
      p.terrainStreaming = true;
      void sendStream(p.ws, terrain.viewMessages(p.terrainView, p.state.x, p.state.z))
        .catch(() => p.ws.close(1011, 'terrain sync failed')).finally(() => { p.terrainStreaming = false; });
    }
    if (terrainDelta) for (const delta of terrain.forView(terrainDelta, p.terrainView)) send(p.ws, delta);
    // Keep reliable changes; omit obsolete poses when this connection cannot keep up.
    if (!p.syncing && !p.terrainStreaming && p.ws.bufferedAmount <= SOFT_BACKLOG_BYTES) {
      // Interest by level: only the players in your own level (who leaves it vanishes from your snapshots).
      const seen = all.filter((o) => o.player === p || (o.player.ready && seenBy(p, o.player)
        && Math.hypot(o.player.state.x - p.state.x, o.player.state.z - p.state.z) <= PLAYER_VIEW_RADIUS));
      const appearance = seen.filter((o) => p.appearances.get(o.player.id) !== o.key).map((o) => o.appearance);
      if (send(p.ws, { t: 'snap', time, ack: p.inputs.ack, state: round(p.state), players: seen.map((o) => o.pose), ...(appearance.length ? { appearance } : {}) })) {
        // Only cache delivered patches. Re-entering relevance sends a complete appearance again.
        p.appearances = new Map(seen.map((o) => [o.player.id, o.key]));
      }
    }
    if (p.ws.bufferedAmount > BACKLOG_BYTES && time - p.backlogAt > TRACE_GAP_MS) {
      p.backlogAt = time;
      trace('backlog', { p: p.id, name: p.name, bytes: p.ws.bufferedAmount });
    }
  }
}

/** A tick this late (s) is traced (server/telemetry.ts), and a player's queued sends past this many bytes; a backlog
 *  and a client's own reports at most once per TRACE_GAP_MS per player. */
const LATE_TICK_S = 0.1;
const BACKLOG_BYTES = 64 * 1024;
const TRACE_GAP_MS = 2000;
const STALL_KINDS = new Set(['down', 'up', 'server', 'frame', 'reconnect']);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(Math.max(v, 0), 3_600_000)) : undefined);

/** Stalls a client saw and its minute's summary (src/net/telemetry.ts), each traced at the time it happened. */
function onTelemetry(p: Player, ev: unknown, sum: unknown) {
  const now = performance.now();
  if (now - p.traceAt < TRACE_GAP_MS || !Array.isArray(ev)) return;
  p.traceAt = now;
  const who = { p: p.id, name: p.name };
  for (const e of ev.slice(0, 16) as Partial<StallEvent>[]) {
    const ms = num(e?.ms), ago = num(e?.ago);
    if (!e || !STALL_KINDS.has(e.k as string) || ms === undefined || ago === undefined) continue;
    trace(e.k as string, { ...who, ms, ...(num(e.n) !== undefined ? { n: num(e.n) } : {}), ...(num(e.code) !== undefined ? { code: num(e.code) } : {}) }, Date.now() - ago);
  }
  if (sum && typeof sum === 'object') {
    const s = sum as Partial<NetSummary>;
    trace('summary', { ...who, rtt50: num(s.rtt50), rtt95: num(s.rtt95), rttMax: num(s.rttMax), gapMax: num(s.gapMax), frameMax: num(s.frameMax), fps: num(s.fps), ...(s.hidden === true ? { hidden: true } : {}) });
  }
}

// Trim floats on the wire; client reconciliation re-simulates from these values so precision
// must stay well below anything visible.
const round4 = (n: number) => Math.round(n * 1e4) / 1e4;
function round(s: PlayerState): PlayerState {
  const r = round4;
  return { ...s, x: r(s.x), y: r(s.y), z: r(s.z), vx: r(s.vx), vy: r(s.vy), vz: r(s.vz), facing: r(s.facing), heading: r(s.heading), nose: r(s.nose), noseSpin: r(s.noseSpin), hitch: r(s.hitch) };
}

function send(ws: WebSocket, msg: ServerMsg): boolean {
  return sendJson(ws, JSON.stringify(msg), msg.t === 'snap' || msg.t === 'bots' || msg.t === 'bosses');
}

function save(p: Player) {
  if (frozen) return;
  // Lying dead: they come back where respawn() would put them (by their vehicle, brought to safety now).
  const at = p.down ? { ...homeOf(p), y: 0, level: DESERT } : p.state;
  // Play time counts only once they're in the game (ready), not on the loading screen.
  const now = Date.now();
  const played = p.ready ? now - p.savedAt : 0;
  p.savedAt = now;
  db.savePlayer({ id: p.browserId, color: p.color, x: at.x, y: at.y, z: at.z, level: at.level, gates: p.down ? 0 : p.state.gates, heat: p.heat.heat, sips: p.heat.sips }, played);
}

function playingOwners(): Set<string> {
  return new Set([...players.values()].filter((p) => p.ready).map((p) => p.browserId));
}

setInterval(() => {
  players.forEach(save);
  for (const p of players.values()) if (p.state.riding) vehicleSrv.persist(p.id, p.state); // a crash keeps the bike where they rode
  terrain.heal();
  for (const p of players.values()) send(p.ws, { t: 'terrainHeal' });
  terrain.save();
  scrap.respawn();
  loot.respawn();
  for (const id of vehicleSrv.respawn()) sendShared(vehicleBox(id));
  corpses.expire(playingOwners());
  saveBossPlaces();
  garden.grow();
  power.save();
}, SAVE_INTERVAL_MS);

// Heartbeat: keeps NATs/proxies from dropping idle sockets and terminates dead ones. A tab killed with its network
// (sleep, Wi-Fi gone, a crash) sends no close: its character would stand there to be killed until we notice, so
// notice soon. Browsers answer pings without the page's JS, so a hidden tab still answers.
const HEARTBEAT_MS = Number(process.env.HEARTBEAT_MS) || 2500;
const SILENT_MS = HEARTBEAT_MS * 4;
setInterval(() => {
  const now = performance.now();
  for (const p of players.values()) {
    if (now - p.heardAt > SILENT_MS) {
      p.ws.terminate();
      continue;
    }
    p.ws.ping();
  }
}, HEARTBEAT_MS);

/** Everything a restart keeps into the database, now: everyone (and the bike they ride, where it is: it parks under them,
 *  not back where they got on), the corpses' clocks, where bosses stand, every dug chunk, the power. On the way out, and
 *  before a snapshot is taken (they play on). Nothing once a snapshot is loading (frozen: the database is the snapshot's). */
function flushAll() {
  if (frozen) return;
  corpses.expire(playingOwners());
  saveBossPlaces();
  for (const p of players.values()) {
    save(p);
    if (p.state.riding) vehicleSrv.persist(p.id, p.state);
  }
  terrain.save(true);
  power.save();
}

// Watchtower stops the container with SIGTERM on every deploy: persist everyone, then tell
// clients the server is restarting (1012) so they reconnect.
function shutdown() {
  flushAll();
  for (const p of players.values()) p.ws.close(1012, 'server restarting');
  db.close();
  http.close();
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

let emptySince = Date.now();
setInterval(() => {
  if (players.size > 0) emptySince = Date.now();
  else if (Date.now() - emptySince > (everJoined ? EMPTY_EXIT_MS : NEVER_JOINED_EXIT_MS)) shutdown();
}, 30_000);

// A free local port, told to server/index.ts over IPC.
http.listen(0, '127.0.0.1', () => {
  const addr = http.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  console.log(`world ${WORLD_ID} on :${port}`);
  process.send?.({ t: 'port', port });
});
// server/index.ts went away (dev restart, crash): don't linger.
process.on('disconnect', shutdown);
