// The campus (docs/campus.md): a long, low, white 1980s office complex far out in the desert, one per world, half
// drowned in dunes. The main building is a square ring of offices, three storeys, round an atrium under a great glass
// pyramid: an arcade round the atrium's floor with rooms behind it (a staff restaurant, offices, meeting rooms, a
// library), galleries over it on each floor, a grand stair up to the first. Two office wings run out from it in an L on
// its windward side; the ground floor of one is an open-plan office you walk into from the atrium building. From its
// lee side a long glazed walkway runs downwind to the entrance pavilion (two storeys of glass under a small pyramid):
// you come in through its porch, past reception and a security line, and the walkway branches there in a T, two arms
// out to two more office buildings, sealed, a lobby pyramid on each one's roof. The windward walls are buried to their
// first-floor windows, and a dune runs up over a wing's end so you can walk onto its roof.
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
/** The atrium building: a square ring of offices three storeys high round the atrium, the great pyramid over it. `half`:
 *  the atrium's open middle (the void; the pyramid's foot stands on its edge, on a ring of columns); `gallery`: the arcade
 *  round it on the ground floor and the galleries over that, open to the void; `ring`: the offices behind them (the
 *  corners are stair cores, as deep as the ring). `h` its roof (the pyramid's foot), the pyramid's height over it (the
 *  Louvre's ~50° slope; bigger than any real one, so it shows over the dunes), the diamond grid's divisions along its foot;
 *  the columns round the void (radius, how many bays a side). */
export const ATRIUM = { half: 40, gallery: 5, ring: 13, h: storeys(3), pyramid: 48, grid: 22, colR: 0.45, bays: 9 };
/** The ground-floor rooms: the hung ceiling, the floor slab over it (the block above starts there), a partition's, the
 *  outer wall's and the shopfront's (onto the arcade) thickness, a door's height. */
export const ROOM = { ceil: 3.4, slab: 3.6, wall: 0.2, outer: 0.4, shop: 0.3, doorH: 2.4 };
/** A wing's depth (m) and its length range. */
export const WING = { depth: 28, min: 100, max: 150 };
/** The walkway: half its width (m, outside), its walls' thickness, the ceiling's height, the roof slab's underside (over
 *  the ceiling's plenum) and top; its stem's and arms' length ranges; its columns, a pair every so often, one by each
 *  window wall: radius, spacing, and how far off the middle (~0.8 m clear of the glass). */
export const WALK = { half: 6, t: 0.4, ceil: storeys(1), slab: 4.5, top: 5.4, stem: [200, 280], arm: [120, 180], colR: 0.32, colEvery: 9, colOff: 4.5 };
/** The entrance pavilion at the walkway's far end: half its width (a square), two storeys of glass, the pyramid over it.
 *  The arms leave its sides `arm` m back from its middle (behind the security line, `gates` m forward of it). The porch
 *  (a draught lobby) stands out of its front: how deep, half its width, its ceiling, slab and roof; the outer door (half
 *  width, height). */
export const ENTRANCE = {
  half: 20, t: 0.4, h: storeys(2), pyramid: 24, grid: 10, arm: 8, gates: 3,
  porch: 6, porchHalf: 4.2, porchCeil: 3, porchSlab: 3.3, porchTop: 3.9, door: 1.8, doorH: 2.6,
};
/** An office building at an arm's end: width (along a) and depth ranges, its lobby pyramid's half width and height. */
export const OFFICE = { w: [100, 130], d: [60, 80], lobby: 12, lobbyH: 13 };
/** A lobby pyramid on a wing's roof. */
export const LOBBY = { half: 10, h: 11, grid: 6 };
/** Drifts against the windward walls: height at the wall (to the first-floor windows), how far out they run (m). */
export const DRIFT = { h: 2.6, r: 26 };
/** The atrium's pool on its long axis (half length along a, half width, its rim's thickness and height: low enough to
 *  step over), the two plinths in it (radius, height, how far from the middle); the planters in two rows down the axis
 *  (radius, height, the rows' offset, spacing, how many a row); the galleries round the void (slab thickness, the
 *  balustrade's height, and the height it holds you to: you can't hop it). */
export const FOUNTAIN = { a: 14, b: 5, t: 0.4, h: 0.3, plinthR: 0.7, plinthH: 1.6, plinthAt: 7 };
export const PLANTER = { r: 1.4, h: 0.8, row: 14, every: 9, n: 7 };
export const BALCONY = { t: 0.35, rail: 1.1, hold: 2.1 };
/** The atrium's grand stair, from its floor up to the first-floor gallery at the void's windward edge: half its width,
 *  risers a flight (two flights), a tread's going, the landing between, the cheeks' thickness. */
export const STAIR = { half: 3.2, n: 12, going: 0.32, landing: 2.4, cheek: 0.15 };
/** The dune up over one wing's end: how far out it starts (m), half width past the wing's sides. */
export const RAMP = { r: 58, side: 5 };
/** The flat pad round the buildings (m from their walls) and how far it blends back into the dunes. */
export const PAD = 20, PAD_BLEND = 90;
/** The atrium building's outer half width. */
const RING_OUT = ATRIUM.half + ATRIUM.gallery + ATRIUM.ring;
/** Furthest any campus's walls stand from its atrium's middle (m), and the furthest any campus reaches. */
const EXTENT_MAX = Math.sqrt((RING_OUT + WALK.stem[1] + 2 * ENTRANCE.half + ENTRANCE.porch + OFFICE.w[1] / 2 + 4) ** 2
  + (ENTRANCE.half + WALK.arm[1] + OFFICE.d[1] + 2) ** 2);
export const CAMPUS_REACH = EXTENT_MAX + PAD + PAD_BLEND;
/** Most cut or fill the pad may need (m of dune height range under the buildings and their pad). */
const MAX_RANGE = 36;
/** The dunes round it are big: how much a metre of height is worth against a metre of cut and fill in choosing its spot. */
const HEIGHT_WORTH = 1.5;
/** How deep the walls go under the pad (m): a dig at their foot finds more wall. */
export const FOOTING = 8;

/** A box in the campus frame: a0..a1 along, b0..b1 across, y0..y1 over the pad. */
export type Box = { a0: number; a1: number; b0: number; b1: number; y0: number; y1: number };
/** A side of a box: 0 -a, 1 +a, 2 -b, 3 +b. */
type Side = 0 | 1 | 2 | 3;
/** A solid block of a building (or a section of one): its footprint, its underside (under the pad, or over the rooms of
 *  a ground floor you walk in), its roof's height over the pad, and the sides (bits 1 << Side) with no parapet: where it
 *  meets another block, or where the ramp's sand buries it. */
