import { viewCull } from './world/viewCull';
import { towerBox } from '../shared/boxes.ts';
import * as THREE from 'three/webgpu';
import { BACK, DT, FORWARD, GRAB, isSlipFace, JUMP, quantizeYaw } from '../shared/sim.ts';
import { quantizePitch } from '../shared/dig.ts';
import { moveOf } from '../shared/effects.ts';
import { allBeaten } from '../shared/bosses.ts';
import { BENCH, CALM, LAB, TEST, WORLD_ID } from '../shared/world.ts';
import { placed } from '../shared/placed.ts';
import { FirstPersonCamera } from './camera';
import { addCrosshair } from './ui/crosshair';
import { ShieldFx } from './held/shieldFx';
import { InventoryHud } from './ui/inventory';
import { stormAt } from '../shared/storm.ts';
import { readInput, ui } from './input/input';
import { pollPad } from './input/gamepad';
import { LocatorBar } from './ui/locator';
import { Menu } from './ui/menu';
import { StatsGraph } from './ui/statsGraph';
import { getBrowserId, Net } from './net/net';
import { Lives } from './ui/lives';
import { landing, victory } from './shell/landing/landing';
import { rememberWorld } from './shell/landing/recent';
import { refused } from './shell/lobby';
import { myLook as storedLook } from './profile';
import { bodyScale, unpackLook } from '../shared/look.ts';
import { loadScavenger } from './models/scavenger';
import { Avatars } from './frame/avatars';
import { Interactions } from './frame/interactions';
import { Remarks } from './frame/remarks';
import { play } from './audio/sounds';
import { Post } from './render/post';
import * as env from './world/env';
import { Wiring } from './held/wiring';
import { wires } from '../shared/wires.ts';
import { Placer } from './held/placing';
import { CrashSound } from './audio/crashSound';
import { listen } from './audio/echo';
import { tickEchoBus } from './audio/acoustics';
import { coreCrashSites, crashSitesNear } from '../shared/crashsites.ts';
import { clockText } from './world/dayNight';
import { DebugMenu } from './ui/debugMenu.ts';
import { AudioBench } from './audio/audioBench';
import { FlyCam } from './flyCam';
import { ArtBench } from './artBench';
import { wind } from './world/wind';
import { WindSound } from './audio/windSound';
import { EngineSound } from './audio/engineSound';
import { drinkSound } from './audio/drinkSound';
import { grinderSound } from './audio/grinderSound';
import { music } from './audio/music';
import { uiSound } from './audio/uiSound';
import { slideSound } from './audio/slideSound';
import { audio } from './audio/audio';
import { heightAt } from '../shared/terrain.ts';
import { indoors } from '../shared/shelters.ts';
import { wellSound } from './audio/wellSound';
import { towerSound } from './audio/towerSound';
import { DynamicResolution } from './render/resolution';
import { graphics, onGraphics } from './render/graphics';
import { autoGraphicsFrame } from './render/autoGraphics';
import { PERF_RUN, perf } from './render/perf';
import { statsPref } from './ui/options';
import { Survival } from './survival';
import { playerHands } from './held/hands.ts';
import { StormFx } from './weather/storm';
import { VortexFx } from './weather/vortex';
import { vorticesNear, type Vortex } from '../shared/vortex.ts';
import { VortexSound } from './audio/vortexSound';
import { GasFx } from './weather/gas';
import { Speech } from './speech';
import { ViewModel } from './held/viewmodel';
import { Telescope } from './held/telescope';
import { Rifle } from './held/rifle';
import { Jammer } from './held/jammer';
import { Grinder } from './held/grinder';
import { Receiver } from './held/receiver';
import { BossBar } from './ui/bossBar';
import { Thrower } from './held/throw';
import { Mace } from './held/mace';
import { zaps } from './world/zaps';
import { blasts } from './world/blasts';
import { BenchMenu } from './ui/benchMenu';
import { BuildMenu } from './ui/buildMenu';
import { machinesAt } from '../shared/crash.ts';
import { LAB_LOOK } from '../shared/lab.ts';
import { equipped, locatorRange, quality, spyglassZoom, stormWarnS } from '../shared/gear.ts';
import { cartTargets, ownVehicleTargets } from './world/vehicles';
import { parked, vehicles } from '../shared/vehicles.ts';
import type { Tower } from './world/carts';
import { corpseTargets } from './world/corpses';
import { climbingOn, SPOTS } from '../shared/towers.ts';
import { darkAt, windSpeed } from '../shared/power.ts';
import { Chat } from './ui/chat';
import { joinGate } from './shell/joinGate';
import { prologue } from './shell/prologue';
import { tools } from './input/input';
import { Trophies } from './world/trophies';
import { isTrophy, trophyFree } from '../shared/trophies.ts';
import { update } from './shell/update';
import { registerPooledLights } from './world/pooledLight.ts';
import { initializeRenderer, showReload } from './shell/recovery.ts';
import { slice } from './shell/yield';
import { gpuIdle, LoadingGate } from './frame/loadingGate';
import { Warmup } from './shell/warmup';
import { DesertStage } from './levels/desert';
import { StageSwitch, type Stage } from './levels/stage';
import { level } from '../shared/levels.ts';
import { setGround } from './ground.ts';
import { buildBed } from './levels/datacenter/ambience';
import { BEDS } from './audio/audioConfig';
import { datacenterLevel } from '../shared/levels/datacenter.ts';
import { beginningLevel } from '../shared/levels/beginning.ts';
import type { Storm } from '../shared/storm.ts';
import type { Gas } from '../shared/gas.ts';
import { TEXT } from '../shared/text.ts';

