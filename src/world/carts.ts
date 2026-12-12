// Carts (shared/cart.ts, docs/cart.md) in the world: parked where they stand (shared/vehicles.ts), or towed behind a
// bike: pointing the way the tower's state says (PlayerState.hitch: our own predicted state, or a remote player's
// interpolated pose, which carries `tow` and `hitch`), hung from their bike's tow ball where it's drawn
// (shared/cartHang.ts), so it flies, lands and pitches with the bike and never comes off it. The model is public/models/cart.glb (tools/blender/cart.py) to
// the node contract in docs/cart.md; until it's there (or if it fails to load) a stand-in built here with the same
// nodes and pivots, so swapping the glb in changes nothing else. The wheels spin with the ground covered, the stand
// under the tongue swings down when it's let go of the bike (no `hitched`), and the pieces of a level not reached
// (shared/cart.ts CART_LEVEL_NODES) are hidden. Unfolded (Vehicle.open) its hinge nodes turn out over UNFOLD_S, each
// level's on its own clock (FOLD: docs/cart.md's table), so a level raised while it's out unfolds its new pieces; from
// level 1 it's levelled on its stabilisers and the canopy is put up: rolled on the deck packed, hauled from the roll to
// the raked poles' tips, then spread and pulled taut (shared/cart.ts canopyRising, src/world/tarps.ts CanopyModel),
// ending as canopyRig, as the sim and the shade have it once it's up. At level 2 its work lamps, swung out over the
// benches, light them from dusk to dawn (spots from the light poles' pool). Unfolding and packing are heard
// (src/audio/cartSound.ts).
// The world's one cart (it's everyone's) flies a rust-red rag dyed down by the sun: a torn strip of cloth knotted round
// its back left corner post that hangs and stirs in the wind (streaming back a little towed), and a worn hand-painted
// stripe of the same down the box's lid. (From a way off, it's on everyone's locator bar.)
import * as THREE from 'three/webgpu';
import { materialEmissive, normalWorld, smoothstep } from 'three/tsl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CANOPY_ROLL, CART_BENCH_X, CART_DECK_Y, CART_HALF_TRACK, CART_LEVEL_NODES, CART_WHEEL_R, canopyRig, canopyRising, cartToWorld, COUPLER_Y, hitchPoint, HITCH_Y, isCart, TOW_LENGTH, towedPose, UNFOLD_S } from '../../shared/cart.ts';
import { hangCart, newHang, turned, type Hang } from '../../shared/cartHang.ts';
import { biome } from '../../shared/biomes.ts';
import { cartSound } from '../audio/cartSound';
import { windDir } from './env.ts';
import { TyreTrack } from '../footprints.ts';
import type { Lamp } from './lightPoles.ts';
import { canopyLamps, CanopyModel } from './tarps.ts';
import { slopeAt } from '../../shared/sim.ts';
import { heightAt } from '../../shared/terrain.ts';
import { parked, type Vehicle } from '../../shared/vehicles.ts';

/** Drawn within this distance (m). */
const VIEW = 350;
/** The stand swung down onto the ground while it's not linked to a bike (rad about its pivot's x; the model's rest pose,
 *  packed, has it lying back under the tongue: docs/cart.md). */
const STAND_DOWN = Math.PI / 2;
/** How fast the stand swings (per s). */
const STAND_RATE = 4;
/** A cart whose tower drops out of sight for a moment (the state and the vehicles list arrive apart) stays where it
 *  was last drawn this long (s), then is hidden. */
const HOLD_S = 0.6;
/** The corner post the rag is knotted round: the back left stabiliser's sleeve (cart coordinates, tools/blender/cart.py
 *  STAB_X, STAB_Z; 84 mm square, its top at 0.94 m), and the knot's height on it. */
const POST = { x: -0.5, z: 1.145, half: 0.042, knot: 0.88 };
/** The rag: two ends hanging off the knot at the post's back, a long one and a short one: where each is tied (x, y, z),
 *  how long (m) and wide, in segments (a chain that hangs, swings and is blown). */
const RAGS = [
  { x: -0.505, y: 0.875, z: 1.2, len: 0.46, w: 0.095, segs: 5 },
  { x: -0.47, y: 0.885, z: 1.2, len: 0.14, w: 0.06, segs: 2 },
];
/** It never goes through what's in front of it: behind the post (its back face at z 1.187) and, under this height, the
 *  packed stabiliser's foot plate (reaching z 1.215); never into the sand under the cart. */
const RAG_BACK = 1.2, FOOT = { y: 0.5, z: 1.228 }, RAG_FLOOR = 0.06;
/** How hard the air pushes the cloth (per m/s of air through it), and the most air it feels (m/s): a rag streams back
 *  a little towed, not straight out. */
const RAG_DRAG = 0.65, RAG_AIR = 15;
/** Moved within this distance (m): further off it's a speck. */
const RAG_NEAR = 70;
/** Undyed cloth, until the rag's dye is set. */
const NO_COLOR = 0xb8a88a;
/** The rag's dye and the lid stripe's paint: rust red, against the teal box and the khaki canopy. */
const RAG_COLOR = 0xb4472a;
/** Sun-bleached and dusty: the dye faded, towards this dust. */
const DUST = new THREE.Color(0xa69a86);

const DEG = Math.PI / 180;
type Fold = { name: string; level: number; from: number; to: number; rx?: number; rz?: number;
  /** A turn from the rest pose as a quaternion (x, y, z, w), or a slide (x, y, z, m), in the parent's frame. */
  q?: [number, number, number, number]; d?: [number, number, number] };
/** Each hinge node unfolded (docs/cart.md "The model's contract", printed by tools/blender/cart.py): its level, the share
 *  [from, to] of that level's unfolding it moves in, and where it goes from its rest pose (a turn about x or z, rad; a
 *  turn as a quaternion; a slide, m). Level 1: the stabilisers down, the poles swung up and raked out, their top
 *  sections run out, then the canopy hauled up and spread (CANOPY_*). Level 2: the sides down, their leaves slid out,
 *  the trestles down, the work lamps swung out over the benches. */
