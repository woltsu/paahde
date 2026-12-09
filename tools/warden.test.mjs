// The wardens (shared/warden.ts, server/wardens.ts): curled up at their posts indoors (the datacenter's, the campus's)
// until someone comes near; woken, they unfold, hunt them through the rooms (keeping on the move round them, firing
// with the torso turned on its waist), and once they've lost them walk back and curl up again. Their face shot out
// leaves them headless and firing blind; their back's vents kill them; their plate turns the rifle.
// Run with: node --test tools/warden.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { ORIGIN } from '../shared/origin.ts';
import { heightAt } from '../shared/terrain.ts';
import { BLAST_R, lineOfSight } from '../shared/guardians.ts';
import { GUNS, PIERCER, RIFLE } from '../shared/rifle.ts';
import { LEVELS, STEP_UP } from '../shared/levels.ts';
import { campus, inCampusHall } from '../shared/campus.ts';
import { W_DEAD, W_HOME, W_HUNT, W_SLEEP, W_WAKE, WARDEN_HP, WARDEN_STRIDE, WARDEN_WAKE_MS, WP_BACK, WP_FACE, wardenHeadless } from '../shared/warden.ts';
import { FIRST_SHOT_MS, LOSE_MS, NEAR_R, REFILL_MS, WAKE_R, WardenServer } from '../server/wardens.ts';
import { GuardianServer } from '../server/guardians.ts';
import { worldState } from '../shared/worldState.ts';
import { BOSS_KINDS, bossBit } from '../shared/bosses.ts';

const DC = LEVELS.find((l) => l.key === 'datacenter');
/** The datacenter's far-end post, and a spot 6.5 m from it along the end aisle it can see. */
const POST = DC.wardens()[0];
const NEAR = { x: POST.x + 6.5, z: POST.z - 0.8 };
/** A player in the datacenter's hall (on its floor, at the bottom of the way down: its first post's). */
const inDc = (x, z, id = 1) => ({ id, x, y: POST.y, z, safe: false, level: DC.id });
const onlyPost = () => new WardenServer([{ level: DC.id, x: POST.x, y: POST.y, z: POST.z, yaw: POST.facing }]);

/** Ticks at 10 Hz for `s` seconds (`step(now)` each tick first, stopping when it returns true); returns the shots fired
 *  (each: the warden as it fired, its bolt's start and direction, and where the prey was). */
function run(ws, ps, clock, s, step = () => false) {
  const shots = [];
  for (let i = 0; i < s * 10; i++) {
    clock.now += 100;
    if (step(clock.now)) break;
    for (const p of ps) if (!p.level) p.y = heightAt(p.x, p.z);
    ws.tick(0.1, clock.now, ps, [], (w, x, y, z, dx, dy, dz) => shots.push({ at: clock.now, v: w.v, yaw: w.yaw, ty: w.ty, x, y, z, dx, dy, dz, px: ps[0].x, py: ps[0].y + 1.3, pz: ps[0].z }));
  }
  return shots;
}

/** How far (m) a shot's line passes from where it was aimed at (the prey's chest). */
const missBy = (s) => {
  const ax = s.px - s.x, ay = s.py - s.y, az = s.pz - s.z, t = ax * s.dx + ay * s.dy + az * s.dz;
  return Math.hypot(ax - s.dx * t, ay - s.dy * t, az - s.dz * t);
};

/** Is a body of radius r standing at (x, z) on the level's floor clear of its solids (nothing pushes it)? */
function clearIn(L, x, z, r) {
  const m = { x, z, vx: 0, vz: 0 }, y = L.flat ? L.ground(x, z, Infinity) : heightAt(x, z);
  L.collide(m, y, y, r, 2.2, STEP_UP, x, z);
  return Math.hypot(m.x - x, m.z - z) < 1e-6;
}

