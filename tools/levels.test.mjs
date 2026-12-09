// Every level (shared/levels.ts) but the desert: its spawns are clear and away from its doors, every door can be walked
// to from a spawn, the walls are closed (nothing walkable reaches out of its bounds), walking and jumping in it behave
// (no step further than the speed allows, walls stop you, ceilings stop a jump without throwing you sideways).
// Walkable is a 0.25 m grid over every floor (a cell and the height of what it stands on: a level may have floors over
// floors, the datacenter's stairs and shaft) where a standing player's circle (PLAYER_RADIUS) overlaps no box too tall to
// step onto, reached without ever dropping further than the sim's snap to the ground (stairs walk down, a drop is a fall);
// then the real step() walks and jumps.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DESERT, LEVELS, doorAt, inBox } from '../shared/levels.ts';
import { DATACENTER, DC, DC_Y, HALL } from '../shared/levels/datacenter.ts';
import { boxGrid, boxesNear } from '../shared/levels/boxes.ts';
import { BEGINNING } from '../shared/levels/beginning.ts';
import { DT, FORWARD, JUMP, PLAYER_HEIGHT, PLAYER_RADIUS, STEP_UP, quantizeYaw, spawnState, step } from '../shared/sim.ts';

const LAYOUTS = { datacenter: DATACENTER, beginning: BEGINNING };
const GRID = 0.25;
/** The server's slack round a door's trigger (server/world.ts EXIT_SLACK). */
const DOOR_SLACK = 0.6;
/** Fastest a player moves on a level's flat floor (a slide's top speed), per tick, with a little room. */
const MAX_STEP = 18 * DT * 1.05;

/** Solid boxes a standing player at (x, z) with feet at y would be pushed out of. */
function blocked(solids, x, z, y = 0) {
  for (const b of solids) {
    if (b[2] >= y + PLAYER_HEIGHT || b[3] <= y + STEP_UP) continue;
    const px = Math.min(Math.max(x, b[0]), b[1]), pz = Math.min(Math.max(z, b[4]), b[5]);
    if ((x - px) ** 2 + (z - pz) ** 2 < PLAYER_RADIUS ** 2) return true;
  }
  return false;
}
/** A floor under (x, z) (a box whose top is within a step of the feet at y), within r of it (a body stands on an edge). */
const floored = (solids, x, z, y = 0, r = 0) => solids.some((b) => x >= b[0] - r && x <= b[1] + r && z >= b[4] - r && z <= b[5] + r && b[3] <= y + STEP_UP && b[3] > y - 0.1);
/** Furthest the feet may drop between two cells of the walk: the sim's snap to the ground at a walk (shared/sim.ts). */
const SNAP = 0.4;

test('the registry: a level is LEVELS[its id], the desert first', () => {
  LEVELS.forEach((l, i) => assert.equal(l.id, i, l.key));
  assert.equal(LEVELS[DESERT].key, 'desert');
});