// WebGPURenderer uses WebGPU when available and falls back to WebGL2 otherwise.
// powerPreference asks for the discrete GPU (eGPU, laptop dGPU) over the integrated one when there is a choice.
perf.milestone('main-start');
// GPU timestamp queries (src/render/perf.ts) are only set up when stats were on at load, or for a benchmark run: they cost a readback a frame.
const gpuTimes = statsPref() || PERF_RUN;
const renderer = new THREE.WebGPURenderer({ antialias: graphics.antialias, powerPreference: 'high-performance', trackTimestamp: gpuTimes });
registerPooledLights(renderer);
// (the stats line counts a whole frame: the shadow passes, the scene and the post passes, not just the last render call, which is a full-screen quad)
renderer.info.autoReset = false;
const resolution = new DynamicResolution(renderer); // sets the pixel ratio, then keeps it near 60 fps
resolution.setScale(graphics.resScale);
resolution.setDynamic(graphics.dynamicRes);
resolution.setTargetFps(graphics.fpsLimit || 60);
resolution.setMin(graphics.minRes);
onGraphics((g, changed) => {
  if (changed === 'resScale') resolution.setScale(g.resScale);
  if (changed === 'dynamicRes') resolution.setDynamic(g.dynamicRes);
  if (changed === 'minRes') resolution.setMin(g.minRes);
  if (changed === 'fpsLimit') resolution.setTargetFps(g.fpsLimit || 60);
});
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const orbit = new FirstPersonCamera(renderer.domElement);
await slice();
const fly = new FlyCam(renderer.domElement); // F3 → Fly camera, for shooting video
// The desert (src/levels/desert.ts): the terrain, sky, sun, pods, shelters, crash sites, walkers, bosses ..., all under
// its root. Other levels are stages too, built on the first visit; the active one owns the scene's look and lights.
const desert = await DesertStage.build(scene, orbit.camera, renderer.domElement);
const { cartView, sky, terrain, placedView, wireView, scrap, crashSites, dust, blownSand, machines, wrecks, guardianFx, bossFx, teardown, lootView, vehicleView, corpseView } = desert;
sky.renderer = renderer;
const crashSound = new CrashSound();
await slice();
const post = new Post(renderer, scene, orbit.camera);
await slice();
/** The stage being drawn (src/levels/stage.ts): the desert's until a level change. */
let stage: Stage = desert;
stage.enter(scene, post);
const viewmodel = new ViewModel(orbit, scene); // first-person hands, parented to the camera
await slice();

const windSound = new WindSound();
await slice();
const engineSound = new EngineSound();
await slice();
const storm = new StormFx();
const vortexFx = new VortexFx();
const vortexSound = new VortexSound();
const nearVortices: Vortex[] = [];
/** What a level without weather is fed instead (shared/levels.ts): the volumes then fade to nothing. */
const NO_STORMS: Storm[] = [];
const NO_GAS: Gas[] = [];
const NO_VORTICES: Vortex[] = [];
const gas = new GasFx();
await slice();
machines.busy = () => teardown.current?.id;
viewCull.camera = orbit.camera;
// Debug handle for screenshots/tuning from the console: open with ?debug.
if (location.search.includes('debug')) {
  // crash: every crash site's id, centre, wreck kind and its machines (shared/crashsites.ts, shared/crash.ts).
  const crash = coreCrashSites().map((s) => ({ id: s.id, x: Math.round(s.x), z: Math.round(s.z), kind: s.pieces[0].kind, pieces: s.pieces.length, machines: machinesAt(s).map((m) => m.kind) }));
  Object.assign(window, { dbg: { orbit, sky, post, scene, renderer, env, terrain, scrap, wind, blownSand, dust, windSound, storm, gas, fly, viewmodel, crashSites, crashSound, crash, playerHands, machines, wrecks, teardown, placedView, guardianFx, bossFx } });
}

