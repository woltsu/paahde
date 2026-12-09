import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ATRIUM, BALCONY, CAMPUS_MAX_R, CAMPUS_MIN_R, campus, campusBlocked, campusCeiling, campusGround, campusShades, campusSolid, campusToWorld,
  ENTRANCE, FOUNTAIN, ROOM, RAMP, storeys, WALK,
} from '../shared/campus.ts';
import { ORIGIN } from '../shared/origin.ts';
import { heightAt, rockTop, shotGround } from '../shared/terrain.ts';
import { crashSitesNear } from '../shared/crashsites.ts';
import { sheltersNear } from '../shared/shelters.ts';
import { SOLAR_REACH, solarFarmsNear } from '../shared/solarfarms.ts';
import { towersNear } from '../shared/towers.ts';
import { FORWARD, JUMP, PLAYER_HEIGHT, PLAYER_RADIUS, quantizeYaw, spawnState, step } from '../shared/sim.ts';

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
/** Walk along (da, db) until stopped or `ticks` are up. */
const walk = (s, da, db, ticks) => run(s, FORWARD, yawAlong(da, db), ticks);
const stand = (a, b) => {
  const p = at(a, b);
  return spawnState(p.x, p.z, heightAt(p.x, p.z));
};

const walkways = c.halls.filter((h) => h.top === WALK.top);
const stem = walkways.find((h) => h.along === 'a');
const arms = walkways.filter((h) => h.along === 'b');
const J = c.entrance; // the entrance pavilion's middle

test('one campus, far out, on graded ground clear of everything else', () => {
  assert.ok(c, 'the world has a campus');
  const d = Math.hypot(c.x - ORIGIN.x, c.z - ORIGIN.z);
  assert.ok(d >= CAMPUS_MIN_R - 1 && d <= CAMPUS_MAX_R + 1, `9-12 km out (${d.toFixed(0)} m)`);
  assert.equal(crashSitesNear(c.x, c.z, c.reach).length, 0, 'no crash site on it');
  assert.ok(sheltersNear(c.x, c.z, c.reach + 40).every((s) => Math.hypot(s.x - c.x, s.z - c.z) > c.reach), 'no shelter on it');
  assert.equal(solarFarmsNear(c.x, c.z, c.reach + SOLAR_REACH).length, 0, 'not on a solar farm');
  assert.equal(towersNear(c.x, c.z, c.reach + 30).length, 0, 'no radio tower on it');
  assert.ok(stem && arms.length === 2, 'a walkway with a stem and two arms');
  // The floors (the atrium's, the walkway's, the junction's) are the pad, flat, no rock.
  for (const h of c.halls) {
    for (let i = 0; i < 20; i++) {
      const p = at(h.a0 + 1 + (h.a1 - h.a0 - 2) * ((i * 0.618) % 1), h.b0 + 1 + (h.b1 - h.b0 - 2) * ((i * 0.382) % 1));
      assert.equal(heightAt(p.x, p.z), c.y, 'the floor is flat');
      assert.equal(rockTop(p.x, p.z), -Infinity, 'no rock on it');
    }
  }
  const door = at(c.door.a, c.door.b);
  assert.equal(heightAt(door.x, door.z), c.y, 'the entrance\'s door opens onto the pad');
});

test('sand drifts against the windward walls; the dune runs up to the ramp wing\'s roof', () => {
  const k = c.blocks[c.ramp];
  const mid = (k.b0 + k.b1) / 2;
  const top = at(k.a0 - 0.05, mid), half = at(k.a0 - RAMP.r / 2, mid);
  assert.ok(Math.abs(heightAt(top.x, top.z) - (c.y + k.top)) < 0.2, `the dune meets the roof (${(heightAt(top.x, top.z) - c.y).toFixed(2)} of ${k.top})`);
  const hh = heightAt(half.x, half.z) - c.y;
  assert.ok(hh > k.top * 0.3 && hh < k.top * 0.7, `half way up (${hh.toFixed(2)})`);
  // An arm runs across the wind: drifted on its windward (-a) side, bare on its lee side.
  const arm = arms[0], mb = (arm.b0 + arm.b1) / 2;
  const wind = at(arm.a0 - 1, mb), lee = at(arm.a1 + 1, mb);
  assert.ok(heightAt(wind.x, wind.z) > c.y + 0.5, 'drifted on the windward side');
  assert.equal(heightAt(lee.x, lee.z), c.y, 'bare on the lee side');
});

