// Owned vehicles (docs/cart.md "Spawn", server/vehicles.ts drivers/towedBy/rescue, server/world.ts homeOf): each player
// owns the bike or quad they drove last (many may own the same one) and the cart last linked to it. After dying they
// wake beside it, brought with its cart, packed and linked behind it, to the safe area round the spawn
// (shared/safeAreas.ts, shared/lootRoll.ts safeParking). Ridden by someone else, it stays put and they wake as before.
// In a real lab world.
// Run with: node --test tools/vehicle-owners.test.mjs
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import WebSocket from 'ws';
import { couplerOf, HITCH_BACK, towedPose } from '../shared/cart.ts';
import { LAB_SPAWN } from '../shared/lab.ts';
import { safeParking } from '../shared/lootRoll.ts';
import { PROTOCOL_VERSION } from '../shared/protocol.ts';
import { inSafeArea, SAFE_R, safeAreas, vehicleWakeSpot } from '../shared/safeAreas.ts';
import { BACK, BIKE, CROUCH, FORWARD, LEFT, quantizeYaw, RIGHT } from '../shared/sim.ts';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(condition, ms = 6000, what = 'condition') {
  const end = performance.now() + ms;
  while (!condition()) { if (performance.now() > end) throw new Error(`${what} timed out`); await sleep(10); }
}
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
/** In the lab's safe area (the world's, round where you start; this process sees the desert's pods: shared/safeAreas.ts). */
const labSafe = (v) => Math.hypot(v.x - LAB_SPAWN.x, v.z - LAB_SPAWN.z) < SAFE_R;

class Client {
  constructor(port, name) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    this.name = name;
    this.browserId = randomUUID();
    this.messages = [];
    this.seq = 1;
    this.ws.on('message', (raw) => this.messages.push(JSON.parse(String(raw))));
  }
  async join() {
    await new Promise((r) => this.ws.once('open', r));
    this.ws.send(JSON.stringify({ t: 'hello', protocol: PROTOCOL_VERSION, browserId: this.browserId, name: this.name }));
    await until(() => this.messages.some((m) => m.t === 'welcome'), 6000, 'welcome');
    this.id = this.messages.find((m) => m.t === 'welcome').id;
    this.send({ t: 'ready' });
    await until(() => this.snap()?.players.some((p) => p[0] === this.id), 6000, 'ready');
  }
  send(m) { this.ws.send(JSON.stringify(m)); }
  snap() { return this.messages.findLast((m) => m.t === 'snap'); }
  get state() { return this.snap().state; }
  get vehicles() { return this.messages.findLast((m) => m.t === 'vehicles'); }
  vehicle(id) { return this.vehicles.list.find((v) => v.id === id); }
  async input(bits, yaw) {
    this.send({ t: 'input', seq: this.seq++, input: bits, yaw: quantizeYaw(yaw), pitch: 32768 });
    await sleep(1000 / 60);
  }
  async walkTo(x, z, near = 0.3) {
    for (let i = 0; i < 1500 && Math.hypot(x - this.state.x, z - this.state.z) > near; i++) {
      const d = Math.hypot(x - this.state.x, z - this.state.z);
      await this.input(FORWARD | (d < 2.5 ? CROUCH : 0), Math.atan2(-(x - this.state.x), -(z - this.state.z)));
    }
    for (let i = 0; i < 20; i++) await this.input(0, this.state.facing);
    assert.ok(Math.hypot(x - this.state.x, z - this.state.z) < near + 0.6, `${this.name} walked to ${x}, ${z}`);
  }
  /** Ride towards (x, z) until within `near`, then brake to a stop. */
  async rideTo(x, z, near) {
    for (let i = 0; i < 2000 && Math.hypot(x - this.state.x, z - this.state.z) > near; i++) {
      const s = this.state, want = Math.atan2(-(x - s.x), -(z - s.z)), turn = wrap(want - s.heading);
      await this.input(FORWARD | (turn > 0.08 ? LEFT : turn < -0.08 ? RIGHT : 0), s.facing);
    }
    for (let i = 0; i < 400 && Math.hypot(this.state.vx, this.state.vz) > 0.3; i++) await this.input(BACK, this.state.facing);
    for (let i = 0; i < 10; i++) await this.input(0, this.state.facing);
  }
  async getOff() {
    await this.input(0, this.state.heading);
    await this.input(BIKE, this.state.heading);
    await this.input(0, this.state.heading);
    await until(() => !this.state.riding, 3000, `${this.name} off`);
  }
  /** Killed (the debug menu's hit, the lab's armour broken first), then back on our feet: where the first snapshot after the respawn has us. */
  async dieAndWake() {
    const n = this.messages.length;
    const died = () => this.messages.slice(n).some((m) => m.t === 'died');
    for (let i = 0; i < 120 && !died(); i++) {
      this.send({ t: 'debugHit' });
      await sleep(250);
    }
    assert.ok(died(), `${this.name} died`);
    await until(() => this.messages.slice(n).some((m) => m.t === 'respawn'), 15000, `${this.name} respawned`);
    this.woke = this.messages.slice(n).find((m) => m.t === 'respawn');
    const at = this.messages.length;
    await until(() => this.messages.slice(at).some((m) => m.t === 'snap'), 3000, 'a snapshot after');
    return this.messages.slice(at).find((m) => m.t === 'snap').state;
  }
}

