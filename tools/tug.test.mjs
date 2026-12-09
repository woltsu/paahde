// The beginning's warehouse tug (shared/levels/beginning.ts TUG, shared/sim.ts PlayerState.tug, server/tutorial.ts): F
// by it gets on (the server's mountTug), it rides the deck with the real step() faster than a sprint and is stopped by
// the fallen gantry, the bike key gets off and it stays parked there; the cleaning cart goes on crossing while you ride;
// nothing but the tug rides a flat level.
import test from 'node:test';
import assert from 'node:assert/strict';
import '../shared/levels.ts'; // (first: it and the beginning import each other)
import { CART, CART_CROSSED, FALLEN, GATE, TUG, beginningLevel, cartTicks } from '../shared/levels/beginning.ts';
import { BIKE, FORWARD, SPRINT_SPEED, bikeCruise, levelSpawn, quantizeYaw, step } from '../shared/sim.ts';
import { TutorialServer } from '../server/tutorial.ts';
import { clientMessage } from '../server/messages.ts';

const L = beginningLevel;
const OUT = GATE.quarters | CART_CROSSED | GATE.lights;

/** On foot beside the tug, out on the deck. */
const byTug = (gates = OUT) => ({ ...levelSpawn(L.id), x: TUG.x - 1.2, y: 0, z: TUG.z, gates });

test('F by the tug gets on it, where it stands, facing its way; not from afar, not twice, not elsewhere', () => {
  const srv = new TutorialServer();
  const on = srv.mountTug(1, byTug());
  assert.ok(on, 'gets on in reach');
  assert.ok(on.riding && on.tug && on.bike === 1 && !on.quad);
  assert.deepEqual([on.x, on.y, on.z, on.heading], [TUG.x, 0, TUG.z, TUG.heading]);
  assert.equal(srv.mountTug(1, { ...byTug(), x: TUG.x - 6 }), null, 'too far');
  assert.equal(srv.mountTug(1, on), null, 'already riding');
  assert.equal(srv.mountTug(1, { ...byTug(), level: 0 }), null, 'only in the beginning');
});

test('the server takes the F at the tug as a message', () => {
  assert.ok(clientMessage({ t: 'tutorial', what: 'tug' }));
  assert.ok(!clientMessage({ t: 'tutorial', what: 'bike' }));
});

test('riding the deck: faster than a sprint, past the cart, and stopped by the fallen gantry', () => {
  const srv = new TutorialServer();
  let s = srv.mountTug(1, byTug());
  const yaw = quantizeYaw(0);
  let t = 0, top = 0;
  for (; t < 120 * 60 && s.z < FALLEN.z0 - 1.5; t++) {
    s = step(s, FORWARD, yaw);
    top = Math.max(top, Math.hypot(s.vx, s.vz));
    assert.ok(s.riding && s.tug, `still on it at ${s.z.toFixed(1)}`);
  }
  const secs = t / 60, run = FALLEN.z0 - 1.5 - TUG.z;
  assert.ok(s.z >= FALLEN.z0 - 1.5, `reached the gantry (at ${s.z.toFixed(1)} after ${secs.toFixed(1)} s)`);
  assert.ok(secs < run / SPRINT_SPEED, `${secs.toFixed(1)} s, a sprint takes ${(run / SPRINT_SPEED).toFixed(1)} s`);
  assert.ok(Math.abs(top - bikeCruise(0, false, true)) < 0.3, `levels off at its cruise (${top.toFixed(2)})`);
  assert.ok(Math.abs(s.x - TUG.x) < 0.05, 'straight down its side of the lane, nothing in the way');
  // On into the gantry: it can't climb it.
  for (let i = 0; i < 4 * 60; i++) s = step(s, FORWARD, yaw);
  assert.ok(s.z < FALLEN.z0 && s.y < 0.01, `held at the gantry (${s.z.toFixed(2)}, y ${s.y.toFixed(2)})`);
});

test('the bike key gets off with its momentum, and the server parks it where you got off', () => {
  const srv = new TutorialServer();
  let s = srv.mountTug(7, byTug());
  const yaw = quantizeYaw(0);
  for (let i = 0; i < 3 * 60; i++) s = step(s, FORWARD, yaw);
  const before = s;
  s = step(s, BIKE, yaw);
  assert.ok(!s.riding && !s.tug && s.bike === 0, 'off');
  assert.ok(Math.hypot(s.vx, s.vz) > 5, 'with the speed it had');
  const park = srv.parkTug(7, s);
  assert.deepEqual(srv.tug(7), park);
  assert.ok(Math.abs(park.z - before.z) < 0.5 && park.heading === s.heading);
  // Back on: where it was left.
  const again = srv.mountTug(7, { ...s, vx: 0, vz: 0, x: park.x + 1, z: park.z });
  assert.ok(again && again.x === park.x && again.z === park.z);
  srv.forget(7);
  assert.deepEqual(srv.tug(7), { x: TUG.x, z: TUG.z, heading: TUG.heading }, 'gone from the level: back at its spot');
});

test('the cleaning cart goes on crossing while you ride', () => {
  const srv = new TutorialServer();
  let s = srv.mountTug(1, byTug(GATE.quarters | GATE.cart));
  assert.equal(cartTicks(s.gates), 0);
  for (let i = 0; i < 60; i++) s = step(s, 0, quantizeYaw(0));
  assert.equal(cartTicks(s.gates), 60);
  for (let i = 0; i < CART.ticks; i++) s = step(s, 0, quantizeYaw(0));
  assert.equal(cartTicks(s.gates), CART.ticks, 'and stops at its end');
});

test('nothing else rides a flat level: a bike there is gone from under you', () => {
  const s = step({ ...byTug(), riding: true, bike: 1 }, FORWARD, quantizeYaw(0));
  assert.ok(!s.riding);
});
