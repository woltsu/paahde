import { buildingBox, cargoBox, towerBox, vehicleBox } from '../../shared/boxes.ts';
import { quantizeYaw } from '../../shared/sim.ts';
import { quantizePitch } from '../../shared/dig.ts';
import { scrapTarget } from '../../shared/scrap.ts';
import { bedTarget, EMPTY, GROWN, SPROUTS } from '../../shared/garden.ts';
import { BEDROLL, bedLit, isPlaceable, placed } from '../../shared/placed.ts';
import { stationTarget } from '../../shared/stations.ts';
import { isTableId } from '../../shared/crash.ts';
import { addItem, debrisItem, SCRAP } from '../../shared/items.ts';
import { debrisTarget } from '../../shared/crashsites.ts';
import { CRASH_KINDS } from '../../shared/crashKinds.ts';
import { waterAt, WELL } from '../../shared/wells.ts';
import { junkSpec, SALVAGE } from '../../shared/salvage.ts';
import { bagShape, isBuilding } from '../../shared/gear.ts';
import { vehicles, vehicleTarget, pillionTarget } from '../../shared/vehicles.ts';
import { cartTarget } from '../../shared/cart.ts';
import { WRENCH } from '../../shared/crafting.ts';
import { corpsesNear } from '../../shared/corpse.ts';
import { openBoxes, TOWER_REACH_SPOT } from '../../shared/storage.ts';
import { DECK_STEP, GRAB_REACH, SPOT_ITEMS, spotNear } from '../../shared/towers.ts';
import { doorAt, type level } from '../../shared/levels.ts';
import { TEXT } from '../../shared/text.ts';
import { isBound, kbd } from '../input/bindings';
import { takePickup, tools, ui } from '../input/input';
import type { InventoryHud } from '../ui/inventory';
import { itemLabel } from '../ui/inventoryTips';
import type { BenchMenu } from '../ui/benchMenu';
import { lootPrompt } from '../world/loot';
import { pickupSound } from '../audio/pickupSound';
import { uiSound } from '../audio/uiSound';
import type { Survival } from '../survival';
import { playerHands } from '../held/hands.ts';
import type { Speech } from '../speech';
import type { Placer } from '../held/placing';
import type { Wiring } from '../held/wiring';
import type { FirstPersonCamera } from '../camera';
import type { FlyCam } from '../flyCam';
import type { Net, RemotePlayer } from '../net/net';
import type { DesertStage } from '../levels/desert';
import type { Stage, StageSwitch } from '../levels/stage';

/** What the F key and the prompts by the crosshair work with (src/main.ts makes them). */
export type InteractionDeps = {
  net: Net;
  orbit: FirstPersonCamera;
  fly: FlyCam;
  hud: InventoryHud;
  survival: Survival;
  speech: Speech;
  placer: Placer;
  wiring: Wiring;
  benchMenu: BenchMenu;
  levels: StageSwitch;
  machines: DesertStage['machines'];
  teardown: DesertStage['teardown'];
  lootView: DesertStage['lootView'];
  wrecks: DesertStage['wrecks'];
};

/** What is in reach this frame, for the speech (src/frame/remarks.ts) and the survival HUD. */
export type Reach = {
  /** Something F works on is in reach (a prompt is up). */
  targeted: boolean;
  /** F was pressed this frame. */
  interact: boolean;
  vehicle: ReturnType<typeof vehicleTarget>;
  find: ReturnType<DesertStage['lootView']['target']>;
  site: ReturnType<DesertStage['machines']['nearest']>;
  /** `site` is small enough to carry. */
  small: boolean;
  wreck: ReturnType<DesertStage['wrecks']['nearest']>;
};

/** Each frame, what F (and the cart key) can reach and does: the work stations, buildings, tower fixtures, bedrolls,
 *  bikes and carts, plant beds, scrap, debris, finds, machines and wrecks, packs and chests, the level's doors and
 *  ladders. Shows the prompt by the crosshair and starts disassemblies by themselves when close. */
export class Interactions {
  private readonly d: InteractionDeps;
  // The cart key (the rotate key, R / d-pad ←, free when nothing's being put down): the cart in view (anyone's) unfolds or packs.
  private cartKey = false;

