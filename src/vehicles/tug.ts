// The beginning's warehouse tug (shared/levels/beginning.ts TUG, shared/sim.ts PlayerState.tug): a sit-down electric tow
// tractor, the station's own, parked out of the crew block's door to ride down the deck. Physics is the bike's (shared/sim.ts
// stepBike, with the tug's pull); this draws it: built in code (boxes and cylinders merged per material), safety yellow
// over a dark frame, a low deck on four small solid tyres, the seat on its pedestal, a steering wheel on a raked column
// over the hood, an overhead guard of bars and an amber beacon pulsing on it.
//
// Ridden (`Tug`, as src/vehicles/quad.ts draws the quad: src/main.ts ride()): the front wheels steer on their own kingpins, every
// wheel turns with the ground speed, the wheel turns with the steering, the body rolls a little out of a turn and squats
// on the throttle; the rider sits upright with both hands on the wheel. A short rider (a dwarf, a gnome) slides forward on
// the seat and leans to the wheel (src/models/scavenger.ts ride()); its feet, too short for the floor, hang off the seat's
// front edge. No headlight, tracks or dust: the station is lit, its deck is steel. Parked, the stage draws a `buildTug()`
// of its own on the ring (src/levels/beginning/index.ts).
import * as THREE from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { RidePose } from '../players.ts';
import type { BikePose } from './bike.ts';
import { defineSynth } from '../audio/sounds';

// In the tug's frame: origin on the ground between the axles, forward is -z.
const WHEEL_R = 0.2;
const WHEEL_W = 0.14;
const AXLE_Z = 0.62;
const WHEELBASE = AXLE_Z * 2;
const WHEEL_X = 0.43;
/** The deck's top (the floor under the driver's feet). */
const DECK = 0.47;
/** Hips on the seat's cushion; ankles on the deck in front of it, apart; a foot too short for the deck goes up and back
 *  towards the seat's front edge (hanging there). */
const SEAT = new THREE.Vector3(0, 0.98, 0.34);
const PEG = new THREE.Vector3(0.16, DECK + 0.08, -0.16);
const CLIMB = new THREE.Vector3(0, 1, 0.75).normalize();
/** The steering wheel: its centre, its tilt (rad about x: its top leans away from the driver), its rim's radius. */
const WHEEL_AT = new THREE.Vector3(0, 1.13, -0.27);
const WHEEL_TILT = -0.87;
const RIM = 0.17;
/** The hands on the rim at ten and two, in the steering wheel's own frame. */
const GRIP = new THREE.Vector3(Math.sin(Math.PI / 3) * RIM, Math.cos(Math.PI / 3) * RIM, 0.02);
const MAX_STEER = 0.6;
/** How many turns of the steering wheel a full lock is (its rim turns this much further than the road wheels). */
const STEER_RATIO = 2.4;
/** Body roll out of a turn (rad at a full corner), and the sideways acceleration (m/s²) that makes a full one. */
const MAX_ROLL = 0.035;
const FULL_CORNER = 10;
/** The beacon: its pulse (Hz) and its colour. */
const BEACON_HZ = 1.4;
const AMBER = 0xffa324;

const PAINT = 0xd9a020;
const FRAME = 0x2a2d31;

type Parts = { group: THREE.Group; steer: THREE.Object3D[]; wheels: THREE.Object3D[]; rear: THREE.Object3D[]; wheel: THREE.Object3D;
  beacon: THREE.MeshStandardNodeMaterial; dome: THREE.Mesh };

let shared: { body: THREE.BufferGeometry; frame: THREE.BufferGeometry; seat: THREE.BufferGeometry; steel: THREE.BufferGeometry;
  lamp: THREE.BufferGeometry; tyre: THREE.BufferGeometry; hub: THREE.BufferGeometry; rim: THREE.BufferGeometry; spoke: THREE.BufferGeometry;
  mats: Record<'body' | 'frame' | 'seat' | 'steel' | 'lamp' | 'tyre', THREE.Material> } | undefined;

/** A box `w` × `h` × `d` with its centre at (x, y, z), turned `rx` about x. */
function box(w: number, h: number, d: number, x: number, y: number, z: number, rx = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rx) g.rotateX(rx);
  g.translate(x, y, z);
  g.deleteAttribute('uv');
  return g;
}

/** A cylinder of radius `r` from a to b. */
function rod(r: number, a: THREE.Vector3, b: THREE.Vector3, sides = 8): THREE.BufferGeometry {
  const len = a.distanceTo(b);
  const g = new THREE.CylinderGeometry(r, r, len, sides);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize()));
  g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
  g.deleteAttribute('uv');
  return g;
}

