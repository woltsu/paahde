// The warden (shared/warden.ts) as drawn: warden.glb's rigid parts hung on a rig, its legs and its upper body driven
// apart.
//
// Legs: the pelvis follows the warden's path, turning to where it goes (WARDEN_HIPS_TURN). One stride clock (`t`,
// strides) drives the two legs half a stride apart: a walk (each foot down 62% of a stride, both down between steps)
// becoming a run (down 36%, a moment in the air each step) as it speeds up. A foot stands planted in the world (no
// sliding) for its share of the stride, rolls up onto its toes, swings, and lands where its rest spot will be half a
// stance later (Raibert's rule), heel first. Stopped, it steps until both feet stand at their rest spots, square to
// its hips. Every leg joint is placed by two-bone IK from the hip ball to the ankle, the knee pointing along the foot,
// the foot flat on the ground under it.
// The pelvis bobs (low as each foot lands walking, at mid-stance running), sways over the standing foot, drops the
// swinging hip and twists with the stride; it crouches lower as it runs.
//
// Upper body: the torso turns on the waist's turntable without limit (the waist yaw is never wrapped), to what it
// looks at (`look`), else ahead as it goes, else about: snapping its head round in short robotic jerks and now and
// then spinning a full turn on its hips. It is held upright in the world whatever the hips do (it leans only into
// its run), so its chest and gun stay steady over the stride. The head leads the torso. The left arm swings against
// the legs (bent as it runs) and comes up to guard as it aims; the right arm, a cannon, hangs and swings, or rises to
// aim straight at what it looks at, the upper arm dropped a little so the forearm (the barrel) takes the line.
//
// `Patrol` moves one about for show (the models lab's): Math.random and frame time, not the sim's. `Wardens` draws the
// server's (server/wardens.ts).
import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { blindOffset, WARDEN, WARDEN_HIPS_TURN, WARDEN_RUN, WARDEN_TORSO_TURN, WARDEN_WALK, WP_BACK, WP_FACE } from '../../shared/warden.ts';
import type { WardenFrame } from '../bots/frames';
import { castBoxes, nearer, type Hit, type HitBox } from './hitBoxes';

const PARTS = [
  'Warden_Pelvis', 'Warden_Torso', 'Warden_Head', 'Warden_ThighL', 'Warden_ThighR', 'Warden_ShinL', 'Warden_ShinR', 'Warden_FootL', 'Warden_FootR',
  'Warden_UpperArmL', 'Warden_UpperArmR', 'Warden_ForearmL', 'Warden_CannonR', 'Warden_NeckStump',
  'Warden_HeadBit0', 'Warden_HeadBit1', 'Warden_HeadBit2', 'Warden_HeadBit3', 'Warden_HeadBit4', 'Warden_HeadBit5', 'Warden_HeadBit6', 'Warden_HeadBit7',
] as const;
/** The head in pieces (tools/blender/warden.py), each where it was in the head's frame. */
const HEAD_BITS = PARTS.filter((k) => k.startsWith('Warden_HeadBit'));
type PartName = (typeof PARTS)[number];

let parts: Record<PartName, THREE.Object3D> | null = null;
let loading: Promise<void> | null = null;

/** Loads warden.glb once; `Warden`s can be made after. */
export function loadWarden(): Promise<void> {
  return (loading ??= new GLTFLoader().loadAsync('./models/warden.glb').then(
    (gltf) => {
      const got = {} as Record<PartName, THREE.Object3D>;
      for (const k of PARTS) {
        const o = gltf.scene.getObjectByName(k);
        if (!o) throw new Error(`warden.glb has no ${k}`);
        o.removeFromParent();
        o.position.set(0, 0, 0);
        o.quaternion.identity();
        got[k] = o;
      }
      parts = got;
    },
    (e) => console.warn('warden: model failed', e),
  ));
}

const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const frac = (x: number) => x - Math.floor(x);
const ease = (from: number, to: number, rate: number, dt: number) => from + (to - from) * (1 - Math.exp(-rate * dt));
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

/** Legs: L (+X, the body's left) then R; their phases along the stride. */
const PHASE = [0, 0.5];
/** Fraction of a stride a foot is down: walking, running. */
const DUTY_WALK = 0.62, DUTY_RUN = 0.36;
/** A foot's rest spot, out from the centre line (walking, running: it runs on a narrower track), and ahead of the hip (m). */
const REST_X = 0.19, REST_X_RUN = 0.12, REST_Z = 0.03;
/** Toes turned out this much (rad). */
const TOE_OUT = 0.07;
/** The ball of the foot, ahead of the ankle (m): it rolls up onto it as it pushes off. */
const TOE = 0.15;
/** Stopped, a foot further than this (m) from its rest spot, or turned further than SETTLE_YAW from its hips, steps. */
const SETTLE = 0.12, SETTLE_YAW = 0.35;
/** The cannon fires every FIRE_S on target (the show's), slamming the forearm up; RECOIL_BACK s up, home by RECOIL_HOME. */
const FIRE_S = 2.2, RECOIL_BACK = 0.04, RECOIL_HOME = 0.45;
/** The ring lamp: calm, and hunting. */
const LAMP_CALM = new THREE.Color(0xcfe9ff), LAMP_HOT = new THREE.Color(0xff3218);
/** Its storage form (`fold` 1): the pelvis's centre this high over the ground (squatting on its heels), the pelvis and
 *  the chest pitched forward (rad: the chest folded down over the knees), the head tucked down (rad), the wrists (in
 *  the torso's frame, from the waist; ± across) wrapped in by its knees. shared/warden.ts WARDEN_POINTS_FOLDED is where
 *  its weak points end up. */
const FOLD_Y = 0.6, FOLD_HIPS = 0.45, FOLD_CHEST = 1.1, FOLD_HEAD = 0.85;
const FOLD_HAND = [0.2, 0.12, 0.42] as const;

/** Hit boxes (metres, each part's frame; src/world/hitBoxes.ts), weak points by WP_* (shared/warden.ts). The torso
 *  and its back pack's vents (only from behind: the pack stands proud of the armour). */