test('in at the entrance\'s door, through the turnstiles, down the walkway into the atrium; out along each arm to its sealed door', () => {
  // From outside the door, straight in: through the porch, the middle lane of the turnstiles and on into the walkway.
  let s = stand(c.door.a, c.door.b);
  s = walk(s, -1, 0, 60 * 14);
  assert.ok(local(s).a < J - ENTRANCE.half, `in through the door (a = ${local(s).a.toFixed(1)}, J = ${J})`);
  // On down the stem (beside the columns, not into them), through the atrium building into the atrium.
  s = stand(J, -2);
  s = walk(s, -1, 0, 60 * 90);
  assert.ok(local(s).a < ATRIUM.half - 3, `walked the stem into the atrium (a = ${local(s).a.toFixed(1)})`);
  // The security line: off the lanes, a screen stops you.
  s = stand(J + ENTRANCE.gates + 3, 10);
  s = walk(s, -1, 0, 60 * 3);
  assert.ok(local(s).a > J + ENTRANCE.gates, `the screen holds (a = ${local(s).a.toFixed(2)})`);
  // Each arm, out to its far end: the sealed door stops you there.
  for (const arm of arms) {
    const sgn = arm.b1 > 0 ? 1 : -1, far = sgn > 0 ? arm.b1 : arm.b0;
    s = stand(c.arms, 0);
    s = walk(s, 0, sgn, 60 * 60);
    const b = local(s).b;
    assert.ok(Math.abs(far - b) < 1.5, `at the arm's sealed end (b = ${b.toFixed(1)}, end ${far})`);
  }
});

test('the walkway\'s windows, columns and ceiling hold', () => {
  // Half way between two pairs of columns.
  const mid = (stem.cols[4].a + stem.cols[6].a) / 2;
  // From outside, at the windows: they hold.
  let s = stand(mid, -WALK.half - 6);
  s = walk(s, 0, 1, 60 * 4);
  assert.ok(local(s).b < -WALK.half, `the window holds (b = ${local(s).b.toFixed(2)})`);
  // Inside, walking across into the far window: it holds too.
  s = stand(mid, -3);
  s = walk(s, 0, 1, 60 * 4);
  assert.ok(local(s).b < WALK.half - WALK.t, `the far window holds (b = ${local(s).b.toFixed(2)})`);
  // A column: walking into it you slide round it, never through it.
  const col = stem.cols[2];
  s = stand(col.a - 3, col.b);
  let closest = Infinity;
  for (let i = 0; i < 60 * 3; i++) {
    s = walk(s, 1, 0, 1);
    const l = local(s);
    closest = Math.min(closest, Math.hypot(l.a - col.a, l.b - col.b));
  }
  assert.ok(closest > WALK.colR + PLAYER_RADIUS - 0.02, `the column holds (${closest.toFixed(3)} from its middle)`);
  // Jumping under the ceiling: the head stops at it.
  s = stand(mid, -2);
  let top = -Infinity;
  for (let i = 0; i < 90; i++) {
    s = step(s, i < 3 ? JUMP : 0, 0);
    top = Math.max(top, s.y);
  }
  assert.ok(top - c.y <= WALK.ceil - PLAYER_HEIGHT + 0.01, `the ceiling holds (${(top - c.y).toFixed(2)})`);
  const p = at(mid, 0);
  assert.equal(campusCeiling(p.x, p.z, c.y, PLAYER_HEIGHT), c.y + WALK.ceil - PLAYER_HEIGHT);
  assert.equal(campusCeiling(p.x, p.z, c.y + WALK.top, PLAYER_HEIGHT), Infinity, 'none over the roof');
});

test('up the dune and onto the roof; the parapet keeps you there', () => {
  const k = c.blocks[c.ramp], mid = (k.b0 + k.b1) / 2;
  let s = stand(k.a0 - RAMP.r + 2, mid);
  s = walk(s, 1, 0, 60 * 14);
  assert.ok(Math.abs(s.y - (c.y + k.top)) < 0.05, `on the roof (${(s.y - c.y).toFixed(2)} of ${k.top})`);
  assert.ok(local(s).a > k.a0 + 2, 'walked onto it');
  assert.equal(campusGround(s.x, s.z, s.y), c.y + k.top, 'the roof is ground');
  s = walk(s, 0, 1, 60 * 8);
  assert.ok(local(s).b < k.b1, 'the parapet holds');
  assert.ok(Math.abs(s.y - (c.y + k.top)) < 0.05, 'still on the roof');
});