const mat = (color: number, roughness: number, metalness: number) => {
  const m = new THREE.MeshStandardNodeMaterial({ color, roughness, metalness });
  return m;
};

/** The geometry and materials every tug shares (built once). */
function parts() {
  if (shared) return shared;
  const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  // The painted body: the hood, the battery box behind the seat, the deck's side boards, the fenders over the wheels.
  const body = mergeGeometries([
    box(0.94, 0.5, 0.46, 0, 0.73, -0.75), // the hood
    box(0.86, 0.06, 0.4, 0, 1.0, -0.76), // its lid
    box(0.94, 0.42, 0.38, 0, 0.67, 0.79), // the battery box
    box(1.0, 0.05, 1.98, 0, DECK - 0.025, 0), // the deck
    ...[-1, 1].flatMap((s) => [-AXLE_Z, AXLE_Z].map((z) => box(0.2, 0.03, 0.46, s * WHEEL_X, DECK + 0.015, z))), // the fenders
  ]);
  // The dark frame: the chassis under the deck, the bumpers, the dash, the seat's pedestal, the column, the hitch.
  const frame = mergeGeometries([
    box(0.62, 0.3, 1.9, 0, 0.29, 0), // the chassis between the wheels
    box(1.02, 0.16, 0.09, 0, 0.36, -1.03), // the front bumper (rubber)
    box(1.0, 0.12, 0.08, 0, 0.34, 1.02), // the rear one
    box(0.36, 0.18, 0.16, 0, 0.36, 1.12), // the hitch's jaw
    box(0.9, 0.12, 0.12, 0, 1.0, -0.5, 0.5), // the dash over the hood's back
    box(0.3, 0.38, 0.3, 0, 0.66, 0.34), // the seat's pedestal
    rod(0.03, v(0, 0.96, -0.47), WHEEL_AT, 10), // the steering column
    box(0.1, 0.06, 0.12, -0.22, DECK + 0.03, -0.32), // the pedals
    box(0.1, 0.06, 0.12, 0.22, DECK + 0.03, -0.32),
  ]);
  // The seat's cushion and its back, reclined a little.
  const seat = mergeGeometries([box(0.5, 0.1, 0.44, 0, 0.91, 0.34), box(0.5, 0.44, 0.09, 0, 1.17, 0.58, 0.14)]);
  // The overhead guard: four posts, side rails, bars across; the hitch's pin.
  const R = 0.025, top = 1.98, zf = -0.5, zb = 0.94, x = 0.45;
  const steel = mergeGeometries([
    ...[-1, 1].flatMap((s) => [
      rod(R, v(s * x, 1.0, zf), v(s * x, top, zf)), rod(R, v(s * x, DECK, zb), v(s * x, top, zb)), rod(R, v(s * x, top, zf), v(s * x, top, zb)),
    ]),
    ...[zf, -0.14, 0.22, 0.58, zb].map((z) => rod(R * 0.8, v(-x, top, z), v(x, top, z))),
    rod(0.025, v(0, 0.3, 1.12), v(0, 0.48, 1.12)),
  ]);
  // The headlights, the beacon's dome on its base.
  const lamp = mergeGeometries([
    ...[-1, 1].map((s) => {
      const g = new THREE.CylinderGeometry(0.06, 0.06, 0.03, 12);
      g.rotateX(Math.PI / 2);
      g.translate(s * 0.3, 0.86, -0.985);
      g.deleteAttribute('uv');
      return g;
    }),
  ]);
  const tyre = new THREE.CylinderGeometry(WHEEL_R, WHEEL_R, WHEEL_W, 16);
  tyre.rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.1, 0.1, WHEEL_W + 0.01, 10);
  hub.rotateZ(Math.PI / 2);
  // The steering wheel in its own frame (it lies in its xy plane, turning about z): the rim, a spoke across.
  const rim = new THREE.TorusGeometry(RIM, 0.017, 6, 24);
  const spoke = mergeGeometries([box(RIM * 2, 0.025, 0.015, 0, 0, 0), box(0.025, RIM, 0.015, 0, -RIM / 2, 0), new THREE.CylinderGeometry(0.04, 0.04, 0.04, 10).rotateX(Math.PI / 2).deleteAttribute('uv')]);
  shared = {
    body, frame, seat, steel, lamp, tyre, hub, rim, spoke,
    mats: {
      body: mat(PAINT, 0.5, 0.15), frame: mat(FRAME, 0.7, 0.3), seat: mat(0x1c1e21, 0.9, 0), steel: mat(0x9aa1aa, 0.4, 0.8),
      lamp: Object.assign(mat(0xfff4dc, 0.2, 0), { emissive: new THREE.Color(0xfff1d0), emissiveIntensity: 1.2 }),
      tyre: mat(0x141414, 0.95, 0),
    },
  };
  return shared;
}

