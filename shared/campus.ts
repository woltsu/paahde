// The campus (docs/campus.md): a long, low, white 1980s office complex far out in the desert, one per world, half
// drowned in dunes. The main building is a square atrium under a great glass pyramid with two office wings in an L on
// its windward side. From the atrium a long glazed walkway runs downwind to a junction (a two-storey glass pavilion
// under a small pyramid), where it branches in a T: two arms run out to two more office buildings, a lobby pyramid on
// each one's roof. The walkway has windows down both sides and a row of columns; you walk it end to end. The way in is
// the junction's door; the office buildings are sealed. The windward walls are buried to their first-floor windows, and
// a dune runs up over a wing's end so you can walk onto its roof.
//
// Shared by server physics and client prediction (collideCampus, campusGround, campusCeiling in the desert level), the
// terrain (the pad and its drifts in baseHeight), the shots, the shade and the renderer (src/world/campus.ts builds it
// from this layout).
//
// Same determinism rules as shared/rocks.ts: integer hashing and + - * /, Math.sqrt, Math.floor, Math.abs,
// Math.min/max only.
//
// Placement: one per world, 9-12 km from the origin, on the highest dune ground near a seeded bearing that is even enough
// to grade, off the biomes that can't have it (`campus: false` in shared/biomes.ts, or `empty`) and the solar farms. Only
// the dunes are asked (not the rocks, which keep off it: shared/rocks.ts asks campusWithin), so nothing calls back into it.
// Everything is kept in the campus's own frame: (a, b) metres along (ux, uz) and across it, (vx, vz) = (-uz, ux), from
// the atrium's middle, heights over the pad (y). +a points downwind: the walkway runs that way, the wings and the drifts
// face the wind.

import { collideCapsules, type Capsule } from './capsules.ts';
import { ORIGIN } from './origin.ts';
import { duneHeight, WIND, WORLD_SEED } from './dunes.ts';
import { BIOMES, biome } from './biomes.ts';
import { mulberry32, ss, vnoise } from './noise.ts';
import { solarWithin } from './solarfarms.ts';
import { LAB } from './world.ts';

/** How far out it stands (m from the origin). */
export const CAMPUS_MIN_R = 9000, CAMPUS_MAX_R = 12000;
/** A storey's height (m) and the parapet round the roofs over it. */
export const STOREY = 4.2, PARAPET = 1.2;
/** Height (m, over the pad) of n storeys. */
export const storeys = (n: number) => Math.round(n * STOREY * 100) / 100;
/** The atrium: its half width (m, a square), its walls' height (three storeys, the pyramid's foot) and thickness, the
 *  pyramid's height over its foot (the Louvre's ~50° slope; bigger than any real one, so it shows over the dunes), the
 *  diamond grid's divisions along its foot. */
export const ATRIUM = { half: 36, h: storeys(3), t: 0.6, pyramid: 43, grid: 20 };
/** A wing's depth (m) and its length range. */
export const WING = { depth: 28, min: 90, max: 140 };
/** The walkway: half its width (m, outside), its walls' thickness, the ceiling's height, the roof slab's underside (over
 *  the ceiling's plenum) and top; its stem's and arms' length ranges; its columns, a pair every so often, one by each
 *  window wall: radius, spacing, and how far off the middle (~0.8 m clear of the glass). */
export const WALK = { half: 6, t: 0.4, ceil: storeys(1), slab: 4.5, top: 5.4, stem: [180, 260], arm: [120, 180], colR: 0.32, colEvery: 9, colOff: 4.5 };
/** The junction: half its width (a square), two storeys of glass, the pyramid over it, the door out (half width, height). */
export const JUNCTION = { half: 12, t: 0.4, h: storeys(2), pyramid: 13, grid: 8, door: 3, doorH: 3.4 };
/** An office building at an arm's end: width (along a) and depth ranges, its lobby pyramid's half width and height. */
export const OFFICE = { w: [80, 110], d: [50, 70], lobby: 12, lobbyH: 13 };
/** A lobby pyramid on a wing's roof. */
export const LOBBY = { half: 10, h: 11, grid: 6 };
/** Drifts against the windward walls: height at the wall (to the first-floor windows), how far out they run (m). */
export const DRIFT = { h: 2.6, r: 26 };
/** The atrium's dry fountain (half width, its rim's thickness and height: low enough to step over; the plinth in its
 *  middle), its planters (radius, height, how far out from the middle), the balconies round its windward walls (depth,
 *  slab thickness, the balustrade's height). */
export const FOUNTAIN = { half: 6, t: 0.4, h: 0.3, plinthR: 0.7, plinthH: 1.6 };
export const PLANTER = { r: 1.6, h: 0.8, at: 20 };
export const BALCONY = { depth: 3.5, t: 0.35, rail: 1.1 };
/** The dune up over one wing's end: how far out it starts (m), half width past the wing's sides. */
export const RAMP = { r: 58, side: 5 };
/** The flat pad round the buildings (m from their walls) and how far it blends back into the dunes. */
export const PAD = 20, PAD_BLEND = 90;
/** Furthest any campus's walls stand from its atrium's middle (m), and the furthest any campus reaches. */
const EXTENT_MAX = Math.sqrt((ATRIUM.half + WALK.stem[1] + 2 * JUNCTION.half + OFFICE.w[1] / 2 + 2) ** 2
  + (JUNCTION.half + WALK.arm[1] + OFFICE.d[1] + 2) ** 2);
