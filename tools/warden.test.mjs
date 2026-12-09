// The wardens (shared/warden.ts, server/wardens.ts): one comes for someone out in the open and hunts them, keeping on
// the move round them and firing as it goes, its torso turned on its waist to them whichever way its legs go; its
// face shot out leaves it headless and firing blind; its back's vents kill it; its plate turns the rifle.
// Run with: node --test tools/warden.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { ORIGIN } from '../shared/origin.ts';
import { heightAt } from '../shared/terrain.ts';
import { BLAST_R, lineOfSight } from '../shared/guardians.ts';
import { GUNS, PIERCER, RIFLE } from '../shared/rifle.ts';
import { W_DEAD, W_HUNT, W_LEAVE, WARDEN_HP, WARDEN_STRIDE, WP_BACK, WP_FACE, wardenHeadless } from '../shared/warden.ts';
import { CLOSE_R, FIRST_SHOT_MS, KEEP_OUT, RING, WardenServer } from '../server/wardens.ts';
import { worldState } from '../shared/worldState.ts';
import { BOSS_KINDS, bossBit } from '../shared/bosses.ts';

/** A flat open spot out in the desert, with a clear view 60 m round it. */
function flatSpot() {
  for (let i = 0; i < 400; i++) {
    const a = i * 2.39996, d = 600 + i * 7;
    const x = ORIGIN.x + Math.sin(a) * d, z = ORIGIN.z + Math.cos(a) * d, y = heightAt(x, z);
    let ok = true;
    for (let k = 0; k < 16 && ok; k++) {
      const b = (k / 16) * Math.PI * 2;
      for (const r of [20, 40, 60]) {
        const px = x + Math.sin(b) * r, pz = z + Math.cos(b) * r;
        if (Math.abs(heightAt(px, pz) - y) > 2 || !lineOfSight(px, heightAt(px, pz) + 2.2, pz, x, y + 1.1, z)) ok = false;
      }
    }
    if (ok) return { x, y, z };
  }
  throw new Error('no flat spot');
}
const spot = flatSpot();
const player = () => ({ id: 1, x: spot.x, y: spot.y, z: spot.z, safe: false });
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** Ticks at 10 Hz for `s` seconds (`step(now)` each tick first, stopping when it returns true); returns the shots fired
 *  (each: the warden as it fired, its bolt's start and direction, and where the prey was). */
function run(ws, ps, clock, s, step = () => false) {
  const shots = [];
  for (let i = 0; i < s * 10; i++) {
    clock.now += 100;
    if (step(clock.now)) break;
    for (const p of ps) p.y = heightAt(p.x, p.z);
    ws.tick(0.1, clock.now, ps, [], (w, x, y, z, dx, dy, dz) => shots.push({ v: w.v, yaw: w.yaw, ty: w.ty, x, y, z, dx, dy, dz, px: ps[0].x, py: ps[0].y + 1.3, pz: ps[0].z }));
  }
  return shots;
}

/** How far (m) a shot's line passes from where it was aimed at (the prey's chest). */
const missBy = (s) => {
  const ax = s.px - s.x, ay = s.py - s.y, az = s.pz - s.z, t = ax * s.dx + ay * s.dy + az * s.dz;
  return Math.hypot(ax - s.dx * t, ay - s.dy * t, az - s.dz * t);
};

test('it hunts someone in the open from a ring round them, firing on the move with its torso turned to them', () => {
  const ws = new WardenServer(1e12), clock = { now: 1000 }, p = player();
  ws.summon(p, clock.now);
  const w = ws.wardens[0];
  const ds = [];
  const shots = run(ws, [p], clock, 90, (now) => {
    if (now > 20_000) ds.push(Math.hypot(w.x - p.x, w.z - p.z));
    return false;
  });
  assert.equal(w.st, W_HUNT, 'still hunting');
  assert.ok(shots.length >= 15, `it fired (${shots.length} shots in 90 s)`);
  assert.ok(shots.filter((s) => s.v > 1).length >= shots.length / 3, 'many of them on the move');
  assert.ok(shots.some((s) => Math.abs(wrap(s.yaw - s.ty)) > 1.2), 'some with its legs going well off where it shoots');
  assert.ok(shots.every((s) => missBy(s) < 0.5), 'all of them at them');
  const mean = ds.reduce((a, b) => a + b, 0) / ds.length;
  assert.ok(mean > RING[0] - 4 && mean < RING[1] + 8, `it keeps off on its ring (mean ${mean.toFixed(1)} m)`);
});

test('its first shot gives you a moment to see it', () => {
  const ws = new WardenServer(1e12), clock = { now: 1000 }, p = player();
  ws.summon(p, clock.now);
  let first = 0;
  const t0 = clock.now;
  run(ws, [p], clock, 10, (now) => {
    if (!first && ws.wardens[0].firedAt) first = now;
    return false;
  });
  assert.ok(first - t0 >= FIRST_SHOT_MS, `not before ${FIRST_SHOT_MS} ms (${first - t0})`);
});

test('it backs off from someone who comes close', () => {
  const ws = new WardenServer(1e12), clock = { now: 1000 }, p = player();
  ws.summon(p, clock.now);
  const w = ws.wardens[0];
  run(ws, [p], clock, 10);
  // They run up to it.
  p.x = w.x + 4;
  p.z = w.z;
  run(ws, [p], clock, 5);
  assert.ok(Math.hypot(w.x - p.x, w.z - p.z) > CLOSE_R, 'it got clear of them');
});

test('its face shot out, it goes on headless, hunting and firing blind; its back kills it', () => {
  const ws = new WardenServer(1e12), clock = { now: 1000 }, p = player(), rifle = GUNS[RIFLE];
  ws.summon(p, clock.now);
  const w = ws.wardens[0];
  run(ws, [p], clock, 12);
  const at = (i) => ws.point(w, i, clock.now, { x: 0, y: 0, z: 0 });
  // A shot well over its head doesn't count (its face as drawn any time in the last second does: a sidestep it made
  // might still be on screen).
  const off = at(WP_FACE);
  assert.equal(ws.shoot(p, off.x, off.y + 2, off.z, w.id, WP_FACE, clock.now, rifle).hit, false, 'a miss is a miss');
  for (let k = 0; k < WARDEN_HP[WP_FACE]; k++) {
    const f = at(WP_FACE);
    const r = ws.shoot(p, f.x, f.y, f.z, w.id, WP_FACE, clock.now, rifle);
    assert.ok(r.hit && !r.kill, 'the face takes the hit, not dead');
  }
  assert.ok(wardenHeadless(w.broken), 'headless');
  const f = at(WP_FACE);
  assert.equal(ws.shoot(p, f.x, f.y, f.z, w.id, WP_FACE, clock.now, rifle).hit, false, 'no face to shoot any more');
  const shots = run(ws, [p], clock, 40);
  assert.equal(w.st, W_HUNT, 'it hunts on, headless');
  assert.ok(shots.length >= 8, `and fires on (${shots.length} shots)`);
  const closest = Math.min(...shots.map(missBy));
  assert.ok(closest > BLAST_R, `blind: every shot goes wide, further than a burst reaches (closest ${closest.toFixed(1)} m)`);
  let kill = null;
  for (let k = 0; k < WARDEN_HP[WP_BACK]; k++) {
    const b = at(WP_BACK);
    kill = ws.shoot(p, b.x, b.y, b.z, w.id, WP_BACK, clock.now, rifle).kill;
  }
  assert.ok(kill, 'its back broken, it dies');
  assert.equal(w.st, W_DEAD);
});

test('its plate turns the rifle but not the piercer', () => {
  const ws = new WardenServer(1e12), clock = { now: 1000 }, p = player();
  ws.summon(p, clock.now);
  const w = ws.wardens[0];
  run(ws, [p], clock, 5);
  const y = heightAt(w.x, w.z) + 1.4;
  const r = ws.shoot(p, w.x, y, w.z, w.id, -1, clock.now, GUNS[RIFLE]);
  assert.ok(!r.hit && r.seen, 'the rifle rings off it');
  let kill = null;
  for (let k = 0; k < 10 && !kill; k++) kill = ws.shoot(p, w.x, y, w.z, w.id, -1, clock.now, GUNS[PIERCER]).kill;
  assert.ok(kill, 'the piercer goes through, in the end');
  assert.ok(w.broken & (1 << WP_BACK), 'dead, its battery gone (clients blow its back)');
});

test('it gives up on someone gone indoors', () => {
  const ws = new WardenServer(1e12), clock = { now: 1000 }, p = player();
  ws.summon(p, clock.now);
  const w = ws.wardens[0];
  run(ws, [p], clock, 5);
  p.safe = true; // not out in the open (as indoors)
  run(ws, [p], clock, 2);
  assert.equal(w.st, W_LEAVE, 'it leaves');
});

test('none come until the world lets them out (two bosses beaten), then they do', () => {
  const ws = new WardenServer(0), clock = { now: 1000 }, out = player();
  ws.out = false;
  run(ws, [out], clock, 60 * 15);
  assert.equal(ws.wardens.length, 0, 'none before');
  ws.out = true;
  run(ws, [out], clock, 60 * 14, () => ws.wardens.length > 0);
  assert.equal(ws.wardens.length, 1, 'one came once let out');
  assert.equal(worldState(0).wardens, false);
  assert.equal(worldState(bossBit(BOSS_KINDS[0])).wardens, false, 'not after one boss');
  assert.equal(worldState(bossBit(BOSS_KINDS[0]) | bossBit(BOSS_KINDS[1])).wardens, true, 'after two');
});

test('they come for someone out in the open, never at the start, and go when nobody is about', () => {
  const ws = new WardenServer(0), clock = { now: 1000 };
  const home = { id: 2, x: ORIGIN.x, y: heightAt(ORIGIN.x, ORIGIN.z), z: ORIGIN.z, safe: false };
  run(ws, [home], clock, 60 * 15);
  assert.equal(ws.wardens.length, 0, 'none for someone by the start');
  const out = player();
  assert.ok(Math.hypot(out.x - ORIGIN.x, out.z - ORIGIN.z) > KEEP_OUT);
  run(ws, [out], clock, 60 * 14, () => ws.wardens.length > 0);
  assert.equal(ws.wardens.length, 1, 'one came for someone out in the open');
  const w = ws.wardens[0], d = Math.hypot(w.x - out.x, w.z - out.z);
  assert.ok(d > 150 && d < 280, `from some way off (${d.toFixed(0)} m)`);
  assert.equal(ws.msg(clock.now, out.id, out.x, out.z).length, WARDEN_STRIDE, 'sent to them');
  run(ws, [home], clock, 1);
  assert.equal(ws.wardens.length, 0, 'gone with nobody near');
});