/** A tug's model (in its frame: origin on the ground between the axles, forward -z), its moving parts by name. */
export function buildTug(): Parts {
  const p = parts(), m = p.mats;
  const group = new THREE.Group();
  group.name = 'tug';
  const mesh = (g: THREE.BufferGeometry, material: THREE.Material) => {
    const o = new THREE.Mesh(g, material);
    o.castShadow = o.receiveShadow = true;
    return o;
  };
  group.add(mesh(p.body, m.body), mesh(p.frame, m.frame), mesh(p.seat, m.seat), mesh(p.steel, m.steel), mesh(p.lamp, m.lamp));
  // The beacon: its own material, so each tug's pulse is its own.
  const beacon = mat(AMBER, 0.3, 0);
  beacon.emissive = new THREE.Color(AMBER);
  beacon.emissiveIntensity = 0;
  const dome = mesh(new THREE.CylinderGeometry(0.045, 0.055, 0.08, 12), beacon);
  dome.position.set(0, 2.04, 0.76);
  dome.castShadow = false;
  group.add(dome);
  const wheelAt = (x: number, z: number) => {
    const w = new THREE.Group();
    w.add(mesh(p.tyre, m.tyre), mesh(p.hub, m.steel));
    w.position.set(x, WHEEL_R, z);
    return w;
  };
  // The front wheels on their kingpins (they steer), the rear ones on their axle.
  const steer: THREE.Object3D[] = [], wheels: THREE.Object3D[] = [], rear: THREE.Object3D[] = [];
  for (const s of [-1, 1]) {
    const knuckle = new THREE.Group();
    knuckle.position.set(s * WHEEL_X, 0, -AXLE_Z);
    const w = wheelAt(0, 0);
    knuckle.add(w);
    group.add(knuckle);
    steer.push(knuckle);
    wheels.push(w);
    const r = wheelAt(s * WHEEL_X, AXLE_Z);
    group.add(r);
    rear.push(r);
  }
  // The steering wheel: tilted on its column, turning about its own axis.
  const tilt = new THREE.Group();
  tilt.position.copy(WHEEL_AT);
  tilt.rotation.x = WHEEL_TILT;
  const wheel = new THREE.Group();
  wheel.add(mesh(p.rim, m.frame), mesh(p.spoke, m.frame));
  tilt.add(wheel);
  group.add(tilt);
  return { group, steer, wheels, rear, wheel, beacon, dome };
}

/** The beacon's glow at time `t` (s): a turning lamp's sweep, sharp at its peak. */
export const beaconGlow = (t: number) => 2.5 * Math.max(0, Math.sin(t * BEACON_HZ * Math.PI * 2)) ** 6 + 0.15;

export class Tug {
  readonly root = new THREE.Group(); // on the ground under the tug, turned to its heading
  private tilt = new THREE.Group(); // pitch and roll on its springs
  private parts: Parts;
  private heading = NaN;
  private forward = NaN;
  private accel = 0;
  private pitch = 0;
  private roll = 0;
  private corner = 0;
  private steer = 0;
  private time = 0;
  private readonly pose: RidePose = {
    seat: new THREE.Vector3(),
    grips: [new THREE.Vector3(), new THREE.Vector3()],
    pegs: [new THREE.Vector3(-PEG.x, PEG.y, PEG.z), PEG.clone()],
    lean: 0, twist: 0, tuck: 0,
    perch: 0, climb: CLIMB,
  };

  constructor(scene: THREE.Object3D) {
    this.parts = buildTug();
    this.tilt.add(this.parts.group);
    this.tilt.rotation.order = 'YXZ';
    this.root.add(this.tilt);
    scene.add(this.root);
  }

  /** (One look: it is the station's.) */
  setTier(_tier: number) {}