const net = new Net(getBrowserId());
const lives = new Lives();
/** The boss kinds beaten (shared/bosses.ts bossBit mask), from the server. */
let beatenNow = 0;
net.onLives = (n, beaten) => {
  if (!CALM && !TEST) rememberWorld(WORLD_ID);
  lives.set(n, beaten);
  beatenNow = beaten;
  if (allBeaten(beaten)) victory(WORLD_ID);
};
net.onEnded = (why) => (why === 'over' || why === 'missing' ? landing(why) : refused(why));
net.onIncompatible = () => { audio.suspendForRecovery(); showReload(TEXT.recovery.update); };
net.onScrapGot = (n, dropped) => teardown.gotScrap(n, dropped);
if (location.search.includes('debug')) Object.assign((window as unknown as { dbg: object }).dbg, { net });
// Machine progress (large sites and the disassembly table), from the server: every machine is kept up to date,
// and the one being worked on gets it through the disassembly mode, animated.
net.onSite = (m) => {
  const cur = teardown.current;
  // A machine of the level's own (the beginning's cabinet) is its stage's; the rest the desert's.
  if (!stage.site?.(m)) machines.apply(m, cur?.id ?? null);
  // Someone scrapped the table's machine while we work on it (a finished one stays open until we leave).
  if (m.t === 'bench' && !m.job && cur?.id === m.id) teardown.end();
  if (m.t === 'siteTook' && cur?.id === m.id) {
    teardown.applyTook(m.i, m.ok, m.reason);
  }
  if (!cur || m.t === 'sites' || m.t === 'bench' || m.t === 'siteReset' || m.t === 'siteTook' || m.t === 'siteRolls' || cur.id !== m.id) return;
  if (m.t === 'siteState') {
    for (const i of m.done) teardown.applyDone(i, true);
    for (const i of m.taken) teardown.applyTake(i, false);
  } else if (m.t === 'siteDone') teardown.applyDone(m.i);
  else teardown.applyTake(m.i, m.by === net.id);
};
const benchMenu = new BenchMenu(renderer.domElement);
const buildMenu = new BuildMenu(renderer.domElement); // the wrench's (src/held/placing.ts)
// The bosses' trophies (shared/trophies.ts): in the menu once won and while not up; their models are made from the bosses'.
const trophies = new Trophies((kind, obj) => placedView.provide(kind, obj));
buildMenu.available = (kind) => {
  if (!isTrophy(kind)) return true;
  const free = trophyFree(kind, beatenNow, placed);
  if (free) trophies.need(kind); // (for the preview)
  return free;
};
// The audio workbench (?debug: F3 → "Audio workbench"): any sound event, sample or synth played round the camera
// (src/audio/audioBench.ts); the debug menu opens and closes it.
const audioBench = location.search.includes('debug') ? new AudioBench(() => ({ ear: orbit.camera.position, yaw: orbit.viewYaw })) : null;
new DebugMenu(() => sky.day.tod, (tod) => net.shareTimeOfDay(tod), () => net.resetSharedTime(), (front) => net.summonStorm(front), (tier) => net.debugGear(tier), () => net.debugHit(), (what) => net.summonBot(what),
  (all) => (all ? net.labReset() : net.labReset(machines.nearestLab(net.me.x, net.me.z)?.site.id)),
  (off) => net.debugHeat(off),
  (off) => net.debugWeather(off),
  fly, () => fly.start(orbit.camera, orbit.yaw, orbit.pitch),
  (kind, n, tier) => net.debugGive(kind, n, tier),
  (working, quad) => net.debugBike(working, quad),
  (key) => net.debugLevel(key),
  net,
  audioBench ?? undefined);
