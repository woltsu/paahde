// The datacenter (docs/levels/datacenter.md): a vestibule you arrive in, a long straight stair down, a hallway, the lift
// lobby, a deep stairwell shaft and a passage at its bottom to a plain concrete hall of server racks with a UPS room off
// the side. Its layout is data here, shared by the sim (collision: every box but the 'draw' ones), the
// client's builder (src/levels/datacenter/: every box but the 'collide' ones, the racks instanced) and the server (exits).
// Pure data, seeded (mulberry32), no three.js, Node type stripping rules. The rack list's order is part of the look
// (the shader hashes the instance index): keep the generator's loop order stable.
import { mulberry32 } from '../noise.ts';
import { DESERT, STEP_UP, type Box, type Level, type LevelDoor, type LevelPoint } from '../levels.ts';
import { boxGrid, ceilingBoxes, collideBoxes, groundBoxes, solidNear } from './boxes.ts';

export type Vec3 = [number, number, number];
export type ZoneId = 'vestibule' | 'stairs' | 'corridor' | 'lobby' | 'shaft' | 'passage' | 'hall' | 'ups';
export type LevelMat = 'floor' | 'wall' | 'pillar' | 'ceiling' | 'steel' | 'tray' | 'cable' | 'equipment'
  | 'door' | 'strip' | 'downlight' | 'emergency' | 'paint' | 'hazard' | 'rack'
  /** Cast-concrete steps and landings (no bake: they stand at many heights over one spot). */
  | 'stair'
  /** Collision only, drawn by the level's own shell (the beginning's ring: src/levels/beginning/ring.ts). */
  | 'shell';
/** 'both': collides and is drawn; 'collide': collision only (the rack runs: the instanced racks draw them); 'draw': visual only. */
export type BoxUse = 'both' | 'collide' | 'draw';
/** `gate`: a gated solid (shared/levels/boxes.ts BoxGrid.gate): its mask of PlayerState.gates bits, < 0 for one that shuts.
 *  `fy`: the floor its shading counts up from (a wall's dado and contact shade), when not its zone's (LevelLayout.floors);
 *  NO_FLOOR for one standing on no one floor (the stairs' walls, the shaft's). */
export type LevelBox<Z extends string = ZoneId> = { b: Box; mat: LevelMat; zone: Z; use: BoxUse; gate?: number; fy?: number;
  /** A light's own box (a strip, a downlight's disc, an emergency lamp): the fixture it is, whose state it shows (Fixture.state); -1: a broken one that is no fixture's. */
  lamp?: number };
/** A steel pipe (a railing's rail or post) from a to b, radius r (m): drawn only (its collision is a 'collide' box). */
export type Pipe = { a: Vec3; b: Vec3; r: number };
/** One rack: bottom-centre position (y: its floor, 0 when absent); face +1 = front towards +z. Variant 0 perforated, 1
 *  glass, 2 network. */
export type Rack = { x: number; y?: number; z: number; face: 1 | -1; variant: 0 | 1 | 2 };
export type Fixture<Z extends string = ZoneId> = {
  kind: 'point' | 'spot';
  role: 'main' | 'emergency';
  pos: Vec3;
  /** Spot only: cone half-angle (rad) and penumbra 0..1; they point straight down. */
  angle?: number;
  penumbra?: number;
  color: number;
  intensity: number;
  range: number;
  decay: number;
  castsShadow: boolean;
  /** Broken (never lit) or flickering (src/levels/datacenter/lamps.ts); steady when absent. */
  state?: 'dead' | 'flicker';
  /** Lit by the same strip as fixture `follow`: its state and its flicker are that one's. */
  follow?: number;
  zone: Z;
};
/** A level built of boxes (the datacenter, the beginning: shared/levels/beginning.ts), its zones `Z`. */
export type LevelLayout<Z extends string = ZoneId> = {
  id: string;
  bounds: Box;
  /** Interiors, for "which zone am I in" (fixture scoring, audio). */
  zones: Record<Z, Box>;
  /** Each zone's ceiling height (the walls' contact shade). */
  ceilings: Record<Z, number>;
  /** Each zone's floor height (0 when absent): walls, pillars and equipment shade up from it, the bake reads it. */
  floors?: Record<Z, number>;
  /** The x of the hall's cross aisle (0 when absent): the perforated tiles lie either side of it (bake.ts). */
  aisleX?: number;
  boxes: LevelBox<Z>[];
  racks: Rack[];
  fixtures: Fixture<Z>[];
  spawns: LevelPoint[];
  /** Trigger volumes in front of the exit door: F in one leaves (server/world.ts). */
  exits: Box[];
  /** How tall its racks stand (m; DC.rack.h, 2.0, when absent): the instanced racks and their shader follow it. */
  rackH?: number;
  /** Steel pipes: the stairwell's railings. */
  pipes?: Pipe[];
  /** The far-light bake's texel (m; src/levels/datacenter/bake.ts TEXEL when absent). */
  bakeTexel?: number;
};

export const DC = {
  hallX: 12, hallZ: 28, hallH: 4.2, wall: 0.3, slab: 0.3,
  rack: { w: 0.6, d: 1.2, h: 2.0 }, crossAisle: 1.2 /* half width */, perBlock: 14,
  rowZ0: 3.0, rows: 8, cold: 1.8, hot: 1.2, emptyChance: 0.06,
  tray: { y0: 2.4, y1: 2.55, w: 0.45 }, stripY: 3.6,
  vest: { x: 3, z0: -5.3, z1: -0.3, h: 3.0 },
  /** In the hall's own frame (HALL below puts it in the level's). */
  ups: { x0: 12.3, x1: 18.3, z0: 2, z1: 10, h: 3.4, door0: 3.0, door1: 4.4, doorH: 2.3 },
  hallDoor: { x: 0.9, h: 2.4 },
  // --- The way down (docs/levels/datacenter.md "The way down"): the vestibule's door opens on a landing at the head of a
  // long straight stair under a stepped vault; a hallway at its foot, the lift lobby, then the stairwell shaft and a passage
  // at its bottom to the hall.
  /** The straight stair: half width; the head landing from z 0 to z0; its steps; the vault this far over each step. */
  stair: { x: 1.8, z0: 2, steps: 59, tread: 0.33, rise: 0.2, vault: 4.5, per: 7 },
  corridor: { z1: 35.7, h: 3.2 },
  lobby: { x: 6, z0: 36, z1: 42, h: 3.6, lift: { x0: -3.4, x1: -0.6, h: 2.4 }, door: { x0: 1.6, x1: 3.2, h: 2.4 } },
  /** The stairwell: its interior, the flights' width, how many flights, each one's drop and risers, the roof over the top
   *  landing. */
  shaft: { x0: 1.2, x1: 15.2, z0: 42.3, z1: 56.3, w: 2.6, flights: 9, drop: 6, risers: 25, roof: 5.3, rail: 1.0 },
  /** (Ends where the hall's frame lands on the floor's 0.6 m tile lattice: its seams run along the rack rows.) */
  passage: { x0: 1.2, x1: 3.6, z1: 69.9, h: 3.0 },
  /** Past the dark start, the share of lights that are broken, and of the rest the share that flicker. */
  broken: 0.5, flicker: 0.5,
} as const;