export const CAMPUS_REACH = EXTENT_MAX + PAD + PAD_BLEND;
/** Most cut or fill the pad may need (m of dune height range under the buildings and their pad). */
const MAX_RANGE = 36;
/** The dunes round it are big: how much a metre of height is worth against a metre of cut and fill in choosing its spot. */
const HEIGHT_WORTH = 1.5;
/** How deep the walls go under the pad (m): a dig at their foot finds more wall. */
export const FOOTING = 8;

/** A box in the campus frame: a0..a1 along, b0..b1 across, y0..y1 over the pad. */
export type Box = { a0: number; a1: number; b0: number; b1: number; y0: number; y1: number };
/** A solid block of a building (or a section of one): its footprint, its roof's height over the pad, and the side
 *  (0 -a, 1 +a, 2 -b, 3 +b) whose parapet the ramp's sand buries (-1 none). */
export type Block = { a0: number; a1: number; b0: number; b1: number; top: number; open: number };
/** A glass pyramid: its middle, half width, foot height and height over its foot, its grid's divisions, and whether it
 *  stands on walls (an atrium's: a ring beam under it) rather than on a roof. */
export type Pyramid = { a: number; b: number; half: number; y: number; h: number; grid: number; ring: boolean };
/** A wall: its box, how it's drawn ('curtain' glass painted on, 'glazed' real windows (a band per storey), 'solid'
 *  panels), the storey its floor is (bands are counted from the pad). */
export type Wall = Box & { kind: 'curtain' | 'glazed' | 'solid' };
/** A hall you walk in: the walkway's stem and arms (roofed, a ceiling), the junction and the atrium (open up into
 *  their pyramids). Its box is its outside; `along` its long axis; the columns down it (campus frame). */
export type Hall = { a0: number; a1: number; b0: number; b1: number; along: 'a' | 'b'; roofed: boolean; cols: { a: number; b: number }[] };
/** Something standing on a floor (campus frame): its box. Round ones (planters, the fountain's plinth) fill a cylinder
 *  in it; a panel leans against the wall `lean` (+1/-1) across its long side. */
export type Furn = Box & { kind: 'rim' | 'desk' | 'bench' | 'panel' | 'planter' | 'plinth'; lean?: number };
/** A floor's finish over the pad: the atrium's and junction's stone, the walkway's carpet. */
export type Floor = { a0: number; a1: number; b0: number; b1: number; kind: 'stone' | 'carpet' };

export type Campus = {
  /** World position of the atrium's middle, `y` the pad's height. */
  x: number; y: number; z: number;
  /** The campus's +a axis (unit, horizontal): downwind, give or take. (vx, vz) = (-uz, ux). */
  ux: number; uz: number;
  /** Its seeded look (damage, which panes are gone), 0..1. */
  seed: number;
  blocks: Block[];
  halls: Hall[];
  walls: Wall[];
  pyramids: Pyramid[];
  furniture: Furn[];
  floors: Floor[];
  /** The atrium's balconies (slabs; out of reach for now). */
  balconies: Box[];
  /** The block whose far end the dune runs up over. */
  ramp: number;
  /** Outside the junction's door (campus frame): the way in. */
  door: { a: number; b: number };
  /** Furthest its walls stand from the atrium's middle, and its reach (pad and blend). */
  extent: number; reach: number;
  /** What collides (campus frame), by grid cell. */
  grid: Map<number, Capsule[]>;
  /** What stops shots and casts shade (campus frame boxes), by grid cell, and all of them. */
  solids: Map<number, Box[]>; allSolids: Box[];
  /** The footprints (blocks, halls) the pad and drifts are graded round. */
  footprints: { a0: number; a1: number; b0: number; b1: number }[];
};

/** A random horizontal unit vector (rejection sampled). */
function unit2(r: () => number): [number, number] {
  for (;;) {
    const a = r() * 2 - 1, b = r() * 2 - 1, d = a * a + b * b;
    if (d > 0.04 && d <= 1) {
      const l = Math.sqrt(d);
      return [a / l, b / l];
    }
  }
}

/** True where the campus may not stand: a biome without it, or an empty one. */
function noCampus(x: number, z: number): boolean {
  for (const b of BIOMES) if ((b.empty || b.campus === false) && biome(b.id, x, z) > 0) return true;
  return false;
}

// --- The grid ---

/** Grid cells (m, campus frame) the collision and solids are kept in; things are filed in every cell within MARGIN. */
const GRID = 24, MARGIN = 2;
const cellKey = (ia: number, ib: number) => (ia + 512) * 1024 + (ib + 512);
function file<T>(grid: Map<number, T[]>, a0: number, a1: number, b0: number, b1: number, item: T) {
  for (let ib = Math.floor((b0 - MARGIN) / GRID); ib <= Math.floor((b1 + MARGIN) / GRID); ib++) {
    for (let ia = Math.floor((a0 - MARGIN) / GRID); ia <= Math.floor((a1 + MARGIN) / GRID); ia++) {
      const k = cellKey(ia, ib), l = grid.get(k);
      if (l) l.push(item);
      else grid.set(k, [item]);
    }
  }
}
const cellAt = (a: number, b: number) => cellKey(Math.floor(a / GRID), Math.floor(b / GRID));

// --- The layout ---

type Gap = { at: number; half: number; h: number };

/** The layout in the campus frame (not yet placed): from the seed. */
/** An integer hash (the same everywhere: the furnishing collides). */
function ihash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