test('every level\'s posts lie on the floor, clear of its solids; the campus has its wardens in its halls', () => {
  for (const L of LEVELS) for (const p of L.wardens?.() ?? []) assert.ok(clearIn(L, p.x, p.z, 0.6), `${L.key} post (${p.x.toFixed(1)}, ${p.z.toFixed(1)}) is clear`);
  assert.ok(DC.wardens().length >= 2, 'the datacenter has its wardens');
  if (!campus()) return;
  const posts = LEVELS[0].wardens();
  assert.ok(posts.length >= 4, `the campus has its wardens (${posts.length})`);
  for (const p of posts) assert.ok(inCampusHall(p.x, p.z), 'in its halls');
});

test('curled up at its post, it sleeps on while nobody comes near', () => {
  const ws = onlyPost(), clock = { now: 1000 }, p = inDc(0, -2); // in the vestibule
  run(ws, [p], clock, 20);
  assert.equal(ws.wardens.length, 1, 'its post filled');
  const w = ws.wardens[0];
  assert.equal(w.st, W_SLEEP);
  assert.equal(w.fold, 1, 'curled up');
  assert.ok(Math.hypot(w.x - POST.x, w.z - POST.z) < 1e-6, 'where it lies');
  assert.equal(ws.msg(clock.now, p.id, p.x, p.z, DC.id).length, WARDEN_STRIDE, 'sent to those in its level');
  assert.equal(ws.msg(clock.now, p.id, p.x, p.z, 0).length, 0, 'not to the desert at the same x, z');
});

test('someone coming near wakes it: it unfolds, then hunts them, its first shot a moment later', () => {
  const ws = onlyPost(), clock = { now: 1000 }, p = inDc(0, -2);
  run(ws, [p], clock, 1);
  const w = ws.wardens[0];
  Object.assign(p, NEAR);
  assert.ok(Math.hypot(p.x - w.x, p.z - w.z) < WAKE_R);
  let woke = 0, stood = 0;
  const shots = run(ws, [p], clock, 12, (now) => {
    if (!woke && w.st === W_WAKE) woke = w.stAt;
    if (!stood && w.st === W_HUNT) stood = w.huntAt;
    return false;
  });
  assert.ok(woke && woke - 1000 < 1500, 'woken at once');
  assert.ok(stood - woke >= WARDEN_WAKE_MS, 'it takes its time standing up');
  assert.ok(shots.length >= 2, `it fires (${shots.length})`);
  assert.ok(shots[0].at - stood >= FIRST_SHOT_MS, `not before ${FIRST_SHOT_MS} ms on its feet (${shots[0].at - stood})`);
  assert.ok(shots.every((s) => missBy(s) < 0.5), 'at them');
  assert.ok(w.fold < 0.01, 'stood up');
});

test('it wakes to someone at its side it can\'t see, and to a shot', () => {
  const ws = onlyPost(), clock = { now: 1000 }, p = inDc(0, -2);
  run(ws, [p], clock, 1);
  const w = ws.wardens[0];
  p.x = w.x - NEAR_R + 0.5; // behind it, at its back
  p.z = w.z + 0.5;
  run(ws, [p], clock, 1);
  assert.equal(w.st, W_WAKE, 'heard them');
  // Another, shot curled up: in its face, where it lies folded.
  const ws2 = onlyPost(), c2 = { now: 1000 }, q = inDc(0, -2);
  run(ws2, [q], c2, 1);
  const v = ws2.wardens[0], f = ws2.point(v, WP_FACE, c2.now, { x: 0, y: 0, z: 0 });
  assert.ok(f.y < 1.2, `its face low over its knees (${f.y.toFixed(2)} m)`);
  const r = ws2.shoot(q, f.x, f.y, f.z, v.id, WP_FACE, c2.now, GUNS[RIFLE]);
  assert.ok(r.hit, 'the face as it lies takes the hit');
  assert.equal(v.st, W_WAKE, 'and it wakes');
});