export type Block = { a0: number; a1: number; b0: number; b1: number; y0: number; top: number; bare: number };
/** A glass pyramid: its middle, half width, foot height and height over its foot, its grid's divisions, and whether it
 *  stands on a ring beam over a void (the atrium's, the entrance's) rather than on a roof. */
export type Pyramid = { a: number; b: number; half: number; y: number; h: number; grid: number; ring: boolean };
/** A wall: its box, how it's drawn ('glazed' real windows, a band a storey from `lo` to `hi` over its floor; 'solid'
 *  white panels; 'inner' plaster, a wall between rooms). */
export type Wall = Box & { kind: 'glazed' | 'solid' | 'inner'; lo?: number; hi?: number };
/** A space you walk in: its box (outside), its long axis, its ceiling over the pad (0: open up, into a pyramid or under
 *  a gallery), its own roof slab's underside and top (0: none, a block is over it), the columns down it (campus frame)
 *  with their radius and height. */
export type Hall = {
  a0: number; a1: number; b0: number; b1: number; along: 'a' | 'b';
  ceil: number; slab: number; top: number; cols: { a: number; b: number }[]; colR: number; colH: number;
};
/** Something standing on a floor (campus frame): its box. Round ones (planters, the pool's plinths) fill a cylinder in it;
 *  a panel leans against the wall `lean` (+1/-1) across its long side. */
export type Furn = Box & {
  kind: 'rim' | 'desk' | 'reception' | 'bench' | 'panel' | 'planter' | 'plinth' | 'partition' | 'cabinet' | 'shelf' | 'table'
    | 'counter' | 'gate' | 'screen';
  lean?: number;
};
/** A floor's finish over the pad: stone (the atrium, the entrance), carpet (the walkways, the offices), tiles (the
 *  restaurant, its kitchen). */
export type Floor = { a0: number; a1: number; b0: number; b1: number; kind: 'stone' | 'carpet' | 'tile' };
/** A gallery or mezzanine slab, open on one side (`rail`) to a void, a balustrade along it from r0 to r1 (along that
 *  side) but for a gap (where a stair arrives). */
export type Balcony = Box & { rail: Side; r0: number; r1: number; gap?: [number, number] };
/** A straight stair along a, from the pad up `rise` m: its footprint, the side its top is at (0 -a, 1 +a), two flights
 *  of `n` risers, a tread's going and the landing between them. */
export type Stair = { a0: number; a1: number; b0: number; b1: number; up: 0 | 1; rise: number; n: number; going: number; landing: number };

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
  /** The galleries round the atrium (the first floor's you walk on) and the entrance's mezzanine. */
  balconies: Balcony[];
  stairs: Stair[];
  /** The block whose far end the dune runs up over. */
  ramp: number;
  /** Outside the entrance's porch (campus frame): the way in. */
  door: { a: number; b: number };
  /** The entrance pavilion's middle (along a) and the arms' middle line. */
  entrance: number; arms: number;
  /** Furthest its walls stand from the atrium's middle, and its reach (pad and blend). */
  extent: number; reach: number;
  /** What collides (campus frame), by grid cell. */
  grid: Map<number, Capsule[]>;
  /** What stops shots (campus frame boxes), by grid cell, and what casts shade (all but the low furniture). */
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

/** An opening in a wall: where along it, half its width, the lintel's height over it. */
type Gap = { at: number; half: number; h: number };