const MAIN = 0xeef3ff, AMBER = 0xff7a1a;
/** A box's `fy` for walls that stand on no one floor (the stairs', the shaft's): no floor shade, no far light. */
export const NO_FLOOR = -1e4;

/** Floor heights down the way: the hallway's (the straight stair's foot) and the shaft's bottom (the hall's floor). */
export const DC_Y = {
  corridor: -DC.stair.rise * (DC.stair.steps + 1),
  bottom: -DC.stair.rise * (DC.stair.steps + 1) - DC.shaft.flights * DC.shaft.drop,
};
/** Where the hall's own frame (its door at x 0, its floor at y 0, its south wall at z [-0.3, 0]) sits in the level's: at the
 *  far end of the passage, at the bottom. */
export const HALL = { x: (DC.passage.x0 + DC.passage.x1) / 2, y: DC_Y.bottom, z: DC.passage.z1 + DC.wall };

export function datacenterLayout(seed = 1): LevelLayout {
  const rand = mulberry32(seed);
  const boxes: LevelBox[] = [], racks: Rack[] = [], fixtures: Fixture[] = [], pipes: Pipe[] = [];
  const add = (mat: LevelMat, zone: ZoneId, use: BoxUse, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, fy?: number) =>
    boxes.push(fy === undefined ? { b: [x0, x1, y0, y1, z0, z1], mat, zone, use } : { b: [x0, x1, y0, y1, z0, z1], mat, zone, use, fy });
  const point = (role: Fixture['role'], zone: ZoneId, x: number, y: number, zz: number, color: number, intensity: number, range: number) =>
    fixtures.push({ kind: 'point', role, pos: [x, y, zz], color, intensity, range, decay: 1.5, castsShadow: false, zone });
  const spot = (zone: ZoneId, x: number, y: number, zz: number) => {
    fixtures.push({ kind: 'spot', role: 'main', pos: [x, y, zz], angle: 0.95, penumbra: 0.5, color: MAIN, intensity: 6, range: 10, decay: 1.5, castsShadow: true, zone });
    add('downlight', zone, 'draw', x - 0.2, x + 0.2, y + 0.02, y + 0.06, zz - 0.2, zz + 0.2);
  };
  const { wall: t, slab: s, hallX: X, hallZ: Z, hallH: H, vest: V, ups: U, hallDoor: D } = DC;

  // --- The vestibule: where you arrive, the closed steel door out in its south wall, the doorway on to the stairs north.
  add('floor', 'vestibule', 'both', -V.x - t, V.x + t, -s, 0, V.z0 - t, V.z1);
  add('ceiling', 'vestibule', 'both', -V.x - t, V.x + t, V.h, V.h + s, V.z0 - t, V.z1);
  add('wall', 'vestibule', 'both', -V.x - t, -V.x, -s, V.h + s, V.z0 - t, V.z1);
  add('wall', 'vestibule', 'both', V.x, V.x + t, -s, V.h + s, V.z0 - t, V.z1);
  add('wall', 'vestibule', 'both', -V.x - t, V.x + t, -s, V.h + s, V.z0 - t, V.z0);
  add('door', 'vestibule', 'draw', -0.9, 0.9, 0, 2.2, V.z0, V.z0 + 0.02); // the exit, its wall behind it solid
  add('steel', 'vestibule', 'draw', -0.98, 0.98, 2.2, 2.28, V.z0, V.z0 + 0.04);
  add('hazard', 'vestibule', 'draw', -1.2, 1.2, 0, 0.003, V.z0, V.z0 + 0.6);
  add('equipment', 'vestibule', 'both', 2.2, V.x, 0, 0.9, -4.6, -3.4); // a bench-height cabinet
  add('equipment', 'vestibule', 'draw', 1.05, 1.17, 1.2, 1.36, -0.32, -0.3); // the card reader by the inner door
  add('strip', 'vestibule', 'draw', -1.5, 1.5, V.h - 0.06, V.h, -2.86, -2.74);
  // Its north wall round the doorway (a lintel over it), as tall as the stair's vault behind it.
  const SD = DC.stair;
  add('wall', 'vestibule', 'both', -V.x - t, -D.x, -s, SD.vault + s, V.z1, 0);
  add('wall', 'vestibule', 'both', D.x, V.x + t, -s, SD.vault + s, V.z1, 0);
  add('wall', 'vestibule', 'both', -D.x, D.x, D.h, SD.vault + s, V.z1, 0);
  add('steel', 'stairs', 'draw', -D.x - 0.08, -D.x, 0, D.h, 0, 0.04);
  add('steel', 'stairs', 'draw', D.x, D.x + 0.08, 0, D.h, 0, 0.04);
  add('steel', 'stairs', 'draw', -D.x - 0.08, D.x + 0.08, D.h, D.h + 0.08, 0, 0.04);
  point('main', 'vestibule', 0, 2.8, -2.8, MAIN, 2, 6);
  point('emergency', 'vestibule', 0, 2.7, -0.6, AMBER, 0.8, 4);
  point('emergency', 'vestibule', 0, 2.5, V.z0 + 0.3, AMBER, 0.8, 4);
  spot('vestibule', 0, V.h - 0.1, -1.5);

  // --- The straight stair: a landing, then 59 steps down 12 m in a cast-concrete cut 3.6 m wide, its vault stepping down
  // with it every 7 steps. Lit only every other bay: you walk down through the dark between.
  const zEnd = SD.z0 + SD.steps * SD.tread, yC = DC_Y.corridor, W = SD.x;
  add('floor', 'stairs', 'both', -W - t, W + t, -s, 0, V.z1, SD.z0); // (from under the doorway)
  add('hazard', 'stairs', 'draw', -W, W, 0, 0.003, SD.z0 - 0.6, SD.z0);
  for (let i = 0; i < SD.steps; i++) {
    const y = -SD.rise * (i + 1), z0 = SD.z0 + i * SD.tread;
    add('stair', 'stairs', 'both', -W, W, y - 0.5, y, z0, z0 + SD.tread);
  }
  for (const x of [-W - t, W]) add('pillar', 'stairs', 'both', x, x + t, yC - s, SD.vault + s, 0, zEnd, NO_FLOOR);
  const bays = Math.ceil(SD.steps / SD.per);
  for (let k = 0; k < bays; k++) {
    const za = k === 0 ? 0 : SD.z0 + k * SD.per * SD.tread, zb = Math.min(zEnd, SD.z0 + (k + 1) * SD.per * SD.tread);
    const c = SD.vault - k * SD.per * SD.rise;
    // Thicker than a bay's drop, so the step down from one to the next is closed.
    add('ceiling', 'stairs', 'both', -W - t, W + t, c, c + SD.per * SD.rise + 0.3, za, zb);
    if (k % 2 === 1) continue;
    for (const x of [-1.1, 1.1]) add('strip', 'stairs', 'draw', x - 0.06, x + 0.06, c - 0.06, c, za + 0.4, zb - 0.4);
    point('main', 'stairs', 0, c - 0.6, (za + zb) / 2, MAIN, 3, 9);
  }
  point('emergency', 'stairs', 0, 2.7, 0.05, AMBER, 0.8, 4);

  // --- The hallway at its foot: painted block again, pipes and a cable tray along its ceiling, half its lights dead.
  const CO = DC.corridor, cH = yC + CO.h;
  add('floor', 'corridor', 'both', -W - t, W + t, yC - s, yC, zEnd, CO.z1);
  // (Its ceiling is thick enough to close the end of the stair's last vault bay over it.)
  add('ceiling', 'corridor', 'both', -W - t, W + t, cH, SD.vault - (bays - 1) * SD.per * SD.rise + s, zEnd, CO.z1);
  for (const x of [-W - t, W]) add('wall', 'corridor', 'both', x, x + t, yC - s, cH + s, zEnd, CO.z1);
  // Two pipes along the east wall on trapeze hangers (a bar fixed to the wall, a rod up to the ceiling at its free end); the
  // cable tray on rods either side of it, its cables in it.
  const hang = (zone: ZoneId, x0: number, x1: number, wallX: number, y: number, ceil: number, za: number, zb: number) => {
    for (let zz = za + 0.3; zz < zb - 0.2; zz += 1.5) {
      add('steel', zone, 'draw', Math.min(x0, wallX), Math.max(x1, wallX), y - 0.04, y, zz - 0.025, zz + 0.025);
      const rx = Math.abs(wallX - x1) < Math.abs(wallX - x0) ? x0 : x1 - 0.02; // (at its free end)
      add('steel', zone, 'draw', rx, rx + 0.02, y, ceil, zz - 0.01, zz + 0.01);
    }
  };
  add('steel', 'corridor', 'draw', 1.1, 1.24, cH - 0.42, cH - 0.28, zEnd + 0.1, CO.z1 - 0.1); // pipes
  add('steel', 'corridor', 'draw', 1.4, 1.5, cH - 0.42, cH - 0.32, zEnd + 0.1, CO.z1 - 0.1);
  hang('corridor', 1.06, 1.8, W, cH - 0.42, cH, zEnd + 0.1, CO.z1 - 0.1);
  add('tray', 'corridor', 'draw', -1.6, -1.1, cH - 0.5, cH - 0.44, zEnd + 0.1, CO.z1 - 0.1);
  add('cable', 'corridor', 'draw', -1.5, -1.2, cH - 0.44, cH - 0.38, zEnd + 0.3, CO.z1 - 0.3);
  for (let zz = zEnd + 0.4; zz < CO.z1 - 0.3; zz += 1.5) {
    for (const x of [-1.62, -1.1]) add('steel', 'corridor', 'draw', x, x + 0.02, cH - 0.5, cH, zz - 0.01, zz + 0.01);
  }
  for (const [za, zb, lit] of [[22.6, 25.0, true], [27.4, 29.8, false], [32.2, 34.6, true]] as const) {
    add('strip', 'corridor', 'draw', -0.06, 0.06, cH - 0.06, cH, za, zb);
    if (lit) point('main', 'corridor', 0, cH - 0.4, (za + zb) / 2, MAIN, 2.5, 8);
  }
  add('steel', 'corridor', 'draw', -W, -W + 0.06, yC, cH, CO.z1 - 0.08, CO.z1); // the frame into the lobby
  add('steel', 'corridor', 'draw', W - 0.06, W, yC, cH, CO.z1 - 0.08, CO.z1);

  // --- The lift lobby: the lift's doors dead in its north wall, pried a hand's width apart on the dark; the stairwell's
  // door beside them.
  const LB = DC.lobby, lH = yC + LB.h, LF = LB.lift, LD = LB.door;
  add('floor', 'lobby', 'both', -LB.x - t, LB.x + t, yC - s, yC, CO.z1, LB.z1);
  add('ceiling', 'lobby', 'both', -LB.x - t, LB.x + t, lH, lH + s, CO.z1, LB.z1);
  add('wall', 'lobby', 'both', -LB.x - t, -W, yC - s, lH + s, CO.z1, LB.z0); // south, round the hallway's end
  add('wall', 'lobby', 'both', W, LB.x + t, yC - s, lH + s, CO.z1, LB.z0);
  add('wall', 'lobby', 'both', -W, W, cH, lH + s, CO.z1, LB.z0);
  add('wall', 'lobby', 'both', -LB.x - t, -LB.x, yC - s, lH + s, LB.z0, LB.z1);
  add('wall', 'lobby', 'both', LB.x, LB.x + t, yC - s, lH + s, LB.z0, LB.z1);
  add('wall', 'lobby', 'both', -LB.x - t, LD.x0, yC - s, lH + s, LB.z1, LB.z1 + t); // north, round the stairwell door
  add('wall', 'lobby', 'both', LD.x1, LB.x + t, yC - s, lH + s, LB.z1, LB.z1 + t);
  add('wall', 'lobby', 'both', LD.x0, LD.x1, yC + LD.h, lH + s, LB.z1, LB.z1 + t);
  add('floor', 'lobby', 'both', LD.x0, LD.x1, yC - s, yC, LB.z1, LB.z1 + t); // its threshold
  const mid = (LF.x0 + LF.x1) / 2, gap = 0.05;
  add('door', 'lobby', 'draw', LF.x0, mid - gap, yC, yC + LF.h, LB.z1 - 0.04, LB.z1);
  add('door', 'lobby', 'draw', mid + gap, LF.x1, yC, yC + LF.h, LB.z1 - 0.04, LB.z1);
  add('ceiling', 'lobby', 'draw', mid - gap, mid + gap, yC, yC + LF.h, LB.z1 - 0.01, LB.z1); // the black between them
  add('steel', 'lobby', 'draw', LF.x0 - 0.1, LF.x0, yC, yC + LF.h, LB.z1 - 0.06, LB.z1);
  add('steel', 'lobby', 'draw', LF.x1, LF.x1 + 0.1, yC, yC + LF.h, LB.z1 - 0.06, LB.z1);
  add('steel', 'lobby', 'draw', LF.x0 - 0.1, LF.x1 + 0.1, yC + LF.h, yC + LF.h + 0.1, LB.z1 - 0.06, LB.z1);
  add('equipment', 'lobby', 'draw', LF.x1 + 0.3, LF.x1 + 0.42, yC + 1.1, yC + 1.34, LB.z1 - 0.03, LB.z1); // its call panel
  add('steel', 'lobby', 'draw', LD.x0 - 0.08, LD.x0, yC, yC + LD.h, LB.z1 - 0.04, LB.z1);
  add('steel', 'lobby', 'draw', LD.x1, LD.x1 + 0.08, yC, yC + LD.h, LB.z1 - 0.04, LB.z1);
  add('steel', 'lobby', 'draw', LD.x0 - 0.08, LD.x1 + 0.08, yC + LD.h, yC + LD.h + 0.08, LB.z1 - 0.04, LB.z1);
  add('hazard', 'lobby', 'draw', LD.x0 - 0.2, LD.x1 + 0.2, yC, yC + 0.003, LB.z1 - 0.6, LB.z1);
  add('strip', 'lobby', 'draw', -3.5, 3.5, lH - 0.06, lH, 38.94, 39.06);
  point('main', 'lobby', -2.6, lH - 0.4, 39, MAIN, 2.5, 8);
  point('emergency', 'lobby', mid, yC + LF.h + 0.3, LB.z1 - 0.05, AMBER, 0.8, 4); // over the lift: the only light it has
  point('emergency', 'lobby', (LD.x0 + LD.x1) / 2, yC + LD.h + 0.3, LB.z1 - 0.05, AMBER, 0.8, 4);

  // --- The stairwell: a 14 m square shaft, 54 m deep. Nine flights wind down its walls round an open well, each 6 m down
  // to a corner landing; a steel pipe railing a metre high along the well (a top and a mid rail on posts, following the
  // flight's slope), which is all there is between you and the bottom (Level.fatalFall). Yellow nosings on the steps; amber lamps at each landing, a cold work light every other one.
  const SH = DC.shaft, sw = SH.w, top = yC, bottom = DC_Y.bottom, roof = top + SH.roof;
  const run = SH.x1 - SH.x0 - 2 * sw, treads = SH.risers - 1, T = run / treads, R = SH.drop / SH.risers, P = 0.2;
  add('floor', 'shaft', 'both', SH.x0 - t, SH.x1 + t, bottom - s, bottom, SH.z0 - t, SH.z1 + t);
  add('ceiling', 'shaft', 'both', SH.x0 - t, SH.x1 + t, roof, roof + s, SH.z0 - t, SH.z1 + t);
  add('pillar', 'shaft', 'both', SH.x0 - t, SH.x0, bottom - s, roof + s, SH.z0, SH.z1, NO_FLOOR); // west
  add('pillar', 'shaft', 'both', SH.x1, SH.x1 + t, bottom - s, roof + s, SH.z0, SH.z1, NO_FLOOR); // east
  // South: the lobby's wall stands in it at the top (its door), north: the passage's door at the bottom.
  add('pillar', 'shaft', 'both', SH.x0 - t, SH.x1 + t, bottom - s, yC - s, SH.z0 - t, SH.z0, NO_FLOOR);
  add('pillar', 'shaft', 'both', LB.x + t, SH.x1 + t, yC - s, lH + s, SH.z0 - t, SH.z0, NO_FLOOR);
  add('pillar', 'shaft', 'both', SH.x0 - t, SH.x1 + t, lH + s, roof + s, SH.z0 - t, SH.z0, NO_FLOOR);
  const PA = DC.passage, pH = bottom + PA.h;
  add('pillar', 'shaft', 'both', SH.x0 - t, LD.x0, bottom - s, roof + s, SH.z1, SH.z1 + t, NO_FLOOR);
  add('pillar', 'shaft', 'both', LD.x1, SH.x1 + t, bottom - s, roof + s, SH.z1, SH.z1 + t, NO_FLOOR);
  add('pillar', 'shaft', 'both', LD.x0, LD.x1, bottom + LD.h, roof + s, SH.z1, SH.z1 + t, NO_FLOOR);
  // The corners going round (south-west, north-west, north-east, south-east) and each flight's strip along a wall:
  // [x0, x1, z0, z1] and the way down it.
  const corner = [
    [SH.x0, SH.x0 + sw, SH.z0, SH.z0 + sw], [SH.x0, SH.x0 + sw, SH.z1 - sw, SH.z1],
    [SH.x1 - sw, SH.x1, SH.z1 - sw, SH.z1], [SH.x1 - sw, SH.x1, SH.z0, SH.z0 + sw],
  ];
  for (let f = 0; f <= SH.flights; f++) {
    const h = top - f * SH.drop, c = corner[f % 4];
    // Landings (the bottom one is the shaft's floor).
    if (f < SH.flights) add('stair', 'shaft', 'both', c[0], c[1], h - 0.45, h, c[2], c[3]);
    if (f === SH.flights) break;
    // This flight, from corner f to f + 1 along its wall: west (+z), north (+x), east (-z), south (-x).
    const side = f % 4;
    for (let j = 1; j <= treads; j++) {
      const y = h - j * R, a = (j - 1) * T, b = j * T;
      let st: number[], pa: number[], no: number[];
      if (side === 0) { // west wall, going north; the well to the east
        const z0 = SH.z0 + sw + a, z1 = SH.z0 + sw + b;
        st = [SH.x0, SH.x0 + sw, z0, z1]; pa = [SH.x0 + sw - P, SH.x0 + sw, z0, z1]; no = [SH.x0, SH.x0 + sw - P, z1 - 0.05, z1];
      } else if (side === 1) { // north wall, going east; the well to the south
        const x0 = SH.x0 + sw + a, x1 = SH.x0 + sw + b;
        st = [x0, x1, SH.z1 - sw, SH.z1]; pa = [x0, x1, SH.z1 - sw, SH.z1 - sw + P]; no = [x1 - 0.05, x1, SH.z1 - sw + P, SH.z1];
      } else if (side === 2) { // east wall, going south; the well to the west
        const z1 = SH.z1 - sw - a, z0 = SH.z1 - sw - b;
        st = [SH.x1 - sw, SH.x1, z0, z1]; pa = [SH.x1 - sw, SH.x1 - sw + P, z0, z1]; no = [SH.x1 - sw + P, SH.x1, z0, z0 + 0.05];
      } else { // south wall, going west; the well to the north
        const x1 = SH.x1 - sw - a, x0 = SH.x1 - sw - b;
        st = [x0, x1, SH.z0, SH.z0 + sw]; pa = [x0, x1, SH.z0 + sw - P, SH.z0 + sw]; no = [x0, x0 + 0.05, SH.z0, SH.z0 + sw - P];
      }
      add('stair', 'shaft', 'both', st[0], st[1], y - 0.45, y, st[2], st[3]);
      add('pillar', 'shaft', 'collide', pa[0], pa[1], y, y + SH.rail, pa[2], pa[3]); // (the railing's: drawn as pipes)
      add('paint', 'shaft', 'draw', no[0], no[1], y, y + 0.003, no[2], no[3]);
    }
    // Its railing along the well's edge, 0.1 m in from it: rails parallel to the nosings, carried 0.1 m past each end to
    // the corner posts where it meets the next flight's; posts every ~1.5 m on the steps.
    const along = (u: number): [number, number] => side === 0 ? [SH.x0 + sw - 0.1, SH.z0 + sw + u] : side === 1 ? [SH.x0 + sw + u, SH.z1 - sw + 0.1]
      : side === 2 ? [SH.x1 - sw + 0.1, SH.z1 - sw - u] : [SH.x1 - sw - u, SH.z0 + sw - 0.1];
    const railY = (u: number) => h - (u * R) / T;
    for (const k of [0.5, SH.rail - 0.05]) {
      const [ax, az] = along(-0.1), [bx, bz] = along(run + 0.1);
      pipes.push({ a: [ax, railY(-0.1) + k, az], b: [bx, railY(run + 0.1) + k, bz], r: 0.024 });
    }
    const posts = Math.ceil(run / 1.5);
    for (let k = 1; k < posts; k++) {
      const u = (k * run) / posts, [px, pz] = along(u);
      pipes.push({ a: [px, h - Math.ceil(u / T) * R, pz], b: [px, railY(u) + SH.rail - 0.03, pz], r: 0.022 });
    }
    { // the corner post it ends at, on the next landing (as tall as the higher rail end there)
      const [px, pz] = along(run + 0.1);
      pipes.push({ a: [px, h - SH.drop, pz], b: [px, railY(run + 0.1) + SH.rail - 0.03, pz], r: 0.026 });
    }
    // Lamps on the wall at the landing this flight leaves: amber at every one, a cold work light every other one (on the
    // corner's outer walls: x at its wall, z at its wall).
    const wx = c[0] === SH.x0 ? SH.x0 + 0.15 : SH.x1 - 0.15, wz = c[2] === SH.z0 ? SH.z0 + 0.05 : SH.z1 - 0.05;
    const cx = (c[0] + c[1]) / 2, cz = (c[2] + c[3]) / 2;
    if (f > 0) point('emergency', 'shaft', cx, h + 2.4, wz, AMBER, 1.1, 6);
    if (f % 2 === 0) {
      add('strip', 'shaft', 'draw', wx - 0.15, wx + 0.15, h + 2.9, h + 2.96, cz - 0.4, cz + 0.4);
      point('main', 'shaft', wx, h + 2.7, cz, MAIN, 3, 10);
    }
  }
  // The top landing's edge over the well (no flight comes up to it), and a lamp over the bottom.
  add('pillar', 'shaft', 'collide', SH.x0 + sw - P, SH.x0 + sw, top, top + SH.rail, SH.z0, SH.z0 + sw);
  {
    const x = SH.x0 + sw - 0.1, z0 = SH.z0 + 0.05, z1 = SH.z0 + sw - 0.1;
    for (const k of [0.5, SH.rail - 0.05]) pipes.push({ a: [x, top + k, z0], b: [x, top + k, z1], r: 0.024 });
    for (const z of [z0, (z0 + z1) / 2, z1]) pipes.push({ a: [x, top, z], b: [x, top + SH.rail - 0.03, z], r: z === z1 ? 0.026 : 0.022 });
  }
  point('emergency', 'shaft', (LD.x0 + LD.x1) / 2, bottom + LD.h + 0.3, SH.z1 - 0.05, AMBER, 1.1, 6);
  spot('shaft', (corner[0][0] + corner[0][1]) / 2, roof - 0.1, (corner[0][2] + corner[0][3]) / 2);
  // A beam across the well under the roof, its hoist cables hanging into the dark: one all the way down, one snapped.
  const wx0 = SH.x0 + sw, wx1 = SH.x1 - sw, wz0 = SH.z0 + sw, wz1 = SH.z1 - sw, wcx = (wx0 + wx1) / 2, wcz = (wz0 + wz1) / 2;
  add('steel', 'shaft', 'draw', SH.x0, SH.x1, roof - 0.5, roof, wcz - 0.2, wcz + 0.2);
  add('cable', 'shaft', 'draw', wcx - 0.6, wcx - 0.53, bottom + 1.6, roof - 0.5, wcz - 0.04, wcz + 0.03);
  add('cable', 'shaft', 'draw', wcx + 0.5, wcx + 0.56, top - 21, roof - 0.5, wcz - 0.03, wcz + 0.03);
  // What came down that way, at the bottom: a smashed cabinet, a cable tray, a lump of concrete.
  add('equipment', 'shaft', 'both', wcx - 2.2, wcx - 0.6, bottom, bottom + 0.9, wcz + 0.4, wcz + 1.4);
  add('tray', 'shaft', 'draw', wcx + 0.4, wcx + 3.4, bottom, bottom + 0.06, wcz - 1.6, wcz - 1.15);
  add('pillar', 'shaft', 'both', wcx + 1.2, wcx + 2.1, bottom, bottom + 0.5, wcz + 1.8, wcz + 2.3);

  // --- The passage at the bottom to the hall's door: low, pipes overhead, the hum of the racks ahead.
  add('floor', 'passage', 'both', PA.x0 - t, PA.x1 + t, bottom - s, bottom, SH.z1 + t, PA.z1);
  add('ceiling', 'passage', 'both', PA.x0 - t, PA.x1 + t, pH, pH + s, SH.z1 + t, PA.z1);
  add('wall', 'passage', 'both', PA.x0 - t, PA.x0, bottom - s, pH + s, SH.z1 + t, PA.z1);
  add('wall', 'passage', 'both', PA.x1, PA.x1 + t, bottom - s, pH + s, SH.z1 + t, PA.z1);
  add('steel', 'passage', 'draw', PA.x1 - 0.3, PA.x1 - 0.16, pH - 0.4, pH - 0.26, SH.z1 + t + 0.1, PA.z1 - 0.1);
  hang('passage', PA.x1 - 0.34, PA.x1, PA.x1, pH - 0.4, pH, SH.z1 + t + 0.1, PA.z1 - 0.1);
  add('cable', 'passage', 'draw', PA.x0 + 0.1, PA.x0 + 0.3, pH - 0.08, pH, SH.z1 + t + 0.1, PA.z1 - 0.1); // (clipped to the ceiling)
  add('strip', 'passage', 'draw', 2.34, 2.46, pH - 0.06, pH, 59.5, 62.5);
  point('main', 'passage', 2.4, pH - 0.4, 61, MAIN, 2, 7);
  add('hazard', 'passage', 'draw', PA.x0, PA.x1, bottom, bottom + 0.003, PA.z1 - 0.6, PA.z1);

  // --- The hall, in its own frame at HALL: a plain concrete hall of racks, its UPS room off the east side.
  const O = HALL;
  const hadd = (mat: LevelMat, zone: ZoneId, use: BoxUse, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
    add(mat, zone, use, x0 + O.x, x1 + O.x, y0 + O.y, y1 + O.y, z0 + O.z, z1 + O.z);
  const hpoint = (role: Fixture['role'], zone: ZoneId, x: number, y: number, zz: number, color: number, intensity: number, range: number) =>
    point(role, zone, x + O.x, y + O.y, zz + O.z, color, intensity, range);
  // The hall's shell: floor, ceiling, walls split round the two doors (lintels over them).
  hadd('floor', 'hall', 'both', -X - t, X + t, -s, 0, -t, Z + t);
  hadd('ceiling', 'hall', 'both', -X - t, X + t, H, H + s, -t, Z + t);
  hadd('wall', 'hall', 'both', -X - t, -D.x, -s, H + s, -t, 0); // south, either side of the hall door
  hadd('wall', 'hall', 'both', D.x, X + t, -s, H + s, -t, 0);
  hadd('wall', 'hall', 'both', -D.x, D.x, D.h, H + s, -t, 0); // lintel
  hadd('wall', 'hall', 'both', -X - t, X + t, -s, H + s, Z, Z + t); // north
  hadd('wall', 'hall', 'both', -X - t, -X, -s, H + s, 0, Z); // west
  hadd('wall', 'hall', 'both', X, X + t, -s, H + s, 0, U.door0); // east, round the UPS room's door
  hadd('wall', 'hall', 'both', X, X + t, -s, H + s, U.door1, Z);
  hadd('wall', 'hall', 'both', X, X + t, U.doorH, H + s, U.door0, U.door1);
  // Downstand beams over the pillar lines, the pillars (one more at the end of the cross aisle).
  for (const z of [5.1, 15.9, 25.5]) hadd('ceiling', 'hall', 'both', -X, X, 3.7, H, z - 0.2, z + 0.2);
  for (const [x, z] of [[-10.8, 5.1], [10.8, 5.1], [-10.8, 15.9], [10.8, 15.9], [-10.8, 25.5], [10.8, 25.5], [0, 25.5]]) {
    hadd('pillar', 'hall', 'both', x - 0.25, x + 0.25, 0, 3.7, z - 0.25, z + 0.25);
  }
  // Cooling units against the north wall.
  for (const x of [-8.4, -3.0, 3.0, 8.4]) hadd('equipment', 'hall', 'both', x - 1.2, x + 1.2, 0, 2.0, Z - 0.9, Z);

  // Rack rows: two blocks of slots either side of the cross aisle; a run of racks is one collision box, ended by an empty
  // slot (never an end one). Trays over every row, hung on rods; floor paint round each block.
  let z: number = DC.rowZ0;
  const aisles: number[] = [1.5]; // strip lines: the south perimeter aisle, then the middle of every aisle
  for (let r = 0; r < DC.rows; r++) {
    const face: 1 | -1 = r % 2 === 0 ? 1 : -1, z0 = z, z1 = z + DC.rack.d, zc = (z0 + z1) / 2;
    for (const side of [-1, 1]) {
      let run: number[] = [];
      const flush = () => {
        if (!run.length) return;
        const xs = run.flatMap((i) => [side * (DC.crossAisle + i * DC.rack.w), side * (DC.crossAisle + (i + 1) * DC.rack.w)]);
        hadd('rack', 'hall', 'collide', Math.min(...xs), Math.max(...xs), 0, DC.rack.h, z0, z1);
        run = [];
      };
      for (let i = 0; i < DC.perBlock; i++) {
        const end = i === 0 || i === DC.perBlock - 1;
        if (!end && rand() < DC.emptyChance) { flush(); continue; }
        const v = rand();
        racks.push({ x: side * (DC.crossAisle + (i + 0.5) * DC.rack.w) + O.x, y: O.y, z: zc + O.z, face, variant: v < 0.75 ? 0 : v < 0.9 ? 1 : 2 });
        run.push(i);
      }
      flush();
      const xa = side < 0 ? -DC.crossAisle - DC.perBlock * DC.rack.w : DC.crossAisle;
      const xb = xa + DC.perBlock * DC.rack.w;
      hadd('tray', 'hall', 'draw', xa, xb, DC.tray.y0, DC.tray.y1, zc - DC.tray.w / 2, zc + DC.tray.w / 2);
      if (rand() < 0.5) hadd('cable', 'hall', 'draw', xa + 0.3, xb - 0.3, DC.tray.y1, DC.tray.y1 + 0.08, zc - 0.12, zc + 0.02);
      for (let x = xa + 0.3; x < xb; x += 1.8) {
        hadd('steel', 'hall', 'draw', x - 0.01, x + 0.01, DC.tray.y1, 3.7, zc - DC.tray.w / 2 - 0.02, zc - DC.tray.w / 2);
        hadd('steel', 'hall', 'draw', x - 0.01, x + 0.01, DC.tray.y1, 3.7, zc + DC.tray.w / 2, zc + DC.tray.w / 2 + 0.02);
      }
      // Yellow lines 0.3 m off the block, 8 cm wide.
      const o = 0.3, w = 0.08;
      hadd('paint', 'hall', 'draw', xa - o - w, xb + o + w, 0, 0.003, z0 - o - w, z0 - o);
      hadd('paint', 'hall', 'draw', xa - o - w, xb + o + w, 0, 0.003, z1 + o, z1 + o + w);
    }
    const next = z1 + (r === DC.rows - 1 ? 0 : face === 1 ? DC.cold : DC.hot);
    aisles.push(r === DC.rows - 1 ? 25.3 : (z1 + next) / 2);
    z = next;
  }
  // Light strips under the ceiling over every aisle, the cross aisle left to the downlights.
  for (const az of aisles) {
    hadd('strip', 'hall', 'draw', -X + 0.4, -1.0, DC.stripY, DC.stripY + 0.06, az - 0.06, az + 0.06);
    hadd('strip', 'hall', 'draw', 1.0, X - 0.4, DC.stripY, DC.stripY + 0.06, az - 0.06, az + 0.06);
  }
  // Hazard bands inside both doors of the hall, steel frames round them; the card reader on the passage side.
  hadd('hazard', 'hall', 'draw', -1.2, 1.2, 0, 0.003, 0, 0.6);
  hadd('hazard', 'ups', 'draw', U.x0, U.x0 + 0.6, 0, 0.003, U.door0 - 0.2, U.door1 + 0.2);
  hadd('steel', 'hall', 'draw', -D.x - 0.08, -D.x, 0, D.h, 0, 0.04);
  hadd('steel', 'hall', 'draw', D.x, D.x + 0.08, 0, D.h, 0, 0.04);
  hadd('steel', 'hall', 'draw', -D.x - 0.08, D.x + 0.08, D.h, D.h + 0.08, 0, 0.04);
  hadd('steel', 'hall', 'draw', X - 0.04, X, 0, U.doorH, U.door0 - 0.08, U.door0);
  hadd('steel', 'hall', 'draw', X - 0.04, X, 0, U.doorH, U.door1, U.door1 + 0.08);
  hadd('steel', 'hall', 'draw', X - 0.04, X, U.doorH, U.doorH + 0.08, U.door0 - 0.08, U.door1 + 0.08);
  hadd('equipment', 'passage', 'draw', 1.05, 1.17, 1.2, 1.36, -t - 0.02, -t);

  // The UPS room, through the hall's east wall: UPS cabinets on the north wall, batteries along the east one.
  hadd('floor', 'ups', 'both', U.x0, U.x1 + t, -s, 0, U.z0 - t, U.z1 + t);
  hadd('ceiling', 'ups', 'both', U.x0, U.x1 + t, U.h, U.h + s, U.z0 - t, U.z1 + t);
  hadd('wall', 'ups', 'both', U.x1, U.x1 + t, -s, U.h + s, U.z0 - t, U.z1 + t);
  hadd('wall', 'ups', 'both', U.x0, U.x1 + t, -s, U.h + s, U.z0 - t, U.z0);
  hadd('wall', 'ups', 'both', U.x0, U.x1 + t, -s, U.h + s, U.z1, U.z1 + t);
  for (const x of [14.0, 16.4]) hadd('equipment', 'ups', 'both', x - 0.8, x + 0.8, 0, 2.0, U.z1 - 1.0, U.z1);
  for (let i = 0; i < 6; i++) hadd('equipment', 'ups', 'both', U.x1 - 0.8, U.x1, 0, 1.8, 2.6 + i, 3.6 + i);
  hadd('equipment', 'ups', 'draw', U.x0 + 0.02, U.x0 + 0.06, 1.0, 1.8, 6.2, 7.4); // the switch panel
  hadd('strip', 'ups', 'draw', 13.0, 17.6, U.h - 0.06, U.h, 5.94, 6.06);

  // The hall's lights (docs/levels/datacenter.md "Lighting"): point fixtures under the strips, downlights that cast.
  for (const x of [-5.4, 5.4]) for (const zz of [5.1, 10.5, 15.9, 21.3, 25.5]) hpoint('main', 'hall', x, 3.5, zz, MAIN, 4, 9);
  for (const x of [-10.8, 10.8]) for (const zz of [1.5, 10.5, 21.3]) hpoint('main', 'hall', x, 3.5, zz, MAIN, 4, 9);
  hpoint('main', 'ups', 14, 3.2, 6, MAIN, 2.5, 6);
  hpoint('main', 'ups', 16.8, 3.2, 6, MAIN, 2.5, 6);
  hpoint('emergency', 'hall', 0, 2.7, 0.4, AMBER, 0.8, 4);
  hpoint('emergency', 'passage', 0, 2.7, -0.6, AMBER, 0.8, 4);
  hpoint('emergency', 'ups', U.x0 + 0.4, 2.6, (U.door0 + U.door1) / 2, AMBER, 0.8, 4);
  for (const zz of [1.5, 10.5, 19.5]) spot('hall', O.x, O.y + H - 0.3, zz + O.z);
  spot('ups', 15.3 + O.x, O.y + U.h - 0.1, 3.7 + O.z);
  fixtures.forEach((f, i) => {
    if (f.role !== 'emergency') return;
    add('emergency', f.zone, 'draw', f.pos[0] - 0.15, f.pos[0] + 0.15, f.pos[1] + 0.02, f.pos[1] + 0.1, f.pos[2] - 0.05, f.pos[2] + 0.05);
    boxes[boxes.length - 1].lamp = i;
  });
  // The power is failing (docs/levels/datacenter.md "Broken lights"): by the door and down the straight stair the lights
  // are all out (the amber emergency lamps alone burn); past them about half of every kind are broken and half of the rest
  // flicker. Each light's own box (a strip, a disc, a lamp) shows its state: the nearest fixture within 1.5 m of it.
  // (Its own dice: the racks' come from `rand`.)
  const fate = mulberry32(seed * 7919 + 17);
  for (const f of fixtures) {
    if (f.zone === 'vestibule' || f.zone === 'stairs') { if (f.role === 'main') f.state = 'dead'; continue; }
    if (fate() < DC.broken) f.state = 'dead';
    else if (fate() < DC.flicker) f.state = 'flicker';
  }
  // Never a room past the start in the dark: one rolled all dead keeps its first light, failing.
  for (const z of new Set(fixtures.map((f) => f.zone))) {
    const here = fixtures.filter((f) => f.zone === z);
    if (z !== 'vestibule' && z !== 'stairs' && here.every((f) => f.state === 'dead')) here[0].state = 'flicker';
  }
  for (const b of boxes) {
    if (b.lamp !== undefined || (b.mat !== 'strip' && b.mat !== 'downlight')) continue;
    let best = 1.5;
    fixtures.forEach((f, i) => {
      const [x, y, z] = f.pos, q = b.b;
      const d = Math.hypot(Math.max(q[0] - x, 0, x - q[1]), Math.max(q[2] - y, 0, y - q[3]), Math.max(q[4] - z, 0, z - q[5]));
      if (d < best) { best = d; b.lamp = i; }
    });
    // A strip with no light under it (over the hall's hot aisles): dark by the door, else broken or lit like the rest.
    if (b.lamp === undefined && (b.zone === 'vestibule' || b.zone === 'stairs' || fate() < DC.broken)) b.lamp = -1;
  }
  // A light under a strip that shows another light (the hall's long strips carry two) goes with that one.
  fixtures.forEach((f, i) => {
    const [x, y, z] = f.pos;
    const b = boxes.find((q) => q.lamp !== undefined && q.lamp >= 0 && q.lamp !== i && fixtures[q.lamp].follow === undefined
      && x >= q.b[0] && x <= q.b[1] && z >= q.b[4] - 0.1 && z <= q.b[5] + 0.1 && Math.abs(y - q.b[2]) < 0.3);
    if (!b || boxes.some((q) => q.lamp === i)) return;
    f.follow = b.lamp;
    f.state = fixtures[b.lamp!].state;
  });

  // Four spawns in the vestibule, facing its inner door (+z: yaw π), clear of the exit's trigger and the server's slack
  // round it (an F pressed twice must not take you straight back out).
  const spawns: LevelPoint[] = [];
  for (const zz of [-2.6, -1.5]) for (const x of [-0.8, 0.8]) spawns.push({ x, y: 0, z: zz, facing: Math.PI });

  // Nothing leaves the boxes' hull.
  const bounds: [number, number, number, number, number, number] = [Infinity, -Infinity, Infinity, -Infinity, Infinity, -Infinity];
  for (const { b } of boxes) for (let k = 0; k < 6; k += 2) { bounds[k] = Math.min(bounds[k], b[k]); bounds[k + 1] = Math.max(bounds[k + 1], b[k + 1]); }
  const hz = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number): Box => [x0 + O.x, x1 + O.x, y0 + O.y, y1 + O.y, z0 + O.z, z1 + O.z];
  return {
    id: 'datacenter',
    bounds,
    zones: {
      vestibule: [-V.x, V.x, 0, V.h, V.z0, V.z1],
      stairs: [-W, W, yC, SD.vault, 0, zEnd],
      corridor: [-W, W, yC, cH, zEnd, CO.z1],
      lobby: [-LB.x, LB.x, yC, lH, LB.z0, LB.z1],
      shaft: [SH.x0, SH.x1, bottom, roof, SH.z0, SH.z1],
      passage: [PA.x0, PA.x1, bottom, pH, SH.z1 + t, PA.z1],
      hall: hz(-X, X, 0, H, 0, Z),
      ups: hz(U.x0, U.x1, 0, U.h, U.z0, U.z1),
    },
    ceilings: { vestibule: V.h, stairs: SD.vault, corridor: cH, lobby: lH, shaft: roof, passage: pH, hall: O.y + H, ups: O.y + U.h },
    floors: { vestibule: 0, stairs: 0, corridor: yC, lobby: yC, shaft: bottom, passage: bottom, hall: O.y, ups: O.y },
    boxes, racks, fixtures, spawns,
    exits: [[-1.2, 1.2, -0.5, 2.6, V.z0, V.z0 + 1.1]],
    pipes,
    bakeTexel: 0.125,
    aisleX: O.x,
  };
}