const TORSO_BOXES: readonly HitBox[] = [
  { min: [-0.29, 0, -0.25], max: [0.29, 0.78, 0.2], i: -1 },
  { min: [-0.15, 0.38, -0.28], max: [0.15, 0.62, -0.24], i: WP_BACK },
];
/** The head (neck frame) and its face: the lamp's glass, from the front. Gone with the face. */
const HEAD_BOXES: readonly HitBox[] = [
  { min: [-0.15, 0.02, -0.1], max: [0.15, 0.33, 0.04], i: -1 },
  { min: [-0.12, 0.05, 0.03], max: [0.12, 0.29, 0.07], i: WP_FACE },
];
const PELVIS_BOXES: readonly HitBox[] = [{ min: [-0.22, -0.13, -0.15], max: [0.22, 0.13, 0.15], i: -1 }];
/** The cannon (the right forearm's frame, down its -Y). */
const CANNON_BOXES: readonly HitBox[] = [{ min: [-0.09, -0.66, -0.08], max: [0.09, 0.04, 0.1], i: -1 }];
/** The head's pieces flung off: how hard (m/s), falling at G, bouncing off the sand losing BOUNCE of their speed. */
const G = 9.8, BOUNCE = 0.35;

/** A piece of its head, flung off: its pivot (its middle, world), velocity and spin (rad/s about each axis). */
type Bit = { g: THREE.Group; v: THREE.Vector3; w: THREE.Vector3; still: boolean };

type Leg = {
  side: 1 | -1;
  thigh: THREE.Group; shin: THREE.Group; foot: THREE.Group;
  /** The sole's point under the ankle (world), the foot's heading, and how far it's rolled toe-down (+) or up (-). */
  pos: THREE.Vector3; yaw: number; pitch: number;
  from: THREE.Vector3; fromYaw: number;
  /** Swing progress 0..1, -1 planted; its duration (s); the stride it was taken in (one swing per stride). */
  s: number; dur: number; cycle: number;
};
type Arm = { side: 1 | -1; upper: THREE.Group; fore: THREE.Group };

export type Ground = (x: number, z: number) => number;

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _a = new THREE.Vector3(), _k = new THREE.Vector3(), _p = new THREE.Vector3();
const _h = new THREE.Vector3(), _e = new THREE.Vector3(), _d = new THREE.Vector3(), _n = new THREE.Vector3(), _x = new THREE.Vector3();
const _y = new THREE.Vector3(), _z = new THREE.Vector3(), _up = new THREE.Vector3(0, 1, 0), _fw = new THREE.Vector3(0, 0, 1);
const _hint = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion(), _qc = new THREE.Quaternion(), _qp = new THREE.Quaternion();
const _qi = new THREE.Quaternion(), _m = new THREE.Matrix4(), _eu = new THREE.Euler();

/** The rotation (into `out`) putting a bone's -Y along from -> to and its +Z (its front) toward `hint`. */
function boneTo(from: THREE.Vector3, to: THREE.Vector3, hint: THREE.Vector3, out: THREE.Quaternion) {
  _y.subVectors(from, to).normalize();
  _z.copy(hint).addScaledVector(_y, -hint.dot(_y));
  if (_z.lengthSq() < 1e-6) _z.set(0, 0, 1).addScaledVector(_y, -_y.z);
  if (_z.lengthSq() < 1e-6) _z.set(1, 0, 0).addScaledVector(_y, -_y.x);
  _z.normalize();
  _x.crossVectors(_y, _z);
  return out.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
}

/** Two-bone IK: the middle joint (into `joint`) of a chain from `root` reaching `end` (moved into reach if it's out
 *  of it), bending toward `pole`. */
function twoBone(root: THREE.Vector3, end: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3, joint: THREE.Vector3) {
  _d.subVectors(end, root);
  const len = _d.length();
  const d = clamp(len, Math.abs(l1 - l2) + 1e-3, l1 + l2 - 1e-4);
  if (len < 1e-6) _d.set(0, -1, 0);
  else _d.divideScalar(len);
  end.copy(root).addScaledVector(_d, d);
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - a * a));
  _n.copy(pole).addScaledVector(_d, -pole.dot(_d));
  if (_n.lengthSq() < 1e-8) _n.set(0, 0, 1).addScaledVector(_d, -_d.z);
  _n.normalize();
  return joint.copy(root).addScaledVector(_d, a).addScaledVector(_n, h);
}

/** An arm bone's front: forward while it hangs, up as it points ahead. */
function armHint(from: THREE.Vector3, to: THREE.Vector3, out: THREE.Vector3) {
  _v.subVectors(to, from).normalize();
  const vert = Math.abs(_v.y);
  return out.set(0, 1 - vert, vert).normalize();
}

export class Warden {
  readonly root = new THREE.Group();
  private pelvis = new THREE.Group();
  private torso = new THREE.Group();
  private neck = new THREE.Group();
  private legs: Leg[] = [];
  private arms: Arm[] = [];
  private lamp: THREE.MeshStandardMaterial[] = [];
  private coils: THREE.MeshStandardMaterial[] = [];
  private vents: THREE.MeshStandardMaterial[] = [];
  /** The head, and what's left on the neck once it's gone; the head's pieces flung off. */
  private headMesh: THREE.Object3D; private stump: THREE.Object3D;
  private bits: Bit[] = [];
  /** Weak points broken (bits by WP_*, shared/warden.ts), as last set. */
  private broken = 0;
  /** Headless: when the stump next spits sparks (s), and the blind aim's wander. */
  private sparkAt = 0; private twitch = 0; private blind = new THREE.Vector3(); private blindTo = new THREE.Vector3(); private blindAt = 0;
  private aim = new THREE.Vector3();
  private ground: Ground;

  private x = 0; private z = 0; private vx = 0; private vz = 0; private accel = 0;
  private y = 0; private placed = false;
  /** The hips' heading, and the torso's (world, never wrapped: it turns round and round). */
  private hipYaw = 0; private torsoYaw = 0;
  private headYaw = 0; private headPitch = 0;
  /** Stride clock (strides) and how fast it runs (strides/s); how far from a walk into a run (0..1). */
  private t = 0; private freq = 0; private run = 0;
  /** Idle looking about: where the head darts to (relative to the hips) and when it next does; a full spin's turn
   *  still to go (rad, signed), and when the next one comes (s). */
  private scanYaw = 0; private scanPitch = 0; private scanAt = 0; private spin = 0; private spinAt = 0;
  /** Cannon: how far raised (0..1), when it last fired (s). */
  private raise = 0; private firedAt = -1e9;
  private seed = Math.random() * 100;