  update(p: BikePose, dt: number) {
    const k = (rate: number) => 1 - Math.exp(-dt * rate);
    this.time += dt;
    if (!Number.isFinite(this.heading)) this.heading = p.heading;
    const turn = Math.atan2(Math.sin(p.heading - this.heading), Math.cos(p.heading - this.heading));
    this.heading = p.heading;
    const fx = -Math.sin(p.heading), fz = -Math.cos(p.heading);
    const forward = p.vx * fx + p.vz * fz;
    const rate = dt > 0 ? turn / dt : 0;
    if (dt > 0 && Number.isFinite(this.forward)) this.accel += ((forward - this.forward) / dt - this.accel) * k(5);
    this.forward = forward;
    const corner = Math.max(-1, Math.min(1, (forward * rate) / FULL_CORNER));
    this.corner += (corner - this.corner) * k(6);
    this.roll += (-MAX_ROLL * this.corner - this.roll) * k(8);
    // Squats back pulling away, dips forward braking.
    this.pitch += (Math.max(-0.025, Math.min(0.025, this.accel * 0.006)) - this.pitch) * k(10);
    const steer = Math.abs(forward) > 0.4 ? Math.max(-MAX_STEER, Math.min(MAX_STEER, Math.atan((rate * WHEELBASE) / forward))) : this.steer;
    this.steer += (steer - this.steer) * k(10);

    this.root.position.set(p.x, p.y, p.z);
    this.root.rotation.y = p.heading;
    this.tilt.rotation.x = this.pitch;
    this.tilt.rotation.z = this.roll;
    // Ackermann: each front wheel points at the turn's centre, the inside one more.
    const r = Math.abs(this.steer) > 1e-4 ? WHEELBASE / Math.tan(this.steer) : Infinity;
    this.parts.steer.forEach((s, i) => {
      const x = (i === 0 ? -1 : 1) * WHEEL_X;
      s.rotation.y = Number.isFinite(r) ? Math.atan(WHEELBASE / (r + x)) : 0;
    });
    const spin = (forward * dt) / WHEEL_R;
    for (const w of [...this.parts.wheels, ...this.parts.rear]) w.rotation.x -= spin;
    this.parts.wheel.rotation.z = this.steer * STEER_RATIO;
    this.parts.beacon.emissiveIntensity = beaconGlow(this.time);
  }

  /** The tow pin (nothing is towed here: the cart is the desert's). */
  hitchAt(out: THREE.Vector3): THREE.Vector3 {
    this.root.updateMatrixWorld(true);
    return this.tilt.localToWorld(out.set(0, 0.42, 1.12));
  }

  get drawnPitch() {
    return this.pitch;
  }

  get leanAngle() {
    return this.roll;
  }

  /** Put the rider's root in the tug's tilted frame (then pose it with rider()). */
  seat(rider: THREE.Object3D) {
    this.root.updateMatrixWorld(true);
    this.tilt.matrixWorld.decompose(rider.position, rider.quaternion, tmpScale);
  }

  /** Where the seated driver's hips, hands and feet go (in the tilted frame, after seat()): upright, both hands on the
   *  wheel at ten and two (turning with it, a little), leaning into a turn and rocking with the throttle. */
  rider(): RidePose {
    const r = this.pose;
    r.seat.copy(SEAT);
    r.lean = 0.12 * this.corner - this.roll;
    r.twist = 0.25 * this.steer;
    r.tuck = 0.08 - Math.max(-0.08, Math.min(0.08, this.accel * 0.012));
    // The hands turn with the wheel, but only so far before they'd cross over: past that they just hold on.
    const held = Math.max(-0.6, Math.min(0.6, this.parts.wheel.rotation.z));
    this.root.updateMatrixWorld(true);
    for (let i = 0; i < 2; i++) {
      const g = r.grips[i].set(i === 0 ? -GRIP.x : GRIP.x, GRIP.y, GRIP.z).applyAxisAngle(Z, held - this.parts.wheel.rotation.z);
      this.tilt.worldToLocal(this.parts.wheel.localToWorld(g));
    }
    return r;
  }

  dispose() {
    this.root.removeFromParent();
    this.parts.beacon.dispose(); // (the rest is shared by every tug)
    this.parts.dome.geometry.dispose();
  }
}

// Its horn (Space while you ride it: src/main.ts, EVENTS 'tug.horn'): two quick beeps of a small electric horn, a
// buzzy square pair a minor third apart through a narrow band, as forklifts and tugs have.
defineSynth('tug-horn', {
  length: 0.5,
  voice(ctx, o, t) {
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1100;
    bp.Q.value = 1.6;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    for (const [at, len] of [[0, 0.13], [0.18, 0.26]]) {
      g.gain.setValueAtTime(0, t + at);
      g.gain.linearRampToValueAtTime(0.7, t + at + 0.01);
      g.gain.setValueAtTime(0.7, t + at + len - 0.02);
      g.gain.linearRampToValueAtTime(0, t + at + len);
    }
    bp.connect(g).connect(o);
    for (const f of [466, 554]) {
      const osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = f;
      osc.connect(bp);
      osc.start(t);
      osc.stop(t + 0.5);
    }
  },
});

const Z = new THREE.Vector3(0, 0, 1);
const tmpScale = new THREE.Vector3();
