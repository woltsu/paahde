import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ATRIUM, CAMPUS_MAX_R, CAMPUS_MIN_R, CAMPUS_REACH, campus, campusBlocked, campusGround, campusShades, campusSolid, campusToWorld,
  DOORWAY, PAD, RAMP, WING,
} from '../shared/campus.ts';
import { ORIGIN } from '../shared/origin.ts';
import { heightAt, rockTop, shotGround } from '../shared/terrain.ts';
import { crashSitesNear } from '../shared/crashsites.ts';
import { sheltersNear } from '../shared/shelters.ts';
import { SOLAR_REACH, solarFarmsNear } from '../shared/solarfarms.ts';
import { towersNear } from '../shared/towers.ts';
import { FORWARD, quantizeYaw, spawnState, step } from '../shared/sim.ts';

const c = campus();

/** World (x, z) of campus-frame (a, b). */
const at = (a, b) => {
  const [ox, oz] = campusToWorld(c, a, b);
  return { x: c.x + ox, z: c.z + oz };
};
/** Campus-frame (a, b) of a player's state. */
const local = (s) => {
  const dx = s.x - c.x, dz = s.z - c.z;
  return { a: dx * c.ux + dz * c.uz, b: dz * c.ux - dx * c.uz };
};
/** The yaw that walks along campus-frame (da, db) (the sim's forward is (-sin, -cos)). */
const yawAlong = (da, db) => {
  const [dx, dz] = campusToWorld(c, da, db);
  return Math.atan2(-dx, -dz);
};
function run(s, input, yaw, ticks) {
  for (let i = 0; i < ticks; i++) s = step(s, input, quantizeYaw(yaw));
  return s;
}

test('one campus, far out, on graded ground clear of everything else', () => {
  assert.ok(c, 'the world has a campus');
  const d = Math.hypot(c.x - ORIGIN.x, c.z - ORIGIN.z);
  assert.ok(d >= CAMPUS_MIN_R - 1 && d <= CAMPUS_MAX_R + 1, `9-12 km out (${d.toFixed(0)} m)`);
  assert.equal(crashSitesNear(c.x, c.z, CAMPUS_REACH).length, 0, 'no crash site on it');
  assert.ok(sheltersNear(c.x, c.z, CAMPUS_REACH + 40).every((s) => Math.hypot(s.x - c.x, s.z - c.z) > CAMPUS_REACH), 'no shelter on it');
  assert.equal(solarFarmsNear(c.x, c.z, CAMPUS_REACH + SOLAR_REACH).length, 0, 'not on a solar farm');
  assert.ok(towersNear(c.x, c.z, CAMPUS_REACH + 30).length === 0, 'no radio tower on it');
  // The atrium's floor is the pad, flat, no rock.
  for (let i = 0; i < 40; i++) {
    const t = i * 2.39996, r = (ATRIUM.half - 1) * Math.sqrt((i + 0.5) / 40);
    const p = at(Math.sin(t) * r, Math.cos(t) * r);
    assert.equal(heightAt(p.x, p.z), c.y, 'the atrium floor is flat');
    assert.equal(rockTop(p.x, p.z), -Infinity, 'no rock in it');
  }
  // Outside the doorway (lee side) the pad is flat too: no drift in the way.
  const door = at(ATRIUM.half + PAD / 2, -WING.depth / 2);
  assert.equal(heightAt(door.x, door.z), c.y, 'the doorway opens onto the pad');
});

test('sand drifts against the windward walls; the dune runs up to the ramp wing\'s roof', () => {
  const k = c.blocks[c.ramp];
  const mid = (k.b0 + k.b1) / 2;
  // At the ramp wing's far end the sand stands at its roof; half way out, about half as high.
  const top = at(k.a0 - 0.05, mid), half = at(k.a0 - RAMP.r / 2, mid);
  assert.ok(Math.abs(heightAt(top.x, top.z) - (c.y + k.top)) < 0.2, `the dune meets the roof (${(heightAt(top.x, top.z) - c.y).toFixed(2)} of ${k.top})`);
  const hh = heightAt(half.x, half.z) - c.y;
  assert.ok(hh > k.top * 0.3 && hh < k.top * 0.7, `half way up (${hh.toFixed(2)})`);
  // The windward side (-a) of the atrium's wing 3 (it reaches -b) is drifted; its lee side (+a) isn't.
  const w3 = c.blocks.find((b) => b.wing === 3);
  const wind = at(w3.a0 - 1, (w3.b0 + w3.b1) / 2), lee = at(w3.a1 + 1, (w3.b0 + w3.b1) / 2);
  assert.ok(heightAt(wind.x, wind.z) > c.y + 0.5, 'drifted on the windward side');
  assert.equal(heightAt(lee.x, lee.z), c.y, 'bare on the lee side');
});