test('shots stop at the walls; the buildings cast shade; nothing is built against them', () => {
  const k = c.blocks[0];
  const inBlock = at((k.a0 + k.a1) / 2, (k.b0 + k.b1) / 2);
  assert.equal(campusSolid(inBlock.x, c.y + 3, inBlock.z), true, 'a building is solid');
  const air = at(20, -8);
  assert.equal(campusSolid(air.x, c.y + 3, air.z), null, 'the atrium is open');
  assert.equal(campusSolid(air.x, c.y + 30, air.z), null, 'the pyramid lets shots through');
  const hall = at((stem.a0 + stem.a1) / 2, -2);
  assert.equal(campusSolid(hall.x, c.y + 2, hall.z), null, 'the walkway is open inside');
  assert.equal(campusSolid(hall.x, c.y + 5, hall.z), true, 'its roof is solid');
  // A shot across the walkway (between two pairs of columns) stops at its window.
  const from = at((stem.cols[4].a + stem.cols[6].a) / 2, -3), dir = campusToWorld(c, 0, 1);
  const hit = shotGround(from.x, c.y + 1.5, from.z, dir[0], 0, dir[1], 100);
  assert.ok(Math.abs(hit - (3 + WALK.half - WALK.t)) < 0.3, `the window stops it (${hit.toFixed(2)})`);
  // The sun low across a building: its foot on the far side is in shade, not on the near side.
  const foot = at((k.a0 + k.a1) / 2, k.b0 - 3), sun = campusToWorld(c, 0, 1);
  const l = Math.hypot(sun[0], 0.3, sun[1]);
  assert.ok(campusShades(foot.x, c.y + 1, foot.z, sun[0] / l, 0.3 / l, sun[1] / l, 180), 'the building shades its foot');
  assert.ok(!campusShades(foot.x, c.y + 1, foot.z, -sun[0] / l, 0.3 / l, -sun[1] / l, 180), 'not from the other side');
  assert.ok(campusBlocked(inBlock.x, inBlock.z, 1), 'nothing built in a building');
  assert.ok(!campusBlocked(air.x, air.z, 1), 'but on the atrium floor, yes');
});

test('the atrium\'s pool: step over its rim into the dry basin; the planters, desks and plinths hold', () => {
  // From the walkway's side along b = 2 (past the plinths): over the rim and into the basin.
  let s = stand(FOUNTAIN.a + 3, 2);
  s = walk(s, -1, 0, 60 * 2);
  const l = local(s);
  assert.ok(l.a < FOUNTAIN.a - FOUNTAIN.t - 0.5, `stepped over the rim into the basin (a = ${l.a.toFixed(2)})`);
  assert.ok(Math.abs(s.y - c.y) < 0.05, 'standing on the basin floor');
  // Straight at a plinth: it holds.
  const plinth = c.furniture.find((f) => f.kind === 'plinth' && f.a0 > 0);
  s = stand(plinth.a1 + 1.5, 0);
  s = walk(s, -1, 0, 60 * 2);
  assert.ok(local(s).a > plinth.a1, `the plinth holds (a = ${local(s).a.toFixed(2)})`);
  // A planter holds.
  const planter = c.furniture.find((f) => f.kind === 'planter' && f.a0 > 0 && f.b0 > 0 && f.a1 < ATRIUM.half);
  s = stand(planter.a1 + 2, (planter.b0 + planter.b1) / 2);
  s = walk(s, -1, 0, 60 * 2);
  assert.ok(local(s).a > planter.a1, `the planter holds (a = ${local(s).a.toFixed(2)})`);
  // The reception desk holds.
  const desk = c.furniture.find((f) => f.kind === 'reception');
  s = stand(desk.a1 + 2, (desk.b0 + desk.b1) / 2);
  s = walk(s, -1, 0, 60 * 2);
  assert.ok(local(s).a > desk.a1, `the desk holds (a = ${local(s).a.toFixed(2)})`);
  assert.ok(c.balconies.length > 0 && c.floors.some((f) => f.kind === 'carpet') && c.floors.some((f) => f.kind === 'tile'), 'galleries, carpet and tiles');
});