/** The level everyone plays: a fixed seed, so the server and every client agree. */
export const DATACENTER = datacenterLayout(1);

/** Which zone (x, z) is in, or null in a doorway or outside. */
export function zoneAt<Z extends string>(L: LevelLayout<Z>, x: number, z: number): Z | null {
  for (const id of Object.keys(L.zones) as Z[]) {
    const b = L.zones[id];
    if (x >= b[0] && x <= b[1] && z >= b[4] && z <= b[5]) return id;
  }
  return null;
}

/** The exit door's trigger leads out to the desert (in front of its entrance: shared/levels.ts desertArrival). Made on
 *  first use: shared/levels.ts imports this module, so its values aren't there yet while this one loads. */
let doors: LevelDoor[] | null = null;

const solids = boxGrid(DATACENTER.boxes.filter((b) => b.use !== 'draw').map((b) => b.b));

/** Its wardens' posts (shared/warden.ts): one at the hall's far end past the last row, facing back down it to the door;
 *  one in the UPS room, facing its door. On the floor, clear of the racks, pillars and cabinets
 *  (tools/warden.test.mjs). In the hall's frame, put in the level's. */
const DC_WARDENS: readonly LevelPoint[] = [
  { x: -5.5, y: 0, z: 25.2, facing: Math.PI },
  { x: 15.6, y: 0, z: 6.4, facing: -Math.PI / 2 },
].map((p) => ({ ...p, x: p.x + HALL.x, y: p.y + HALL.y, z: p.z + HALL.z }));