  /** 0..1: hunting hot (the lamp burns red). */
  alert = 0;
  /** It fires by itself every FIRE_S on target, and headless wanders its own aim (the show's); off, it fires only on
   *  `fire()`, its coils charging while `charging`, and aims where it's told (the server's, blind aim and all). */
  auto = true;
  charging = false;
  private chargeLevel = 0;
  /** Seconds since it died (0 alive): its knees give, it slumps forward, its lamp goes out. */
  dead = 0;
  /** How far curled up in its storage form (0 standing .. 1): squatting on its heels, its chest folded down over its
   *  knees, arms wrapped in, head tucked, its lamp down to a slow standby glow. Unfolding (waking), its lamp comes on and
   *  its head comes up first, then it rises; it neither walks nor aims while curled. */
  fold = 0;
  /** A foot came down at (x, y, z), the body going `speed` m/s. */
  onFootfall: ((x: number, y: number, z: number, speed: number) => void) | null = null;
  /** Its head blew apart at (x, y, z) (its face shot out). */
  onHeadBlown: ((x: number, y: number, z: number) => void) | null = null;
  /** Its back's vents broke at (x, y, z), facing (nx, ny, nz). */
  onBackBlown: ((x: number, y: number, z: number, nx: number, ny: number, nz: number) => void) | null = null;
  /** Headless, its neck's stump spits sparks (and smoke) at (x, y, z) now and then. */
  onStumpSpark: ((x: number, y: number, z: number) => void) | null = null;

  constructor(ground: Ground) {
    this.ground = ground;
    if (!parts) throw new Error('warden: loadWarden() first');
    const p = parts;
    const mount = (o: THREE.Object3D) => {
      const c = o.clone();
      c.traverse((m) => {
        const mesh = m as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        const own = mat.name === 'WardenEye' ? this.lamp : mat.name === 'WardenGunGlow' ? this.coils : mat.name === 'WardenGlow' && o === p.Warden_Torso ? this.vents : null;
        if (own) {
          // Its own, to tint and pulse.
          const e = mat.clone();
          e.userData.base = mat.emissiveIntensity;
          mesh.material = e;
          own.push(e);
        }
      });
      return c;
    };
    const W = WARDEN;
    this.root.add(this.pelvis);
    this.pelvis.rotation.order = 'YXZ';
    this.pelvis.add(mount(p.Warden_Pelvis));
    this.torso.position.set(...W.waist);
    this.torso.add(mount(p.Warden_Torso));
    this.pelvis.add(this.torso);
    this.neck.position.set(...W.neck);
    this.neck.rotation.order = 'YXZ';
    this.headMesh = mount(p.Warden_Head);
    this.stump = mount(p.Warden_NeckStump);
    this.stump.visible = false;
    this.neck.add(this.headMesh, this.stump);
    this.torso.add(this.neck);
    for (const side of [1, -1] as const) {
      const upper = new THREE.Group(), fore = new THREE.Group();
      upper.position.set(side * W.shoulder[0], W.shoulder[1], W.shoulder[2]);
      upper.add(mount(side > 0 ? p.Warden_UpperArmL : p.Warden_UpperArmR));
      fore.position.set(0, -W.upper, 0);
      fore.add(mount(side > 0 ? p.Warden_ForearmL : p.Warden_CannonR));
      upper.add(fore);
      this.torso.add(upper);
      this.arms.push({ side, upper, fore });

      const thigh = new THREE.Group(), shin = new THREE.Group(), foot = new THREE.Group();
      const s = side > 0 ? 'L' : 'R';
      thigh.position.set(side * W.hipX, W.hipY, 0);
      thigh.add(mount(p[`Warden_Thigh${s}`]));
      shin.position.set(0, -W.thigh, 0);
      shin.add(mount(p[`Warden_Shin${s}`]));
      foot.position.set(0, -W.shin, 0);
      foot.add(mount(p[`Warden_Foot${s}`]));
      thigh.add(shin);
      shin.add(foot);
      this.pelvis.add(thigh);
      this.legs.push({ side, thigh, shin, foot, pos: new THREE.Vector3(), yaw: 0, pitch: 0, from: new THREE.Vector3(), fromYaw: 0, s: -1, dur: 0, cycle: -1 });
    }
  }

  /** How curled its body is (it rises over the last of unfolding), and its head (tucked till first in waking). */
  private get curl(): number {
    return smooth(0, 0.85, this.fold);
  }
  private get tuck(): number {
    return smooth(0.55, 1, this.fold);
  }

  /** The pelvis's centre (world), as last drawn. */
  get position(): THREE.Vector3 {
    return this.pelvis.position;
  }

  /** How far its torso is turned from its hips (rad, -π..π). */
  get waist(): number {
    return wrap(this.torsoYaw - this.hipYaw);
  }

  /** Puts it standing at (x, z), hips and chest facing `yaw` (+Z forward), feet at rest. */
  place(x: number, z: number, yaw: number) {
    this.x = x; this.z = z;
    this.vx = this.vz = this.accel = 0;
    this.hipYaw = this.torsoYaw = yaw;
    this.legs.forEach((leg, i) => {
      this.rest(i, 0, leg.pos);
      leg.yaw = yaw + leg.side * TOE_OUT;
      leg.pitch = 0;
      leg.s = -1;
    });
    this.y = this.ground(x, z) + lerp(WARDEN.standY, FOLD_Y, this.curl);
    this.placed = true;
  }

  /** Leg i's rest spot (world, on the ground), `lead` s ahead along its velocity, into `out`. */
  private rest(i: number, lead: number, out: THREE.Vector3) {
    const leg = this.legs[i];
    const lx = leg.side * lerp(REST_X, REST_X_RUN, this.run), lz = REST_Z;
    const c = Math.cos(this.hipYaw), s = Math.sin(this.hipYaw);
    // Ahead, no further than a leg can take in a stride.
    const lv = Math.min(1, 0.6 / Math.max(1e-6, Math.hypot(this.vx, this.vz) * lead));
    out.x = this.x + lx * c + lz * s + this.vx * lead * lv;
    out.z = this.z - lx * s + lz * c + this.vz * lead * lv;
    out.y = this.ground(out.x, out.z);
    return out;
  }