for (const L of LEVELS.filter((l) => l.id !== DESERT)) {
  const layout = LAYOUTS[L.key];
  const solids = layout.boxes.filter((b) => b.use !== 'draw').map((b) => b.b);

  test(`${L.key}: spawns are clear, on the floor, inside the bounds and away from the doors`, () => {
    assert.ok(L.spawns.length > 0);
    for (const s of L.spawns) {
      assert.ok(inBox(L.bounds, s.x, s.y, s.z), `spawn ${s.x},${s.z} out of bounds`);
      assert.ok(!blocked(solids, s.x, s.z, s.y), `spawn ${s.x},${s.z} is in a box`);
      assert.ok(floored(solids, s.x, s.z), `spawn ${s.x},${s.z} has no floor`);
      // An F pressed twice at a door must not take you straight back out through the one you arrive by.
      assert.equal(doorAt(L, s.x, s.y, s.z, DOOR_SLACK), undefined, `spawn ${s.x},${s.z} is at a door`);
    }
  });

  // (The beginning's way asks for crouches, jumps and an air jump a floor grid can't walk, past doors the server opens:
  // tools/beginning.test.mjs walks it with step().)
  if (!L.crouchUnder) test(`${L.key}: every door is reachable from a spawn, the walls are closed, and nowhere walks off an edge`, () => {
    const b = L.bounds, pad = 2;
    const x0 = b[0] - pad, z0 = b[4] - pad;
    const nx = Math.ceil((b[1] - b[0] + 2 * pad) / GRID), nz = Math.ceil((b[5] - b[4] + 2 * pad) / GRID);
    const grid = boxGrid(solids), near = [];
    /** What feet at y stand on at (x, z): the highest top at most a step over them under the body's circle (as the sim's
     *  support: on a stair you stand on the edge of the step above), or -Infinity. */
    const ground = (x, z, y) => {
      let g = -Infinity;
      for (const i of boxesNear(grid, x, z, PLAYER_RADIUS, near)) {
        const q = solids[i];
        const px = Math.min(Math.max(x, q[0]), q[1]), pz = Math.min(Math.max(z, q[4]), q[5]);
        if ((x - px) ** 2 + (z - pz) ** 2 < PLAYER_RADIUS ** 2 && q[3] <= y + STEP_UP && q[3] > g) g = q[3];
      }
      return g;
    };
    const blockedAt = (x, z, y) => {
      for (const i of boxesNear(grid, x, z, PLAYER_RADIUS, near)) {
        const q = solids[i];
        if (q[2] >= y + PLAYER_HEIGHT || q[3] <= y + STEP_UP) continue;
        const px = Math.min(Math.max(x, q[0]), q[1]), pz = Math.min(Math.max(z, q[4]), q[5]);
        if ((x - px) ** 2 + (z - pz) ** 2 < PLAYER_RADIUS ** 2) return true;
      }
      return false;
    };
    // Each cell holds the floor heights it was reached at (cm).
    const seen = new Map();
    const mark = (k, y) => {
      const h = Math.round(y * 100);
      const l = seen.get(k);
      if (l?.includes(h)) return false;
      if (l) l.push(h); else seen.set(k, [h]);
      return true;
    };
    const s0 = L.spawns[0];
    const queue = [[Math.round((s0.x - x0) / GRID), Math.round((s0.z - z0) / GRID), s0.y]];
    mark(queue[0][1] * nx + queue[0][0], s0.y);
    let escaped = null, fell = null, cells = 0, lowest = Infinity;
    const reached = [];
    while (queue.length) {
      const [i, j, y] = queue.pop();
      cells++;
      lowest = Math.min(lowest, y);
      const x = x0 + i * GRID, z = z0 + j * GRID;
      reached.push([x, y, z]);
      if (!inBox([b[0], b[1], -Infinity, Infinity, b[4], b[5]], x, 0, z) || ground(x, z, y) === -Infinity) { escaped = [x, y, z]; break; }
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const a = i + di, c = j + dj;
        if (a < 0 || c < 0 || a >= nx || c >= nz) continue;
        const xa = x0 + a * GRID, zc = z0 + c * GRID, g = ground(xa, zc, y);
        if (g === -Infinity) { escaped = [xa, y, zc]; break; }
        if (blockedAt(xa, zc, g)) continue;
        if (y - g > SNAP) { fell = [x, y, z, g]; break; }
        if (mark(c * nx + a, g)) queue.push([a, c, g]);
      }
      if (escaped || fell) break;
    }
    assert.equal(escaped, null, `walked out of the walls at ${escaped}`);
    assert.equal(fell, null, `walked off an edge at ${fell}`);
    assert.ok(cells > 1000, `only ${cells} cells walkable`);
    assert.ok(L.doors().length > 0, 'no way out');
    for (const { trigger: e } of L.doors()) assert.ok(reached.some(([x, y, z]) => inBox(e, x, y + 0.5, z)), `door ${e} can't be reached`);
    for (const s of L.spawns) {
      const k = Math.round((s.z - z0) / GRID) * nx + Math.round((s.x - x0) / GRID);
      assert.ok(seen.get(k)?.includes(Math.round(s.y * 100)), `spawn ${s.x},${s.z} cut off`);
    }
    // Every warden's post can be walked to (the datacenter's: down all its stairs to the hall).
    for (const p of L.wardens?.() ?? []) {
      assert.ok(reached.some(([x, y, z]) => Math.hypot(x - p.x, z - p.z) < 0.5 && Math.abs(y - p.y) < 0.01), `post ${p.x},${p.y},${p.z} can't be reached`);
    }
  });

  test(`${L.key}: step() stands on the floor, never jumps further than it can move, and walls stop it`, () => {
    let s = spawnState(L.spawns[0].x, L.spawns[0].z, L.spawns[0].y, L.id, L.spawns[0].facing);
    for (let t = 0; t < 60; t++) s = step(s, 0, quantizeYaw(s.facing));
    assert.ok(s.grounded && Math.abs(s.y - L.spawns[0].y) < 1e-6, `standing at ${s.y}, grounded ${s.grounded}`);
    for (const yaw of [s.facing, s.facing + Math.PI, s.facing + Math.PI / 2, s.facing - Math.PI / 2]) {
      let stuck = 0;
      for (let t = 0; t < 12 / DT; t++) {
        const n = step(s, FORWARD | (t % 90 < 3 ? JUMP : 0), quantizeYaw(yaw));
        // (an out-of-bounds reset would show as a jump far past the speed)
        assert.ok(Math.hypot(n.x - s.x, n.z - s.z) <= MAX_STEP, `moved ${Math.hypot(n.x - s.x, n.z - s.z).toFixed(2)} m in a tick at ${s.x.toFixed(2)},${s.z.toFixed(2)}`);
        assert.ok(inBox(L.bounds, n.x, n.y, n.z), `out at ${n.x},${n.y},${n.z}`);
        assert.equal(n.level, L.id);
        if (Math.hypot(n.x - s.x, n.z - s.z) < 1e-4) stuck++;
        s = n;
      }
      // 12 s at walking speed is longer than any straight line in here: it ends against a wall, pressed still (on a
      // floor: never left falling).
      assert.ok(stuck > 30, `never stopped walking towards ${yaw.toFixed(2)}`);
      assert.ok(s.grounded && floored(solids, s.x, s.z, s.y, PLAYER_RADIUS), `feet at ${s.y} over no floor`);
    }
  });
}

