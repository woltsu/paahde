// The campus (docs/campus.md): a long, low, white 1980s office complex far out in the desert, one per world, half
// drowned in dunes. Four office wings, two or three storeys, flat roofs, wrapped in white panels with ribbon windows,
// reach out from a square atrium in a pinwheel; over the atrium stands a great glass pyramid, and smaller ones over two
// wings' far ends. The windward wings are buried to their first-floor windows, and a dune runs up over one wing's end so
// you can walk onto its roof. You walk into the atrium through its doorway on the lee side; the wings are sealed.
//
// Shared by server physics and client prediction (collideCampus, campusGround in the desert level), the terrain (the
// pad and its drifts in baseHeight), the shots, the shade and the renderer (src/world/campus.ts builds it from this
// layout).
//
// Same determinism rules as shared/rocks.ts: integer hashing and + - * /, Math.sqrt, Math.floor, Math.abs,
// Math.min/max only.
//
// Placement: one per world, 9-12 km from the origin, on the highest dune ground near a seeded bearing that is even enough
// to grade, off the biomes that can't have it (`campus: false` in shared/biomes.ts, or `empty`) and the solar farms. Only
// the dunes are asked (not the rocks, which keep off it: shared/rocks.ts asks campusWithin), so nothing calls back into it.
// Everything is kept in the campus's own frame: (a, b) metres along (ux, uz) and across it, (vx, vz) = (-uz, ux), from
// the atrium's middle, heights over the pad (y). +a points downwind: the doorway is on the lee side, the drifts on the
// windward.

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
/** A wing's depth (m) and its length range. It joins the atrium flush with one corner (the pinwheel). */
export const WING = { depth: 22, min: 64, max: 100 };
/** The doorway into the atrium, in the middle of its lee wall's open stretch: half width, height, where along that wall
 *  (b; wing 0 covers the wall's +b end, WING.depth of it). */
export const DOORWAY = { half: 4, h: STOREY, b: -WING.depth / 2 };
/** A lobby pyramid on a wing's far end: half width, height, grid divisions. */
export const LOBBY = { half: 8, h: 9.5, grid: 6 };
/** Drifts against the windward walls: height at the wall (to the first-floor windows), how far out they run (m). */
export const DRIFT = { h: 2.6, r: 26 };
/** The dune up over one wing's end: how far out it starts (m), half width past the wing's sides. */
export const RAMP = { r: 58, side: 5 };
/** The flat pad round the buildings (m from their walls) and how far it blends back into the dunes. */
export const PAD = 20, PAD_BLEND = 90;
/** Furthest a wall stands from the atrium's middle (m), and the furthest the campus reaches (pad, blend, drifts). */
const EXTENT = Math.sqrt((ATRIUM.half + WING.max) ** 2 + ATRIUM.half ** 2);
export const CAMPUS_REACH = EXTENT + PAD + PAD_BLEND;
/** Most cut or fill the pad may need (m of dune height range under the buildings and their pad). */
const MAX_RANGE = 30;
/** The dunes round it are big: how much a metre of height is worth against a metre of cut and fill in choosing its spot. */
const HEIGHT_WORTH = 1.5;
/** Collision capsules' radius: the walls' half thickness. */
const WALL_R = 0.3;
/** How deep the walls go under the pad (m): a dig at their foot finds more wall. */
export const FOOTING = 8;

/** A solid block of a wing (or a section of one): its footprint in the campus frame, its roof's height over the pad, the
 *  wing it belongs to, and the side (0 -a, 1 +a, 2 -b, 3 +b) whose parapet the ramp's sand buries (-1 none). */
export type Block = { a0: number; a1: number; b0: number; b1: number; top: number; wing: number; open: number };
/** A glass pyramid: its middle, half width, foot height and height over its foot, its grid's divisions. */
export type Pyramid = { a: number; b: number; half: number; y: number; h: number; grid: number };
/** A wall of the atrium (a thin slab along a or b): from (a0, b0) to (a1, b1), `y0` its foot (the lintel over the doorway
 *  starts at the doorway's head). */