/** The datacenter as a Level (shared/levels.ts): cool, still air, no sun, nothing from the desert reaches in; deep. */
export const datacenterLevel: Level = {
  id: 1,
  key: 'datacenter',
  // The floors are boxes too: they are stood on through collide, so under a point there is only what's below it.
  ground: (x, z, prevY) => groundBoxes(solids, x, z, prevY, STEP_UP),
  collide: (c, y, prevY, radius, height, stepUp) => collideBoxes(solids, c, y, prevY, radius, height, stepUp),
  ceiling: (x, z, prevY, height, radius) => ceilingBoxes(solids, x, z, prevY, height, radius),
  solid: (x, y, z, r) => solidNear(solids, x, y, z, r),
  flat: true,
  bounds: DATACENTER.bounds,
  spawns: DATACENTER.spawns,
  doors: () => (doors ??= DATACENTER.exits.map((trigger) => ({ trigger, to: DESERT }))),
  wardens: () => DC_WARDENS,
  indoors: true,
  // Over the stairwell's parapet it is a long way down: a fall from about a lap of its stairs (24 m) kills; a jump down
  // the straight stair (12 m, 27 m/s at most) doesn't.
  fatalFall: 30,
  climate: { tempC: 22 },
  weather: false,
  enemies: false,
  building: false,
  things: false,
  private: false,
  mortal: true,
  crouchUnder: false,
  skippable: false,
};