const FOLD: Fold[] = [
  { name: 'lid', level: 0, from: 0, to: 0.5, rx: -100 * DEG },
  { name: 'legs', level: 1, from: 0, to: 0.35, d: [0, -0.46, 0] },
  { name: 'pole_a', level: 1, from: 0.25, to: 0.65, q: [-0.82143, -0.22266, 0, 0.52504] },
  { name: 'pole_b', level: 1, from: 0.25, to: 0.65, q: [0.82143, -0.22266, 0, 0.52504] },
  { name: 'pole_a_top', level: 1, from: 0.5, to: 0.8, d: [0, 0, 1.3649] },
  { name: 'pole_b_top', level: 1, from: 0.5, to: 0.8, d: [0, 0, -1.3649] },
  { name: 'side_l', level: 2, from: 0, to: 0.45, rz: 90 * DEG },
  { name: 'side_r', level: 2, from: 0, to: 0.45, rz: -90 * DEG },
  { name: 'leaf_l', level: 2, from: 0.4, to: 0.7, d: [0.02, 0.55, 0] },
  { name: 'leaf_r', level: 2, from: 0.4, to: 0.7, d: [-0.02, 0.55, 0] },
  { name: 'leg_l', level: 2, from: 0.65, to: 0.95, rz: -90 * DEG },
  { name: 'leg_r', level: 2, from: 0.65, to: 0.95, rz: 90 * DEG },
  { name: 'lamp_a', level: 2, from: 0.5, to: 0.9, q: [-0.57567, -0.01238, 0, 0.81759] },
  { name: 'lamp_b', level: 2, from: 0.5, to: 0.9, q: [0.57567, -0.01238, 0, 0.81759] },
];
/** The canopy on the level-1 clock: hauled up from its roll to the poles' tips, the tips' lines paid out to their
 *  stakes as they get there; then its low corners carried out and pulled tight, their lines paid out as they near their
 *  places; then its drop edges let down from their rolls. Packing runs it backwards (the drop edges rolled up first). */
const CANOPY_HOIST = [0.6, 0.8], CANOPY_TIP_LINES = [0.76, 0.88], CANOPY_SPREAD = [0.78, 0.9], CANOPY_LOW_LINES = [0.84, 0.94];
const CANOPY_SKIRT = [0.9, 1];
/** The work lamps (level 2, unfolded, dusk to dawn: shared/power.ts darkAt): warm spots from their bulbs down onto the
 *  benches' middles, borrowing the light poles' pool (src/world/lightPoles.ts). A bare bulb's falloff (decay 2) and a
 *  short reach: the bench 1.2 m under it bright, the sand 2 m under it (lit through the bench: no shadows) a soft,
 *  dimmer pool that's gone a couple of metres out. */