function layout(r: () => number) {
  const H = ATRIUM.half, D = WING.depth, T = ATRIUM.t / 2, wt = WALK.t, W = WALK.half;
  const range = (lh: readonly number[]) => Math.round(lh[0] + (lh[1] - lh[0]) * r());
  const blocks: Block[] = [], halls: Hall[] = [], walls: Wall[] = [], pyramids: Pyramid[] = [];
  const furniture: Furn[] = [], floors: Floor[] = [], balconies: Box[] = [];
  pyramids.push({ a: 0, b: 0, half: H, y: ATRIUM.h, h: ATRIUM.pyramid, grid: ATRIUM.grid, ring: true });

  // A wing: cut in two along its length, three storeys by the atrium, the far part two or three (stepping down).
  // `toward`: +1 or -1 along `axis` away from the atrium.
  const wing = (axis: 'a' | 'b', toward: number, from: number, c0: number, c1: number, lobby: boolean) => {
    const len = range([WING.min, WING.max]), cut = Math.round(len * (0.45 + 0.25 * r()));
    const farTop = storeys(r() < 0.55 ? 2 : 3);
    const part = (s0: number, s1: number, top: number) => {
      const p = from + toward * s0, q = from + toward * s1;
      const [l0, l1] = [Math.min(p, q), Math.max(p, q)];
      blocks.push(axis === 'a' ? { a0: l0, a1: l1, b0: c0, b1: c1, top, open: -1 } : { a0: c0, a1: c1, b0: l0, b1: l1, top, open: -1 });
    };
    part(0, cut, storeys(3));
    part(cut, len, farTop);
    if (lobby) {
      const m = from + toward * (len - D / 2), c = (c0 + c1) / 2;
      pyramids.push(axis === 'a'
        ? { a: m, b: c, half: LOBBY.half, y: farTop, h: LOBBY.h, grid: LOBBY.grid, ring: false }
        : { a: c, b: m, half: LOBBY.half, y: farTop, h: LOBBY.h, grid: LOBBY.grid, ring: false });
    }
  };
  // The main building's wings, an L on the windward side: one out into the wind (-a) flush with the atrium's +b corner,
  // one out across it (-b) flush with its -a corner. The dune runs up over the first one's far end.
  wing('a', -1, -H - T, H + T - D, H + T, false);
  const ramp = blocks.length - 1;
  blocks[ramp].open = 0;
  wing('b', -1, -H - T, -H - T, -H - T + D, true);

  // A square of walls round (ca, cb), half width `half`, thickness t, `top` high, with gaps (openings: the side, where
  // along it, half width, the lintel's height over them). The walls across b (a fixed) reach over the corners; the ones
  // along a stop inside them, so no two share a face.
  const square = (ca: number, cb: number, half: number, t: number, top: number, kind: Wall['kind'], gaps: (Gap & { side: number })[]) => {
    const ht = t / 2;
    const run = (side: number, fixed: number, s0: number, s1: number) => {
      const mine = gaps.filter((g) => g.side === side).sort((p, q) => p.at - q.at);
      let s = s0;
      const push = (p: number, q: number, y0: number, k: Wall['kind']) => {
        if (q - p < 1e-6) return;
        walls.push(side < 2
          ? { a0: fixed - ht, a1: fixed + ht, b0: p, b1: q, y0, y1: top, kind: k }
          : { a0: p, a1: q, b0: fixed - ht, b1: fixed + ht, y0, y1: top, kind: k });
      };
      for (const g of mine) {
        push(s, g.at - g.half, -FOOTING, kind);
        push(g.at - g.half, g.at + g.half, g.h, kind === 'glazed' ? 'solid' : kind);
        s = g.at + g.half;
      }
      push(s, s1, -FOOTING, kind);
    };
    run(0, ca - half, cb - half - ht, cb + half + ht);
    run(1, ca + half, cb - half - ht, cb + half + ht);
    run(2, cb - half, ca - half + ht, ca + half - ht);
    run(3, cb + half, ca - half + ht, ca + half - ht);
  };

  // The walkway's stem, from the atrium's lee wall to the junction.
  const stem = range(WALK.stem), A0 = H + T, J = A0 + stem + JUNCTION.half + JUNCTION.t / 2;
  const jo = JUNCTION.half + JUNCTION.t / 2; // the junction's walls' outer faces, from its middle
  const inner = W - wt;
  square(0, 0, H, ATRIUM.t, ATRIUM.h, 'curtain', [{ side: 1, at: 0, half: inner, h: WALK.ceil }]);
  // (Its box takes in its walls, as every footprint does: a gap between two would fill with drifted sand.)
  halls.push({ a0: -H - T, a1: H + T, b0: -H - T, b1: H + T, along: 'a', roofed: false, cols: [] });
  const I = H - T; // its walls' inner faces
  floors.push({ a0: -I, a1: I, b0: -I, b1: I, kind: 'stone' });
  // The dry fountain in its middle: a low rim (the pieces across b reach over the corners, the others stop inside them),
  // a plinth; four round planters round it; the reception desk to one side of the way in from the walkway.
  const F = FOUNTAIN.half, ft = FOUNTAIN.t, fh = FOUNTAIN.h;
  furniture.push(
    { a0: -F, a1: -F + ft, b0: -F, b1: F, y0: 0, y1: fh, kind: 'rim' }, { a0: F - ft, a1: F, b0: -F, b1: F, y0: 0, y1: fh, kind: 'rim' },
    { a0: -F + ft, a1: F - ft, b0: -F, b1: -F + ft, y0: 0, y1: fh, kind: 'rim' }, { a0: -F + ft, a1: F - ft, b0: F - ft, b1: F, y0: 0, y1: fh, kind: 'rim' },
    { a0: -FOUNTAIN.plinthR, a1: FOUNTAIN.plinthR, b0: -FOUNTAIN.plinthR, b1: FOUNTAIN.plinthR, y0: 0, y1: FOUNTAIN.plinthH, kind: 'plinth' },
    { a0: 21.5, a1: 22.5, b0: 3, b1: 11, y0: 0, y1: 1.1, kind: 'desk' },
  );
  for (const pa of [-1, 1]) for (const pb of [-1, 1]) {
    const a = pa * PLANTER.at, b = pb * PLANTER.at, R = PLANTER.r;
    furniture.push({ a0: a - R, a1: a + R, b0: b - R, b1: b + R, y0: 0, y1: PLANTER.h, kind: 'planter' });
  }
  // Balconies round its windward walls (the wings' office floors look out over it), one a storey: an L along -a and -b.
  for (let k = 1; k < 3; k++) {
    const y1 = storeys(k), y0 = y1 - BALCONY.t, d = BALCONY.depth;
    balconies.push({ a0: -I, a1: -I + d, b0: -I, b1: I, y0, y1 }, { a0: -I + d, a1: I, b0: -I, b1: -I + d, y0, y1 });
  }
  // A roofed walkway from (p0) to (p1) along `along`, its middle line at `c`; closed at its far end if `closed`.
  // Its carpet runs back `back` m from p0 (through the doorway's wall) to the floor it opens off.
  const walkway = (along: 'a' | 'b', p0: number, p1: number, c: number, closed: boolean, back: number, salt: number) => {
    const l0 = Math.min(p0, p1), l1 = Math.max(p0, p1), dir = p1 > p0 ? 1 : -1;
    {
      const f0 = p0 - dir * back, f1 = closed ? p1 - dir * wt : p1;
      const [s0, s1] = [Math.min(f0, f1), Math.max(f0, f1)];
      floors.push(along === 'a' ? { a0: s0, a1: s1, b0: c - inner, b1: c + inner, kind: 'carpet' } : { a0: c - inner, a1: c + inner, b0: s0, b1: s1, kind: 'carpet' });
    }
    const hall: Hall = along === 'a'
      ? { a0: l0, a1: l1, b0: c - W, b1: c + W, along, roofed: true, cols: [] }
      : { a0: c - W, a1: c + W, b0: l0, b1: l1, along, roofed: true, cols: [] };
    halls.push(hall);
    // Its sides: glazed, from the pad to the slab.
    const side = (off: number) => along === 'a'
      ? walls.push({ a0: l0, a1: l1, b0: c + off - (off > 0 ? wt : 0), b1: c + off + (off < 0 ? wt : 0), y0: -FOOTING, y1: WALK.slab, kind: 'glazed' })
      : walls.push({ a0: c + off - (off > 0 ? wt : 0), a1: c + off + (off < 0 ? wt : 0), b0: l0, b1: l1, y0: -FOOTING, y1: WALK.slab, kind: 'glazed' });
    side(-W);
    side(W);
    if (closed) {
      // The sealed door at its far end (against the building it leads to).
      const e = p1 > p0 ? l1 - wt : l0, f = e + wt;
      walls.push(along === 'a'
        ? { a0: e, a1: f, b0: c - inner, b1: c + inner, y0: -FOOTING, y1: WALK.slab, kind: 'solid' }
        : { a0: c - inner, a1: c + inner, b0: e, b1: f, y0: -FOOTING, y1: WALK.slab, kind: 'solid' });
    }
    // The columns, a pair every so often, one by each window wall.
    const n = Math.floor((l1 - l0 - 4) / WALK.colEvery);
    for (let i = 1; i <= n; i++) {
      const s = l0 + 2 + i * WALK.colEvery - WALK.colEvery / 2;
      for (const o of [-WALK.colOff, WALK.colOff]) hall.cols.push(along === 'a' ? { a: s, b: c + o } : { a: c + o, b: s });
      // Now and then a loose panel leaning on the glass between two pairs of columns.
      const h = ihash(salt * 977 + i);
      if (i < n && h % 100 < 14) {
        const side = h & 128 ? 1 : -1, m = s + WALK.colEvery / 2 + ((h >> 8) % 3) - 1;
        const w0 = c + side * inner, w1 = w0 - side * 0.7, [x0, x1] = [Math.min(w0, w1), Math.max(w0, w1)];
        furniture.push(along === 'a'
          ? { a0: m - 0.6, a1: m + 0.6, b0: x0, b1: x1, y0: 0, y1: 2.4, kind: 'panel', lean: side }
          : { a0: x0, a1: x1, b0: m - 0.6, b1: m + 0.6, y0: 0, y1: 2.4, kind: 'panel', lean: side });
      }
    }
  };
  walkway('a', A0, J - jo, 0, false, ATRIUM.t, 1);
  // The junction: glass all round, two storeys, the stem in on its -a side, the arms out of its ±b sides, the door out
  // on its +a side; a pyramid over it.
  square(J, 0, JUNCTION.half, JUNCTION.t, JUNCTION.h, 'glazed', [
    { side: 0, at: 0, half: inner, h: WALK.ceil }, { side: 2, at: J, half: inner, h: WALK.ceil },
    { side: 3, at: J, half: inner, h: WALK.ceil }, { side: 1, at: 0, half: JUNCTION.door, h: JUNCTION.doorH },
  ]);
  halls.push({ a0: J - jo, a1: J + jo, b0: -jo, b1: jo, along: 'a', roofed: false, cols: [] });
  const ji = jo - JUNCTION.t; // its walls' inner faces
  floors.push({ a0: J - ji, a1: J + ji, b0: -ji, b1: ji, kind: 'stone' });
  // Benches in its windward corners, the guard's desk and a planter in its lee ones (clear of the ways through).
  furniture.push(
    { a0: J - 9.7, a1: J - 7.3, b0: -8.8, b1: -8.2, y0: 0, y1: 0.45, kind: 'bench' }, { a0: J - 9.7, a1: J - 7.3, b0: 8.2, b1: 8.8, y0: 0, y1: 0.45, kind: 'bench' },
    { a0: J + 7, a1: J + 10, b0: 8.1, b1: 8.9, y0: 0, y1: 1.1, kind: 'desk' },
    { a0: J + 7.3, a1: J + 9.7, b0: -9.7, b1: -7.3, y0: 0, y1: PLANTER.h, kind: 'planter' },
  );
  pyramids.push({ a: J, b: 0, half: JUNCTION.half, y: JUNCTION.h, h: JUNCTION.pyramid, grid: JUNCTION.grid, ring: true });
  // The arms and the office buildings at their ends, a lobby pyramid on each.
  for (const s of [-1, 1]) {
    const arm = range(WALK.arm), w = range(OFFICE.w), d = range(OFFICE.d);
    const b0 = s * jo, b1 = s * (jo + arm);
    walkway('b', b0, b1, J, true, JUNCTION.t, s + 3);
    const near = b1, far = b1 + s * d, top = storeys(r() < 0.6 ? 3 : 2);
    blocks.push({ a0: J - w / 2, a1: J + w / 2, b0: Math.min(near, far), b1: Math.max(near, far), top, open: -1 });
    pyramids.push({ a: J, b: (near + far) / 2, half: OFFICE.lobby, y: top, h: OFFICE.lobbyH, grid: LOBBY.grid, ring: false });
  }
  return { blocks, halls, walls, pyramids, furniture, floors, balconies, ramp, door: { a: J + jo + 15, b: 0 } };
}