async function lab(t) {
  const dir = await mkdtemp(join(tmpdir(), 'paahde-owners-'));
  const child = fork(new URL('../server/world.ts', import.meta.url), {
    env: { ...process.env, WORLD_ID: 'lab', DADAJAM_LAB: '1', DB_PATH: join(dir, 'world.db'), TELEMETRY_PATH: join(dir, 'trace.jsonl') },
    execArgv: [], stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  let output = '';
  child.stdout.on('data', (s) => { output += s; }); child.stderr.on('data', (s) => { output += s; });
  const peers = [];
  t.after(async () => {
    peers.forEach((c) => c.ws.terminate());
    if (child.exitCode === null && child.signalCode === null) await new Promise((r) => { child.once('exit', r); child.kill('SIGTERM'); });
    await rm(dir, { recursive: true, force: true });
  });
  const port = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`startup timeout: ${output}`)), 8000);
    child.on('message', (m) => { if (m.t === 'port') { clearTimeout(timer); resolve(m.port); } });
    child.once('exit', (code) => { clearTimeout(timer); reject(new Error(`world exited ${code}: ${output}`)); });
  });
  return { port, peers, output: () => output };
}

test('safeParking: round the pod, clear of what\'s there, room behind for a cart; vehicleWakeSpot faces it', () => {
  const pod = safeAreas()[0];
  const free = safeParking(0, [], 0), towing = safeParking(0, [], 3.55);
  for (const at of [free, towing]) assert.ok(at && inSafeArea(at.x, at.z) && Math.hypot(at.x - pod.x, at.z - pod.z) < SAFE_R, 'in the safe area');
  const blocked = safeParking(0, [free], 0);
  assert.ok(Math.hypot(blocked.x - free.x, blocked.z - free.z) >= 3.5, 'clear of what stands there');
  const behind = { x: towing.x + Math.sin(towing.heading) * 3.55, z: towing.z + Math.cos(towing.heading) * 3.55 };
  assert.ok(inSafeArea(behind.x, behind.z), 'its cart too');
  assert.ok(!inSafeArea(pod.x + SAFE_R + 1, pod.z));
  const v = { x: 3, z: -2, heading: 1.1 };
  const w = vehicleWakeSpot(v, () => true);
  assert.ok(Math.abs(Math.hypot(w.x - v.x, w.z - v.z) - 1.6) < 1e-9);
  assert.ok(Math.abs(wrap(w.facing - Math.atan2(w.x - v.x, w.z - v.z))) < 1e-9, 'facing it');
  assert.equal(vehicleWakeSpot(v, () => false), null);
});