const WORK_LAMP = { color: 0xffb870, intensity: 9, angle: 0.95, penumbra: 0.85, distance: 3.4, decay: 2 };
/** How much a lit bulb lights the canopy's underside over it (src/world/tarps.ts canopyLamps). */
const CANOPY_GLOW = 0.35;
/** Switching on, a lamp stutters (its brightness each FLICKER_STEP s) before it holds. */
const FLICKER = [0, 0.7, 0.05, 0, 0.9, 0.3, 1, 0.6, 1, 1], FLICKER_STEP = 0.07;
const BULB_LIT = new THREE.Color(0xffc985).multiplyScalar(7), BULB_DARK = new THREE.Color(0x000000);
/** The inside of a lit lamp's dish, lit by its bulb (and blooming a little at the rim). */
const DISH_LIT = new THREE.Color(0xffa860).multiplyScalar(1.4);
const ROLL = 0x9c8c5c, STRAP = 0x3a332d;
const IDENTITY = new THREE.Quaternion();
const ease = (t: number, a = 0, b = 1) => {
  const u = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

/** Who's towing: an id, where they are and their bike's heading, and the cart's (PlayerState.hitch); `at`, the tow ball
 *  where their bike is drawn (src/vehicles/bike.ts hitchAt) and `pitch`, the bike's drawn pitch, when it is drawn. */
export type Tower = { id: number; tow: number; x: number; y: number; z: number; heading: number; hitch: number;
  at?: { x: number; y: number; z: number }; pitch?: number };

type Pose = { x: number; y: number; z: number; heading: number };
type Shown = {
  obj: THREE.Group; tilt: THREE.Group; model: THREE.Object3D | null; level: number;
  wheels: THREE.Object3D[]; stand: THREE.Object3D | null; standAngle: number;
  last: Pose | null; lostS: number; spin: number;
  /** The coupler in the model's frame (its `coupler` node). */
  coupler: THREE.Vector3;
  /** Towed: how it hangs from the tow ball (reset while it isn't towed). */
  hang: Hang;
  /** Parked: the sand's tilt under it along and across (rad), eased out as it's levelled on its stabilisers. */
  slopeX: number; slopeZ: number;
  /** Each level's unfolding, 0 packed .. 1 out; what it's heading for (undefined: not seen yet). */
  fold: number[]; want: number[] | undefined;
  nodes: { n: THREE.Object3D; f: Fold; p0: THREE.Vector3; q: THREE.Quaternion | null }[];
  /** The canopy drawn (put up or being put up), the key of the pose it was made for, the canvas rolled on the deck. */
  canopy: CanopyModel | null; canopyKey: string; roll: THREE.Group;
  /** The work lamps: each one's bulb node and its own glowing material, and how long they've been on (s, -1 off). */
  bulbs: { at: THREE.Object3D; mat: THREE.MeshStandardNodeMaterial; dish: THREE.MeshStandardNodeMaterial | null; side: number }[]; lampS: number;
  /** Towed: the two wheels' tyre tracks (left, right). */
  tracks: [TyreTrack, TyreTrack];
  /** The rag's dye and the lid's paint (its own materials), and the colour now. */
  cloth: THREE.MeshStandardNodeMaterial; paint: THREE.MeshStandardNodeMaterial; color: number;
  /** The rag's ends (each its own geometry, moved each frame), a phase for its flutter, and where the cart was and how
   *  fast it went (world, for the air through the rag and its jolts). */
  rags: Rag[]; wave: number; was: THREE.Vector3 | null; vel: THREE.Vector3;
};
/** One end of the rag: a chain of points (the cart's frame) and where they were (Verlet), its cut (each row's width and
 *  the torn hem's teeth), and its strip of cloth. */
type Rag = { spec: (typeof RAGS)[number]; p: THREE.Vector3[]; q: THREE.Vector3[]; widths: number[]; teeth: number[]; geo: THREE.BufferGeometry };

let template: Promise<THREE.Object3D> | undefined;
/** The cart model (shared by every clone): the glb if it loads, else the stand-in. */
function loadCart(): Promise<THREE.Object3D> {
  return (template ??= new GLTFLoader().loadAsync('./models/cart.glb').then((g) => {
    const c = g.scene.getObjectByName('coupler');
    if (c) {
      const p = c.getWorldPosition(new THREE.Vector3());
      if (Math.abs(p.z + TOW_LENGTH) > 0.05) console.warn(`cart.glb: coupler at z ${p.z.toFixed(2)}, the towing has ${-TOW_LENGTH} (shared/cart.ts TOW_LENGTH)`);
    }
    return g.scene as THREE.Object3D;
  }, () => standIn()));
}

/** A model to the node contract (docs/cart.md), built from boxes and cylinders: origin on the ground under the axle's
 *  middle, forward -z, each node pivoted at its hinge. */
function standIn(): THREE.Object3D {
  const mat = (color: number, roughness = 0.85, metalness = 0.3) => new THREE.MeshStandardNodeMaterial({ color, roughness, metalness });
  const metal = mat(0x7d5a43), dark = mat(0x3a332d, 0.7, 0.5), wood = mat(0x8a7255, 0.95, 0), rubber = mat(0x1f1d1b, 0.95, 0);
  const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    return b;
  };
  const node = (name: string, x = 0, y = 0, z = 0, ...kids: THREE.Object3D[]) => {
    const g = new THREE.Group();
    g.name = name;
    g.position.set(x, y, z);
    if (kids.length) g.add(...kids); // (an empty node: add() with nothing complains)
    return g;
  };
  const root = new THREE.Group();
  const R = CART_WHEEL_R;
  // The bed (2.2 m) on its frame, the axle, and the lidded box on it.
  const axle = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, CART_HALF_TRACK * 2, 8), dark);
  axle.rotation.z = Math.PI / 2;
  axle.position.y = R;
  root.add(node('body', 0, 0, 0,
    box(1.3, 0.08, 2.2, wood, 0, 0.56, 0),
    box(0.08, 0.14, 2.2, metal, -0.62, 0.5, 0), box(0.08, 0.14, 2.2, metal, 0.62, 0.5, 0),
    box(1.3, 0.14, 0.08, metal, 0, 0.5, -1.1), box(1.3, 0.14, 0.08, metal, 0, 0.5, 1.1),
    axle,
    box(1.1, 0.42, 1.1, metal, 0, 0.81, 0.35),
  ));
  // The box's lid, hinged along its back edge.
  root.add(node('lid', 0, 1.02, 0.9, box(1.14, 0.05, 1.14, metal, 0, 0.025, -0.55)));
  for (const [name, x] of [['wheel_l', -CART_HALF_TRACK], ['wheel_r', CART_HALF_TRACK]] as const) {
    const tyre = new THREE.Mesh(new THREE.CylinderGeometry(R, R, 0.16, 18), rubber);
    tyre.rotation.z = Math.PI / 2;
    const hub = box(0.18, 0.12, 0.12, metal);
    root.add(node(name, x, R, 0, tyre, hub));
  }
  // The tongue from the bed's front to the coupler at its tip; the stand under it.
  const tongueLen = TOW_LENGTH - 1.1;
  root.add(node('tongue', 0, 0.48, -1.1, box(0.09, 0.09, tongueLen, metal, 0, 0, -tongueLen / 2)));
  const coupler = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), dark);
  root.add(node('coupler', 0, 0.48, -TOW_LENGTH, coupler));
  root.add(node('stand', 0, 0.48, -2.0, box(0.05, 0.05, 0.46, dark, 0, 0, 0.23), box(0.16, 0.16, 0.03, dark, 0, 0, 0.46))); // (lying back)
  // A level's pieces (hidden until it's reached): the canopy's poles folded along the bed, the fold-out sides upright
  // as walls with their legs, the corner stabilisers.
  for (const [name, x] of [['pole_a', -0.55], ['pole_b', 0.55]] as const) {
    root.add(node(name, x, 0.64, 1.0, box(0.04, 0.04, 2.0, wood, 0, 0, -1.0), node(`${name}_tip`, 0, 0, -2.0)));
  }
  for (const [name, leg, x] of [['side_l', 'leg_l', -0.66], ['side_r', 'leg_r', 0.66]] as const) {
    root.add(node(name, x, 0.56, 0, box(0.04, 0.5, 2.1, wood, 0, 0.25, 0)));
    root.add(node(leg, x, 0.56, 0, box(0.04, 0.04, 0.5, dark, 0, 0, 0)));
  }
  root.add(node('legs', 0, 0.5, 0, ...[-1, 1].flatMap((sx) => [-1, 1].map((sz) => box(0.05, 0.3, 0.05, dark, sx * 0.6, -0.15, sz * 1.0)))));
  return root;
}