test('one waking wakes the others near it that see it', () => {
  const ws = new WardenServer([{ level: DC.id, x: POST.x, y: POST.y, z: POST.z, yaw: POST.facing }, { level: DC.id, x: POST.x - 4, y: POST.y, z: POST.z + 0.5, yaw: 0 }]);
  const clock = { now: 1000 }, p = inDc(0, -2);
  run(ws, [p], clock, 1);
  Object.assign(p, { x: POST.x + 6.5, z: POST.z - 0.8 });
  run(ws, [p], clock, 3);
  assert.ok(ws.wardens.every((w) => w.st !== W_SLEEP), 'both up');
});

test('hunting through the datacenter it keeps to the floor between the racks, out of its solids', () => {
  const ws = onlyPost(), clock = { now: 1000 }, p = inDc(NEAR.x, NEAR.z);
  run(ws, [p], clock, 1);
  const w = ws.wardens[0];
  let inside = 0, moved = 0, lx = w.x, lz = w.z;
  const shots = run(ws, [p], clock, 60, (now) => {
    // They dodge about the far end of the hall.
    p.x = NEAR.x + Math.sin(now / 3000) * 4;
    if (!clearIn(DC, w.x, w.z, 0.3)) inside++;
    moved += Math.hypot(w.x - lx, w.z - lz);
    (lx = w.x), (lz = w.z);
    return false;
  });
  assert.equal(w.st, W_HUNT, `still hunting (${w.st})`);
  assert.equal(inside, 0, 'never in a rack, a wall or a pillar');
  assert.ok(moved > 15, `on the move (${moved.toFixed(0)} m)`);
  assert.ok(shots.length >= 10, `firing (${shots.length})`);
  const b = DC.bounds;
  assert.ok(w.x > b[0] && w.x < b[1] && w.z > b[4] && w.z < b[5], 'in the level');
});

test('lost, it walks back to its post and curls up again', () => {
  const ws = onlyPost(), clock = { now: 1000 }, p = inDc(NEAR.x, NEAR.z);
  run(ws, [p], clock, 8);
  const w = ws.wardens[0];
  assert.equal(w.st, W_HUNT);
  // Gone out of the level.
  p.level = 0;
  p.x = ORIGIN.x;
  p.z = ORIGIN.z;
  let home = false;
  run(ws, [p], clock, LOSE_MS / 1000 + 40, () => {
    if (w.st === W_HOME) home = true;
    return w.st === W_SLEEP && w.fold === 1;
  });
  assert.ok(home, 'it walked home');
  assert.equal(w.st, W_SLEEP, 'asleep again');
  assert.ok(Math.hypot(w.x - POST.x, w.z - POST.z) < 1, `at its post (${Math.hypot(w.x - POST.x, w.z - POST.z).toFixed(2)} m off)`);
});

test('its face shot out, it goes on headless, hunting and firing blind; its back kills it', () => {
  const ws = onlyPost(), clock = { now: 1000 }, p = inDc(NEAR.x, NEAR.z), rifle = GUNS[RIFLE];
  run(ws, [p], clock, 8);
  const w = ws.wardens[0];
  const at = (i) => ws.point(w, i, clock.now, { x: 0, y: 0, z: 0 });
  const off = at(WP_FACE);
  assert.equal(ws.shoot(p, off.x, off.y + 2, off.z, w.id, WP_FACE, clock.now, rifle).hit, false, 'a miss is a miss');
  for (let k = 0; k < WARDEN_HP[WP_FACE]; k++) {
    const f = at(WP_FACE);
    const r = ws.shoot(p, f.x, f.y, f.z, w.id, WP_FACE, clock.now, rifle);
    assert.ok(r.hit && !r.kill, 'the face takes the hit, not dead');
  }
  assert.ok(wardenHeadless(w.broken), 'headless');
  const shots = run(ws, [p], clock, 30);
  assert.equal(w.st, W_HUNT, 'it hunts on, headless');
  assert.ok(shots.length >= 5, `and fires on (${shots.length} shots)`);
  const closest = Math.min(...shots.map(missBy));
  assert.ok(closest > BLAST_R, `blind: every shot goes wide (closest ${closest.toFixed(1)} m)`);
  let kill = null;
  for (let k = 0; k < WARDEN_HP[WP_BACK]; k++) {
    const b = at(WP_BACK);
    kill = ws.shoot(p, b.x, b.y, b.z, w.id, WP_BACK, clock.now, rifle).kill;
  }
  assert.ok(kill, 'its back broken, it dies');
  assert.equal(kill.level, DC.id, 'in its level');
  assert.equal(w.st, W_DEAD);
});