test('up the grand stair onto the first-floor gallery; round it; the balustrade holds; down again', () => {
  const st = c.stairs[0], mid = (st.b0 + st.b1) / 2, up = c.y + storeys(1);
  // From the atrium floor in front of it, straight up.
  let s = stand(st.a1 + 3, mid);
  s = walk(s, -1, 0, 60 * 5);
  assert.ok(Math.abs(s.y - up) < 0.05, `up on the gallery (${(s.y - c.y).toFixed(2)})`);
  assert.ok(local(s).a < -ATRIUM.half, `off the stair onto it (a = ${local(s).a.toFixed(2)})`);
  // Along the gallery (between the balustrade and the offices) to the corner and round it.
  s = walk(s, 0, 1, 60 * 10);
  assert.ok(local(s).b > ATRIUM.half, `along to the corner (b = ${local(s).b.toFixed(1)})`);
  assert.ok(Math.abs(s.y - up) < 0.05, 'still up there');
  s = walk(s, 1, 0, 60 * 6);
  assert.ok(local(s).a > -ATRIUM.half + 10 && local(s).b > ATRIUM.half, `round the corner (a = ${local(s).a.toFixed(1)})`);
  // Into the balustrade, jumping at it: it holds.
  for (let i = 0; i < 60 * 3; i++) s = step(s, FORWARD | (i % 30 < 3 ? JUMP : 0), quantizeYaw(yawAlong(0, -1)));
  assert.ok(local(s).b > ATRIUM.half, `the balustrade holds (b = ${local(s).b.toFixed(2)})`);
  assert.ok(s.y > up - 0.05, 'still on the gallery');
  // Back on the gallery by the stair's head, and down it.
  s = stand(-ATRIUM.half - 2, mid);
  s = run({ ...s, y: up }, 0, 0, 30);
  assert.ok(Math.abs(s.y - up) < 0.05, 'standing on the gallery');
  s = walk(s, 1, 0, 60 * 5);
  assert.ok(local(s).a > st.a1 && Math.abs(s.y - c.y) < 0.05, `down on the floor again (a = ${local(s).a.toFixed(1)}, y ${(s.y - c.y).toFixed(2)})`);
  // Under the gallery (the arcade) you walk on the floor, its slab over you; the stair's back holds.
  s = stand(-ATRIUM.half - 2.5, mid + 10);
  s = walk(s, 0, -1, 60 * 4);
  assert.ok(Math.abs(s.y - c.y) < 0.05, 'the arcade\'s floor');
  s = stand(-ATRIUM.half - 2.5, mid);
  s = walk(s, 1, 0, 60 * 2);
  assert.ok(local(s).a < st.a0 && Math.abs(s.y - c.y) < 0.05, `the stair's back holds (a = ${local(s).a.toFixed(2)})`);
  const p = at(-ATRIUM.half - 2.5, 20);
  assert.ok(Math.abs(campusCeiling(p.x, p.z, c.y, PLAYER_HEIGHT) - (up - BALCONY.t - PLAYER_HEIGHT)) < 1e-9, 'the gallery over the arcade');
});

test('the ground floor: in from the arcade through a door, under the rooms\' ceiling; on into the office wing', () => {
  const G = ATRIUM.half + ATRIUM.gallery;
  // The restaurant (+b side): from the arcade through its middle opening, in.
  const rest = c.floors.find((f) => f.kind === 'tile' && f.a1 > 0);
  let s = stand(rest.a0 + (rest.a1 - rest.a0) * 0.5, G - 2.5);
  s = walk(s, 0, 1, 60 * 1);
  assert.ok(local(s).b > G + 0.5 && local(s).b < G + ATRIUM.ring, `into the restaurant (b = ${local(s).b.toFixed(2)})`);
  // Jumping there: the ceiling holds.
  let top = -Infinity;
  for (let i = 0; i < 90; i++) {
    s = step(s, i < 3 ? JUMP : 0, 0);
    top = Math.max(top, s.y);
  }
  assert.ok(top - c.y <= ROOM.ceil - PLAYER_HEIGHT + 0.01, `the ceiling holds (${(top - c.y).toFixed(2)})`);
  // The shopfront between its openings holds.
  s = stand(rest.a0 + (rest.a1 - rest.a0) * 0.32, G - 2.5);
  s = walk(s, 0, 1, 60 * 3);
  assert.ok(local(s).b < G, `the shopfront holds (b = ${local(s).b.toFixed(2)})`);
  // The office wing: from the -b side's lobby through the outer wall and down the wing's aisle.
  const wing = c.blocks[2], aisle = (wing.a0 + wing.a1) / 2;
  assert.ok(wing.y0 > 0, 'the wing\'s ground floor is open');
  s = stand(aisle, -G - 3);
  s = walk(s, 0, -1, 60 * 8);
  assert.ok(local(s).b < wing.b1 - 20, `down the office wing (b = ${local(s).b.toFixed(1)})`);
  assert.ok(Math.abs(s.y - c.y) < 0.05, 'on its floor');
  const p = at(aisle, wing.b1 - 10);
  assert.equal(campusCeiling(p.x, p.z, c.y, PLAYER_HEIGHT), c.y + ROOM.ceil - PLAYER_HEIGHT, 'under its ceiling');
  assert.equal(campusSolid(p.x, c.y + 2, p.z), null, 'open inside');
  assert.equal(campusSolid(p.x, c.y + 6, p.z), true, 'the floors over it are solid');
});