/** Seeded dice (mulberry32): each cart's rag is torn and its stripe painted the same way for everyone. */
function dice(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hsl = { h: 0, s: 0, l: 0 };
/** `hex` as dyed cloth or paint after a long time in the sun: `sat` of its saturation left, `dust` of the way to dust. */
function faded(hex: number, sat: number, dust: number, out: THREE.Color): THREE.Color {
  out.setHex(hex).getHSL(hsl);
  out.setHSL(hsl.h, hsl.s * sat, Math.min(0.46, hsl.l));
  return out.lerp(DUST, dust);
}

/** Columns across the rag (3 strips of cloth side by side: the hem torn unevenly across them). */
const RAG_COLS = 4;

/** One end of the rag: hanging straight down from its knot, torn by `rand`. */
function newRag(spec: (typeof RAGS)[number], rand: () => number): Rag {
  const n = spec.segs + 1, seg = spec.len / spec.segs;
  const p = Array.from({ length: n }, (_, i) => new THREE.Vector3(spec.x, spec.y - i * seg, spec.z + 0.004 * i));
  // Frayed sides: each row a little narrower or wider, thinning down; the hem's teeth hang on unevenly (m past the
  // last row).
  const widths = Array.from({ length: n }, (_, i) => spec.w * (i === 0 ? 0.8 : 0.78 + 0.3 * rand()) * (1 - (0.25 * i) / n));
  const teeth = Array.from({ length: RAG_COLS }, () => (rand() - 0.25) * 0.09 * (spec.len / 0.46));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * RAG_COLS * 3), 3));
  // Grimy where it's knotted, bleached and dusty towards the hem, each strip its own shade.
  const col = new Float32Array(n * RAG_COLS * 3);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < RAG_COLS; j++) {
      const u = i / (n - 1), k = 0.72 + 0.22 * u + 0.08 * (rand() - 0.5), dust = 0.08 * u;
      col.set([k + dust, k + dust * 0.9, k + dust * 0.6], (i * RAG_COLS + j) * 3);
    }
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  const index: number[] = [];
  for (let i = 0; i < spec.segs; i++) {
    for (let j = 0; j < RAG_COLS - 1; j++) {
      const a = i * RAG_COLS + j, b = a + RAG_COLS;
      index.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  g.setIndex(index);
  const r: Rag = { spec, p, q: p.map((v) => v.clone()), widths, teeth, geo: g };
  shapeRag(r, 0, 0);
  return r;
}

const tv = new THREE.Vector3(), av = new THREE.Vector3(), fv = new THREE.Vector3();

/** The rag's strip of cloth along its chain, each row across it turned a little (up to `twist` rad, rippling at phase
 *  `wave`) about the way it hangs. */
function shapeRag(r: Rag, wave: number, twist: number) {
  const a = r.geo.getAttribute('position') as THREE.BufferAttribute, n = r.p.length;
  for (let i = 0; i < n; i++) {
    tv.subVectors(r.p[Math.min(n - 1, i + 1)], r.p[Math.max(0, i - 1)]).normalize();
    const tw = twist * (i / (n - 1)) * Math.sin(wave * 0.9 + i * 0.8);
    av.set(Math.cos(tw), 0, Math.sin(tw));
    av.addScaledVector(tv, -av.dot(tv)).normalize();
    for (let j = 0; j < RAG_COLS; j++) {
      fv.copy(r.p[i]).addScaledVector(av, (j / (RAG_COLS - 1) - 0.5) * r.widths[i]);
      if (i === n - 1) fv.addScaledVector(tv, r.teeth[j]);
      a.setXYZ(i * RAG_COLS + j, fv.x, fv.y, fv.z);
    }
  }
  a.needsUpdate = true;
  r.geo.computeVertexNormals();
  r.geo.computeBoundingSphere();
}

const GRAVITY = 9.8;
const vel = new THREE.Vector3(), push = new THREE.Vector3(), step = new THREE.Vector3();

/** The rag over `dt` (s): hanging from its knot, blown by `wind` (the cart's frame: the air through it, m/s), pulled
 *  against `jolt` (the cart's frame: its acceleration plus gravity's lift, m/s²; at rest (0, 9.8, 0)), fluttering at
 *  phase `wave`; kept out of the post, the packed foot plate and the sand. */
function swing(r: Rag, dt: number, wind: THREE.Vector3, jolt: THREE.Vector3, wave: number) {
  const n = r.p.length, seg = r.spec.len / r.spec.segs;
  const subs = Math.min(4, Math.ceil(dt / (1 / 90))), h = dt / subs;
  if (h <= 0) return;
  const speed = Math.min(RAG_AIR, wind.length());
  for (let k = 0; k < subs; k++) {
    for (let i = 1; i < n; i++) {
      const p = r.p[i], q = r.q[i];
      step.subVectors(p, q).multiplyScalar(0.985); // (damped: cloth)
      // The air through it (less as it moves with it), a flutter that grows with the wind, gravity, the jolts.
      vel.copy(step).divideScalar(h);
      push.copy(wind).setLength(speed).sub(vel).multiplyScalar(RAG_DRAG).sub(jolt);
      const fl = (0.5 + speed * 0.35) * (i / (n - 1));
      push.x += fl * Math.sin(wave * 7.3 + i * 1.9) * 0.9;
      push.z += fl * Math.sin(wave * 5.1 + i * 2.7) * 0.6;
      q.copy(p);
      p.add(step).addScaledVector(push, h * h);
    }
    for (let it = 0; it < 4; it++) {
      for (let i = 1; i < n; i++) {
        const a = r.p[i - 1], b = r.p[i];
        step.subVectors(b, a);
        const d = step.length() || 1e-6, c = (d - seg) / d;
        if (i === 1) b.addScaledVector(step, -c);
        else {
          a.addScaledVector(step, c / 2);
          b.addScaledVector(step, -c / 2);
        }
      }
      for (let i = 1; i < n; i++) {
        const p = r.p[i], back = p.y < FOOT.y ? FOOT.z : RAG_BACK;
        if (p.z < back && Math.abs(p.x - POST.x) < 0.14) p.z = back;
        if (p.y < RAG_FLOOR) p.y = RAG_FLOOR;
      }
    }
  }
}

/** Two geometries joined into one (position and normal, unindexed). */
function joined(a: THREE.BufferGeometry, b: THREE.BufferGeometry): THREE.BufferGeometry {
  const na = a.index ? a.toNonIndexed() : a, nb = b.index ? b.toNonIndexed() : b;
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal']) {
    const x = na.getAttribute(k).array as Float32Array, y = nb.getAttribute(k).array as Float32Array;
    const out = new Float32Array(x.length + y.length);
    out.set(x);
    out.set(y, x.length);
    g.setAttribute(k, new THREE.BufferAttribute(out, 3));
  }
  return g;
}
/** The knot round the post: a wrap of the cloth, a little askew, and the lump of the knot at its back, where the ends
 *  hang from (every cart's). */