type Layout = ReturnType<typeof layout>;

/** The campus placed at (x, y, z) facing (ux, uz): what collides, the solids, the footprints. */
function build(L: Layout, x: number, y: number, z: number, ux: number, uz: number, seed: number): Campus {
  const grid = new Map<number, Capsule[]>(), solids = new Map<number, Box[]>(), allSolids: Box[] = [];
  const cap = (a0: number, b0: number, a1: number, b1: number, r: number, y0: number, top: number) => {
    const da = a1 - a0, db = b1 - b0, len = Math.sqrt(da * da + db * db);
    const c: Capsule = len < 1e-6
      ? { x: a0, z: b0, ax: 1, az: 0, half: 0, r, y0, top }
      : { x: (a0 + a1) / 2, z: (b0 + b1) / 2, ax: da / len, az: db / len, half: len / 2, r, y0, top };
    file(grid, Math.min(a0, a1) - r, Math.max(a0, a1) + r, Math.min(b0, b1) - r, Math.max(b0, b1) + r, c);
  };
  /** A box as a capsule down its long middle line, as thick as the box. */
  const boxCap = (w: Box) => {
    const ta = w.a1 - w.a0, tb = w.b1 - w.b0;
    if (ta >= tb) cap(w.a0 + tb / 2, (w.b0 + w.b1) / 2, w.a1 - tb / 2, (w.b0 + w.b1) / 2, tb / 2, w.y0, w.y1);
    else cap((w.a0 + w.a1) / 2, w.b0 + ta / 2, (w.a0 + w.a1) / 2, w.b1 - ta / 2, ta / 2, w.y0, w.y1);
  };
  const solid = (s: Box) => {
    allSolids.push(s);
    file(solids, s.a0, s.a1, s.b0, s.b1, s);
  };
  // The blocks: each side (inset by a wall's half thickness; the parapet over the roof, not where the ramp's sand buries
  // it), solid through.
  const R = 0.3;
  for (const k of L.blocks) {
    const a0 = k.a0 + R, a1 = k.a1 - R, b0 = k.b0 + R, b1 = k.b1 - R;
    const t = (side: number) => k.top + (k.open === side ? 0 : PARAPET);
    cap(a0, b0, a0, b1, R, -FOOTING, t(0));
    cap(a1, b0, a1, b1, R, -FOOTING, t(1));
    cap(a0, b0, a1, b0, R, -FOOTING, t(2));
    cap(a0, b1, a1, b1, R, -FOOTING, t(3));
    solid({ a0: k.a0, a1: k.a1, b0: k.b0, b1: k.b1, y0: -FOOTING, y1: k.top + PARAPET });
  }
  // The walls (the atrium's and the junction's up to their pyramids' apexes: you don't walk up the glass).
  for (const w of L.walls) {
    const p = L.pyramids.find((q) => q.ring && w.a0 >= q.a - q.half - 1 && w.a1 <= q.a + q.half + 1 && w.b0 >= q.b - q.half - 1 && w.b1 <= q.b + q.half + 1);
    boxCap({ ...w, y1: p ? p.y + p.h : w.y1 });
    solid(w);
  }
  // The walkway's roofs (shots, shade) and columns.
  for (const h of L.halls) {
    if (h.roofed) solid({ a0: h.a0, a1: h.a1, b0: h.b0, b1: h.b1, y0: WALK.ceil, y1: WALK.top });
    for (const c of h.cols) {
      cap(c.a, c.b, c.a, c.b, WALK.colR, -FOOTING, WALK.ceil);
      solid({ a0: c.a - WALK.colR, a1: c.a + WALK.colR, b0: c.b - WALK.colR, b1: c.b + WALK.colR, y0: -FOOTING, y1: WALK.ceil });
    }
  }
  // The furniture (round things as a round capsule, the rest down their long middle line), the balconies (shots and
  // shade only: out of reach).
  for (const f of L.furniture) {
    if (f.kind === 'planter' || f.kind === 'plinth') cap((f.a0 + f.a1) / 2, (f.b0 + f.b1) / 2, (f.a0 + f.a1) / 2, (f.b0 + f.b1) / 2, (f.a1 - f.a0) / 2, -1, f.y1);
    else boxCap({ ...f, y0: -1 });
    solid(f);
  }
  for (const k of L.balconies) solid(k);
  // Round the lobby pyramids on the roofs.
  for (const p of L.pyramids) {
    if (p.ring) continue;
    const s = p.half;
    cap(p.a - s, p.b - s, p.a + s, p.b - s, R, p.y, p.y + p.h);
    cap(p.a - s, p.b + s, p.a + s, p.b + s, R, p.y, p.y + p.h);
    cap(p.a - s, p.b - s, p.a - s, p.b + s, R, p.y, p.y + p.h);
    cap(p.a + s, p.b - s, p.a + s, p.b + s, R, p.y, p.y + p.h);
  }
  const footprints = [...L.blocks, ...L.halls].map((k) => ({ a0: k.a0, a1: k.a1, b0: k.b0, b1: k.b1 }));
  let extent = 0;
  for (const f of footprints) {
    for (const a of [f.a0, f.a1]) for (const b of [f.b0, f.b1]) extent = Math.max(extent, Math.sqrt(a * a + b * b));
  }
  return {
    x, y, z, ux, uz, seed, blocks: L.blocks, halls: L.halls, walls: L.walls, pyramids: L.pyramids,
    furniture: L.furniture, floors: L.floors, balconies: L.balconies, ramp: L.ramp, door: L.door,
    extent, reach: extent + PAD + PAD_BLEND, grid, solids, allSolids, footprints,
  };
}