  /** Per frame: where it now is (moved by its driver), what it looks (and aims) at (null: about), the time (ms). */
  update(dt: number, x: number, z: number, look: THREE.Vector3 | null, now: number) {
    if (dt <= 0) return;
    if (!this.placed || Math.hypot(x - this.x, z - this.z) > 6) this.place(x, z, this.placed ? this.hipYaw : look ? Math.atan2(look.x - x, look.z - z) : 0);
    const speed0 = Math.hypot(this.vx, this.vz);
    this.vx = ease(this.vx, (x - this.x) / dt, 20, dt);
    this.vz = ease(this.vz, (z - this.z) / dt, 20, dt);
    this.x = x; this.z = z;
    const speed = Math.hypot(this.vx, this.vz);
    this.accel = ease(this.accel, (speed - speed0) / dt, 6, dt);
    this.run = smooth(WARDEN_WALK * 1.4, WARDEN_WALK * 2.4, speed);
    if (this.dead <= 0 && this.curl < 0.5) {
      // The hips turn to where it's going (not where it looks: that's the torso's business).
      if (speed > 0.4) {
        const turn = WARDEN_HIPS_TURN * lerp(1, 0.6, this.run) * dt;
        this.hipYaw += clamp(wrap(Math.atan2(this.vx, this.vz) - this.hipYaw), -turn, turn);
      }
      this.step(dt, speed);
    }
    // Headless it still knows roughly where you are, but aims at a spot wandering round you.
    let aim = this.dead > 0 ? null : look;
    if (aim && this.headless && this.auto) {
      const k = now / 1000;
      if (k > this.blindAt) {
        blindOffset(Math.random, aim.x - this.x, aim.z - this.z, this.blindTo);
        this.blindAt = k + 0.5 + Math.random() * 1.3;
      }
      this.blind.lerp(this.blindTo, 1 - Math.exp(-3 * dt));
      aim = this.aim.copy(aim).add(this.blind);
    }
    this.pose(dt, speed, aim, now);
    this.fling(dt);
  }

  /** Its face is shot out: no head. */
  get headless(): boolean {
    return (this.broken & (1 << WP_FACE)) !== 0;
  }

  /**
   * Its weak points broken (bit mask by WP_*, shared/warden.ts). Newly broken ones go now: the face blows the head
   * apart (`onHeadBlown`; its pieces flung off to tumble and bounce on the sand, the neck left a sparking stump), the
   * back's vents go dark (`onBackBlown`). `fx` false: just as they'd be after (one already broken when we came by).
   */
  setBroken(mask: number, fx = true) {
    const fresh = mask & ~this.broken;
    this.broken = mask;
    if (fresh & (1 << WP_FACE)) {
      this.headMesh.visible = false;
      this.stump.visible = true;
      if (fx) this.blowHead();
    }
    if (fresh & (1 << WP_BACK)) {
      for (const e of this.vents) e.emissiveIntensity = 0;
      if (fx) {
        this.torso.updateWorldMatrix(true, false);
        _v.set(0, 0.5, -0.27).applyMatrix4(this.torso.matrixWorld);
        _n.set(0, 0, -1).transformDirection(this.torso.matrixWorld);
        this.onBackBlown?.(_v.x, _v.y, _v.z, _n.x, _n.y, _n.z);
      }
    }
  }