test('walk in through the doorway; the wings and the atrium walls hold', () => {
  const H = ATRIUM.half, db = (-H + H - WING.depth) / 2;
  // From the pad outside, straight in at the doorway: into the atrium.
  let p = at(H + 10, db);
  let s = spawnState(p.x, p.z, c.y);
  s = run(s, FORWARD, yawAlong(-1, 0), 60 * 4);
  assert.ok(local(s).a < H - 5, `through the doorway (a = ${local(s).a.toFixed(1)})`);
  // Beside the doorway: the wall stops you.
  p = at(H + 10, db + DOORWAY.half + 4);
  s = spawnState(p.x, p.z, c.y);
  s = run(s, FORWARD, yawAlong(-1, 0), 60 * 4);
  assert.ok(local(s).a > H, `the wall holds (a = ${local(s).a.toFixed(1)})`);
  // Inside, walking at the windward wall: it holds.
  p = at(0, 0);
  s = spawnState(p.x, p.z, c.y);
  s = run(s, FORWARD, yawAlong(-1, 0), 60 * 10);
  assert.ok(local(s).a > -H, `the far wall holds (a = ${local(s).a.toFixed(1)})`);
  // Into a wing's side from the lee pad: it holds.
  const w0 = c.blocks.find((b) => b.wing === 0);
  p = at((w0.a0 + w0.a1) / 2, w0.b0 - 8);
  s = spawnState(p.x, p.z, heightAt(p.x, p.z));
  s = run(s, FORWARD, yawAlong(0, 1), 60 * 4);
  assert.ok(local(s).b < w0.b0, `the wing holds (b = ${local(s).b.toFixed(2)} vs ${w0.b0})`);
});

test('up the dune and onto the roof; the parapet keeps you there', () => {
  const k = c.blocks[c.ramp], mid = (k.b0 + k.b1) / 2;
  let p = at(k.a0 - RAMP.r + 2, mid);
  let s = spawnState(p.x, p.z, heightAt(p.x, p.z));
  s = run(s, FORWARD, yawAlong(1, 0), 60 * 14);
  assert.ok(Math.abs(s.y - (c.y + k.top)) < 0.05, `on the roof (${(s.y - c.y).toFixed(2)} of ${k.top})`);
  assert.ok(local(s).a > k.a0 + 2, 'walked onto it');
  assert.equal(campusGround(s.x, s.z, s.y), c.y + k.top, 'the roof is ground');
  // Walking along the roof towards its side: the parapet holds you.
  s = run(s, FORWARD, yawAlong(0, 1), 60 * 8);
  assert.ok(local(s).b < k.b1, 'the parapet holds');
  assert.ok(Math.abs(s.y - (c.y + k.top)) < 0.05, 'still on the roof');
});

test('shots stop at the walls; the buildings cast shade; nothing is built against them', () => {
  const w0 = c.blocks.find((b) => b.wing === 0);
  const inWing = at((w0.a0 + w0.a1) / 2, (w0.b0 + w0.b1) / 2);
  assert.equal(campusSolid(inWing.x, c.y + 3, inWing.z), true, 'a wing is solid');
  const air = at(0, 0);
  assert.equal(campusSolid(air.x, c.y + 3, air.z), null, 'the atrium is open');
  assert.equal(campusSolid(air.x, c.y + 30, air.z), null, 'the pyramid lets shots through');
  // A shot from inside the atrium at its windward wall stops there.
  const from = at(0, -10), dir = campusToWorld(c, -1, 0);
  const hit = shotGround(from.x, c.y + 1.5, from.z, dir[0], 0, dir[1], 100);
  assert.ok(Math.abs(hit - (ATRIUM.half - ATRIUM.t / 2)) < 0.3, `the wall stops it (${hit.toFixed(2)})`);
  // The sun low behind a wing: its foot on the far side is in shade.
  const foot = at((w0.a0 + w0.a1) / 2, w0.b0 - 3), sun = campusToWorld(c, 0, 1);
  const l = Math.hypot(sun[0], 0.3, sun[1]);
  assert.ok(campusShades(foot.x, c.y + 1, foot.z, sun[0] / l, 0.3 / l, sun[1] / l, 180), 'the wing shades its foot');
  assert.ok(!campusShades(foot.x, c.y + 1, foot.z, -sun[0] / l, 0.3 / l, -sun[1] / l, 180), 'not from the other side');
  assert.ok(campusBlocked(inWing.x, inWing.z, 1), 'nothing built in a wing');
  const open = at(0, 0);
  assert.ok(!campusBlocked(open.x, open.z, 1), 'but on the atrium floor, yes');
});