// --- Placement ---

/** Where it stands in the dev test lab (shared/lab.ts), behind the spawn, on the lab's floor (LAB_FLOOR_Y): far enough
 *  back that its walkway (towards +z, downwind) stops short of the lab's rows. */
export const LAB_CAMPUS = { x: 0, y: 0, z: -720 };

function place(): Campus | null {
  const r = mulberry32(Math.imul(WORLD_SEED, 0x9e3779b1) ^ 0xca3b05);
  // Turned with the wind, give or take: +a downwind.
  const k = (r() - 0.5) * 0.8;
  let ux = WIND.x - WIND.z * k, uz = WIND.z + WIND.x * k;
  const l = Math.sqrt(ux * ux + uz * uz);
  ux /= l;
  uz /= l;
  const L = layout(r), seed = r();
  if (LAB) return build(L, LAB_CAMPUS.x, LAB_CAMPUS.y, LAB_CAMPUS.z, ux, uz, seed);
  // Where to sample the dunes: the footprints and their pad (every 24 m), and further out for the biomes (every 48 m).
  const pts: [number, number][] = [], far: [number, number][] = [];
  const foot = [...L.blocks, ...L.halls];
  const near = (a: number, b: number, m: number) => foot.some((f) => a > f.a0 - m && a < f.a1 + m && b > f.b0 - m && b < f.b1 + m);
  for (let b = -CAMPUS_REACH; b <= CAMPUS_REACH; b += 24) {
    for (let a = -CAMPUS_REACH; a <= CAMPUS_REACH; a += 24) {
      if (near(a, b, PAD)) pts.push([a * ux - b * uz, a * uz + b * ux]);
      else if ((a / 24) % 2 === 0 && (b / 24) % 2 === 0 && near(a, b, PAD + PAD_BLEND)) far.push([a * ux - b * uz, a * uz + b * ux]);
    }
  }
  let reach = 0;
  for (const [px, pz] of [...pts, ...far]) reach = Math.max(reach, Math.sqrt(px * px + pz * pz));
  // About a seeded bearing, the highest even ground: tries scattered over a sector of the ring; if none of them will
  // do (a sector of mud flats and canyons), anywhere on the ring, and at last the most even ground found.
  const [bx, bz] = unit2(r);
  let best: { x: number; y: number; z: number } | null = null, bestScore = -Infinity;
  let even: { x: number; y: number; z: number } | null = null, evenRange = Infinity;
  for (let tries = 0; tries < 160 && !(tries >= 40 && best); tries++) {
    const d = CAMPUS_MIN_R + (CAMPUS_MAX_R - CAMPUS_MIN_R) * r();
    let dx: number, dz: number;
    if (tries < 40) {
      const s = (r() - 0.5) * 0.7; // across the bearing (~±20°)
      dx = bx - bz * s;
      dz = bz + bx * s;
    } else [dx, dz] = unit2(r);
    const dl = Math.sqrt(dx * dx + dz * dz);
    dx /= dl;
    dz /= dl;
    const x = Math.round(ORIGIN.x + dx * d), z = Math.round(ORIGIN.z + dz * d);
    if (solarWithin(x, z, reach)) continue;
    let bad = false;
    for (const [px, pz] of [...pts, ...far]) {
      if (noCampus(x + px, z + pz)) {
        bad = true;
        break;
      }
    }
    if (bad) continue;
    let lo = Infinity, hi = -Infinity, sum = 0;
    for (const [px, pz] of pts) {
      const h = duneHeight(x + px, z + pz, WORLD_SEED, 0);
      lo = Math.min(lo, h);
      hi = Math.max(hi, h);
      sum += h;
    }
    const y = sum / pts.length;
    if (hi - lo < evenRange) {
      evenRange = hi - lo;
      even = { x, y: Math.round(y * 100) / 100, z };
    }
    if (hi - lo >= MAX_RANGE) continue;
    // High (so the pyramid shows over the dunes) and even (less cut and fill).
    const score = HEIGHT_WORTH * y - (hi - lo);
    if (score > bestScore) {
      bestScore = score;
      best = { x, y: Math.round(y * 100) / 100, z };
    }
  }
  const at = best ?? even;
  return at && build(L, at.x, at.y, at.z, ux, uz, seed);
}