export type Wall = { a0: number; b0: number; a1: number; b1: number; y0: number; top: number };

export type Campus = {
  /** World position of the atrium's middle, `y` the pad's height. */
  x: number; y: number; z: number;
  /** The campus's +a axis (unit, horizontal): downwind, give or take. (vx, vz) = (-uz, ux). */
  ux: number; uz: number;
  /** Its seeded look (damage, which panes are gone), 0..1. */
  seed: number;
  blocks: Block[];
  pyramids: Pyramid[];
  /** The atrium's walls (glass curtain walls; the doorway in the lee one), drawn and collided. */
  walls: Wall[];
  /** The block whose far end the dune runs up over. */
  ramp: number;
  /** Everything that collides (campus frame, heights over the pad). */
  caps: Capsule[];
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

// --- The layout ---

/** The blocks, pyramids, walls and capsules of a campus standing at (x, y, z) facing (ux, uz), from its seed. */
function layout(x: number, y: number, z: number, ux: number, uz: number, r: () => number): Campus {
  const H = ATRIUM.half, D = WING.depth, O = H - D;
  const blocks: Block[] = [];
  const pyramids: Pyramid[] = [{ a: 0, b: 0, half: H, y: ATRIUM.h, h: ATRIUM.pyramid, grid: ATRIUM.grid }];
  // The four wings, a pinwheel: wing k is wing 0 turned k quarter turns, (a, b) → (-b, a). Wing 0 reaches out along +a
  // from the atrium's +a side, flush with its +b corner. Each is cut in two along its length: three storeys by the atrium, the
  // far part two or three (stepping down).
  const turn = (k: number, a: number, b: number): [number, number] => {
    for (let i = 0; i < k; i++) [a, b] = [-b, a];
    return [a, b];
  };
  const lobbies = new Set<number>();
  while (lobbies.size < 2) lobbies.add(Math.floor(r() * 4));
  for (let k = 0; k < 4; k++) {
    const len = Math.round(WING.min + (WING.max - WING.min) * r());
    const cut = Math.round(len * (0.45 + 0.25 * r()));
    const farTop = storeys(r() < 0.55 ? 2 : 3);
    const part = (s0: number, s1: number, top: number) => {
      // In wing 0's frame: a from H + s0 to H + s1, b from O to H; turned into place.
      const [pa, pb] = turn(k, H + s0, O), [qa, qb] = turn(k, H + s1, H);
      blocks.push({ a0: Math.min(pa, qa), a1: Math.max(pa, qa), b0: Math.min(pb, qb), b1: Math.max(pb, qb), top, wing: k, open: -1 });
    };
    part(0, cut, storeys(3));
    part(cut, len, farTop);
    if (lobbies.has(k)) {
      const [pa, pb] = turn(k, H + len - D / 2, (O + H) / 2);
      pyramids.push({ a: pa, b: pb, half: LOBBY.half, y: farTop, h: LOBBY.h, grid: LOBBY.grid });
    }
  }
  // The dune runs up over the far end of the wing reaching furthest into the wind (-a): wing 2.
  const ramp = blocks.findIndex((b, i) => b.wing === 2 && i % 2 === 1);
  blocks[ramp].open = 0;

  // The atrium's walls: its four sides, the doorway in the middle of the lee (+a) side's open stretch (b from -H to O,
  // wing 0 covers the rest), a lintel over it up to the pyramid.
  const walls: Wall[] = [];
  const T = ATRIUM.h + ATRIUM.pyramid;
  const db = DOORWAY.b;
  walls.push({ a0: H, b0: -H, a1: H, b1: db - DOORWAY.half, y0: -FOOTING, top: T });
  walls.push({ a0: H, b0: db + DOORWAY.half, a1: H, b1: H, y0: -FOOTING, top: T });
  walls.push({ a0: H, b0: db - DOORWAY.half, a1: H, b1: db + DOORWAY.half, y0: DOORWAY.h, top: T });
  walls.push({ a0: -H, b0: -H, a1: -H, b1: H, y0: -FOOTING, top: T });
  walls.push({ a0: -H, b0: -H, a1: H, b1: -H, y0: -FOOTING, top: T });
  walls.push({ a0: -H, b0: H, a1: H, b1: H, y0: -FOOTING, top: T });

  // What collides: each block's four sides (inset by the walls' half thickness; the parapet over the roof, but not where
  // the ramp's sand buries it), the atrium's walls up to the pyramid's apex (you don't walk up the glass), and round
  // the lobby pyramids on the roofs.
  const caps: Capsule[] = [];
  const seg = (a0: number, b0: number, a1: number, b1: number, y0: number, top: number) => {
    const da = a1 - a0, dbb = b1 - b0, len = Math.sqrt(da * da + dbb * dbb);
    caps.push({ x: (a0 + a1) / 2, z: (b0 + b1) / 2, ax: da / len, az: dbb / len, half: len / 2, r: WALL_R, y0, top });
  };
  for (const k of blocks) {
    const a0 = k.a0 + WALL_R, a1 = k.a1 - WALL_R, b0 = k.b0 + WALL_R, b1 = k.b1 - WALL_R;
    const t = (side: number) => k.top + (k.open === side ? 0 : PARAPET);
    seg(a0, b0, a0, b1, -FOOTING, t(0));
    seg(a1, b0, a1, b1, -FOOTING, t(1));
    seg(a0, b0, a1, b0, -FOOTING, t(2));
    seg(a0, b1, a1, b1, -FOOTING, t(3));
  }
  for (const w of walls) seg(w.a0, w.b0, w.a1, w.b1, w.y0, w.top);
  for (const p of pyramids.slice(1)) {
    const s = p.half;
    seg(p.a - s, p.b - s, p.a + s, p.b - s, p.y, p.y + p.h);
    seg(p.a - s, p.b + s, p.a + s, p.b + s, p.y, p.y + p.h);
    seg(p.a - s, p.b - s, p.a - s, p.b + s, p.y, p.y + p.h);
    seg(p.a + s, p.b - s, p.a + s, p.b + s, p.y, p.y + p.h);
  }
  return { x, y, z, ux, uz, seed: r(), blocks, pyramids, walls, ramp, caps };
}

// --- Placement ---

/** Where it stands in the dev test lab (shared/lab.ts), behind the spawn, on the lab's floor (LAB_FLOOR_Y). */
export const LAB_CAMPUS = { x: 0, y: 0, z: -260 };

function place(): Campus | null {
  const r = mulberry32(Math.imul(WORLD_SEED, 0x9e3779b1) ^ 0xca3b05);
  // Turned with the wind, give or take: +a downwind.
  const k = (r() - 0.5) * 0.8;
  let ux = WIND.x - WIND.z * k, uz = WIND.z + WIND.x * k;
  const l = Math.sqrt(ux * ux + uz * uz);
  ux /= l;
  uz /= l;
  if (LAB) return layout(LAB_CAMPUS.x, LAB_CAMPUS.y, LAB_CAMPUS.z, ux, uz, r);
  // About a seeded bearing, the highest even ground: tries scattered over a sector of the ring; if none of them will
  // do (a sector of mud flats and canyons), anywhere on the ring, and at last the most even ground found.
  const [bx, bz] = unit2(r);
  const pad = EXTENT + PAD;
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
    if (solarWithin(x, z, CAMPUS_REACH)) continue;
    let bad = false;
    for (let lz = -CAMPUS_REACH; lz <= CAMPUS_REACH && !bad; lz += 48) {
      for (let lx = -CAMPUS_REACH; lx <= CAMPUS_REACH; lx += 48) {
        if (lx * lx + lz * lz <= CAMPUS_REACH * CAMPUS_REACH && noCampus(x + lx, z + lz)) {
          bad = true;
          break;
        }
      }
    }
    if (bad) continue;
    let lo = Infinity, hi = -Infinity, sum = 0, n = 0;
    for (let lz = -pad; lz <= pad; lz += 20) {
      for (let lx = -pad; lx <= pad; lx += 20) {
        if (lx * lx + lz * lz > pad * pad) continue;
        const h = duneHeight(x + lx, z + lz, WORLD_SEED, 0);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
        sum += h;
        n++;
      }
    }
    const y = sum / n;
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
  return at && layout(at.x, at.y, at.z, ux, uz, r);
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
  const dx = x - c.x, dz = z - c.z, m = CAMPUS_REACH + margin;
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

/** Distance (m) from campus-frame (a, b) to a box's footprint (0 inside), and the outward direction's a part (the wind
 *  comes from -a: -na is how windward the nearest side is). */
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
  const H = ATRIUM.half;
  let near = boxOut(a, b, -H, H, -H, H)[0], drift = 0;
  // Uneven drifts: a slow noise along the walls.
  const lumpy = 0.65 + 0.7 * vnoise(a * 0.045 + 3.1, b * 0.045 - 1.7, WORLD_SEED + 977);
  for (const k of c.blocks) {
    const [d, na] = boxOut(a, b, k.a0, k.a1, k.b0, k.b1);
    if (d < near) near = d;
    if (d > 0 && d < DRIFT.r && na < 0) {
      const t = 1 - d / DRIFT.r;
      drift = Math.max(drift, DRIFT.h * lumpy * -na * t * t);
    }
  }
  if (near <= 0) return c.y; // under a building (the atrium's floor)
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

/** Near enough the buildings (m from the atrium's middle) to collide with them. */
const COLLIDE_R = EXTENT + 4;

/**
 * Collide a player (world position p, moved in place, velocity absorbed) with the campus's walls: `y`/`prevY` are the
 * feet heights (world) this and last tick. Returns the height (world) of what the player stands on (a wall's top: the
 * roof's edge where the ramp's sand meets it), or -Infinity.
 */
export function collideCampus(p: { x: number; z: number; vx: number; vz: number }, y: number, prevY: number, radius: number, height: number, stepUp: number): number {
  const c = campus();
  if (!c) return -Infinity;
  const dx = p.x - c.x, dz = p.z - c.z;
  if (dx * dx + dz * dz > COLLIDE_R * COLLIDE_R) return -Infinity;
  // Into the campus frame (velocity too), collide, and back.
  q.x = dx * c.ux + dz * c.uz;
  q.z = dz * c.ux - dx * c.uz;
  q.vx = p.vx * c.ux + p.vz * c.uz;
  q.vz = p.vz * c.ux - p.vx * c.uz;
  const feet = Math.max(y, prevY) - c.y, head = Math.min(y, prevY) - c.y + height;
  const support = collideCapsules(q, c.caps, feet, head, radius, stepUp, -Infinity);
  p.x = c.x + c.ux * q.x - c.uz * q.z;
  p.z = c.z + c.uz * q.x + c.ux * q.z;
  p.vx = c.ux * q.vx - c.uz * q.vz;
  p.vz = c.uz * q.vx + c.ux * q.vz;
  return support === -Infinity ? support : support + c.y;
}

/** The roofs as ground (world height) for feet that were on them (at or above, `prevY`), else -Infinity. */
export function campusGround(x: number, z: number, prevY: number): number {
  const c = campusNear(x, z, 0);
  if (!c) return -Infinity;
  const [a, b] = campusLocal(c, x, z), feet = prevY - c.y;
  let g = -Infinity;
  for (const k of c.blocks) {
    if (a >= k.a0 && a <= k.a1 && b >= k.b0 && b <= k.b1 && feet >= k.top - 0.3 && k.top > g) g = k.top;
  }
  return g === -Infinity ? g : c.y + g;
}

/** What a shot meets at world (x, y, z) at the campus: true in a wing or an atrium wall, null elsewhere (the pyramids'
 *  glass lets it through). */
export function campusSolid(x: number, y: number, z: number): boolean | null {
  const c = campusNear(x, z, 0);
  if (!c) return null;
  const [a, b] = campusLocal(c, x, z), ly = y - c.y;
  if (ly < -FOOTING) return null;
  for (const k of c.blocks) if (a >= k.a0 && a <= k.a1 && b >= k.b0 && b <= k.b1 && ly < k.top) return true;
  for (const w of c.walls) {
    if (ly < w.y0 || ly > ATRIUM.h) continue;
    const t = ATRIUM.t / 2;
    if (a >= Math.min(w.a0, w.a1) - t && a <= Math.max(w.a0, w.a1) + t && b >= Math.min(w.b0, w.b1) - t && b <= Math.max(w.b0, w.b1) + t) return true;
  }
  return null;
}

/** Near the atrium's thin walls (shots step finely there; the wings are thick enough for the coarse step). */
export function nearCampus(x: number, z: number): boolean {
  const c = campusNear(x, z, 0);
  if (!c) return false;
  const [a, b] = campusLocal(c, x, z), H = ATRIUM.half, m = 1.5;
  return Math.abs(a) < H + m && Math.abs(b) < H + m && (Math.abs(Math.abs(a) - H) < m || Math.abs(Math.abs(b) - H) < m);
}

/** Too close to the buildings to put something up (margin m round them), at world (x, z). */
export function campusBlocked(x: number, z: number, margin: number): boolean {
  const c = campusNear(x, z, margin);
  if (!c) return false;
  const [a, b] = campusLocal(c, x, z), H = ATRIUM.half;
  if (boxOut(a, b, -H, H, -H, H)[0] < margin) {
    // Inside the atrium is open floor; only its walls are in the way.
    const inside = Math.abs(a) < H - margin && Math.abs(b) < H - margin;
    if (!inside) return true;
  }
  for (const k of c.blocks) if (boxOut(a, b, k.a0, k.a1, k.b0, k.b1)[0] < margin) return true;
  return false;
}

// --- Shade ---

/** Ray (world, from (ox, oy, oz) along unit (dx, dy, dz)) against a box in the campus frame [a0, a1] × [y0, y1] × [b0, b1]
 *  (heights over the pad), within maxT: a slab test in the campus frame. */
function hitsLocalBox(oa: number, oy: number, ob: number, da: number, dy: number, dbb: number, a0: number, a1: number, y0: number, y1: number,
  b0: number, b1: number, maxT: number): boolean {
  let t0 = 0, t1 = maxT;
  const slab = (o: number, v: number, lo: number, hi: number) => {
    if (Math.abs(v) < 1e-9) return o >= lo && o <= hi;
    let ta = (lo - o) / v, tb = (hi - o) / v;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta);
    t1 = Math.min(t1, tb);
    return t0 <= t1;
  };
  return slab(oa, da, a0, a1) && slab(oy, dy, y0, y1) && slab(ob, dbb, b0, b1);
}

/** Does the campus's buildings (the wings, the atrium's walls) shade world (ox, oy, oz) from the sun along (dx, dy, dz)
 *  within maxT m? The pyramids' glass doesn't. */
export function campusShades(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxT: number): boolean {
  const c = campusNear(ox, oz, maxT - CAMPUS_REACH + EXTENT);
  if (!c) return false;
  const [oa, ob] = campusLocal(c, ox, oz), ly = oy - c.y;
  const da = dx * c.ux + dz * c.uz, dbb = dz * c.ux - dx * c.uz;
  for (const k of c.blocks) {
    if (hitsLocalBox(oa, ly, ob, da, dy, dbb, k.a0, k.a1, -FOOTING, k.top + PARAPET, k.b0, k.b1, maxT)) return true;
  }
  const t = ATRIUM.t / 2;
  for (const w of c.walls) {
    if (w.y0 > 0) continue; // the lintel: the doorway's light comes through under it, the wall over it is thin
    if (hitsLocalBox(oa, ly, ob, da, dy, dbb, Math.min(w.a0, w.a1) - t, Math.max(w.a0, w.a1) + t, -FOOTING, ATRIUM.h,
      Math.min(w.b0, w.b1) - t, Math.max(w.b0, w.b1) + t, maxT)) return true;
  }
  return false;
}