// The art-style bench (?w=bench, dev only): fixed shots and the look panel (src/artBench.ts).
const artBench = BENCH ? new ArtBench({ fly, camera: orbit.camera, day: sky.day, post, blownSand, startFly: () => fly.start(orbit.camera, orbit.yaw, orbit.pitch) }) : null;
new Chat(net);
const names = joinGate(net, renderer.domElement);
// New builds wait for a quiet moment to reload (src/shell/update.ts).
update.busy = () => fly.active || guardianFx.combat || bossFx.combat || net.me.riding || teardown.active || !!net.down;
const shieldFx = new ShieldFx(scene, () => orbit.camera.position, () => net.id, (m) => guardianFx.jolt(m));
net.onShieldBreak = (m) => shieldFx.play(m);
addCrosshair();
loadScavenger().catch((e) => console.warn('scavenger model failed to load; keeping placeholders', e));
// Dark until the player model has loaded, so the first frames show no placeholder bodies; after 30 s, whatever has
// loaded (src/frame/loadingGate.ts). Its warmup is made once the renderer is up: the backend may fall back by then.
const gate = new LoadingGate([loadScavenger(), viewmodel.ready], () => new Warmup([scene, orbit.camera], () => post.render(), renderer.backend), () => gpuIdle(renderer));
// What you wear (shared/look.ts), chosen on the main menu (src/ui/lookView.ts); others get it with your 'hello'.
const myLook = storedLook();
orbit.stride = bodyScale(unpackLook(myLook)).stride;
// Every player's body, and what they ride (src/frame/avatars.ts).
const avatars = new Avatars(scene, net);
const { me, remotes, bikes } = avatars;
if (location.search.includes('debug')) Object.assign((window as unknown as { dbg: object }).dbg, { me });
/** Last frame's input bits (a press, not a hold). */
let lastInput = 0;
const locator = new LocatorBar();
const hud = new InventoryHud(net, renderer.domElement);
const survival = new Survival(net);
// Back in a loaded world-state snapshot (debug menu → Scenarios, server/snapshot.ts): the slot its protagonist held.
net.onSnapshot = (slot) => survival.take(slot);
survival.wheelBusy = () => fly.active;
const speech = new Speech();
// Once the first thing said on arriving is read, how to look in the bag.
speech.onSaid = (id, showS) => { if (id === 'start') setTimeout(() => hud.oneTimeHint('inventory'), showS * 1000); };
guardianFx.onAggro = (kind) => speech.event('aggro', kind);
guardianFx.onKill = (kind) => speech.event('killed', kind);
bossFx.onKill = () => speech.event('killed', 'boss');
const menu = new Menu(renderer.domElement, (v) => post.setAoIntensity(v));
menu.onSkip = () => net.tutorial('skip');
const telescope = new Telescope(orbit);
if (location.search.includes('debug')) Object.assign((window as unknown as { dbg: object }).dbg, { telescope });
const grinder = new Grinder(scene, orbit.camera, [me.root]);
const jammer = new Jammer(orbit, net, guardianFx.jets, guardianFx.drones);
const receiver = new Receiver(orbit, net);
const bossBar = new BossBar();
if (location.search.includes('debug')) Object.assign((window as unknown as { dbg: object }).dbg, { jammer });
// The beam starts at the drawn gun: the first-person one, or in third person the one in the body's hand.
const rifle = new Rifle(orbit, net, guardianFx.guardians, guardianFx.drones, guardianFx.jets, guardianFx.harvesters,
  (out) => viewmodel.muzzle(out) ?? (orbit.showBody && me.muzzle(out) ? out : null));
rifle.nest = guardianFx.nest;
rifle.runners = guardianFx.runners;
rifle.wardens = guardianFx.wardens;
rifle.remoteMuzzle = (id, out) => (remotes.get(id)?.muzzle(out) ? out : null);
scene.add(zaps.root);
zaps.setCamera(orbit.camera);
scene.add(blasts.root);
blasts.setCamera(orbit.camera);
const thrower = new Thrower(scene, orbit, net, scrap);
thrower.piece = () => viewmodel.scrapPiece(); // the piece in flight is the one drawn in the hand
const mace = new Mace(orbit, net, guardianFx.guardians);
mace.nest = guardianFx.nest;
mace.onSwung = (by) => (by === net.id ? me : remotes.get(by))?.swing(); // the stroke on the avatar
if (location.search.includes('debug')) Object.assign((window as unknown as { dbg: object }).dbg, { rifle, zaps, blasts });
net.onSpawn = () => placedView.setSpawn(net.spawn?.id ?? null);
net.onPlaced = () => {
  for (const p of placed) if (isTrophy(p.kind)) trophies.need(p.kind);
  placedView.sync(placed, net.garden);
  wireView.sync(wires);
};
net.onVehicles = () => hud.vehiclesChanged();
net.onTowers = () => desert.towers.setAlive(net.towersAlive);
net.onPower = () => {
  placedView.setPower(net.power);
  hud.powerChanged();
};
net.onNotice = (text) => {
  if (text === TEXT.notice.bagFull) { // the server refused a find (server/world.ts)
    uiSound.full();
    speech.event('bagFull', undefined);
  }
  hud.toast(text);
};
const placer = new Placer(net, placedView, buildMenu);
const wiring = new Wiring(net, wireView);