const knotGeo = joined(
  new THREE.BoxGeometry(POST.half * 2 + 0.014, 0.045, POST.half * 2 + 0.014).rotateZ(0.14).translate(POST.x, POST.knot, POST.z),
  new THREE.IcosahedronGeometry(0.026, 0).scale(1.25, 0.85, 0.8).rotateZ(0.5).translate(POST.x - 0.012, POST.knot - 0.006, POST.z + POST.half + 0.01),
);

/** A stripe painted by hand down the middle of the lid (on its top, as a child of the `lid` node so it opens with it),
 *  sized from the lid as loaded: a little crooked, its edges and ends ragged, chipped here and there and worn patchy,
 *  each point laid on whatever it's painted over (dropped onto the lid). */
function paintLid(model: THREE.Object3D, paint: THREE.Material, rand: () => number) {
  const lid = model.getObjectByName('lid');
  if (!lid) return;
  model.updateMatrixWorld(true);
  const b = new THREE.Box3().setFromObject(lid);
  if (b.isEmpty()) return;
  const at = lid.getWorldPosition(new THREE.Vector3()); // (packed, every node's rotation is identity: docs/cart.md)
  const w = Math.min(0.15, (b.max.x - b.min.x) * 0.2), d = (b.max.z - b.min.z) * 0.84;
  const cx = (b.min.x + b.max.x) / 2, cz = (b.min.z + b.max.z) / 2;
  const rows = 12, cols = 3, lean = (rand() - 0.5) * 0.05;
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0), from = new THREE.Vector3();
  const pos: number[] = [], col: number[] = [];
  for (let i = 0; i <= rows; i++) {
    const u = i / rows, z = cz - d / 2 + d * u + (i === 0 || i === rows ? (rand() - 0.5) * 0.06 : 0);
    const mid = cx + lean * (u - 0.5) + 0.006 * Math.sin(u * 9 + rand());
    for (let j = 0; j <= cols; j++) {
      const v = j / cols, x = mid + (v - 0.5) * w + (j === 0 || j === cols ? (rand() - 0.5) * 0.018 : 0);
      // The highest of what's under it out to half a row either way: where it crosses a patch's edge it bridges over
      // it rather than sloping down into the patch's top at a graze (a seam that shimmered in the depth buffer).
      let y = -Infinity;
      for (const dz of [-0.5, 0, 0.5]) {
        ray.set(from.set(x, b.max.y + 0.1, z + dz * d / rows), down);
        const hit = ray.intersectObject(lid, true)[0];
        if (hit) y = Math.max(y, hit.point.y);
      }
      pos.push(x - at.x, (y > -Infinity ? y : b.max.y) + 0.0015 - at.y, z - at.z);
      const k = 0.78 + 0.22 * rand();
      col.push(k, k, k * 0.96);
    }
  }
  const index: number[] = [];
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < cols; j++) {
      const edge = j === 0 || j === cols - 1 || i === 0 || i === rows - 1;
      if (edge && rand() < 0.09) continue; // (chipped off)
      const a = i * (cols + 1) + j, c = a + cols + 1;
      index.push(a, c, a + 1, a + 1, c, c + 1); // (facing up)
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  const stripe = new THREE.Mesh(g, paint);
  stripe.receiveShadow = true;
  stripe.userData.own = true; // (its geometry is this cart's: disposed with it)
  lid.add(stripe);
}

const tmpSlope = { gx: 0, gz: 0 };
const tmpTipA = new THREE.Vector3(), tmpTipB = new THREE.Vector3();

const rollMat = new THREE.MeshStandardNodeMaterial({ color: ROLL, roughness: 1, metalness: 0 });
const strapMat = new THREE.MeshStandardNodeMaterial({ color: STRAP, roughness: 0.8, metalness: 0.2 });
/** The canopy rolled up across the deck behind the box (shared/cart.ts CANOPY_ROLL), two straps round it, in the cart's
 *  frame. */
function canopyRoll(): THREE.Group {
  const r = CANOPY_ROLL, g = new THREE.Group();
  const roll = new THREE.Mesh(new THREE.CylinderGeometry(r.r, r.r, r.half * 2, 10), rollMat);
  roll.rotation.z = Math.PI / 2;
  roll.castShadow = roll.receiveShadow = true;
  g.add(roll);
  for (const x of [-0.25, 0.25]) {
    const strap = new THREE.Mesh(new THREE.CylinderGeometry(r.r + 0.006, r.r + 0.006, 0.04, 10), strapMat);
    strap.rotation.z = Math.PI / 2;
    strap.position.x = x;
    g.add(strap);
  }
  g.position.set(0, r.y, r.z);
  return g;
}

export class CartView {
  private group = new THREE.Group();
  private shown = new Map<number, Shown>();

  constructor(scene: THREE.Object3D) {
    scene.add(this.group);
    loadCart();
  }

  /** The work lamps lit this frame (src/world/lightPoles.ts takes the nearest into its pool). */
  lamps: Lamp[] = [];