  /** The head comes apart: each piece from where it was, flung out from the head's middle and up, spinning. */
  private blowHead() {
    if (!parts) return;
    this.neck.updateWorldMatrix(true, false);
    this.neck.getWorldQuaternion(_q);
    const mid = this.neck.localToWorld(_h.set(0, 0.17, 0));
    // The lamp's pieces go dark red, broken.
    const dead = (this.lamp[0] ?? new THREE.MeshStandardMaterial()).clone();
    dead.emissive.copy(LAMP_HOT);
    dead.color.copy(LAMP_HOT);
    dead.emissiveIntensity = 0.3;
    this.lamp.push(dead);
    for (const k of HEAD_BITS) {
      const m = parts[k].clone();
      m.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        if ((mesh.material as THREE.Material).name === 'WardenEye') mesh.material = dead;
      });
      const c = new THREE.Box3().setFromObject(m).getCenter(new THREE.Vector3());
      const g = new THREE.Group();
      m.position.copy(c).negate();
      g.add(m);
      g.position.copy(this.neck.localToWorld(c.clone()));
      g.quaternion.copy(_q);
      _d.subVectors(g.position, mid).normalize().add(_e.set(0, 0.9, 0)).normalize();
      const v = _d.multiplyScalar(3 + Math.random() * 4).add(_e.set(this.vx, 0, this.vz)).clone();
      const w = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(25);
      this.root.add(g);
      this.bits.push({ g, v, w, still: false });
    }
    this.onHeadBlown?.(mid.x, mid.y, mid.z);
  }

  /** The head's pieces in flight: falling, tumbling, bouncing off the sand till they lie still. */
  private fling(dt: number) {
    for (const b of this.bits) {
      if (b.still) continue;
      const g = b.g;
      b.v.y -= G * dt;
      g.position.addScaledVector(b.v, dt);
      _q.setFromEuler(_eu.set(b.w.x * dt, b.w.y * dt, b.w.z * dt, 'XYZ'));
      g.quaternion.premultiply(_q);
      const floor = this.ground(g.position.x, g.position.z) + 0.04;
      if (g.position.y < floor) {
        g.position.y = floor;
        if (b.v.y < 0) b.v.y *= -BOUNCE;
        b.v.x *= 0.55;
        b.v.z *= 0.55;
        b.w.multiplyScalar(0.5);
        if (b.v.length() < 0.5) b.still = true;
      }
    }
  }

  /**
   * What a shot from `o` along unit `d` meets of it within `max` m, as drawn: a weak point not yet broken (WP_*,
   * shared/warden.ts) or its armour (-1): the torso, pelvis, head (while it has one) and cannon. Not the legs or the
   * left arm.
   */
  raycast(o: THREE.Vector3, d: THREE.Vector3, max: number): Hit | null {
    const br = this.broken;
    let best = castBoxes(this.torso, TORSO_BOXES, o, d, max, br);
    best = nearer(best, castBoxes(this.pelvis, PELVIS_BOXES, o, d, best ? best.dist : max, br));
    if (!this.headless) best = nearer(best, castBoxes(this.neck, HEAD_BOXES, o, d, best ? best.dist : max, br));
    return nearer(best, castBoxes(this.arms[1].fore, CANNON_BOXES, o, d, best ? best.dist : max, br));
  }

  private step(dt: number, speed: number) {
    const duty = lerp(DUTY_WALK, DUTY_RUN, this.run);
    // A stance covers this much ground (m), and no more: strides quicken with speed.
    const stance = Math.min(0.85, 0.65 + 0.05 * speed);
    let freq: number;
    if (speed > 0.15) freq = Math.max(0.9, (speed * duty) / stance);
    else {
      // Stopped: on until both feet are down at their rest spots, square to the hips.
      const unsettled = this.legs.some((leg, i) => leg.s >= 0 || this.rest(i, 0, _v).distanceTo(leg.pos) > SETTLE
        || Math.abs(wrap(this.hipYaw + leg.side * TOE_OUT - leg.yaw)) > SETTLE_YAW);
      freq = unsettled ? 1.3 : 0;
    }
    this.freq = freq;
    this.t += freq * dt;
    this.legs.forEach((leg, i) => {
      const at = this.t + PHASE[i];
      const p = frac(at), cycle = Math.floor(at);
      if (leg.s < 0 && p >= duty && cycle !== leg.cycle && freq > 0) {
        leg.s = 0;
        leg.cycle = cycle;
        leg.dur = (1 - duty) / freq;
        leg.from.copy(leg.pos);
        leg.fromYaw = leg.yaw;
      }
      if (leg.s < 0) {
        // Planted: up onto its toes as the stance ends (and it's going on).
        leg.pitch = freq > 0 && speed > 0.15 ? smooth(duty - 0.2, duty, p) * lerp(0.35, 0.7, this.run) : ease(leg.pitch, 0, 10, dt);
        return;
      }
      leg.s = Math.min(1, leg.s + dt / leg.dur);
      const s = leg.s;
      // Landing where the rest spot will be a little under half a stance on (the hip passes over it a little before
      // mid-stance, so the foot pushes off further behind than it reached ahead), toes along the hips.
      const left = (1 - s) * leg.dur;
      this.rest(i, left + (freq > 0 ? (0.42 * duty) / freq : 0), _v);
      const e = s * s * (3 - 2 * s);
      const span = Math.hypot(_v.x - leg.from.x, _v.z - leg.from.z);
      leg.pos.lerpVectors(leg.from, _v, e);
      // Up and through: higher the longer the stride and the faster it runs (the heel kicked up behind it).
      leg.pos.y += Math.sin(Math.PI * Math.pow(s, lerp(0.9, 0.6, this.run))) * Math.min(0.34, lerp(0.06, 0.2, this.run) + 0.08 * span);
      leg.yaw = leg.fromYaw + wrap(this.hipYaw + leg.side * TOE_OUT - leg.fromYaw) * e;
      // Toes down leaving the ground, up reaching for it (heel first).
      const push = (1 - smooth(0, 0.35, s)) * lerp(0.35, 0.7, this.run);
      const reach = -smooth(0.5, 0.85, s) * (1 - smooth(0.9, 1, s)) * 0.3 * Math.min(1, speed);
      leg.pitch = push + reach;
      if (s >= 1) {
        leg.s = -1;
        leg.pos.copy(_v);
        leg.pitch = 0;
        this.onFootfall?.(_v.x, _v.y, _v.z, speed);
      }
    });
  }

  private pose(dt: number, speed: number, look: THREE.Vector3 | null, now: number) {
    const W = WARDEN, run = this.run, moving = smooth(0.2, 1.2, speed) * (this.freq > 0 ? 1 : 0);
    const k = now / 1000;
    // The ground under it: from the feet's rest spots, a little lower than their mean if they're at odds.
    const h0 = this.rest(0, 0, _w).y, h1 = this.rest(1, 0, _w).y;
    const under = (h0 + h1) / 2 - 0.3 * Math.abs(h0 - h1);
    const duty = lerp(DUTY_WALK, DUTY_RUN, run), p = frac(this.t);
    const ph = 2 * Math.PI * p, mid = 2 * Math.PI * (p - duty / 2);
    // The stride: walking, low as each foot lands and high over the standing one; running, low at mid-stance.
    const bob = moving * lerp(-0.022 * Math.cos(2 * ph), -0.045 * Math.cos(2 * mid), run);
    const crouch = 0.03 * moving + 0.1 * run;
    // Over the standing foot (left, +X, first), the swinging hip dropped; the pelvis twisting with the legs.
    const sway = 0.035 * Math.cos(mid) * moving * (1 - run);
    const roll = 0.05 * Math.cos(mid) * moving * (1 - 0.5 * run);
    const twist = -0.12 * Math.cos(ph) * moving;
    const fall = smooth(0, 0.8, this.dead), curl = this.curl;
    const stand = lerp(under + W.standY - crouch, under + FOLD_Y, curl);
    this.y = ease(this.y, lerp(stand, under + 0.42, fall), this.dead > 0 ? 5 : 12, dt);
    const c = Math.cos(this.hipYaw), s = Math.sin(this.hipYaw);
    this.pelvis.position.set(this.x + sway * c, this.y + bob, this.z - sway * s);
    this.pelvis.rotation.set(0.03 + 0.03 * run + 0.35 * fall + FOLD_HIPS * curl * (1 - fall), this.hipYaw + twist, roll);
    this.pelvis.updateWorldMatrix(true, false);
    this.pelvis.getWorldQuaternion(_qp);
    _qi.copy(_qp).invert();

    this.legsIk();
    const want = this.facing(dt, speed, look, k);
    this.turnTorso(dt, want, fall, curl);
    this.torso.updateWorldMatrix(true, false);
    this.head(dt, look, k, fall);
    this.armsIk(dt, look, moving, k);

    // The lamp: pulsing, red as it hunts or aims; out when dead. Curled up, a slow standby breath; coming on as it
    // wakes, with a stutter.
    const hot = Math.max(this.alert, this.raise);
    const on = 1 - smooth(0.6, 0.92, this.fold), waking = on > 0 && on < 1 ? (Math.sin(now / 23 + this.seed) > -0.2 ? 1 : 0.2) : 1;
    const standby = 0.08 * (0.55 + 0.45 * Math.sin(now / 1300 + this.seed));
    const pulse = lerp(standby, (0.8 + 0.2 * Math.sin(now / 210 + this.seed)) * waking, on) * (1 - smooth(0, 1.2, this.dead));
    for (const e of this.lamp) {
      e.emissive.copy(LAMP_CALM).lerp(LAMP_HOT, hot);
      e.color.copy(e.emissive);
      e.emissiveIntensity = (e.userData.base as number) * 0.15 * pulse * (1 + hot);
    }
  }

  /** The way the torso should face (world yaw, near the one it has), and the head's idle darting about. */
  private facing(dt: number, speed: number, look: THREE.Vector3 | null, k: number): number {
    if (this.dead > 0) return this.torsoYaw;
    // Headless: the stump spits sparks now and then, and the torso jerks with each (its servos misfiring).
    this.twitch = ease(this.twitch, 0, 5, dt);
    if (this.headless && k > this.sparkAt) {
      this.sparkAt = k + 0.15 + Math.random() * 0.8;
      if (Math.random() < 0.4) this.twitch = (Math.random() - 0.5) * 1.2;
      this.neck.updateWorldMatrix(true, false);
      const at = this.neck.localToWorld(_v.set(0, 0.07, 0));
      this.onStumpSpark?.(at.x, at.y, at.z);
    }
    return this.twitch + this.facingWant(speed, look, k);
  }

  private facingWant(speed: number, look: THREE.Vector3 | null, k: number): number {
    if (this.curl > 0.5 && !look) {
      // Curled up: square over its hips, still.
      this.spin = 0;
      this.spinAt = k + 4 + Math.random() * 6;
      this.scanYaw = this.scanPitch = 0;
      return this.torsoYaw + wrap(this.hipYaw - this.torsoYaw);
    }
    if (look) {
      this.spin = 0;
      this.spinAt = k + 4 + Math.random() * 6;
      return this.torsoYaw + wrap(Math.atan2(look.x - this.pelvis.position.x, look.z - this.pelvis.position.z) - this.torsoYaw);
    }
    // About: the head darts to a new spot now and then (further when it stands), the torso following lazily.
    if (k > this.scanAt) {
      const r = Math.random();
      const wide = 1 - smooth(0.5, 2, speed);
      this.scanYaw = (r - 0.5) * lerp(0.5, 2.8, wide);
      this.scanPitch = (Math.random() - 0.3) * 0.4;
      this.scanAt = k + 0.4 + Math.random() * 1.8;
    }
    // Standing, now and then a full turn on its hips, either way.
    if (speed > 0.5) this.spinAt = Math.max(this.spinAt, k + 3);
    else if (this.spin === 0 && k > this.spinAt) {
      this.spin = (Math.random() < 0.5 ? -1 : 1) * 2 * Math.PI;
      this.spinAt = k + 8 + Math.random() * 10;
    }
    return this.torsoYaw + wrap(this.hipYaw + 0.6 * this.scanYaw - this.torsoYaw);
  }

  /** The torso: turned on the waist toward `want` (or spinning), held upright in the world, leaning into its run. */
  private turnTorso(dt: number, want: number, fall: number, curl: number) {
    if (this.spin !== 0) {
      // A full turn: up to speed and down again.
      const done = 2 * Math.PI - Math.abs(this.spin);
      const rate = WARDEN_TORSO_TURN * Math.min(1, 0.2 + done / 0.8, 0.2 + Math.abs(this.spin) / 0.8);
      const turn = Math.min(Math.abs(this.spin), rate * dt) * Math.sign(this.spin);
      this.torsoYaw += turn;
      this.spin -= turn;
      if (Math.abs(this.spin) < 1e-4) this.spin = 0;
    } else {
      const err = want - this.torsoYaw;
      this.torsoYaw += Math.sign(err) * Math.min(Math.abs(err), Math.min(Math.abs(err) * 9, WARDEN_TORSO_TURN) * dt);
    }
    // Leaning into its run and its speeding up, along its path, whichever way the torso faces.
    const lean = 0.07 * this.run + clamp(this.accel * 0.02, -0.08, 0.08);
    const vy = Math.atan2(this.vx, this.vz), ly = this.torsoYaw;
    const pitch = lean * Math.cos(vy - ly) + 0.55 * fall + FOLD_CHEST * curl * (1 - fall);
    const roll = lean * Math.sin(vy - ly);
    _q.setFromEuler(_eu.set(pitch, this.torsoYaw, roll, 'YXZ'));
    this.torso.quaternion.copy(_qi).multiply(_q);
  }

  /** Where `look` is from the neck, turned (rad) from the torso's front. */
  private lookYaw(look: THREE.Vector3): number {
    _v.copy(look);
    this.torso.worldToLocal(_v).sub(_w.set(...WARDEN.neck));
    return Math.atan2(_v.x, _v.z);
  }

  /** The head: on what it looks at, else darting about; leading the torso, within its neck's turn. */
  private head(dt: number, look: THREE.Vector3 | null, k: number, fall: number) {
    if (this.headless) return;
    let hy: number, hp: number;
    const tuck = this.tuck;
    if (this.dead > 0) {
      hy = this.headYaw;
      hp = 0.6 * fall;
    } else if (tuck > 0) {
      // Tucked down on its chest (lifting first as it wakes, to what woke it).
      hy = look ? clamp(this.lookYaw(look), -1.2, 1.2) * (1 - tuck) : 0;
      hp = lerp(look ? -0.2 : this.scanPitch, FOLD_HEAD, tuck);
    } else if (look) {
      _v.copy(look);
      this.torso.worldToLocal(_v).sub(_w.set(...WARDEN.neck));
      hy = Math.atan2(_v.x, _v.z);
      hp = -Math.atan2(_v.y - 0.17, Math.hypot(_v.x, _v.z));
    } else {
      hy = wrap(this.hipYaw + this.scanYaw - this.torsoYaw);
      hp = this.scanPitch + 0.1 * Math.sin(k * 0.7 + this.seed);
    }
    hy = clamp(hy, -1.2, 1.2);
    hp = clamp(hp, -0.6, Math.max(0.6, FOLD_HEAD * tuck));
    // Snappy, as a machine's: a quick move and a stop, no drift.
    const rate = this.dead > 0 ? 4 : 16;
    this.headYaw = ease(this.headYaw, hy, rate, dt);
    this.headPitch = ease(this.headPitch, hp, rate, dt);
    this.neck.rotation.set(this.headPitch, this.headYaw, 0);
  }

  /** Hip, knee and ankle for both legs: the ankle over the foot, the knee along the foot's heading. */
  private legsIk() {
    const W = WARDEN;
    for (const leg of this.legs) {
      // The foot as it should lie in the world: on the ground's slope where it stands (level as it swings), turned
      // to its heading, rolled onto its toes or heel.
      const planted = leg.s < 0 ? 1 : 1 - smooth(0, 0.3, leg.s) * (1 - smooth(0.8, 1, leg.s));
      const e = 0.2, gx = this.ground(leg.pos.x + e, leg.pos.z) - this.ground(leg.pos.x - e, leg.pos.z);
      const gz = this.ground(leg.pos.x, leg.pos.z + e) - this.ground(leg.pos.x, leg.pos.z - e);
      _n.set((-gx / (2 * e)) * planted, 1, (-gz / (2 * e)) * planted).normalize();
      _qa.setFromUnitVectors(_up, _n).multiply(_qb.setFromAxisAngle(_up, leg.yaw));
      _qc.copy(_qa).multiply(_q.setFromAxisAngle(_x.set(1, 0, 0), leg.pitch));
      // The ankle: over the sole, or (on its toes) round the ball of the foot.
      if (leg.pitch > 0) _a.set(0, 0, TOE).applyQuaternion(_qa).add(leg.pos).add(_v.set(0, W.ankle, -TOE).applyQuaternion(_qc));
      else _a.set(0, W.ankle, 0).applyQuaternion(_qc).add(leg.pos);
      this.pelvis.worldToLocal(_a);
      _h.set(leg.side * W.hipX, W.hipY, 0);
      // The knee points along the foot, a little out.
      _p.set(Math.sin(leg.yaw), 0, Math.cos(leg.yaw)).applyQuaternion(_qi);
      _p.x += leg.side * 0.15;
      twoBone(_h, _a, W.thigh, W.shin, _p, _k);
      boneTo(_h, _k, _p, _qb);
      leg.thigh.quaternion.copy(_qb);
      boneTo(_k, _a, _p, _q);
      leg.shin.quaternion.copy(_qb).invert().multiply(_q);
      // The foot: its world turn, seen from the shin.
      leg.foot.quaternion.copy(_q).invert().multiply(_qi).multiply(_qc);
    }
  }

  /** The arms, in the torso's frame. */
  private armsIk(dt: number, look: THREE.Vector3 | null, moving: number, k: number) {
    const W = WARDEN, run = this.run;
    const curl = this.curl;
    this.raise = ease(this.raise, look && curl < 0.3 ? 1 : 0, look && curl < 0.3 ? 4 : 2.5, dt);
    // Swinging against the legs: the left arm forward as the right leg is (swung the other way when it faces back).
    const swing = Math.cos(2 * Math.PI * frac(this.t)) * moving * Math.cos(this.waist);
    let lookLocal: THREE.Vector3 | null = null;
    if (look) lookLocal = this.torso.worldToLocal(_w.copy(look));
    // On target: the torso round to it (the arm does the rest) and raised.
    const t = k;
    let onTarget = false;
    if (lookLocal) {
      _v.copy(lookLocal).sub(_d.set(-W.shoulder[0], W.shoulder[1], W.shoulder[2]));
      onTarget = this.raise > 0.9 && Math.abs(Math.atan2(_v.x, _v.z)) < 0.25;
    }
    if (this.auto && onTarget && t - this.firedAt > FIRE_S) this.firedAt = t;
    const since = t - this.firedAt;
    const kick = since < RECOIL_BACK ? since / RECOIL_BACK : 1 - smooth(RECOIL_BACK, RECOIL_HOME, since);
    const flash = Math.max(0, 1 - since / 0.15);
    this.chargeLevel = this.charging && this.dead <= 0 ? Math.min(1, this.chargeLevel + dt / 0.9) : 0;
    const charge = this.auto ? (onTarget ? smooth(FIRE_S - 0.8, FIRE_S, since) : 0) : smooth(0, 1, this.chargeLevel);
    for (const m of this.coils) m.emissiveIntensity = (m.userData.base as number) * (0.4 + 2.5 * charge + 10 * flash) * (this.dead > 0 ? 0.1 : 1);

    for (const arm of this.arms) {
      const sd = arm.side, fwd = -sd * swing;
      _h.set(sd * W.shoulder[0], W.shoulder[1], W.shoulder[2]);
      // The hand (wrist) wanted: hanging and swinging walking, bent and pumping running, dead slack.
      _a.set(sd * 0.07, -0.68 + 0.05 * Math.abs(fwd), 0.03 + 0.3 * fwd);
      _v.set(sd * 0.03, -0.36, 0.17 + 0.25 * fwd);
      _a.lerp(_v, run).add(_h);
      if (this.dead > 0) _a.set(sd * 0.09, -0.72, 0.08).add(_h);
      // Curled up: wrapped in round its knees, elbows out.
      if (curl > 0) _a.lerp(_v.set(sd * FOLD_HAND[0], FOLD_HAND[1], FOLD_HAND[2]), curl);
      _p.set(sd * lerp(0.4, 1, curl), -0.2, lerp(-1, -0.3, curl));
      if (sd > 0) {
        // Left: up to guard before its chest as it aims.
        _v.set(-0.13, -0.3, 0.3).add(_h);
        _a.lerp(_v, this.raise * (this.dead > 0 ? 0 : 1));
        twoBone(_h, _a, W.upper, W.fore, _p, _e);
      } else {
        twoBone(_h, _a, W.upper, W.fore, _p, _e);
        if (lookLocal && this.dead <= 0) {
          // Right: the cannon on its target, the upper arm dropped a little so the forearm (the barrel) takes the line.
          _d.copy(lookLocal).sub(_h).normalize();
          _v.copy(_d).add(_k.set(-0.08, -0.5, 0)).normalize().multiplyScalar(W.upper).add(_h);
          _k.copy(lookLocal).sub(_v).normalize();
          // Recoil: the forearm slams up and the elbow back.
          _k.addScaledVector(_up, 0.45 * kick).normalize();
          _v.addScaledVector(_d, -0.05 * kick);
          // Blend from the hanging arm as it raises.
          const r = this.raise;
          _e.sub(_h).normalize().lerp(_v.sub(_h).normalize(), r).normalize().multiplyScalar(W.upper).add(_h);
          _d.subVectors(_a, _e).normalize().lerp(_k, r).normalize();
          _a.copy(_e).addScaledVector(_d, W.fore);
        }
      }
      boneTo(_h, _e, armHint(_h, _e, _hint), _qa);
      arm.upper.quaternion.copy(_qa);
      boneTo(_e, _a, armHint(_e, _a, _hint), _qb);
      arm.fore.quaternion.copy(_qa).invert().multiply(_qb);
    }
  }

  /** Fires the cannon now (`now` ms, as given to update): the recoil and the flash. */
  fire(now: number) {
    this.firedAt = now / 1000;
  }

  /** The cannon's muzzle (world), into `out`. */
  muzzle(out: THREE.Vector3): THREE.Vector3 {
    const fore = this.arms[1].fore;
    fore.updateWorldMatrix(true, false);
    return out.set(...WARDEN.muzzle).applyMatrix4(fore.matrixWorld);
  }

  dispose() {
    this.root.removeFromParent();
    for (const e of [...this.lamp, ...this.coils, ...this.vents]) e.dispose();
  }
}