  constructor(deps: InteractionDeps) {
    this.d = deps;
    addEventListener('keydown', (e) => {
      if (!ui.inventoryOpen && !e.repeat && !e.ctrlKey && !e.metaKey && isBound('rotate', e.code)) this.cartKey = true;
    });
  }

  // Scrap the machine on the disassembly table, finished or not (what is still on it is destroyed and pays more), if the scrap fits in the bag.
  private scrapBench(at: string) {
    const { net, machines, hud } = this.d;
    const n = machines.tableMenu(at, net.boxes.bag).scrap;
    if (!addItem([...(net.boxes.bag ?? [])], SCRAP, n, () => 0, bagShape(net.boxes.equip))) return false;
    net.benchScrap(at);
    pickupSound.play();
    hud.toast(TEXT.notice.got(n, itemLabel(SCRAP)));
    return true;
  }

  private bagFull() {
    this.d.hud.toast(TEXT.notice.bagFull);
    uiSound.full();
    this.d.speech.event('bagFull', undefined);
  }

  update(L: ReturnType<typeof level>, stage: Stage, others: RemotePlayer[]): Reach {
    const { net, orbit, fly, hud, survival, placer, wiring, benchMenu, levels, machines, teardown, lootView, wrecks } = this.d;
    const s = net.me;
    const scrapBench = (at: string) => this.scrapBench(at);
    const bagFull = () => this.bagFull();
    // What F can reach: the desert's stations, beds, scrap, machines, loot, chests, bikes, only where its things are.
    const here = net.connected && L.things;
    // F: use the work station in view, else tend the plant bed in view (planted beds can't be touched
    // while they grow), else pick up scrap, else (canteen out, at the pump) fill the canteen.
    const station = here ? stationTarget(net.me, quantizeYaw(orbit.yaw), quantizePitch(orbit.pitch)) : null;
    // Placing from the hotbar, building with the wrench and G to pick placed things up (src/held/placing.ts); its prompt goes after F's.
    const placing = placer.update(survival.slot, net.me, quantizeYaw(orbit.yaw), quantizePitch(orbit.pitch), L.building, (t) => hud.toast(t));
    // A building in view (the windmill, the battery station): F opens it next to the bag, to swap its parts. At a running
    // well's tap with the water bottle out, F fills the bottle instead (src/survival.ts).
    const atTap = playerHands.held === 'canteen' && placing.target?.kind === WELL && !!waterAt(net.me.x, net.me.y, net.me.z);
    const building = !station && placing.target && isBuilding(placing.target.kind) && !atTap ? placing.target : null;
    const buildingPrompt = building ? TEXT.prompt.open(itemLabel(building.kind)) : null;
    // Where a radio tower's fixture is fitted (shared/towers.ts SPOTS: its cabinet, the dish deck's and the top deck's
    // boxes): F opens it next to the bag, to fit its parts.
    const spot = here && !net.down && !station && !building ? spotNear(s.x, s.y, s.z, TOWER_REACH_SPOT) : null;
    const fixture = spot && net.boxes[towerBox(spot.t.id, spot.i)] ? towerBox(spot.t.id, spot.i) : null;
    const fixturePrompt = fixture && spot ? TEXT.prompt.open(itemLabel(SPOT_ITEMS[spot.i])) : null;
    // A bedroll in view (anyone's): F makes it where we wake up after dying, or stops that (net.spawn).
    const roll = !station && placing.target?.kind === BEDROLL ? placing.target : null;
    const rollPrompt = roll ? (net.spawn?.id === roll.id ? TEXT.prompt.dontSleepHere : TEXT.prompt.sleepHere) : null;
    // A motorcycle in view (shared/vehicles.ts): F repairs a broken one (its part slots next to the bag), gets on a
    // working one, or opens its cargo from the back. On the bike, F gets off.
    // A quad someone rides, its back seat free: F gets on behind them. On its back, F gets off.
    const onBike = s.riding || !!s.pillion;
    const vehicle = here && !net.down && !onBike && !station && !building
      ? vehicleTarget(net.me, orbit.yaw, orbit.pitch) : null;
    const backOf = here && !net.down && !onBike && !station && !building && !vehicle
      ? pillionTarget(net.me, orbit.yaw, orbit.pitch, (id) => {
        const o = others.find((q) => q.id === id && q.riding);
        return o ? { x: o.x, y: o.y, z: o.z, heading: o.facing } : null;
      }) : null;
    const ridePrompt = backOf ? TEXT.prompt.getOn : !vehicle ? null : !vehicle.v.up ? TEXT.prompt.repair(itemLabel(vehicle.v.kind))
      : vehicle.rear ? TEXT.prompt.open(TEXT.boxes.cargo) : TEXT.prompt.getOn;
    // The cart (shared/cart.ts, anyone's): F on its tongue, linked to a bike or quad, lets it go; anywhere else on it opens
    // its box.
    const cart = here && !net.down && !onBike && !station && !building && !vehicle
      ? cartTarget(net.me, orbit.yaw, orbit.pitch, vehicles) : null;
    const unhitch = !!cart && cart.tongue && cart.v.hitched !== undefined;
    const cartPrompt = !cart ? null : unhitch ? TEXT.prompt.unhitch : net.boxes[cargoBox(cart.v.id)] ? TEXT.prompt.open(itemLabel(cart.v.kind)) : null;
    // The cart, let go of the bike: the cart key unfolds it, or packs it again (server/vehicles.ts unfold). Not with
    // something in hand that the same key turns (a placeable, the wrench).
    const heldKind = (net.boxes.bag ?? [])[survival.slot]?.kind;
    const folding = !!cart && cart.v.hitched === undefined && !(heldKind && (isPlaceable(heldKind) || heldKind === WRENCH));
    const foldPrompt = folding ? `${kbd('rotate')}${cart!.v.open ? TEXT.prompt.pack : TEXT.prompt.unfold}` : null;
    if (this.cartKey && folding) net.unfoldCart(cart!.v.id, !cart!.v.open);
    this.cartKey = false;
    const bed = here && !station ? bedTarget(net.me, quantizeYaw(orbit.yaw), quantizePitch(orbit.pitch), placed) : null;
    const bedState = bed ? net.garden.get(bed.id) : undefined;
    const bedStage = bed ? (bedState?.stage ?? EMPTY) : -1;
    const tend = bedStage === EMPTY ? TEXT.prompt.plantSeeds : bedStage === GROWN ? TEXT.prompt.harvest : null;
    // Sprouts grow only under a UV lamp (shared/garden.ts).
    const growing = bedStage === SPROUTS && bed ? (bedLit(bed) ? `<span>${Math.round((bedState?.grow ?? 0) * 100)}%</span>` : `<span class="bad">${TEXT.prompt.needsUvLamp}</span>`) : null;
    const target = here && !station && !bed ? scrapTarget(net.me, quantizeYaw(orbit.yaw), quantizePitch(orbit.pitch)) : null;
    // Debris at the crash sites (hull plates, pipes, ...) is picked up as what it gives: scrap or cloth (shared/items.ts debrisItem).
    const debris = here && !station && !bed && !target ? debrisTarget(net.me, quantizeYaw(orbit.yaw), quantizePitch(orbit.pitch)) : null;
    const debrisPrompt = debris ? TEXT.prompt.pickUp(itemLabel(debrisItem(CRASH_KINDS[debris.kind].node))) : null;
    const find = here && !station && !bed && !target && !debris ? lootView.target(net.me, orbit.yaw) : null;
    const findPrompt = find ? lootPrompt(find, itemLabel) : null;
    // Machines at the crash sites: a small one is picked up (it goes in the bag); a large one is taken apart where
    // it lies. A carried one is taken apart on a dismantling bench.
    const nearSite = here && !station && !bed && !target && !debris && !find ? machines.nearest(net.me.x, net.me.z) : null;
    const small = nearSite ? junkSpec(nearSite.site.kind).carry && !nearSite.site.lab : false;
    // A small one is picked up with F; a big one starts its disassembly by itself when you come close (src/teardown).
    const site = small ? nearSite : null;
    if (nearSite && !small && !teardown.active) teardown.begin(machines.workSite(nearSite, net.siteLink(nearSite.site.id)));
    // A machine of the level's own (the beginning's cabinet): the same, in its frame.
    const levelSite = !teardown.active && net.connected && !net.down && stage.level === net.me.level ? stage.workSite?.(net.me, (id) => net.siteLink(id)) : null;
    if (levelSite) teardown.begin(levelSite);
    // A machine on the disassembly table is worked like a big one: it starts by itself when you stand at the table.
    if (!teardown.active && !benchMenu.isOpen && here) {
      const b = machines.benchNear(net.me.x, net.me.z, 3.5);
      const job = b?.site(net.siteLink(b.id), () => scrapBench(b.id));
      if (job) teardown.begin(job);
    }
    // Its frame was scrapped (by us or someone else) while we work on it: it is gone.
    if (teardown.current && !isTableId(teardown.current.id) && machines.isSpent(teardown.current.id)) teardown.end();
    // Close to a machine that is not being worked (a small one to carry home): its steps and parts, as when working it.
    teardown.setNear(site?.junk ? { label: junkSpec(site.site.kind).label, steps: site.junk.steps.filter((s) => !s.done).length, parts: site.junk.slots.filter((s) => !s.taken).length, scrap: false } : null);
    // Salvage wrecks (src/world/wrecks.ts) are always carried home.
    const wreck = here && !station && !bed && !target && !debris && !site ? wrecks.nearest(net.me.x, net.me.z) : null;
    const sitePrompt = site ? (small ? TEXT.prompt.pickUp(junkSpec(site.site.kind).label) : TEXT.prompt.disassemble(junkSpec(site.site.kind).label))
      : wreck ? TEXT.prompt.pickUp(SALVAGE[wreck.kind].label) : null;
    const tableAt = station?.kind === 'disassembly' ? station.id : null;
    const table = tableAt ? machines.tableMenu(tableAt, net.boxes.bag) : null;
    const use = !station ? null : station.kind === 'workbench' ? TEXT.prompt.useWorkbench : TEXT.prompt.useTable;
    // A dead player's pack (shared/corpse.ts) lying here: F opens it next to the bag, like a chest.
    const pack = here && !net.down && !station && !bed && !target && !debris && !find && !site && !wreck
      && corpsesNear(net.me).some((b) => net.boxes[b]);
    // A chest in reach (shared/storage.ts): F opens it next to the bag.
    const chest = here && !net.down && !station && !bed && !target && !debris && !find && !site && !wreck && !pack
      && openBoxes(net.me).some((b) => b.startsWith('store') && net.boxes[b]);
    const packPrompt = pack ? TEXT.prompt.openPack : chest ? TEXT.prompt.openChest : null;
    // A piece that came off a machine and lies by you can be picked up to be turned and taken apart in the hands; F again sets it down.
    const pieceHere = teardown.active && !teardown.holding ? teardown.pieceNear(net.me) : null;
    const piecePrompt = teardown.holding ? TEXT.prompt.putDown : pieceHere ? TEXT.prompt.pickUp(pieceHere.label) : null;
    // A level's door (Level.doors: the datacenter's entrance out in the desert, its exit inside): F goes through, even on
    // the bike (it stays parked at the door). No text says where it leads.
    const door = net.connected && !net.down ? doorAt(L, s.x, s.y, s.z) : undefined;
    const atDoor = door !== undefined;
    const doorPrompt = atDoor ? TEXT.prompt.open(TEXT.places.steelDoor) : null;
    // Near the door the level's stage is built ahead, so going in only has to compile it (behind the fade).
    for (const d of L.doors()) if (Math.hypot(s.x - (d.trigger[0] + d.trigger[1]) / 2, s.z - (d.trigger[4] + d.trigger[5]) / 2) < 60) levels.prefetch(d.to);
    // What the level asks F for first (the beginning's pod hatch).
    const levelAct = net.connected && !net.down && stage.level === net.me.level ? (stage.interact?.(net.me, net.boxes.bag) ?? null) : null;
    // A radio tower's ladder (shared/towers.ts): F grabs it in reach; on it, F steps off at a deck or its foot, or lets go
    // (shared/sim.ts GRAB). On it, that's all F does.
    const climbing = !!s.climb;
    const ladder = here && !net.down && !onBike && (climbing || !use) ? L.ladder?.(s.x, s.y, s.z, climbing ? 0.3 : GRAB_REACH) ?? null : null;
    const ladderPrompt = !ladder ? null : !climbing ? TEXT.prompt.climb
      : ladder.decks.some((d) => Math.abs(d - s.y) < DECK_STEP) || s.y <= ladder.bottom + DECK_STEP ? TEXT.prompt.stepOff : TEXT.prompt.letGo;
    const fPrompt = climbing ? ladderPrompt : levelAct?.prompt ?? doorPrompt ?? piecePrompt ?? use ?? buildingPrompt ?? fixturePrompt ?? ladderPrompt ?? rollPrompt ?? ridePrompt ?? cartPrompt ?? tend ?? target ?? debrisPrompt ?? findPrompt ?? sitePrompt ?? packPrompt;
    // A wiring coil in hand: stringing power lines between connectors (src/held/wiring.ts).
    const wirePrompt = wiring.update(survival.slot, net.me, quantizeYaw(orbit.yaw), quantizePitch(orbit.pitch), !net.down && !fly.active, (t) => hud.toast(t));
    const extra = [growing, wirePrompt, placing.prompt, foldPrompt].filter(Boolean).join(' ');
    hud.setTarget(fPrompt && extra && typeof fPrompt === 'string' ? `${kbd('interact')}${fPrompt} ${extra}` : (fPrompt ?? (extra || null)));
    const interact = takePickup() && !fly.active;
    if (interact && ladderPrompt && (climbing || fPrompt === ladderPrompt)) tools.grab = true;
    else if (interact && levelAct) levelAct.act();
    else if (interact && atDoor) net.enter();
    else if (interact && onBike) tools.getOff = true; // (src/input/input.ts: the bike key's input, one tick)
    else if (interact && piecePrompt) {
      if (teardown.holding) teardown.putDown();
      else teardown.hold(pieceHere!.piece);
    } else if (interact) {
      if (use) {
        if (station!.kind === 'workbench') hud.open();
        else if (table && (table.job || table.kinds.length)) {
          benchMenu.open({
            job: table.job,
            kinds: table.kinds,
            place: (kind) => net.crashUse(tableAt!, kind),
            scrap: () => (teardown.current?.id === tableAt ? teardown.scrap() : scrapBench(tableAt!)),
          });
        } else hud.toast(TEXT.notice.nothingToTakeApart);
      } else if (building) hud.open(buildingBox(building.id));
      else if (fixture) hud.open(fixture);
      else if (roll) net.spawnToggle(roll.id);
      else if (backOf) net.mount(backOf.id);
      else if (vehicle) {
        if (!vehicle.v.up) hud.open(vehicleBox(vehicle.v.id));
        else if (vehicle.rear) hud.open(cargoBox(vehicle.v.id));
        else net.mount(vehicle.v.id);
      }
      else if (cartPrompt && cart) {
        if (unhitch) net.unhitch(cart.v.id);
        else hud.open(cargoBox(cart.v.id));
      }
      else if (tend && bed) net.tend(bed.id);
      else if (target) {
        if (net.pickup(target)) pickupSound.play();
        else bagFull();
      } else if (debris) {
        if (net.debrisTake(debris)) pickupSound.play();
        else bagFull();
      } else if (find) {
        if (net.lootTake(find.id)) pickupSound.play();
        else bagFull();
      } else if (site) {
        net.crashTake(site.site.id);
      } else if (wreck) net.crashTake(wreck.id);
      else if (pack || chest) hud.open();
    }
    const targeted = levelAct !== null || doorPrompt !== null || piecePrompt !== null || use !== null || buildingPrompt !== null || fixturePrompt !== null || ladderPrompt !== null || rollPrompt !== null || ridePrompt !== null || cartPrompt !== null || tend !== null || target !== null || debrisPrompt !== null || findPrompt !== null || sitePrompt !== null || packPrompt !== null;
    return { targeted, interact, vehicle, find, site, small, wreck };
  }
}