test('you own the bike you drove last and its cart; dying, you wake beside them at the spawn; ridden by someone else they stay', { timeout: 240_000 }, async (t) => {
  const { port, peers, output } = await lab(t);
  const me = new Client(port, 'Driver'); peers.push(me);
  await me.join();
  const cartId = me.vehicles.list.find((v) => v.kind === 'cart').id;
  const cart0 = me.vehicle(cartId);
  assert.deepEqual(me.vehicles.mine, [], 'nothing of ours yet');

  // A bike 3 m ahead of a spot 1 m ahead of the cart's coupler; get on (ours now), back up to the cart (its too).
  const c = cart0.heading, fx = -Math.sin(c), fz = -Math.cos(c), cp = couplerOf(cart0);
  await me.walkTo(cp.x + fx * (HITCH_BACK + 1 - 3), cp.z + fz * (HITCH_BACK + 1 - 3), 0.15);
  for (let i = 0; i < 10; i++) await me.input(0, c);
  const n0 = me.vehicles.list.length;
  me.send({ t: 'debugBike', working: true });
  await until(() => me.vehicles.list.length === n0 + 1, 3000, 'a bike');
  const bikeId = me.vehicles.list.at(-1).id;
  me.send({ t: 'mount', id: bikeId });
  await until(() => me.state.riding, 3000, 'on the bike');
  await until(() => me.vehicles.mine.includes(bikeId), 3000, 'the bike is ours');
  for (let i = 0; i < 400 && me.state.tow !== cartId; i++) {
    const s = me.state, vf = -s.vx * Math.sin(s.heading) - s.vz * Math.cos(s.heading);
    await me.input(vf > -1.2 ? BACK : 0, s.heading);
  }
  assert.equal(me.state.tow, cartId, 'hitched');
  await until(() => me.vehicles.mine.includes(cartId), 3000, 'the cart is ours too');

  // Out of the safe area, off the bike, the cart still linked.
  const far = { x: LAB_SPAWN.x, z: LAB_SPAWN.z - SAFE_R - 15 };
  await me.rideTo(far.x, far.z, 4);
  await me.getOff();
  await until(() => me.vehicle(bikeId).rider === undefined && me.vehicle(cartId).rider === undefined, 3000, 'parked');
  const left = me.vehicle(bikeId);
  assert.ok(!labSafe(left), `rode out of the safe area (${left.x.toFixed(1)}, ${left.z.toFixed(1)})`);

  // Dead: both brought back to the spawn, the cart linked behind the bike; we wake beside the bike, facing it.
  const s = await me.dieAndWake();
  await until(() => labSafe(me.vehicle(bikeId)), 3000, 'the bike at the spawn');
  const bike = me.vehicle(bikeId), cart = me.vehicle(cartId);
  assert.equal(cart.hitched, bikeId, 'still linked');
  assert.equal(cart.open, false, 'packed');
  const pose = towedPose({ ...bike, hitch: bike.heading });
  assert.ok(Math.hypot(cart.x - pose.x, cart.z - pose.z) < 0.01, 'the cart behind the bike');
  assert.ok(labSafe(cart));
  const d = Math.hypot(s.x - bike.x, s.z - bike.z);
  assert.ok(d > 1 && d < 3, `woke ${d.toFixed(2)} m from the bike`);
  assert.ok(Math.abs(wrap(s.facing - Math.atan2(s.x - bike.x, s.z - bike.z))) < 0.05, 'facing it');
  assert.ok(me.woke.facing !== undefined, 'the camera told to face it');

  // Dead again in the safe area: nothing moves.
  await me.dieAndWake();
  assert.deepEqual([me.vehicle(bikeId).x, me.vehicle(bikeId).z], [bike.x, bike.z], 'left where it stood');

  // Someone else drives it: it's theirs too (and the cart). While they're on it, ours stays put when we die and we
  // wake as before (no vehicle to wake by).
  const other = new Client(port, 'Borrower'); peers.push(other);
  await other.join();
  await other.walkTo(bike.x + 1.2 * Math.cos(bike.heading), bike.z - 1.2 * Math.sin(bike.heading), 0.4);
  other.send({ t: 'mount', id: bikeId });
  await until(() => other.state.riding, 3000, 'they got on');
  await until(() => other.vehicles.mine.includes(bikeId) && other.vehicles.mine.includes(cartId), 3000, 'theirs too');
  assert.deepEqual(me.vehicles.mine.sort(), [bikeId, cartId].sort(), 'still ours');
  await me.dieAndWake();
  assert.equal(me.woke.facing, undefined, 'not woken by the bike');
  assert.equal(me.ws.readyState, WebSocket.OPEN, output());
});