/** An integer hash (the same everywhere: the furnishing collides). */
function ihash(n: number): number {
  let h = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The stair's tread height (over the pad) at `a` along it: the flights' steps and the landing between. */
export function stairAt(s: Stair, a: number): number {
  const d = s.up === 0 ? s.a1 - a : a - s.a0, r = s.rise / (2 * s.n), f = s.n * s.going;
  if (d <= 0) return 0;
  if (d < f) return (Math.floor(d / s.going) + 1) * r;
  if (d < f + s.landing) return s.n * r;
  return Math.min(2 * s.n, s.n + Math.floor((d - f - s.landing) / s.going) + 1) * r;
}

/** The layout in the campus frame (not yet placed): from the seed. */
function layout(r: () => number) {
  const H = ATRIUM.half, G = H + ATRIUM.gallery, O = RING_OUT, D = WING.depth, wt = WALK.t, W = WALK.half, TOP = ATRIUM.h;
  const range = (lh: readonly number[]) => Math.round(lh[0] + (lh[1] - lh[0]) * r());
  const blocks: Block[] = [], halls: Hall[] = [], walls: Wall[] = [], pyramids: Pyramid[] = [];
  const furniture: Furn[] = [], floors: Floor[] = [], balconies: Balcony[] = [], stairs: Stair[] = [];
  const hall = (a0: number, a1: number, b0: number, b1: number, along: 'a' | 'b', ceil: number, slab = 0, top = 0): Hall => {
    const h: Hall = { a0, a1, b0, b1, along, ceil, slab, top, cols: [], colR: WALK.colR, colH: ceil };
    halls.push(h);
    return h;
  };
  const put = (kind: Furn['kind'], a0: number, a1: number, b0: number, b1: number, y1: number, lean?: number) => {
    const f: Furn = { a0: Math.min(a0, a1), a1: Math.max(a0, a1), b0: Math.min(b0, b1), b1: Math.max(b0, b1), y0: 0, y1, kind };
    if (lean) f.lean = lean;
    furniture.push(f);
  };

  /** A straight wall along `along` ('a': its b fixed) from s0 to s1, centred on `fixed`, `t` thick, from its footing to
   *  y1, with openings (a lintel over each up to y1: panels in a glazed wall). `band`: its windows over the floor. */
  const wall = (along: 'a' | 'b', fixed: number, s0: number, s1: number, t: number, y1: number, kind: Wall['kind'], gaps: Gap[] = [], band?: [number, number]) => {
    const ht = t / 2;
    const push = (p: number, q: number, y0: number, k: Wall['kind']) => {
      if (q - p < 1e-6 || y1 - y0 < 1e-6) return;
      const w: Wall = along === 'a'
        ? { a0: p, a1: q, b0: fixed - ht, b1: fixed + ht, y0, y1, kind: k }
        : { a0: fixed - ht, a1: fixed + ht, b0: p, b1: q, y0, y1, kind: k };
      if (band && k === 'glazed') {
        w.lo = band[0];
        w.hi = band[1];
      }
      walls.push(w);
    };
    let s = s0;
    for (const g of [...gaps].sort((p, q) => p.at - q.at)) {
      push(s, g.at - g.half, -FOOTING, kind);
      push(g.at - g.half, g.at + g.half, g.h, kind === 'glazed' ? 'solid' : kind);
      s = g.at + g.half;
    }
    push(s, s1, -FOOTING, kind);
  };
  // A square of walls round (ca, cb), half width `half`, thickness t, `top` high, with openings on its sides. The walls
  // across b (a fixed) reach over the corners; the ones along a stop inside them, so no two share a face.
  const square = (ca: number, cb: number, half: number, t: number, top: number, kind: Wall['kind'], gaps: (Gap & { side: Side })[]) => {
    const ht = t / 2, on = (side: Side) => gaps.filter((g) => g.side === side);
    wall('b', ca - half, cb - half - ht, cb + half + ht, t, top, kind, on(0));
    wall('b', ca + half, cb - half - ht, cb + half + ht, t, top, kind, on(1));
    wall('a', cb - half, ca - half + ht, ca + half - ht, t, top, kind, on(2));
    wall('a', cb + half, ca - half + ht, ca + half - ht, t, top, kind, on(3));
  };

  // A wing: cut in two along its length, three storeys by the atrium building, the far part two or three (stepping down).
  // `toward`: +1 or -1 along `axis` away from it. `open`: the near part's ground floor is an open-plan office you walk in.
  const wing = (axis: 'a' | 'b', toward: number, from: number, c0: number, c1: number, lobby: boolean, bare: number, open: boolean) => {
    const len = range([WING.min, WING.max]), cut = Math.round(len * (0.45 + 0.25 * r()));
    const farTop = storeys(r() < 0.55 ? 2 : 3);
    const span = (s0: number, s1: number): [number, number] => {
      const p = from + toward * s0, q = from + toward * s1;
      return [Math.min(p, q), Math.max(p, q)];
    };
    const part = (s0: number, s1: number, y0: number, top: number, bare: number) => {
      const [l0, l1] = span(s0, s1);
      blocks.push(axis === 'a' ? { a0: l0, a1: l1, b0: c0, b1: c1, y0, top, bare } : { a0: c0, a1: c1, b0: l0, b1: l1, y0, top, bare });
    };
    part(0, cut, open ? ROOM.slab : -FOOTING, storeys(3), bare);
    part(cut, len, -FOOTING, farTop, 0);
    if (lobby) {
      const m = from + toward * (len - D / 2), c = (c0 + c1) / 2;
      pyramids.push(axis === 'a'
        ? { a: m, b: c, half: LOBBY.half, y: farTop, h: LOBBY.h, grid: LOBBY.grid, ring: false }
        : { a: c, b: m, half: LOBBY.half, y: farTop, h: LOBBY.h, grid: LOBBY.grid, ring: false });
    }
    if (open && axis === 'b') openOffice(c0, c1, ...span(0, cut), toward);
  };

  // The office wing's ground floor (along b, from the atrium building at `toward`'s far end): ribbon windows down both
  // sides, a plaster wall where the sealed far part starts, columns in two rows, pods of four desks between them (a low
  // partition down the middle and across the ends), filing cabinets by the windows, a wide aisle down the middle.
  const openOffice = (a0: number, a1: number, b0: number, b1: number, toward: number) => {
    const ot = ROOM.outer, near = toward < 0 ? b1 : b0, far = toward < 0 ? b0 : b1;
    wall('b', a0 + ot / 2, b0, b1, ot, ROOM.slab, 'glazed', [], [1.1, 2.9]);
    wall('b', a1 - ot / 2, b0, b1, ot, ROOM.slab, 'glazed', [], [1.1, 2.9]);
    wall('a', far - toward * ROOM.wall / 2, a0 + ot, a1 - ot, ROOM.wall, ROOM.slab, 'inner');
    const h = hall(a0, a1, b0, b1, 'b', ROOM.ceil);
    h.colR = 0.35;
    floors.push({ a0, a1, b0, b1, kind: 'carpet' });
    const rows = [a0 + 9, a1 - 9];
    for (let i = 0; ; i++) {
      const col = near + toward * (4.5 + 9 * i), mid = col + toward * 4.5;
      if (toward * (far - col) < 3) break;
      for (const x of rows) h.cols.push({ a: x, b: col });
      if (toward * (far - mid) < 3) continue;
      for (const [j, x] of rows.entries()) {
        const hh = ihash(i * 31 + j * 7 + 5);
        if (hh % 10 === 0) continue; // a bay emptied
        for (const e of [-1, 1]) for (const f of [-1, 1]) put('desk', x + e * 0.03, x + e * 0.83, mid + f * 0.02, mid + f * 1.6, 0.75);
        put('partition', x - 0.03, x + 0.03, mid - 1.62, mid + 1.62, 1.3);
        for (const f of [-1, 1]) put('partition', x - 0.85, x + 0.85, mid + f * 1.62, mid + f * 1.68, 1.3);
        // Cabinets by the window behind it.
        const wx = x < (a0 + a1) / 2 ? a0 + ot : a1 - ot, dir = x < (a0 + a1) / 2 ? 1 : -1;
        for (let k = 0; k < hh % 3; k++) put('cabinet', wx + dir * 0.05, wx + dir * 0.65, mid - 2 + k * 0.6, mid - 1.5 + k * 0.6, 1.3);
      }
    }
  };

  // The windward wings, an L: one out into the wind (-a) flush with the atrium building's +b side, sealed (the dune runs up
  // over its far end); one out across it (-b) flush with its -a side, its ground floor open to the atrium building.
  wing('a', -1, -O, O - D, O, false, 1 << 1, false);
  const ramp = blocks.length - 1;
  blocks[ramp].bare |= 1;
  wing('b', -1, -O, -O, -O + D, true, 1 << 3, true);

  // The atrium building: stair cores in its corners, a block of offices on each side over the ground floor's rooms, the
  // galleries' roof round the void (the pyramid's foot on its inner edge).
  for (const sa of [-1, 1]) for (const sb of [-1, 1]) {
    blocks.push({
      a0: sa > 0 ? G : -O, a1: sa > 0 ? O : -G, b0: sb > 0 ? G : -O, b1: sb > 0 ? O : -G, y0: -FOOTING, top: TOP,
      bare: (1 << (sa > 0 ? 0 : 1)) | (1 << (sb > 0 ? 2 : 3)),
    });
  }
  blocks.push(
    { a0: G, a1: O, b0: -G, b1: G, y0: ROOM.slab, top: TOP, bare: 0b1101 }, { a0: -O, a1: -G, b0: -G, b1: G, y0: ROOM.slab, top: TOP, bare: 0b1110 },
    { a0: -G, a1: G, b0: G, b1: O, y0: ROOM.slab, top: TOP, bare: 0b0111 }, { a0: -G, a1: G, b0: -O, b1: -G, y0: ROOM.slab, top: TOP, bare: 0b1011 },
    { a0: H, a1: G, b0: -G, b1: G, y0: TOP - 0.4, top: TOP, bare: 15 }, { a0: -G, a1: -H, b0: -G, b1: G, y0: TOP - 0.4, top: TOP, bare: 15 },
    { a0: -H, a1: H, b0: H, b1: G, y0: TOP - 0.4, top: TOP, bare: 15 }, { a0: -H, a1: H, b0: -G, b1: -H, y0: TOP - 0.4, top: TOP, bare: 15 },
  );
  pyramids.push({ a: 0, b: 0, half: H, y: TOP, h: ATRIUM.pyramid, grid: ATRIUM.grid, ring: true });

  // The atrium: the void and the arcade round it, stone; the columns round the void, up to the galleries' roof.
  const atrium = hall(-G, G, -G, G, 'a', 0);
  atrium.colR = ATRIUM.colR;
  atrium.colH = TOP - 0.4;
  for (let i = 0; i <= ATRIUM.bays; i++) {
    const s = -H + (2 * H * i) / ATRIUM.bays;
    atrium.cols.push({ a: -H, b: s }, { a: H, b: s });
    if (i > 0 && i < ATRIUM.bays) atrium.cols.push({ a: s, b: -H }, { a: s, b: H });
  }
  floors.push({ a0: -G, a1: G, b0: -G, b1: G, kind: 'stone' });
  // The galleries, one a floor, open to the void: the first floor's reached by the grand stair at the windward edge.
  for (let k = 1; k < 3; k++) {
    const y1 = storeys(k), y0 = y1 - BALCONY.t, gap: [number, number] | undefined = k === 1 ? [-STAIR.half, STAIR.half] : undefined;
    balconies.push(
      { a0: H, a1: G, b0: -G, b1: G, y0, y1, rail: 0, r0: -H, r1: H }, { a0: -G, a1: -H, b0: -G, b1: G, y0, y1, rail: 1, r0: -H, r1: H, gap },
      { a0: -H, a1: H, b0: H, b1: G, y0, y1, rail: 2, r0: -H, r1: H }, { a0: -H, a1: H, b0: -G, b1: -H, y0, y1, rail: 3, r0: -H, r1: H },
    );
  }
  const stairLen = 2 * STAIR.n * STAIR.going + STAIR.landing;
  stairs.push({ a0: -H, a1: -H + stairLen, b0: -STAIR.half, b1: STAIR.half, up: 0, rise: storeys(1), n: STAIR.n, going: STAIR.going, landing: STAIR.landing });

  // The atrium's floor, laid out down its axis from the walkway's way in (+a) to the stair (-a): a long pool with two
  // plinths in it, two rows of planters with dead trees, benches between them facing the pool; a café terrace on the
  // restaurant's side (+b); four big planters on the other.
  {
    const A = FOUNTAIN.a, B = FOUNTAIN.b, t = FOUNTAIN.t, h = FOUNTAIN.h;
    put('rim', -A, -A + t, -B, B, h);
    put('rim', A - t, A, -B, B, h);
    put('rim', -A + t, A - t, -B, -B + t, h);
    put('rim', -A + t, A - t, B - t, B, h);
    for (const s of [-1, 1]) {
      const pa = s * FOUNTAIN.plinthAt, R = FOUNTAIN.plinthR;
      put('plinth', pa - R, pa + R, -R, R, FOUNTAIN.plinthH);
    }
    for (const sb of [-1, 1]) {
      for (let i = 0; i < PLANTER.n; i++) {
        const a = (i - (PLANTER.n - 1) / 2) * PLANTER.every, b = sb * PLANTER.row, R = PLANTER.r;
        put('planter', a - R, a + R, b - R, b + R, PLANTER.h);
        if (i < PLANTER.n - 1) {
          const m = a + PLANTER.every / 2, bb = sb * (PLANTER.row - 3.5);
          put('bench', m - 1.2, m + 1.2, bb - 0.3, bb + 0.3, 0.45);
        }
      }
    }
    for (let i = 0; i < 11; i++) {
      for (let j = 0; j < 3; j++) {
        const hh = ihash(1000 + i * 7 + j), a = -25 + i * 5 + ((hh % 7) - 3) * 0.15, b = 25 + j * 4 + (((hh >> 4) % 7) - 3) * 0.15;
        if (hh % 9 === 0) continue;
        put('table', a - 0.45, a + 0.45, b - 0.45, b + 0.45, 0.75);
      }
    }
    for (const a of [-24, -8, 8, 24]) put('planter', a - 2.2, a + 2.2, -30.2, -25.8, PLANTER.h);
  }

  // The ground floor's rooms behind the arcade, a side at a time, in the side's own frame: `d` from the arcade's
  // shopfront (at G) out to the outer wall (at O), `s` along it from -G to G. Each room's door is in the shopfront.
  type Room = { s0: number; s1: number; kind: 'office' | 'post' | 'security' | 'passage' | 'restaurant' | 'kitchen' | 'lobby' | 'meeting' | 'board' | 'library' };
  const ringSide = (side: Side, rooms: Room[], outer: Gap[]) => {
    const sgn = side === 0 || side === 2 ? -1 : 1, alongB = side < 2;
    /** Campus-frame box of a box in the side's frame (d0..d1 out, s0..s1 along). */
    const bx = (d0: number, d1: number, s0: number, s1: number) => {
      const [p, q] = [sgn * d0, sgn * d1].sort((x, y) => x - y);
      return alongB ? { a0: p, a1: q, b0: s0, b1: s1 } : { a0: s0, a1: s1, b0: p, b1: q };
    };
    const f = (kind: Furn['kind'], d0: number, d1: number, s0: number, s1: number, y1: number) => {
      const k = bx(d0, d1, s0, s1);
      put(kind, k.a0, k.a1, k.b0, k.b1, y1);
    };
    const sh = ROOM.shop / 2, ot = ROOM.outer, wl = ROOM.wall;
    // The shopfront (the ±a sides' reach over the corners, the ±b sides' stop inside them), the outer wall between the cores.
    const doors: Gap[] = [];
    for (const m of rooms) {
      const c = (m.s0 + m.s1) / 2;
      if (m.kind === 'passage') doors.push({ at: c, half: (m.s1 - m.s0) / 2 - wl / 2, h: ROOM.slab });
      else if (m.kind === 'restaurant') for (const k of [0.15, 0.5, 0.85]) doors.push({ at: m.s0 + (m.s1 - m.s0) * k, half: 1.5, h: ROOM.doorH });
      else if (m.kind === 'lobby') doors.push({ at: c, half: 3, h: ROOM.doorH + 0.4 });
      else doors.push({ at: c, half: 0.9, h: ROOM.doorH });
    }
    const ext = alongB ? sh : -sh;
    wall(alongB ? 'b' : 'a', sgn * G, -G - ext, G + ext, ROOM.shop, ROOM.slab, 'glazed', doors, [0.15, 3.1]);
    wall(alongB ? 'b' : 'a', sgn * (O - ot / 2), -G, G, ot, ROOM.slab, 'glazed', outer, [1.1, 2.9]);
    const zone = bx(G, O, -G, G);
    hall(zone.a0, zone.a1, zone.b0, zone.b1, alongB ? 'b' : 'a', ROOM.ceil);
    // The walls between rooms (a door through where two rooms work together: the restaurant and its kitchen).
    for (let i = 1; i < rooms.length; i++) {
      const s = rooms[i].s0, pair = new Set([rooms[i - 1].kind, rooms[i].kind]);
      const gaps = pair.has('kitchen') && pair.has('restaurant') ? [{ at: sgn * (O - 3), half: 0.9, h: ROOM.doorH }] : [];
      const [p, q] = [sgn * (G + sh), sgn * (O - ot)].sort((x, y) => x - y);
      wall(alongB ? 'a' : 'b', s, p, q, wl, ROOM.slab, 'inner', gaps);
    }
    for (const [i, m] of rooms.entries()) {
      const z = bx(G, O, m.s0, m.s1), c = (m.s0 + m.s1) / 2, d0 = G + sh, d1 = O - ot, s0 = m.s0 + wl / 2, s1 = m.s1 - wl / 2;
      floors.push({ ...z, kind: m.kind === 'restaurant' || m.kind === 'kitchen' ? 'tile' : 'carpet' });
      const hh = ihash(side * 97 + i * 13);
      /** Runs along s from s0 to s1, every `every` m, clear of the door (within `clear` of the middle). */
      const along = (every: number, clear: number, fn: (s: number, k: number) => void) => {
        for (let s = s0 + every / 2, k = 0; s < s1 - every / 2 + 1e-6; s += every, k++) if (Math.abs(s - c) > clear) fn(s, k);
      };
      switch (m.kind) {
        case 'office':
        case 'security':
          // Two rows of desks facing each other, cabinets along the outer wall.
          along(3.2, 2, (s) => {
            f('desk', d0 + 3.4, d0 + 4.2, s - 0.8, s + 0.8, 0.75);
            f('desk', d0 + 6.8, d0 + 7.6, s - 0.8, s + 0.8, 0.75);
          });
          along(m.kind === 'security' ? 1.2 : 4, 1, (s, k) => {
            if ((hh >> k) & 1 || m.kind === 'security') f('cabinet', d1 - 0.6, d1 - 0.05, s - 0.3, s + 0.3, 1.3);
          });
          break;
        case 'post':
          // A counter across the room, pigeonholes along its back.
          f('counter', d0 + 4, d0 + 4.8, s0 + 1, c - 1.2, 1.05);
          f('counter', d0 + 4, d0 + 4.8, c + 1.2, s1 - 1, 1.05);
          along(1.2, 0, (s) => f('shelf', d1 - 0.5, d1 - 0.05, s - 0.58, s + 0.58, 2));
          break;
        case 'restaurant':
          // Tables for six in three rows.
          for (const dd of [d0 + 3.2, d0 + 6.4, d0 + 9.6]) along(4.5, 0, (s, k) => {
            if ((ihash(hh + k * 3 + Math.floor(dd)) % 11) > 0) f('table', dd - 0.45, dd + 0.45, s - 0.9, s + 0.9, 0.75);
          });
          break;
        case 'kitchen':
          // Steel counters along the outer wall, an island.
          f('counter', d1 - 0.8, d1 - 0.05, s0 + 0.5, s1 - 0.5, 0.95);
          f('counter', d0 + 4.5, d0 + 6, s0 + 4, s1 - 4, 0.95);
          break;
        case 'meeting':
        case 'board': {
          const half = m.kind === 'board' ? 5 : 2.5;
          f('table', d0 + 4, d1 - 3, c - half, c + half, 0.75);
          break;
        }
        case 'library':
          // Shelves in rows out from the outer wall, an aisle along the shopfront.
          along(2.6, 1.6, (s) => f('shelf', d0 + 3.5, d1 - 0.6, s - 0.25, s + 0.25, 2.1));
          break;
        case 'lobby':
          f('bench', d0 + 2, d0 + 2.6, s0 + 1.5, s0 + 4, 0.45);
          f('planter', d0 + 1.2, d0 + 3.6, s1 - 3.6, s1 - 1.2, PLANTER.h);
          break;
        case 'passage':
          break;
      }
    }
  };
  const inner = W - wt;
  // The lee side: the walkway comes in through its middle; the post room and security either side, offices beyond.
  ringSide(1, [
    { s0: -G, s1: -25, kind: 'office' }, { s0: -25, s1: -W, kind: 'security' }, { s0: -W, s1: W, kind: 'passage' },
    { s0: W, s1: 25, kind: 'post' }, { s0: 25, s1: G, kind: 'office' },
  ], [{ at: 0, half: inner, h: ROOM.slab }]);
  // The +b side: the staff restaurant, its kitchen at the windward end.
  ringSide(3, [{ s0: -G, s1: -25, kind: 'kitchen' }, { s0: -25, s1: G, kind: 'restaurant' }], []);
  // The -b side: the lobby to the office wing (a wide way through its outer wall, from the core's corner nearly to the
  // lobby's far wall: the wing's middle aisle comes in through it), an office, two meeting rooms.
  const w0 = -G + 0.4, w1 = -O + D - 1;
  ringSide(2, [
    { s0: -G, s1: -O + D, kind: 'lobby' }, { s0: -O + D, s1: 10, kind: 'office' },
    { s0: 10, s1: 27.5, kind: 'meeting' }, { s0: 27.5, s1: G, kind: 'meeting' },
  ], [{ at: (w0 + w1) / 2, half: (w1 - w0) / 2, h: ROOM.slab }]);
  // The windward side (the sealed wing behind it): the library, the boardroom (behind the grand stair), a meeting room.
  ringSide(0, [{ s0: -G, s1: -15, kind: 'library' }, { s0: -15, s1: 15, kind: 'board' }, { s0: 15, s1: G, kind: 'meeting' }], []);

  // A roofed walkway from (p0) to (p1) along `along`, its middle line at `c`; closed at its far end if `closed`.
  // Its carpet runs back `back` m from p0 (through the doorway's wall) to the floor it opens off.
  const walkway = (along: 'a' | 'b', p0: number, p1: number, c: number, closed: boolean, back: number, salt: number) => {
    const l0 = Math.min(p0, p1), l1 = Math.max(p0, p1), dir = p1 > p0 ? 1 : -1;
    {
      const f0 = p0 - dir * back, f1 = closed ? p1 - dir * wt : p1;
      const [s0, s1] = [Math.min(f0, f1), Math.max(f0, f1)];
      floors.push(along === 'a' ? { a0: s0, a1: s1, b0: c - inner, b1: c + inner, kind: 'carpet' } : { a0: c - inner, a1: c + inner, b0: s0, b1: s1, kind: 'carpet' });
    }
    const h = along === 'a'
      ? hall(l0, l1, c - W, c + W, along, WALK.ceil, WALK.slab, WALK.top)
      : hall(c - W, c + W, l0, l1, along, WALK.ceil, WALK.slab, WALK.top);
    // Its sides: glazed, from the pad to the slab.
    for (const off of [-W + wt / 2, W - wt / 2]) wall(along, c + off, l0, l1, wt, WALK.slab, 'glazed', [], [0.8, 3.6]);
    // The sealed door at its far end (against the building it leads to).
    if (closed) wall(along === 'a' ? 'b' : 'a', p1 - dir * wt / 2, c - inner, c + inner, wt, WALK.slab, 'solid');
    // The columns, a pair every so often, one by each window wall.
    const n = Math.floor((l1 - l0 - 4) / WALK.colEvery);
    for (let i = 1; i <= n; i++) {
      const s = l0 + 2 + i * WALK.colEvery - WALK.colEvery / 2;
      for (const o of [-WALK.colOff, WALK.colOff]) h.cols.push(along === 'a' ? { a: s, b: c + o } : { a: c + o, b: s });
      // Now and then a loose panel leaning on the glass between two pairs of columns.
      const hh = ihash(salt * 977 + i);
      if (i < n && hh % 100 < 14) {
        const side = hh & 128 ? 1 : -1, m = s + WALK.colEvery / 2 + ((hh >> 8) % 3) - 1;
        const w0 = c + side * inner, w1 = w0 - side * 0.7;
        if (along === 'a') put('panel', m - 0.6, m + 0.6, w0, w1, 2.4, side);
        else put('panel', w0, w1, m - 0.6, m + 0.6, 2.4, side);
      }
    }
  };

  // The stem, from the atrium building's lee side to the entrance pavilion.
  const E = ENTRANCE, stem = range(WALK.stem), eo = E.half + E.t / 2, J = O + stem + eo, AJ = J - E.arm, ei = eo - E.t;
  walkway('a', O, J - eo, 0, false, ROOM.outer, 1);
  // The entrance pavilion: glass all round, two storeys, a pyramid over it. You come in from the porch at its lee (+a)
  // side into the public half: reception to one side, a waiting corner to the other. A security line across it (turnstiles
  // down the middle, glass screens out to the walls) keeps the back half, where the stem leaves its -a side and the arms
  // its ±b sides; a mezzanine over the stem's way out.
  const PH = E.porchHalf;
  square(J, 0, E.half, E.t, E.h, 'glazed', [
    { side: 0, at: 0, half: inner, h: WALK.ceil }, { side: 2, at: AJ, half: inner, h: WALK.ceil },
    { side: 3, at: AJ, half: inner, h: WALK.ceil }, { side: 1, at: 0, half: PH - wt, h: E.porchSlab },
  ]);
  hall(J - eo, J + eo, -eo, eo, 'a', 0);
  floors.push({ a0: J - ei, a1: J + ei, b0: -ei, b1: ei, kind: 'stone' });
  pyramids.push({ a: J, b: 0, half: E.half, y: E.h, h: E.pyramid, grid: E.grid, ring: true });
  balconies.push({ a0: J - ei, a1: J - ei + 3.5, b0: -ei, b1: ei, y0: storeys(1) - BALCONY.t, y1: storeys(1), rail: 1, r0: -ei, r1: ei });
  // The porch.
  const P0 = J + eo, P1 = P0 + E.porch;
  for (const s of [-1, 1]) wall('a', s * (PH - wt / 2), P0, P1 - wt, wt, E.porchSlab, 'glazed', [], [0.15, 2.9]);
  wall('b', P1 - wt / 2, -PH, PH, wt, E.porchSlab, 'glazed', [{ at: 0, half: E.door, h: E.doorH }], [0.15, 2.9]);
  hall(P0, P1, -PH, PH, 'a', E.porchCeil, E.porchSlab, E.porchTop);
  floors.push({ a0: P0 - E.t, a1: P1 - wt, b0: -PH + wt, b1: PH - wt, kind: 'stone' });
  {
    const g = J + E.gates;
    // The turnstiles (lanes a metre wide), the screens out to the walls.
    for (const x of [0.65, 1.95, 3.25, 4.55]) for (const s of [-1, 1]) put('gate', g - 0.7, g + 0.7, s * x - 0.15, s * x + 0.15, 1);
    for (const s of [-1, 1]) put('screen', g - 0.05, g + 0.05, s * 4.7, s * (ei - 0.05), 2.1);
    // The guard's desk by the lanes; reception, an L of desk, to the +b side of the way in; the waiting corner to the -b.
    put('desk', g + 1.6, g + 2.4, -9, -6, 1.1);
    put('reception', J + 9, J + 10, 7, 14, 1.1);
    put('reception', J + 10, J + 12.5, 7, 7.8, 1.1);
    put('bench', J + 10, J + 13, -14.3, -13.7, 0.45);
    put('bench', J + 10, J + 13, -9.3, -8.7, 0.45);
    put('table', J + 10.6, J + 12.4, -11.9, -11.1, 0.45);
    for (const sa of [-1, 1]) for (const sb of [-1, 1]) {
      const a = J + sa * 16, b = sb * 16, R = PLANTER.r;
      put('planter', a - R, a + R, b - R, b + R, PLANTER.h);
    }
    for (const s of [-1, 1]) put('bench', J - ei + 0.4, J - ei + 1, s * 8, s * 12, 0.45);
  }
  // The arms and the office buildings at their ends, a lobby pyramid on each.
  for (const s of [-1, 1]) {
    const arm = range(WALK.arm), w = range(OFFICE.w), d = range(OFFICE.d);
    const b0 = s * eo, b1 = s * (eo + arm);
    walkway('b', b0, b1, AJ, true, E.t, s + 3);
    const near = b1, far = b1 + s * d, top = storeys(r() < 0.6 ? 3 : 2);
    blocks.push({ a0: AJ - w / 2, a1: AJ + w / 2, b0: Math.min(near, far), b1: Math.max(near, far), y0: -FOOTING, top, bare: 0 });
    pyramids.push({ a: AJ, b: (near + far) / 2, half: OFFICE.lobby, y: top, h: OFFICE.lobbyH, grid: LOBBY.grid, ring: false });
  }
  return { blocks, halls, walls, pyramids, furniture, floors, balconies, stairs, ramp, door: { a: P1 + 12, b: 0 }, entrance: J, arms: AJ };
}

type Layout = ReturnType<typeof layout>;

/** Furniture this low casts no shade worth the sun's rays (shade checks every solid). */
const SHADE_MIN = 1.5;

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
  const solid = (s: Box, shade = true) => {
    if (shade) allSolids.push(s);
    file(solids, s.a0, s.a1, s.b0, s.b1, s);
  };
  // The blocks: each side (inset by a wall's half thickness; the parapet over the roof where it has one), solid through.
  const R = 0.3;
  for (const k of L.blocks) {
    const a0 = k.a0 + R, a1 = k.a1 - R, b0 = k.b0 + R, b1 = k.b1 - R;
    const t = (side: number) => k.top + (k.bare & (1 << side) ? 0 : PARAPET);
    cap(a0, b0, a0, b1, R, k.y0, t(0));
    cap(a1, b0, a1, b1, R, k.y0, t(1));
    cap(a0, b0, a1, b0, R, k.y0, t(2));
    cap(a0, b1, a1, b1, R, k.y0, t(3));
    solid({ a0: k.a0, a1: k.a1, b0: k.b0, b1: k.b1, y0: k.y0, y1: k.top + (k.bare === 15 ? 0 : PARAPET) });
  }
  for (const w of L.walls) {
    boxCap(w);
    solid(w);
  }
  // The walkway's roofs (shots, shade), the columns.
  for (const h of L.halls) {
    if (h.slab > 0) solid({ a0: h.a0, a1: h.a1, b0: h.b0, b1: h.b1, y0: h.slab, y1: h.top });
    for (const c of h.cols) {
      cap(c.a, c.b, c.a, c.b, h.colR, -FOOTING, h.colH);
      solid({ a0: c.a - h.colR, a1: c.a + h.colR, b0: c.b - h.colR, b1: c.b + h.colR, y0: -FOOTING, y1: h.colH });
    }
  }
  // The furniture (round things as a round capsule, the rest down their long middle line).
  for (const f of L.furniture) {
    if (f.kind === 'planter' || f.kind === 'plinth') cap((f.a0 + f.a1) / 2, (f.b0 + f.b1) / 2, (f.a0 + f.a1) / 2, (f.b0 + f.b1) / 2, (f.a1 - f.a0) / 2, -1, f.y1);
    else boxCap({ ...f, y0: -1 });
    solid(f, f.y1 >= SHADE_MIN);
  }
  // The galleries: their slabs (ground: campusGround; ceilings: campusCeiling), the balustrades along their open edges
  // (held higher than they're drawn: you don't hop them).
  for (const k of L.balconies) {
    solid(k);
    const e = 0.06, yTop = k.y1 + BALCONY.hold;
    const spans: [number, number][] = k.gap ? [[k.r0, k.gap[0]], [k.gap[1], k.r1]] : [[k.r0, k.r1]];
    for (const [s0, s1] of spans) {
      if (s1 - s0 < 1e-6) continue;
      if (k.rail < 2) {
        const a = k.rail === 0 ? k.a0 : k.a1;
        boxCap({ a0: a - e, a1: a + e, b0: s0, b1: s1, y0: k.y0, y1: yTop });
      } else {
        const b = k.rail === 2 ? k.b0 : k.b1;
        boxCap({ a0: s0, a1: s1, b0: b - e, b1: b + e, y0: k.y0, y1: yTop });
      }
    }
  }
  // The stairs: their treads are ground (campusGround); their cheeks and the back of the top step hold you on and off it.
  for (const s of L.stairs) {
    const ch = STAIR.cheek, top = s.up === 0 ? s.a0 : s.a1;
    boxCap({ a0: s.a0, a1: s.a1, b0: s.b0, b1: s.b0 + ch, y0: -1, y1: s.rise + BALCONY.hold });
    boxCap({ a0: s.a0, a1: s.a1, b0: s.b1 - ch, b1: s.b1, y0: -1, y1: s.rise + BALCONY.hold });
    boxCap({ a0: top - (s.up === 0 ? 0 : ch), a1: top + (s.up === 0 ? ch : 0), b0: s.b0 + ch, b1: s.b1 - ch, y0: -1, y1: s.rise });
    // Its mass (shots, shade), in twelve boxes, each as high as its highest tread.
    const len = s.a1 - s.a0;
    for (let i = 0; i < 12; i++) {
      const p = s.a0 + (len * i) / 12, q = s.a0 + (len * (i + 1)) / 12, h = stairAt(s, s.up === 0 ? p + 1e-3 : q - 1e-3);
      solid({ a0: p, a1: q, b0: s.b0, b1: s.b1, y0: -1, y1: h });
    }
  }
  // Round every pyramid's foot: you don't walk up the glass.
  for (const p of L.pyramids) {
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
    furniture: L.furniture, floors: L.floors, balconies: L.balconies, stairs: L.stairs, ramp: L.ramp, door: L.door,
    entrance: L.entrance, arms: L.arms, extent, reach: extent + PAD + PAD_BLEND, grid, solids, allSolids, footprints,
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

/** The roofs (the blocks', the walkway's), the galleries and the stairs' treads as ground (world height) for feet that
 *  were on them (at or above, `prevY`; a tread a little under them: you step up a stair), else -Infinity. */
export function campusGround(x: number, z: number, prevY: number): number {
  const c = campusNear(x, z, 0);
  if (!c) return -Infinity;
  const [a, b] = campusLocal(c, x, z), feet = prevY - c.y;
  let g = -Infinity;
  for (const k of c.blocks) if (k.top > g && feet >= k.top - 0.3 && inside(a, b, k)) g = k.top;
  for (const h of c.halls) if (h.top > g && feet >= h.top - 0.3 && inside(a, b, h)) g = h.top;
  for (const k of c.balconies) if (k.y1 > g && feet >= k.y1 - 0.3 && inside(a, b, k)) g = k.y1;
  for (const s of c.stairs) {
    if (!inside(a, b, s)) continue;
    const h = stairAt(s, a);
    if (h > g && feet >= h - 0.3) g = h;
  }
  return g === -Infinity ? g : c.y + g;
}

/** Highest the feet may go at world (x, z) for a player of this height whose feet were at `prevY`, or Infinity: under a
 *  ceiling (the walkway's, a room's) or a gallery's slab. */
export function campusCeiling(x: number, z: number, prevY: number, height: number): number {
  const c = campusNear(x, z, 0);
  if (!c) return Infinity;
  const [a, b] = campusLocal(c, x, z), feet = prevY - c.y;
  let low = Infinity;
  for (const h of c.halls) if (h.ceil > 0 && feet < h.ceil && h.ceil < low && inside(a, b, h)) low = h.ceil;
  for (const k of c.balconies) if (feet < k.y0 && k.y0 < low && inside(a, b, k)) low = k.y0;
  return low === Infinity ? low : c.y + low - height;
}

const inBox = (a: number, y: number, b: number, s: Box) => a >= s.a0 && a <= s.a1 && b >= s.b0 && b <= s.b1 && y >= s.y0 && y <= s.y1;

/** What a shot meets at world (x, y, z) at the campus: true in a building, a wall (its glass too), a roof, a gallery, a
 *  column or furniture, null elsewhere (the pyramids' glass lets it through). */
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

// --- Wardens (shared/warden.ts, server/wardens.ts) ---

/** How many wardens keep the campus, at least how far apart (m), and how far from the way in they may lie. */
const WARDENS = 6, WARDEN_APART = 30, WARDEN_DOOR = 25;
let wardenPosts: { x: number; y: number; z: number; facing: number }[] | null = null;

/** Is world (x, z) inside one of the campus's halls (its atrium, walkways, rooms)? A warden keeps to them. */
export function inCampusHall(x: number, z: number): boolean {
  const c = campusNear(x, z, 0);
  if (!c) return false;
  const [a, b] = campusLocal(c, x, z);
  for (const h of c.halls) if (inside(a, b, h)) return true;
  return false;
}

/** The campus's wardens' posts (world, the desert level's `wardens`): WARDENS spots spread through its halls, on their
 *  floor, clear of walls, columns and furniture and of the stairs, away from the way in; each facing along its hall
 *  towards the hall's middle.
 *  Seeded from the campus's own seed: the same in every run. */
export function campusWardens(): readonly { x: number; y: number; z: number; facing: number }[] {
  if (wardenPosts) return wardenPosts;
  const c = campus();
  wardenPosts = [];
  if (!c) return wardenPosts;
  const free: { a: number; b: number; facing: number }[] = [];
  const m = { x: 0, z: 0, vx: 0, vz: 0 };
  for (const h of c.halls) {
    for (let a = h.a0 + 2; a <= h.a1 - 2; a += 3) {
      for (let b = h.b0 + 2; b <= h.b1 - 2; b += 3) {
        if ((a - c.door.a) ** 2 + (b - c.door.b) ** 2 < WARDEN_DOOR ** 2) continue;
        if (c.stairs.some((s) => a > s.a0 - 2 && a < s.a1 + 2 && b > s.b0 - 2 && b < s.b1 + 2)) continue;
        const [dx, dz] = campusToWorld(c, a, b);
        m.x = c.x + dx;
        m.z = c.z + dz;
        m.vx = m.vz = 0;
        // Pushed anywhere, or under too low a ceiling: not here.
        collideCampus(m, c.y, c.y, 1.1, 2.4, 0.2);
        if (Math.abs(m.x - c.x - dx) > 1e-6 || Math.abs(m.z - c.z - dz) > 1e-6) continue;
        if (campusCeiling(m.x, m.z, c.y, 2.4) < c.y + 0.2 || campusSolid(m.x, c.y + 1.2, m.z)) continue;
        // Facing into the hall: along it towards its far end (it watches the way down a walkway, across a room).
        const mid = h.along === 'a' ? (h.a0 + h.a1) / 2 - a : (h.b0 + h.b1) / 2 - b, s = mid >= 0 ? 1 : -1;
        const along = h.along === 'a' ? [c.ux, c.uz] : [-c.uz, c.ux];
        free.push({ a, b, facing: Math.atan2(along[0] * s, along[1] * s) });
      }
    }
  }
  if (!free.length) return wardenPosts;
  // Spread out: the first by the seed, then each the free spot furthest from those taken.
  const chosen = [free[Math.floor(c.seed * free.length) % free.length]];
  while (chosen.length < WARDENS) {
    let best = null, far = WARDEN_APART;
    for (const f of free) {
      let d = Infinity;
      for (const o of chosen) d = Math.min(d, Math.sqrt((f.a - o.a) ** 2 + (f.b - o.b) ** 2));
      if (d > far) (far = d), (best = f);
    }
    if (!best) break;
    chosen.push(best);
  }
  for (const f of chosen) {
    const [dx, dz] = campusToWorld(c, f.a, f.b);
    wardenPosts.push({ x: c.x + dx, y: c.y, z: c.z + dz, facing: f.facing });
  }
  return wardenPosts;
}