let placed: Campus | null | undefined;
/** The world's campus (null in the rare world with no ground for it). */
export function campus(): Campus | null {
  if (placed === undefined) placed = place();
  return placed;
}

/** The campus if world (x, z) is within `margin` m of its reach, else null. */
function campusNear(x: number, z: number, margin: number): Campus | null {
  const c = campus();
  if (!c) return null;
  const dx = x - c.x, dz = z - c.z, m = c.reach + margin;
  return dx * dx + dz * dz < m * m ? c : null;
}

/** True if the campus or its pad may reach within `r` of (x, z): keeps rocks, shelters, scrap, wrecks, crash sites, stones
 *  and radio towers off it. */
export function campusWithin(x: number, z: number, r: number): boolean {
  return campusNear(x, z, r) !== null;
}

/** Campus-frame (a, b) of world (x, z). */
export function campusLocal(c: Campus, x: number, z: number): [number, number] {
  const dx = x - c.x, dz = z - c.z;
  return [dx * c.ux + dz * c.uz, dz * c.ux - dx * c.uz];
}
/** World offset (from the atrium's middle) of campus-frame (a, b). */
export function campusToWorld(c: Campus, a: number, b: number): [number, number] {
  return [c.ux * a - c.uz * b, c.uz * a + c.ux * b];
}