/**
 * Moves a warden about a centre (the player it hunts), for show: now a run to a spot on a ring round the centre, now
 * a walk to a spot nearby, now a stop to aim. It watches (and aims at) the centre the whole time, wherever it's going.
 * Not the sim's: Math.random, frame time.
 */
export class Patrol {
  speed = 0;
  /** Stopped to aim. */
  aiming = false;
  x: number; z: number; heading: number;
  private tx = 0; private tz = 0; private want = 0; private until = 0;

  constructor(x: number, z: number) {
    this.x = x;
    this.z = z;
    this.heading = 0;
  }

  private pick(cx: number, cz: number, now: number) {
    const r = Math.random(), from = Math.atan2(this.x - cx, this.z - cz);
    this.aiming = false;
    if (Math.hypot(this.x - cx, this.z - cz) > 30 || r < 0.4) {
      // A run round the centre: a quarter to half a lap, either way, in or out a little.
      const a = from + (Math.random() < 0.5 ? -1 : 1) * (1.2 + Math.random() * 1.6);
      const d = 9 + Math.random() * 9;
      this.set(cx + Math.sin(a) * d, cz + Math.cos(a) * d, WARDEN_RUN * (0.7 + 0.3 * Math.random()));
    } else if (r < 0.65) {
      this.aiming = true;
      this.want = 0;
      this.until = now + 2000 + Math.random() * 3000;
    } else {
      // A walk to a spot not far off: often backing away, or stepping sideways.
      const a = Math.random() * Math.PI * 2, d = 3 + Math.random() * 5;
      this.set(this.x + Math.sin(a) * d, this.z + Math.cos(a) * d, WARDEN_WALK * (0.8 + 0.5 * Math.random()));
    }
  }