  /** Every frame: the carts in `list` near `me`, parked or towed by one of `towers` (us first, then the others), their
   *  rags in a wind of `wind` m/s (shared/power.ts windSpeed) blowing the way env.ts windDir has it; `dark`: dusk to
   *  dawn, the work lamps lit. */
  update(dt: number, list: readonly Vehicle[], towers: readonly Tower[], me: { x: number; z: number }, wind = 4, dark = false) {
    const seen = new Set<number>();
    this.lamps = [];
    for (const v of list) {
      if (!isCart(v)) continue;
      const t = towers.find((o) => o.tow === v.id);
      let pose: Pose | null = null;
      if (t) {
        const p = towedPose(t);
        pose = { x: p.x, y: heightAt(p.x, p.z), z: p.z, heading: p.heading }; // (for the view distance; tow() poses it)
      } else if (parked(v)) pose = { x: v.x, y: v.y, z: v.z, heading: v.heading };
      const s0 = this.shown.get(v.id);
      if (!pose && s0?.last && s0.lostS < HOLD_S) {
        s0.lostS += dt;
        pose = s0.last;
      }
      // (A towed one goes wherever its bike is drawn, however far: never a bike without its cart.)
      if (!pose || (!t && Math.hypot(pose.x - me.x, pose.z - me.z) > VIEW)) continue;
      seen.add(v.id);
      let s = s0;
      if (!s) this.shown.set(v.id, (s = this.build(v.id)));
      if (t || parked(v)) s.lostS = 0;
      if (t) this.tow(s, t, dt);
      else if (pose !== s.last) {
        s.hang.ay = NaN;
        for (const tr of s.tracks) tr.break();
        this.place(s, pose);
      }
      this.pieces(s, v, dt, !!t);
      this.workLamps(s, v, dt, !!t, dark);
      this.rag(s, v, dt, wind, !!t, Math.hypot(pose.x - me.x, pose.z - me.z) < RAG_NEAR);
    }
    // The canopy over the nearest lit lamps takes a little of their light on its underside (src/world/tarps.ts).
    const near = this.lamps.length > canopyLamps.length
      ? [...this.lamps].sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z))
      : this.lamps;
    canopyLamps.forEach((u, i) => {
      const l = near[i];
      if (l) u.value.set(l.x, l.y + 0.05, l.z, (CANOPY_GLOW * l.intensity) / WORK_LAMP.intensity);
      else u.value.w = 0;
    });
    for (const [id, s] of this.shown) {
      if (seen.has(id)) continue;
      this.group.remove(s.obj);
      this.dropCanopy(s);
      for (const r of s.rags) r.geo.dispose();
      s.model?.traverse((o) => o.userData.own && (o as THREE.Mesh).geometry.dispose());
      s.cloth.dispose();
      for (const b of s.bulbs) {
        b.mat.dispose();
        b.dish?.dispose();
      }
      s.paint.dispose();
      this.shown.delete(id);
    }
  }

  private build(id: number): Shown {
    const obj = new THREE.Group();
    const tilt = new THREE.Group();
    tilt.rotation.order = 'YXZ';
    obj.add(tilt);
    this.group.add(obj);
    // Cloth and paint: matte, lit like the rest of the cart, shaded by their vertex colours (grime, wear).
    const cloth = new THREE.MeshStandardNodeMaterial({ color: NO_COLOR, roughness: 1, metalness: 0, side: THREE.DoubleSide, vertexColors: true });
    const paint = new THREE.MeshStandardNodeMaterial({ color: NO_COLOR, roughness: 0.9, metalness: 0, vertexColors: true,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const rand = dice(id * 2654435761);
    const s: Shown = { obj, tilt, model: null, level: -1, wheels: [], stand: null, standAngle: 0, last: null, lostS: 0, spin: 0,
      coupler: new THREE.Vector3(0, COUPLER_Y, -TOW_LENGTH), hang: newHang(), slopeX: 0, slopeZ: 0,
      fold: [0, 0, 0], want: undefined, nodes: [], canopy: null, canopyKey: '', roll: canopyRoll(),
      bulbs: [], lampS: -1, tracks: [new TyreTrack(), new TyreTrack()],
      cloth, paint, color: -1, rags: RAGS.map((r) => newRag(r, rand)), wave: rand() * 50, was: null, vel: new THREE.Vector3() };
    s.roll.visible = false;
    tilt.add(s.roll);
    // The rag knotted round the corner post, in the cart's frame (the model's: it sits in `tilt` unmoved).
    const knot = new THREE.Mesh(knotGeo, cloth);
    knot.castShadow = true;
    tilt.add(knot);
    for (const r of s.rags) {
      const m = new THREE.Mesh(r.geo, cloth);
      m.castShadow = true;
      m.frustumCulled = false; // (it moves: its bounds are refreshed only near)
      tilt.add(m);
    }
    loadCart().then((t) => {
      const m = t.clone(true);
      m.traverse((o) => {
        o.castShadow = o.receiveShadow = true;
        o.userData.shared = true; // its geometry is every cart's: never disposed
      });
      s.model = m;
      s.wheels = ['wheel_l', 'wheel_r'].flatMap((n) => m.getObjectByName(n) ?? []);
      s.stand = m.getObjectByName('stand') ?? null;
      const c = m.getObjectByName('coupler');
      if (c) {
        m.updateMatrixWorld(true);
        c.getWorldPosition(s.coupler);
      }
      s.nodes = FOLD.flatMap((f) => {
        const n = m.getObjectByName(f.name);
        return n ? [{ n, f, p0: n.position.clone(), q: f.q ? new THREE.Quaternion(...f.q) : null }] : [];
      });
      // The work lamps' bulbs: each its own material, glowing while it's lit.
      s.bulbs = (['lamp_a', 'lamp_b'] as const).flatMap((name, i) => {
        const lamp = m.getObjectByName(name), at = m.getObjectByName(`${name}_bulb`);
        if (!lamp || !at) return [];
        const mat = new THREE.MeshStandardNodeMaterial({ color: 0xf2e2b8, roughness: 0.3, metalness: 0, emissive: BULB_DARK });
        let dish: THREE.MeshStandardNodeMaterial | null = null;
        lamp.traverse((o) => {
          const mesh = o as THREE.Mesh;
          if (!mesh.isMesh) return;
          const was = mesh.material as THREE.MeshStandardMaterial;
          if (was.name === 'Bulb') {
            mesh.material = mat;
            mesh.castShadow = false;
          } else if (was.name === 'Teal') {
            // The dish: its own paint, its inside (facing down at the bulb) glowing while it's lit.
            dish ??= new THREE.MeshStandardNodeMaterial({ color: was.color, roughness: was.roughness, metalness: was.metalness, emissive: BULB_DARK });
            dish.emissiveNode = materialEmissive.mul(smoothstep(0.1, 0.8, normalWorld.y.negate()));
            mesh.material = dish;
          }
        });
        return [{ at, mat, dish, side: i ? 1 : -1 }];
      });
      s.level = -1;
      paintLid(m, paint, dice(id * 40503 + 7));
      tilt.add(m);
    }, () => {});
    return s;
  }

  /** Parked: standing on the sand at `p`, along the slope and across it. */
  private place(s: Shown, p: Pose) {
    this.roll(s, p);
    s.obj.position.set(p.x, p.y, p.z);
    s.obj.rotation.y = p.heading;
    const g = slopeAt(p.x, p.z, tmpSlope);
    s.slopeX = Math.atan(-g.gx * Math.sin(p.heading) - g.gz * Math.cos(p.heading));
    s.slopeZ = Math.atan(g.gx * Math.cos(p.heading) - g.gz * Math.sin(p.heading));
  }

  private dropCanopy(s: Shown) {
    if (!s.canopy) return;
    this.group.remove(s.canopy.group);
    s.canopy.dispose();
    s.canopy = null;
    s.canopyKey = '';
  }

  /** The wheels roll with the ground the axle covers along its heading. */
  private roll(s: Shown, p: Pose) {
    if (s.last) {
      const d = -(p.x - s.last.x) * Math.sin(p.heading) - (p.z - s.last.z) * Math.cos(p.heading);
      if (Math.abs(d) < 5) s.spin -= d / CART_WHEEL_R;
    }
    s.last = p;
    for (const w of s.wheels) w.rotation.x = s.spin;
  }

  /** Towed by `t`: hung from its tow ball (the coupler exactly on it), heading t.hitch, pitched about the coupler, falling
   *  and landing on its own (shared/cartHang.ts). */
  private tow(s: Shown, t: Tower, dt: number) {
    let H = t.at;
    if (!H) {
      const h = hitchPoint(t.x, t.z, t.heading);
      H = { x: h.x, y: t.y + HITCH_Y, z: h.z };
    }
    const g = hangCart(s.hang, H, t.hitch, t.pitch ?? 0, t.heading, s.coupler, dt, heightAt);
    s.obj.position.set(g.x, g.y, g.z);
    s.obj.rotation.y = g.psi;
    s.tilt.rotation.x = g.phi;
    s.tilt.rotation.z = g.roll;
    this.roll(s, { x: g.axle.x, y: g.axle.y - CART_WHEEL_R, z: g.axle.z, heading: g.psi });
    // Tyre tracks, as the bike's (src/vehicles/bike.ts): from under each wheel's hub while it's on the sand.
    for (let i = 0; i < 2; i++) {
      const c = turned({ x: (i ? 1 : -1) * CART_HALF_TRACK, y: CART_WHEEL_R, z: 0 }, g.psi, g.phi, g.roll);
      const x = g.x + c.x, z = g.z + c.z;
      if (g.y + c.y - CART_WHEEL_R > heightAt(x, z) + 0.05 || biome('mudflat', x, z) > 0.5) s.tracks[i].break();
      else s.tracks[i].to(x, z);
    }
  }

  /** The stand and the level's pieces: unfolding, each level's pieces out while it's open and reached (a change heard,
   *  not on first sight); parked, levelled on its stabilisers as they come down; the canopy once the poles are up. */
  private pieces(s: Shown, v: Vehicle, dt: number, towed: boolean) {
    const down = v.hitched !== undefined ? 0 : STAND_DOWN;
    s.standAngle += (down - s.standAngle) * Math.min(1, dt * STAND_RATE);
    if (s.stand) s.stand.rotation.x = s.standAngle;
    const level = v.level ?? 0;
    const want = [0, 1, 2].map((l) => (v.open && level >= l ? 1 : 0));
    if (s.want && want.some((w, l) => w !== s.want![l])) cartSound.play(v.x, v.z, !v.open);
    if (!s.want) s.fold = [...want];
    s.want = want;
    for (let l = 0; l < 3; l++) {
      const d = want[l] - s.fold[l];
      s.fold[l] += Math.sign(d) * Math.min(Math.abs(d), dt / UNFOLD_S);
    }
    for (const { n, f, p0, q } of s.nodes) {
      const t = ease(s.fold[f.level], f.from, f.to);
      if (f.rx !== undefined) n.rotation.x = f.rx * t;
      if (f.rz !== undefined) n.rotation.z = f.rz * t;
      if (q) n.quaternion.slerpQuaternions(IDENTITY, q, t);
      if (f.d) n.position.set(p0.x + f.d[0] * t, p0.y + f.d[1] * t, p0.z + f.d[2] * t);
    }
    if (!towed) {
      const lift = 1 - ease(s.fold[1], 0, 0.4);
      s.tilt.rotation.x = lift * s.slopeX;
      s.tilt.rotation.z = lift * s.slopeZ;
    }
    this.canopy(s, v, level, towed);
    if (s.model && s.level !== level) {
      s.level = level;
      for (const [name, at] of Object.entries(CART_LEVEL_NODES)) {
        const n = s.model.getObjectByName(name);
        if (n) n.visible = level >= at;
      }
    }
  }

  /** The canopy (level 1, parked): rolled on the deck while it's packed; unfolding, once the poles are up its corners are
   *  hauled from the roll's ends to their tips, then its low corners spread out to their stakes and it's pulled taut
   *  (its lines tighten, the billow comes in); packing, the same backwards. Where it's up it's canopyRig(v), as the sim
   *  and the shade have it. */
  private canopy(s: Shown, v: Vehicle, level: number, towed: boolean) {
    const u = s.fold[1];
    const hoist = ease(u, CANOPY_HOIST[0], CANOPY_HOIST[1]), spread = ease(u, CANOPY_SPREAD[0], CANOPY_SPREAD[1]);
    const unroll = ease(u, CANOPY_SKIRT[0], CANOPY_SKIRT[1]);
    const out = level >= 1 && !towed && parked(v) && u > CANOPY_HOIST[0] && !!s.model;
    s.roll.visible = level >= 1 && !out;
    const key = out ? `${v.x},${v.y},${v.z},${v.heading}` : '';
    if (key !== s.canopyKey) {
      this.dropCanopy(s);
      s.canopyKey = key;
      if (key) {
        s.canopy = new CanopyModel(canopyRig(v), { x: v.x, y: v.y, z: v.z }, v.id);
        this.group.add(s.canopy.group);
        s.canopy.group.userData.done = false;
      }
    }
    if (!s.canopy) return;
    const done = u >= 1;
    if (done && s.canopy.group.userData.done) return;
    s.canopy.group.userData.done = done;
    const final = canopyRig(v);
    if (done) {
      s.canopy.set(final, final, 1);
      return;
    }
    const tip = (name: string, out: THREE.Vector3) => {
      const n = s.model!.getObjectByName(name);
      if (!n) return null;
      n.updateWorldMatrix(true, false);
      n.getWorldPosition(out);
      return { x: out.x, y: out.y, z: out.z };
    };
    const a = tip('pole_a_tip', tmpTipA), b = tip('pole_b_tip', tmpTipB);
    if (!a || !b) return;
    // The billow comes in as it's pulled tight, the rest once the drop edges are down.
    const tipLines = ease(u, CANOPY_TIP_LINES[0], CANOPY_TIP_LINES[1]), lowLines = ease(u, CANOPY_LOW_LINES[0], CANOPY_LOW_LINES[1]);
    // (final.guys: the low corners' lines, then the tips'.)
    s.canopy.set(canopyRising(v, a, b, hoist, spread, unroll), final, spread * (0.3 + 0.7 * unroll), [lowLines, lowLines, tipLines, tipLines]);
  }

  /** The work lamps: out with the level-2 pieces, lit from dusk to dawn while it's a workshop (unfolded, parked), stuttering
   *  on; each lit one goes on the list the light pool takes its spots from (`lamps`). */
  private workLamps(s: Shown, v: Vehicle, dt: number, towed: boolean, dark: boolean) {
    const on = dark && !towed && parked(v) && !!v.open && (v.level ?? 0) >= 2 && s.fold[2] >= 1 && s.bulbs.length > 0;
    s.lampS = on ? Math.max(0, s.lampS) + dt : -1;
    const step = Math.floor(s.lampS / FLICKER_STEP);
    const k = !on ? 0 : step < FLICKER.length ? FLICKER[step] : 0.97 + 0.03 * Math.sin(s.lampS * 23) * Math.sin(s.lampS * 7.3);
    for (const b of s.bulbs) {
      b.mat.emissive.copy(k > 0 ? BULB_LIT : BULB_DARK).multiplyScalar(k);
      b.dish?.emissive.copy(k > 0 ? DISH_LIT : BULB_DARK).multiplyScalar(k);
      if (k <= 0) continue;
      b.at.getWorldPosition(tmpTipA);
      const bench = cartToWorld(v, b.side * CART_BENCH_X, 0);
      const w = WORK_LAMP;
      this.lamps.push({ x: tmpTipA.x, y: tmpTipA.y - 0.05, z: tmpTipA.z, tx: bench.x, ty: v.y + CART_DECK_Y, tz: bench.z,
        intensity: w.intensity * k, angle: w.angle, penumbra: w.penumbra, distance: w.distance, decay: w.decay, color: w.color });
    }
  }

  /** The rag's colour, sun-faded, and the rag (near): stirring in the wind parked, streaming back a little towed,
   *  shaken by the bumps. */
  private rag(s: Shown, v: Vehicle, dt: number, wind: number, towed: boolean, near: boolean) {
    const color = RAG_COLOR;
    if (color !== s.color) {
      s.color = color;
      faded(color, 0.5, 0.26, s.cloth.color);
      faded(color, 0.6, 0.2, s.paint.color);
    }
    const pos = s.obj.getWorldPosition(wp);
    if (!near || dt <= 0) {
      s.was = null;
      return;
    }
    // The cart's own speed and jolts (towed; a jump when it's first seen or put somewhere new is none).
    jolt.set(0, 0, 0);
    if (s.was && towed && pos.distanceTo(s.was) < 3) {
      const v1 = air.subVectors(pos, s.was).divideScalar(dt);
      jolt.subVectors(v1, s.vel).divideScalar(dt).clampLength(0, 25);
      s.vel.lerp(v1, Math.min(1, dt * 20));
    } else s.vel.set(0, 0, 0);
    s.was = (s.was ?? new THREE.Vector3()).copy(pos);
    // The air through the rag (the wind less the cart's speed) and what it feels pulling it (gravity, and the cart's
    // jolts backwards), into the cart's frame (`tilt`).
    air.set(windDir.value.x * wind, 0, windDir.value.y * wind).sub(s.vel);
    jolt.y += GRAVITY;
    s.tilt.getWorldQuaternion(turn).invert();
    air.applyQuaternion(turn);
    jolt.applyQuaternion(turn);
    s.wave += dt;
    const twist = Math.min(0.9, 0.25 + air.length() * 0.05);
    for (const r of s.rags) {
      swing(r, Math.min(dt, 1 / 20), air, jolt, s.wave);
      shapeRag(r, s.wave * 3, twist);
    }
  }
}

const wp = new THREE.Vector3(), air = new THREE.Vector3(), jolt = new THREE.Vector3(), turn = new THREE.Quaternion();