window.addEventListener('resize', () => {
  orbit.resize();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

const graphicsReady = await initializeRenderer(renderer, () => { net.stop(); audio.suspendForRecovery(); });
const backend = (renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2';
// which GPU the browser actually gave us (shown in the stats line, so "integrated or not" can be read off it)
const gpuInfo = (renderer.backend as unknown as { device?: { adapterInfo?: { vendor?: string; architecture?: string; description?: string } } }).device?.adapterInfo;
const gpuName = gpuInfo ? (gpuInfo.description || [gpuInfo.vendor, gpuInfo.architecture].filter(Boolean).join(' ')) : '';
const backendText = gpuName ? `${backend} ${gpuName}` : backend;
perf.gpuTracked = gpuTimes && !!(renderer.backend as { trackTimestamp?: boolean }).trackTimestamp;
perf.describe({ backend, gpu: gpuName, gpuTimestamps: perf.gpuTracked, world: WORLD_ID });
sky.heights.init(renderer); // (before any material samples the dune-shadow grids: src/world/heightShadow.ts)
perf.milestone('renderer-ready');
perf.scene = scene;
if (PERF_RUN) Object.assign(window, { __dbg: { renderer, sky, net, terrain, scene, THREE, heightAt, audio } }); // (tools/perf.ts --eval)
perf.onDone = () => {
  // (for the pictures tools/perf.ts takes: look away from the sun, a little down, where the shadows fall; `&pview=<m>` lifts the camera
  // that high above the player, on the fly camera, without the HUD, to see the shadows over a wide stretch)
  const l = sky.heights.light.value;
  orbit.yaw = Math.atan2(l.x, l.z) + (new URLSearchParams(location.search).get('pface') === 'sun' ? Math.PI : 0); // (`&pface=sun`: into the sun)
  orbit.pitch = -0.12;
  const lift = Number(new URLSearchParams(location.search).get('pview'));
  if (lift > 0) {
    fly.start(orbit.camera, orbit.yaw, orbit.pitch);
    fly.setClean(true);
    const pitch = Number(new URLSearchParams(location.search).get('ppitch')); // (degrees down; default a gentle look over the land)
    fly.place(new THREE.Vector3(net.me.x, net.me.y + lift, net.me.z), orbit.yaw, pitch ? (-pitch * Math.PI) / 180 : -Math.atan2(lift, lift * 6));
  }
};
perf.setTod = (tod) => net.shareTimeOfDay(tod);
perf.player = () => ({ x: net.me.x, z: net.me.z, down: survival.dead || net.down !== null, heat: survival.heatLevel });
perf.cascades = () => sky.csm.lights.map((l) => l.shadow!.camera);

const timer = new THREE.Timer();
const focus = new THREE.Vector3();
let accumulator = 0;
// Levels (src/levels/stage.ts): when the server puts us in another level (net.me.level changes: a door, a respawn, the
// debug menu), the view fades to black, the stage is built on the first visit (its materials compiled behind the black,
// src/shell/warmup.ts) and swapped in, and the view fades back. While it runs nothing is drawn: the last frame stays under the fade.
const levels = new StageSwitch(scene, post, desert, async (id) => {
  if (id === beginningLevel.id) {
    const { BeginningStage } = await import('./levels/beginning/index.ts');
    return BeginningStage.build((what) => net.tutorial(what), () => net.tug);
  }
  if (id !== datacenterLevel.id) return null;
  const { DatacenterStage } = await import('./levels/datacenter/index.ts');
  return DatacenterStage.build(); // (a slice at a time: it may be built ahead while walking up to its door)
}, async () => {
  const w = new Warmup([scene, orbit.camera], () => post.render(), renderer.backend);
  await w.run(() => gpuIdle(renderer));
}, (s) => (stage = s));
// Through a door you face the way it leads (the state the server put us in), before the next tick turns us back.
net.onTeleport = (state) => {
  orbit.yaw = state.facing;
  orbit.pitch = 0;
};
net.onFace = (facing) => {
  orbit.yaw = facing;
  orbit.pitch = 0;
};
levels.onBroken = () => { audio.suspendForRecovery(); showReload(TEXT.recovery.update); };
// What F reaches and does each frame (src/frame/interactions.ts).
const remarks = new Remarks({ net, speech, sky, survival, storm, gas, bossFx });
const interactions = new Interactions({ net, orbit, fly, hud, survival, speech, placer, wiring, benchMenu, levels, machines, teardown, lootView, wrecks });
if (location.search.includes('debug')) Object.assign((window as unknown as { dbg: object }).dbg, { levels, fly, dcBed: { buildBed }, beds: BEDS, fall: () => import('./levels/beginning/sound.ts') });
terrain.loading = true;
let joined = false; // until the first welcome, net.me is the default spawn, not our saved position
// ?spawn=crash / field: once joined, turn to face the machine or the scrap field we were put next to.
const spawnAt = new URLSearchParams(location.search).get('spawn');
let faceCrash = spawnAt === 'crash' || spawnAt === 'field' || LAB;
const statsGraph = new StatsGraph();

renderer.setAnimationLoop((time) => {
  if (!graphicsReady()) { void renderer.setAnimationLoop(null); return; }
  if (!gate.due(time)) return;
  perf.frameStart();
  net.telemetry.frame(performance.now());
  timer.update(time);
  const frameDt = Math.min(timer.getDelta(), 0.25);
  if (!joined && !net.connected) {
    return;
  }
  if (!joined) {
    prologue.joined();
    // Joined inside a level (a new player's beginning): facing the way its spawn faces. The desert's terrain is first
    // streamed on the way out, so its materials are compiled then, behind the switch's cover.
    if (!level(net.me.level).things) {
      orbit.yaw = net.me.facing;
      levels.warmAgain(desert.level);
    }
  }
  joined = true;
  artBench?.frame(frameDt); // (from the first frame on, so the world streams in round the shot behind the loading screen)
  perf.milestone('joined');
  const modelsIn = gate.frame(time, terrain.built, terrain.built || !level(net.me.level).things, () => names.loaded());
  if (modelsIn === null) return;
  if (faceCrash) {
    faceCrash = false;
    const near = crashSitesNear(net.me.x, net.me.z, 200);
    const site = LAB ? LAB_LOOK : spawnAt === 'field' ? near.find((s) => s.level === 0) : near.find((s) => s.level > 0)?.machines[0];
    if (site) orbit.yaw = Math.atan2(-(site.x - net.me.x), -(site.z - net.me.z));
  }
  resolution.update(frameDt);

  // Fixed-step simulation: identical DT on client and server keeps prediction in agreement.
  accumulator += frameDt;
  teardown.watch(net.me); // walking far enough away from a machine ends the disassembly
  // Flying the camera, the body stands where it was, facing the way it did.
  if (fly.active) {
    orbit.yaw = fly.heldYaw;
    orbit.pitch = fly.heldPitch;
  }
  pollPad(frameDt, orbit, renderer.domElement, net.boxes.bag);
  const input = !net.isReady || fly.active || stage.frozen?.(net.me) ? 0 : readInput(); // standing still until named (or in the pod going down)
  // (F at a ladder is one press: its bit goes out on the frame's first tick only, or it would grab and let go at once.)
  for (let once = input; accumulator >= DT; once &= ~GRAB) {
    net.tick(once, quantizeYaw(orbit.yaw), quantizePitch(orbit.pitch));
    accumulator -= DT;
  }

  const others = net.frame(frameDt);
  // The level we're in (shared/levels.ts): what of the desert's goes on here is read off its properties.
  const L = level(net.me.level);
  if (joined && gate.loaded) levels.follow(net.me.level);
  me.levelFloor = L.flat;
  menu.skippable = L.skippable;
  setGround(net.me.level, net.me.y, net.me.gates);
  for (const a of remotes.values()) a.levelFloor = L.flat;
  // The gun raised (or just fired), or the spyglass: others see it shouldered, or at the eye (src/models/scavenger.ts).
  const aiming = playerHands.aim > 0.5 || playerHands.looking;
  net.setHands(playerHands.held, playerHands.drinking, playerHands.filling, aiming, playerHands.grinding);

  const mine = avatars.mine(orbit, myLook, others, aiming, accumulator / DT, frameDt);
  const { v, driver, rideHeading, inHand, riding } = mine;
  const s = net.me;
  const backSeat = avatars.theirs(others, mine, orbit.pitch, fly, frameDt);
  avatars.focus({ ...mine, backSeat }, focus);
  if (orbit.down !== (net.down !== null)) {
    document.body.classList.toggle('down', (orbit.down = net.down !== null));
    if (!orbit.down) {
      speech.event('respawn', undefined);
      gas.respawned();
    }
  }
  telescope.update(frameDt, spyglassZoom(Math.max(0, quality(inHand))));
  const hands = !s.riding && !s.pillion && !s.climb && !net.down && !fly.active; // the tools work (not with both hands on a ladder)
  const fire = rifle.update(frameDt, { speed: Math.hypot(s.vx, s.vz), grounded: s.grounded, crouching: !!(s.crouching || s.sliding) }, hands);
  viewCull.begin();
  if (L.things) {
    lootView.update(frameDt, net.loot, focus);
    vehicleView.update(vehicles, net.myVehicles, focus, (id) => (id === net.id ? net.me.riding : others.find((o) => o.id === id)?.riding ?? false));
    // Carts (shared/cart.ts): ours where our prediction has it, others' from their poses, each hung from its bike's tow
    // ball where that bike was just drawn (ride() above), so it never comes off it.
    const towers: Tower[] = others.flatMap((o) => (o.tow ? [avatars.tower(o.id, o.id, o.tow, o.x, o.y, o.z, o.facing, o.hitch)] : []));
    if (s.tow) towers.unshift(avatars.tower(net.id, 0, s.tow, v.x, v.y, v.z, v.heading, v.hitch));
    // Parked still linked (got off with it): hung the same way from the parked bike's tow ball, so nothing jumps.
    for (const c of vehicles) {
      if (c.kind !== 'cart' || c.hitched === undefined || !parked(c)) continue;
      const b = vehicleView.ball(c.hitched);
      if (b) towers.push({ id: -c.id, tow: c.id, x: c.x, y: c.y, z: c.z, heading: b.heading, hitch: c.heading, at: b.at, pitch: b.pitch });
    }
    cartView.update(frameDt, vehicles, towers, focus, windSpeed(net.worldTime(), stormAt(net.storms, focus.x, focus.z, net.serverTime())), darkAt(sky.day.tod));
  }
  shieldFx.update(frameDt, (id) => (id === net.id ? me.root.position : others.find((o) => o.id === id) ?? null));
  if (L.things) corpseView.update(frameDt, focus);
  orbit.rumble = Math.max(stage.level === net.me.level ? (stage.rumble ?? 0) : 0, blasts.shake); // and bursts nearby (src/world/blasts.ts)
  orbit.update({ x: focus.x, y: focus.y, z: focus.z, vx: s.vx, vy: s.vy, vz: s.vz, grounded: s.grounded, sliding: s.sliding, crouching: s.crouching, riding: s.riding || backSeat, heading: backSeat ? rideHeading : v.heading, lean: bikes.get(backSeat ? driver!.id : 0)?.leanAngle, short: L.crouchUnder,
    ladder: s.climb ? climbingOn(v.x, v.y, v.z)?.facing : undefined, slow: moveOf(s.effects).speed }, frameDt);
  // Jump pressed when gear effects won't let you (shared/effects.ts: the piercer in hand): the knees give a little, no more.
  if (!moveOf(s.effects).jump && s.grounded && !s.riding && input & JUMP && !(lastInput & JUMP)) orbit.heave();
  // The tug doesn't hop: Space is its horn.
  if (s.riding && s.tug && input & JUMP && !(lastInput & JUMP)) play('tug.horn');
  lastInput = input;
  bossFx.update(net, frameDt, orbit.camera);
  bossBar.update(frameDt, bossFx.bar);
  guardianFx.update(net, frameDt, orbit.camera, focus);
  rifle.afterCamera(fire); // the aim's sway and recoil on the view, and the shot, against the walkers as just drawn
  telescope.afterCamera(frameDt, others);
  // Flying, the camera leaves the body and the world streams in around it instead.
  if (fly.active) {
    fly.update(frameDt, orbit.camera);
    focus.copy(fly.pos);
  }
  thrower.update(frameDt, hands && L.things); // (thrown scrap lands as loot: the desert's, docs/levels.md phase 5)
  mace.update(hands);
  grinder.update(frameDt, hands);
  jammer.update(frameDt, hands && !storm.toolsDown); // dead in a storm's static (storm.update is later: last frame's)
  jammer.others(others, orbit.camera.position); // others' jammers: their static
  receiver.update(frameDt, inHand, hands, storm.toolsDown);
  // T: third person. On the bike the body is drawn in first person too (hands on the bars), minus the head; on a ladder
  // too (hands on the rungs), and on the back of a quad (on its grab handles).
  const holding = riding || backSeat || !!s.climb;
  const bodyShown = orbit.showBody || holding || fly.active;
  viewmodel.root.visible = avatars.show(bodyShown, holding && !orbit.showBody && !fly.active);
  viewmodel.setColor(net.color);
  viewmodel.update(frameDt, { speed: Math.hypot(s.vx, s.vz), grounded: s.grounded, sliding: s.sliding });
  zaps.update(frameDt); // after the gun is drawn: your beam starts at its muzzle
  blasts.update(frameDt);
  // Before the wind: the storm sets how hard it blows here.
  const belt = equipped(net.boxes.equip, 'belt');
  storm.update(frameDt, L.weather ? net.storms : NO_STORMS, net.serverTime(), orbit.camera.position, net.me, belt ? stormWarnS(quality(belt)) : 0, survival.dead || net.down !== null);
  if (!L.weather) storm.calm();
  // The sand vortices near enough to see (shared/vortex.ts: they roam the whole desert).
  const vortices = L.weather ? vorticesNear(orbit.camera.position.x, orbit.camera.position.z, 5000, net.vortexZero, net.vortices, nearVortices) : NO_VORTICES;
  vortexFx.update(frameDt, vortices, net.serverTime(), orbit.camera.position);
  vortexSound.update(frameDt, vortices, net.serverTime(), orbit.camera.position, orbit.viewYaw);
  gas.update(frameDt, L.weather ? net.gas : NO_GAS, net.serverTime(), orbit.camera.position, net.me, survival.dead || net.down !== null);
  // The locator comes with the wrist computer; a better one shows players further away.
  const wrist = equipped(net.boxes.equip, 'wrist');
  const range = wrist ? locatorRange(quality(wrist)) : 0;
  locator.lost = storm.toolsDown || !wrist;
  locator.bedroll = net.spawn;
  telescope.bedroll = net.spawn;
  survival.toolsDown = storm.toolsDown;
  locator.update(orbit.camera, orbit.viewYaw, orbit.pitch + orbit.freePitch, focus, [...others.filter((o) => Math.hypot(o.x - focus.x, o.z - focus.z) < range), ...(L.things ? [...wrecks.targets(focus.x, focus.z), ...corpseTargets(), ...ownVehicleTargets(net.myVehicles, net.color), ...cartTargets(net.myVehicles)] : [])]);
  // The clock and the wind go on in any level; a stage updates only while it is the one we are in (during the fade the
  // drawn one isn't: the desert mustn't stream terrain round the datacenter's x, z, nor the other way round).
  sky.tickClock(frameDt, net.worldTime());
  wind.update(net.serverTime() / 1000);
  if (stage.level === net.me.level) stage.update({ dt: frameDt, time: time / 1000, focus, camera: orbit.camera, worldTime: net.worldTime(), serverTime: net.serverTime(), me: net.me });
  windSound.setSilent(L.indoors);
  windSound.update(frameDt, orbit.camera.position, orbit.viewYaw, s);
  // Sand hissing under you: a speed slide, or (softer) slipping down a slip face on your feet.
  const ownSpeed = Math.hypot(s.vx, s.vz);
  slideSound.update(frameDt, !s.grounded || s.riding || net.down ? 0 : s.sliding ? 1 : ownSpeed > 2 && !L.flat && isSlipFace(s.x, s.z) ? 0.5 : 0, ownSpeed);
  engineSound.update(frameDt, s.riding, s.grounded, Math.hypot(s.vx, s.vz), s.riding && (input & (FORWARD | BACK)) !== 0, s.bike, !!s.tow, !!s.tug);
  engineSound.updateRemotes(frameDt, others, orbit.camera.position, s);
  drinkSound.remotes(others, orbit.camera.position);
  grinderSound.remotes(frameDt, others, orbit.camera.position);
  audio.setMuffled(survival.dead); // the world goes dull while you lie dead; the music doesn't
  const cam = orbit.camera.position;
  music.update(frameDt, {
    indoors: L.indoors || indoors(cam.x, cam.y, cam.z),
    sandstorm: storm.level > 0.3,
    epic: L.enemies && (guardianFx.epic || bossFx.combat),
    combat: L.enemies ? guardianFx.combat : guardianFx.wardenCombat,
    dead: survival.dead,
    // The sun coming up: from 2° under the horizon to 8° over it (about a minute).
    sunrise: sky.day.tod < 0.5 && sky.day.elevation > -0.035 && sky.day.elevation < 0.14,
  });
  crashSound.update(orbit.camera.position, orbit.viewYaw, orbit.camera.quaternion, L.things); // (the audio listener too)
  listen(orbit.camera.position);
  tickEchoBus();
  if (L.things) {
    placedView.update(frameDt, net.worldTime(), (x, z) => stormAt(net.storms, x, z, net.serverTime()), survival.fillingWell);
    placedView.updateLamps(orbit.camera.position, cartView.lamps);
  }
  const ear = orbit.camera.position;
  wellSound.update(L.things ? placedView.nearestWell(ear, 30) : null, ear, survival.fillingWell !== null);
  // The radio towers (src/audio/towerSound.ts): the wind in the lattice, a live one's radio muttering, also through a receiver
  // or jammer in hand. How clearly it hears: its fixtures' mean quality (shared/gear.ts).
  towerSound.update(ear, net.towersAlive, playerHands.held === 'jammer' || playerHands.held === 'receiver',
    windSpeed(net.worldTime(), stormAt(net.storms, ear.x, ear.z, net.serverTime())),
    (id) => SPOTS.reduce((a, _, i) => a + Math.max(0, quality(net.boxes[towerBox(id, i)]?.[0])), 0) / (SPOTS.length * 3), L.things);
  const reach = interactions.update(L, stage, others);
  const { targeted, interact } = reach;
  survival.update(frameDt, net.me, targeted, interact && !targeted, clockText(sky.day.tod));
  remarks.update(frameDt, L, stage, reach);
  hud.update(net.me);

  const ri = renderer.info.render as { drawCalls?: number; calls?: number; triangles: number };
  statsGraph.visible = menu.statsOn;
  perf.collect = menu.statsOn || PERF_RUN;
  statsGraph.frame(ri.drawCalls ?? ri.calls ?? 0, ri.triangles / 1000, graphics.dynamicRes ? resolution.ratio : undefined, perf.last.cpu, perf.gpuTracked ? (perf.last.gpu ?? undefined) : undefined);
  if (menu.statsOn) {
    statsGraph.info([
      ...(graphics.dynamicRes ? [] : [`${resolution.ratio.toFixed(2)}x`]), // (adaptive: the scale line shows it)
      clockText(sky.day.tod), backendText, net.status, net.telemetry.text(), `${others.length + (net.connected ? 1 : 0)} online`, `build ${__BUILD_SHA__}`,
    ]);
  }
  teardown.update(frameDt);
  gate.draw(levels.drawing, modelsIn, () => {
    terrain.loading = false;
    renderer.info.reset();
    perf.submitStart();
    post.render();
    perf.submitEnd(renderer);
  });
  if (PERF_RUN || BENCH) document.getElementById('name')?.querySelector<HTMLElement>('.skip')?.click(); // (a benchmark, or the art bench, answers the name box itself)
  perf.frameEnd(ri.drawCalls ?? ri.calls ?? 0, ri.triangles / 1000, resolution.ratio, gate.shown && !document.getElementById('cover') && !document.getElementById('name'), frameDt, (rad) => (orbit.yaw += rad));
  autoGraphicsFrame(frameDt, perf.last.cpu, resolution.ratio / Math.min(devicePixelRatio, graphics.resScale), resolution.pixelBound,
    gate.shown && !document.hidden && !menu.open && !net.down && net.isReady && !document.getElementById('cover'));
});