test('datacenter: a jump and a double jump in every room, under the beams, lintels and the stair vault, go straight up and down', () => {
  const L = LEVELS.find((l) => l.key === 'datacenter');
  const { ceilings, floors } = DATACENTER;
  const H = (x, y, z) => [x + HALL.x, y + HALL.y, z + HALL.z];
  const spots = [
    ['vestibule', 0, 0, -2, ceilings.vestibule], ['vestibule door', 0, 0, -0.15, 2.4], ['stair head', 0, 0, 1, ceilings.stairs],
    // (its circle overlaps the step above: it stands on that one's edge)
    ['on the stair', 0, -5.8, 2 + 29.5 * 0.33, ceilings.stairs - 4 * 1.4], ['hallway', 0, floors.corridor, 28, ceilings.corridor],
    ['lobby', -3, floors.lobby, 39, ceilings.lobby], ['stairwell door', 2.4, floors.lobby, 42.15, floors.lobby + 2.4],
    ['passage', 2.4, floors.passage, 63, ceilings.passage],
    ['hall', ...H(0, 0, 10.5), ceilings.hall], ['UPS room', ...H(15, 0, 6), ceilings.ups],
    ['under a beam', ...H(-5, 0, 5.1), HALL.y + 3.7], ['under the hall door lintel', ...H(0, 0, -0.15), HALL.y + 2.4],
    ['in the UPS door', ...H(12.15, 0, 3.7), HALL.y + 2.3],
  ];
  for (const [name, x, y0, z, top] of spots) {
    let s = spawnState(x, z, y0, L.id, 0);
    let high = y0;
    for (let t = 0; t < 180; t++) {
      s = step(s, t < 3 || (t > 22 && t < 25) ? JUMP : 0, quantizeYaw(0));
      high = Math.max(high, s.y);
      assert.ok(Math.hypot(s.x - x, s.z - z) < 1e-6, `${name}: thrown ${Math.hypot(s.x - x, s.z - z).toFixed(2)} m sideways`);
    }
    assert.ok(high + PLAYER_HEIGHT <= top + 1e-6, `${name}: head at ${(high + PLAYER_HEIGHT).toFixed(2)} through ${top}`);
    assert.ok(s.grounded && Math.abs(s.y - y0) < 1e-6, `${name}: ended at ${s.y}`);
  }
});