  private set(x: number, z: number, want: number) {
    this.tx = x;
    this.tz = z;
    this.want = want;
    this.until = Infinity;
  }

  update(dt: number, cx: number, cz: number, now: number) {
    const dx = this.tx - this.x, dz = this.tz - this.z, dist = Math.hypot(dx, dz);
    if (now > this.until || (!this.aiming && (dist < 0.6 || this.want === 0))) this.pick(cx, cz, now);
    let target = 0;
    if (!this.aiming) {
      const err = wrap(Math.atan2(dx, dz) - this.heading);
      this.heading += clamp(err, -3 * dt, 3 * dt);
      target = Math.min(this.want * Math.max(0.2, Math.cos(err)), Math.sqrt(2 * 4 * dist));
    }
    this.speed += clamp(target - this.speed, -7 * dt, 5 * dt);
    this.x += Math.sin(this.heading) * this.speed * dt;
    this.z += Math.cos(this.heading) * this.speed * dt;
  }
}

/** Drawn within this far (m). */
const SHOW_R = 500;

/**
 * The wardens as the server has them (server/wardens.ts, 'bots' `w`: src/bots/frames.ts wardensAt), each drawn by a
 * `Warden`: its path, what it aims at (headless, the server's blind aim), its coils charging and cannon fired on the
 * server's word (`fire`), its weak points broken (its head blown apart, its back's vents), dead. The rifle tests shots
 * against them (`raycast`).
 */