test('its plate turns the rifle but not the piercer; a shot from another level misses', () => {
  const ws = onlyPost(), clock = { now: 1000 }, p = inDc(NEAR.x, NEAR.z);
  run(ws, [p], clock, 5);
  const w = ws.wardens[0];
  assert.equal(ws.shoot({ ...p, level: 0 }, w.x, w.y + 1.4, w.z, w.id, -1, clock.now, GUNS[PIERCER]).hit, false, 'not from the desert');
  const r = ws.shoot(p, w.x, w.y + 1.4, w.z, w.id, -1, clock.now, GUNS[RIFLE]);
  assert.ok(!r.hit && r.seen, 'the rifle rings off it');
  let kill = null;
  for (let k = 0; k < 10 && !kill; k++) kill = ws.shoot(p, w.x, w.y + 1.4, w.z, w.id, -1, clock.now, GUNS[PIERCER]).kill;
  assert.ok(kill, 'the piercer goes through, in the end');
  assert.ok(w.broken & (1 << WP_BACK), 'dead, its battery gone (clients blow its back)');
});

test('posts fill only once the world lets them out, and again a while after one dies, with nobody near', () => {
  const ws = onlyPost(), clock = { now: 1000 }, p = inDc(0, -2);
  ws.out = false;
  run(ws, [p], clock, 5);
  assert.equal(ws.wardens.length, 0, 'none before');
  ws.out = true;
  run(ws, [p], clock, 1);
  assert.equal(ws.wardens.length, 1, 'filled once let out');
  const w = ws.wardens[0];
  w.hull = 99;
  ws.shoot(p, w.x, w.y + 1, w.z, w.id, -1, clock.now, GUNS[PIERCER]);
  assert.equal(w.st, W_DEAD);
  run(ws, [p], clock, 120);
  assert.equal(ws.wardens.length, 0, 'its wreck gone');
  Object.assign(p, NEAR);
  clock.now += REFILL_MS;
  run(ws, [p], clock, 1);
  assert.equal(ws.wardens.length, 0, 'not refilled with someone in there');
  p.level = 0; // gone out
  run(ws, [p], clock, 1);
  assert.equal(ws.wardens.length, 1, 'refilled');
  assert.equal(worldState(0).wardens, false);
  assert.equal(worldState(bossBit(BOSS_KINDS[0])).wardens, false, 'not after one boss');
  assert.equal(worldState(bossBit(BOSS_KINDS[0]) | bossBit(BOSS_KINDS[1])).wardens, true, 'after two');
});

test('its bolts fly in its level: they kill who is in there, and their bursts are sent there', () => {
  const s = new GuardianServer();
  s.wardens.out = false;
  const clock = { now: 1000 }, p = inDc(NEAR.x, NEAR.z);
  s.wardens.spawn(DC.id, POST.x, POST.z, POST.facing, clock.now, null, POST.y);
  let r = null, shotAt = 0;
  for (let i = 0; i < 300 && !shotAt; i++) {
    clock.now += 100;
    r = s.tick(0.1, clock.now, 0.5, [], [p]);
    if (r.shot.includes(p.id)) shotAt = clock.now;
  }
  assert.ok(shotAt, 'shot dead in the datacenter');
  const boom = r.events.find((e) => e.msg.t === 'boom');
  assert.equal(boom.level, DC.id, 'its burst is the datacenter\'s');
  assert.equal(boom.msg.ground, false, 'no crater in the desert');
});

// (The open desert has none: lineOfSight and heightAt kept for the campus's halls, which are the desert's.)
void lineOfSight;