// --- Terrain ---

/** Distance (m) from campus-frame (a, b) to a footprint (0 inside), and the outward direction's a part (the wind comes
 *  from -a: -na is how windward the nearest side is). */
function boxOut(a: number, b: number, a0: number, a1: number, b0: number, b1: number): [number, number] {
  const da = a < a0 ? a - a0 : a > a1 ? a - a1 : 0, db = b < b0 ? b - b0 : b > b1 ? b - b1 : 0;
  const d = Math.sqrt(da * da + db * db);
  return [d, d > 1e-9 ? da / d : 0];
}

/** Terrain height with the campus's pad: `h` graded flat round the buildings, blended back into the dunes, with sand
 *  drifted against the windward walls and the dune up over one wing's end. */
export function withCampusPad(x: number, z: number, h: number): number {
  const c = campusNear(x, z, 0);
  if (!c) return h;
  const [a, b] = campusLocal(c, x, z);
  // Uneven drifts: a slow noise along the walls.
  const lumpy = 0.65 + 0.7 * vnoise(a * 0.045 + 3.1, b * 0.045 - 1.7, WORLD_SEED + 977);
  let near = Infinity, drift = 0;
  for (const f of c.footprints) {
    const [d, na] = boxOut(a, b, f.a0, f.a1, f.b0, f.b1);
    if (d < near) near = d;
    if (d > 0 && d < DRIFT.r && na < 0) {
      const t = 1 - d / DRIFT.r;
      drift = Math.max(drift, DRIFT.h * lumpy * -na * t * t);
    }
  }
  if (near <= 0) return c.y; // under a building or in a hall (their floors)
  // The dune up over the ramp block's far end: from its full height at the wall down to the pad RAMP.r out, rounded
  // off past the wing's sides.
  const k = c.blocks[c.ramp];
  if (a < k.a0 && a > k.a0 - RAMP.r) {
    const side = Math.max(0, k.b0 - b, b - k.b1);
    if (side < RAMP.side) {
      const t = (a - (k.a0 - RAMP.r)) / RAMP.r, w = 1 - ss(side / RAMP.side);
      drift = Math.max(drift, k.top * t * (0.85 + 0.15 * t) * w);
    }
  }
  let g = h;
  if (near < PAD) g = c.y;
  else if (near < PAD + PAD_BLEND) g = c.y + (h - c.y) * ss((near - PAD) / PAD_BLEND);
  return Math.max(g, c.y + drift);
}

// --- Collision ---

const q = { x: 0, z: 0, vx: 0, vz: 0 };

/**
 * Collide a player (world position p, moved in place, velocity absorbed) with the campus's walls and columns: `y`/`prevY`
 * are the feet heights (world) this and last tick. Returns the height (world) of what the player stands on (a wall's
 * top: the roof's edge where the ramp's sand meets it), or -Infinity.
 */
export function collideCampus(p: { x: number; z: number; vx: number; vz: number }, y: number, prevY: number, radius: number, height: number, stepUp: number): number {
  const c = campus();
  if (!c) return -Infinity;
  const dx = p.x - c.x, dz = p.z - c.z, m = c.extent + 4;
  if (dx * dx + dz * dz > m * m) return -Infinity;
  // Into the campus frame (velocity too), collide, and back.
  q.x = dx * c.ux + dz * c.uz;
  q.z = dz * c.ux - dx * c.uz;
  const caps = c.grid.get(cellAt(q.x, q.z));
  if (!caps) return -Infinity;
  q.vx = p.vx * c.ux + p.vz * c.uz;
  q.vz = p.vz * c.ux - p.vx * c.uz;
  const feet = Math.max(y, prevY) - c.y, head = Math.min(y, prevY) - c.y + height;
  const support = collideCapsules(q, caps, feet, head, radius, stepUp, -Infinity);
  p.x = c.x + c.ux * q.x - c.uz * q.z;
  p.z = c.z + c.uz * q.x + c.ux * q.z;
  p.vx = c.ux * q.vx - c.uz * q.vz;
  p.vz = c.uz * q.vx + c.ux * q.vz;
  return support === -Infinity ? support : support + c.y;
}