test('co-op: with another owner alive the bike stays out where it is and the dead wake by it; with every owner dead it goes to the spawn', { timeout: 240_000 }, async (t) => {
  const { port, peers, output } = await lab(t);
  const a = new Client(port, 'First'); peers.push(a);
  await a.join();
  const b = new Client(port, 'Second'); peers.push(b);
  await b.join();
  // A bike in front of b; b gets on and off (theirs), then a gets on (theirs too) and rides it out of the safe area.
  for (let i = 0; i < 10; i++) await b.input(0, Math.PI);
  const n0 = b.vehicles.list.length;
  b.send({ t: 'debugBike', working: true });
  await until(() => b.vehicles.list.length === n0 + 1, 3000, 'a bike');
  const bikeId = b.vehicles.list.at(-1).id;
  b.send({ t: 'mount', id: bikeId });
  await until(() => b.state.riding, 3000, 'b on the bike');
  await b.getOff();
  await until(() => a.vehicle(bikeId).rider === undefined, 3000, 'parked');
  const v0 = a.vehicle(bikeId);
  await a.walkTo(v0.x + 1.2 * Math.cos(v0.heading), v0.z - 1.2 * Math.sin(v0.heading), 0.4);
  a.send({ t: 'mount', id: bikeId });
  await until(() => a.state.riding, 3000, 'a on the bike');
  await a.rideTo(LAB_SPAWN.x, LAB_SPAWN.z - SAFE_R - 15, 4);
  await a.getOff();
  await until(() => a.vehicle(bikeId).rider === undefined, 3000, 'parked out there');
  const out = a.vehicle(bikeId);
  assert.ok(!labSafe(out), 'out of the safe area');
  assert.ok(a.vehicles.mine.includes(bikeId) && b.vehicles.mine.includes(bikeId), 'both own it');
  const by = (s, v) => Math.hypot(s.x - v.x, s.z - v.z) < 3;

  // a dies, b alive: it stays; a wakes beside it out there.
  let s = await a.dieAndWake();
  assert.deepEqual([a.vehicle(bikeId).x, a.vehicle(bikeId).z], [out.x, out.z], 'left with the living');
  assert.ok(by(s, out), 'a woke by it');
  // b dies, a alive: the same.
  s = await b.dieAndWake();
  assert.deepEqual([b.vehicle(bikeId).x, b.vehicle(bikeId).z], [out.x, out.z], 'left with the living');
  assert.ok(by(s, out), 'b woke by it');

  // Both dead at once: whoever wakes first finds no owner alive, so it goes to the spawn, and both wake by it there.
  const [sa, sb] = await Promise.all([a.dieAndWake(), b.dieAndWake()]);
  await until(() => labSafe(a.vehicle(bikeId)), 3000, 'the bike at the spawn');
  const home = a.vehicle(bikeId);
  assert.ok(by(sa, home) && by(sb, home), 'both woke by it at the spawn');
  assert.equal(a.ws.readyState, WebSocket.OPEN, output());
});