test('datacenter: step() walks the whole way down (stair, hallway, lobby, nine flights, passage) to the hall and back up', () => {
  const L = LEVELS.find((l) => l.key === 'datacenter');
  const SH = DC.shaft, mid = (DC.lobby.door.x0 + DC.lobby.door.x1) / 2, i = SH.w / 2;
  // The shaft's corners round the well (SW, NW, NE, SE), walked through at their middles.
  const corners = [[SH.x0 + i, SH.z0 + i], [SH.x0 + i, SH.z1 - i], [SH.x1 - i, SH.z1 - i], [SH.x1 - i, SH.z0 + i]];
  const down = [[0, -1], [0, 39], [mid, 41.5], [mid, 43.2]];
  for (let f = 0; f <= SH.flights; f++) down.push(corners[f % 4]);
  down.push([mid, SH.z1 + 0.5], [HALL.x, HALL.z - 1], [HALL.x, HALL.z + 1.5]);
  const walk = (s, path) => {
    for (const [wx, wz] of path) {
      let t = 0;
      while (Math.hypot(wx - s.x, wz - s.z) > 0.3) {
        const yaw = Math.atan2(-(wx - s.x), -(wz - s.z));
        const n = step(s, FORWARD, quantizeYaw(yaw));
        if (!s.grounded && n.grounded) assert.ok(-s.vy < L.fatalFall, `landed at ${-s.vy} m/s`);
        s = n;
        assert.ok(++t < 8 / DT, `stuck on the way to ${wx},${wz} at ${s.x.toFixed(2)},${s.y.toFixed(2)},${s.z.toFixed(2)}`);
      }
    }
    return s;
  };
  const sp = L.spawns[0];
  let s = walk(spawnState(sp.x, sp.z, sp.y, L.id, sp.facing), down);
  assert.ok(s.grounded && Math.abs(s.y - HALL.y) < 1e-6, `in the hall, feet at ${s.y}`);
  s = walk(s, down.slice(0, -1).reverse());
  assert.ok(s.grounded && Math.abs(s.y) < 1e-6, `back in the vestibule, feet at ${s.y}`);
});

test('datacenter: over the parapet is a fatal fall, down the straight stair is not', () => {
  const L = LEVELS.find((l) => l.key === 'datacenter');
  const fall = (h) => Math.sqrt(2 * 25 * h); // shared/sim.ts GRAVITY, 25 m/s²
  assert.ok(fall(DC.shaft.drop * 4) > L.fatalFall, 'a lap of the shaft kills');
  // The worst down the straight stair: from the top of a double jump (1.62 + 1.28 m) to the hallway's floor.
  assert.ok(fall(-DC_Y.corridor + 1.62 + 1.28) < L.fatalFall, 'the straight stair does not');
});