const inside = (a: number, b: number, f: { a0: number; a1: number; b0: number; b1: number }) => a >= f.a0 && a <= f.a1 && b >= f.b0 && b <= f.b1;

/** The roofs (the blocks', the walkway's) as ground (world height) for feet that were on them (at or above, `prevY`),
 *  else -Infinity. */
export function campusGround(x: number, z: number, prevY: number): number {
  const c = campusNear(x, z, 0);
  if (!c) return -Infinity;
  const [a, b] = campusLocal(c, x, z), feet = prevY - c.y;
  let g = -Infinity;
  for (const k of c.blocks) if (k.top > g && feet >= k.top - 0.3 && inside(a, b, k)) g = k.top;
  for (const h of c.halls) if (h.roofed && WALK.top > g && feet >= WALK.top - 0.3 && inside(a, b, h)) g = WALK.top;
  return g === -Infinity ? g : c.y + g;
}

/** Highest the feet may go at world (x, z) for a player of this height whose feet were at `prevY`, or Infinity: under the
 *  walkway's ceiling. */
export function campusCeiling(x: number, z: number, prevY: number, height: number): number {
  const c = campusNear(x, z, 0);
  if (!c) return Infinity;
  const [a, b] = campusLocal(c, x, z), feet = prevY - c.y;
  if (feet >= WALK.ceil) return Infinity;
  for (const h of c.halls) if (h.roofed && inside(a, b, h)) return c.y + WALK.ceil - height;
  return Infinity;
}

const inBox = (a: number, y: number, b: number, s: Box) => a >= s.a0 && a <= s.a1 && b >= s.b0 && b <= s.b1 && y >= s.y0 && y <= s.y1;

/** What a shot meets at world (x, y, z) at the campus: true in a building, a wall (its glass too), the walkway's roof or
 *  a column, null elsewhere (the pyramids' glass lets it through). */
export function campusSolid(x: number, y: number, z: number): boolean | null {
  const c = campusNear(x, z, 0);
  if (!c) return null;
  const [a, b] = campusLocal(c, x, z), ly = y - c.y;
  for (const s of c.solids.get(cellAt(a, b)) ?? []) if (inBox(a, ly, b, s)) return true;
  return null;
}

/** Near something thin (a wall, a column: shots step finely there; the buildings are thick enough for the coarse step). */
export function nearCampus(x: number, z: number): boolean {
  const c = campusNear(x, z, 0);
  if (!c) return false;
  const [a, b] = campusLocal(c, x, z), m = 1.5;
  for (const s of c.solids.get(cellAt(a, b)) ?? []) {
    const thin = Math.min(s.a1 - s.a0, s.b1 - s.b0) < 3;
    if (thin && a > s.a0 - m && a < s.a1 + m && b > s.b0 - m && b < s.b1 + m) return true;
  }
  return false;
}

/** Too close to the buildings, walls or columns to put something up (margin m round them), at world (x, z). Inside the
 *  halls the floor is free. */
export function campusBlocked(x: number, z: number, margin: number): boolean {
  const c = campusNear(x, z, margin);
  if (!c) return false;
  const [a, b] = campusLocal(c, x, z);
  for (const s of c.solids.get(cellAt(a, b)) ?? []) {
    if (s.y0 > 2) continue; // a lintel, a roof: over the floor
    if (a > s.a0 - margin && a < s.a1 + margin && b > s.b0 - margin && b < s.b1 + margin) return true;
  }
  return false;
}

// --- Shade ---

/** Ray (campus frame, from (oa, oy, ob) along (da, dy, db)) against a box, within maxT: a slab test. */
function hitsBox(oa: number, oy: number, ob: number, da: number, dy: number, db: number, s: Box, maxT: number): boolean {
  let t0 = 0, t1 = maxT;
  const slab = (o: number, v: number, lo: number, hi: number) => {
    if (Math.abs(v) < 1e-9) return o >= lo && o <= hi;
    let ta = (lo - o) / v, tb = (hi - o) / v;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    return t0 <= t1;
  };
  return slab(oa, da, s.a0, s.a1) && slab(oy, dy, s.y0, s.y1) && slab(ob, db, s.b0, s.b1);
}

/** Do the campus's buildings (the blocks, walls, the walkway's roof) shade world (ox, oy, oz) from the sun along
 *  (dx, dy, dz) within maxT m? The pyramids' glass doesn't; the walls' does a little (counted as wall). */
export function campusShades(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): boolean {
  const c = campus();
  if (!c) return false;
  const ex = ox - c.x, ez = oz - c.z, m = c.extent + maxT;
  if (ex * ex + ez * ez > m * m) return false;
  const [oa, ob] = campusLocal(c, ox, oz), ly = oy - c.y;
  const da = dx * c.ux + dz * c.uz, db = dz * c.ux - dx * c.uz;
  for (const s of c.allSolids) if (hitsBox(oa, ly, ob, da, dy, db, s, maxT)) return true;
  return false;
}