export class Wardens {
  private views = new Map<number, { view: Warden; frame: WardenFrame; dead: boolean }>();
  private look = new THREE.Vector3();
  private scene: THREE.Object3D;
  private ground: Ground;
  /** A foot came down (x, y, z), the body going `speed` m/s. */
  onFootfall: (x: number, y: number, z: number, speed: number) => void = () => {};
  /** Its head blew apart at (x, y, z). */
  onHeadBlown: (x: number, y: number, z: number) => void = () => {};
  /** Its back's vents blew at (x, y, z), facing (nx, ny, nz). */
  onBackBlown: (x: number, y: number, z: number, nx: number, ny: number, nz: number) => void = () => {};
  /** Headless, its stump spat sparks at (x, y, z). */
  onStumpSpark: (x: number, y: number, z: number) => void = () => {};
  /** It died, its middle at (x, y, z). */
  onDeath: (x: number, y: number, z: number) => void = () => {};

  constructor(scene: THREE.Object3D, ground: Ground) {
    this.scene = scene;
    this.ground = ground;
  }

  /** Every frame: the wardens as drawn now (`frames`), `now` ms (performance.now), seen from `focus`. */
  update(frames: readonly WardenFrame[], dt: number, now: number, focus: { x: number; z: number }) {
    if (frames.length && !parts) void loadWarden();
    if (!parts) return;
    const seen = new Set<number>();
    for (const f of frames) {
      if (Math.hypot(f.x - focus.x, f.z - focus.z) > SHOW_R) continue;
      seen.add(f.id);
      let v = this.views.get(f.id);
      if (!v) {
        const view = new Warden(this.ground);
        view.auto = false;
        view.fold = f.fold;
        view.place(f.x, f.z, f.look ? Math.atan2(f.look.x - f.x, f.look.z - f.z) : f.yaw);
        // One already broken or dead (we just came by): as it is, no blasts.
        view.setBroken(f.broken, false);
        view.onFootfall = (x, y, z, speed) => this.onFootfall(x, y, z, speed);
        view.onHeadBlown = (x, y, z) => this.onHeadBlown(x, y, z);
        view.onBackBlown = (x, y, z, nx, ny, nz) => this.onBackBlown(x, y, z, nx, ny, nz);
        view.onStumpSpark = (x, y, z) => this.onStumpSpark(x, y, z);
        this.scene.add(view.root);
        v = { view, frame: f, dead: f.dead > 0 };
        this.views.set(f.id, v);
      }
      v.frame = f;
      const view = v.view;
      view.charging = f.gun === 1;
      view.dead = f.dead;
      view.fold = f.fold;
      view.setBroken(f.broken);
      if (f.dead > 0 && !v.dead) {
        v.dead = true;
        this.onDeath(view.position.x, view.position.y, view.position.z);
      }
      view.update(dt, f.x, f.z, f.look ? this.look.set(f.look.x, f.look.y, f.look.z) : null, now);
    }
    for (const [id, v] of this.views) {
      if (seen.has(id)) continue;
      v.view.dispose();
      this.views.delete(id);
    }
  }

  /** Warden `id` fires its cannon now: where its muzzle is (into `out`), or null if it isn't drawn. */
  fire(id: number, now: number, out: THREE.Vector3): THREE.Vector3 | null {
    const v = this.views.get(id);
    if (!v) return null;
    v.view.fire(now);
    return v.view.muzzle(out);
  }

  /** The nearest live warden a shot from `o` along unit `d` meets within `max` m (src/held/rifle.ts). */
  raycast(o: THREE.Vector3, d: THREE.Vector3, max: number): { warden: number; index: number; dist: number; normal: THREE.Vector3 } | null {
    let best: { warden: number; index: number; dist: number; normal: THREE.Vector3 } | null = null;
    for (const [id, v] of this.views) {
      if (v.frame.dead > 0) continue;
      const h = v.view.raycast(o, d, best ? best.dist : max);
      if (h && (!best || h.dist < best.dist)) best = { warden: id, ...h };
    }
    return best;
  }
}

