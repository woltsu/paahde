// The world's shared state from the server: scrap and crash sites taken, what players put down (placed things, power
// lines, vehicles, gardens), power and radio towers, and the weather and flights overhead (times on the server clock).
import { buildingId, cargoId, vehicleId } from '../../shared/boxes.ts';
import { crashChanged, crashSpent, crashTaken, crashVisited } from '../../shared/crash.ts';
import { setJetCrashes } from '../../shared/jetcrash.ts';
import { setPlaced } from '../../shared/placed.ts';
import { scrapChanged, scrapKey, scrapPiece, scrapTaken } from '../../shared/scrap.ts';
import { setVehicles } from '../../shared/vehicles.ts';
import { setWellsOn } from '../../shared/wells.ts';
import { setWires } from '../../shared/wires.ts';
import type { Handlers } from './handlers.ts';

export const WORLD = {
  scrap: (_net, msg) => {
    if (msg.reset) scrapTaken.clear();
    for (let i = 0; i + 2 < msg.taken.length; i += 3) {
      const pc = scrapPiece(msg.taken[i], msg.taken[i + 1], msg.taken[i + 2]);
      if (pc) scrapTaken.add(pc.key);
    }
    for (let i = 0; i + 2 < msg.back.length; i += 3) scrapTaken.delete(scrapKey(msg.back[i], msg.back[i + 1], msg.back[i + 2]));
    scrapChanged();
  },
  crash: (_net, msg) => {
    if (msg.reset) crashTaken.clear();
    for (const id of msg.taken) crashTaken.add(id);
    for (const id of msg.back) crashTaken.delete(id);
    crashChanged();
  },
  crashSpent: (_net, msg) => {
    if (msg.reset) crashSpent.clear();
    for (const id of msg.spent) crashSpent.add(id);
    crashChanged();
  },
  crashVisited: (_net, msg) => {
    if (msg.reset) crashVisited.clear();
    for (const id of msg.visited) crashVisited.add(id);
    crashChanged();
  },
  jetCrashes: (_net, msg) => setJetCrashes(msg.list, !!msg.reset),
  tug: (net, msg) => void (net.tug = { x: msg.x, z: msg.z, heading: msg.heading }),
  spawn: (net, msg) => {
    net.spawn = msg.id !== null && msg.at ? { id: msg.id, ...msg.at } : null;
    net.onSpawn?.();
  },
  placed: (net, msg) => {
    setPlaced(msg.list);
    // A building picked up: its box is gone with it.
    for (const box of Object.keys(net.boxes)) if (buildingId(box) >= 0 && !msg.list.some((p) => p.id === buildingId(box))) delete net.boxes[box];
    net.onPlaced?.();
  },
  wires: (net, msg) => {
    setWires(msg.list);
    net.onPlaced?.();
  },
  vehicles: (net, msg) => {
    setVehicles(msg.list);
    net.myVehicles = new Set(msg.mine);
    for (const box of Object.keys(net.boxes)) {
      const id = Math.max(vehicleId(box), cargoId(box));
      if (id >= 0 && !msg.list.some((v) => v.id === id)) delete net.boxes[box];
    }
    net.onVehicles?.();
  },
  garden: (net, msg) => {
    net.garden = new Map(msg.beds.map((b) => [b.id, b]));
    net.onPlaced?.();
  },
  towers: (net, msg) => {
    net.towersAlive = new Set(msg.alive);
    net.onTowers?.();
  },
  power: (net, msg) => {
    net.power = { gen: msg.gen, store: msg.store, lit: msg.lit, wells: msg.wells };
    setWellsOn(msg.wells);
    net.onPower?.();
  },
  storms: (net, msg) => {
    net.storms = msg.storms;
    net.gas = msg.gas ?? [];
    net.vortices = msg.vortices ?? [];
    net.vortexZero = msg.vortexZero ?? NaN;
  },
  jets: (net, msg) => void (net.jets = msg.jets),
  harvesters: (net, msg) => void (net.harvesters = msg.harvesters),
} satisfies Partial<Handlers>;
