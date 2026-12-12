// A cable in the disassembly mode (src/teardown/junk.ts Kit.wire): a Verlet rope along the wire's own curve. At rest it is
// just the modelled tube; once it is shaken, or an end has come off, it moves: the ends that are still fixed are held
// where the terminal is (the shaking pulls the held end about), the rest hangs and swings on its own weight, and a
// spring pulls it back toward its shape that is stiff while both ends hold and nearly nothing once one is off, so a
// cable with a loose end goes floppy. The tube's geometry is rebuilt from the particles while it moves.
import * as THREE from 'three/webgpu';

const N = 14;
const SUBSTEPS = 2;
const ITERATIONS = 6;
const DAMPING = 0.985;

const _g = new THREE.Vector3(), _u = new THREE.Vector3(), _r = new THREE.Vector3(), _d = new THREE.Vector3();
const _a = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const _pins = [new THREE.Vector3(), new THREE.Vector3()];
const _floor = { up: new THREE.Vector3(), at: 0 };

export class Rope {
  /** Particles along the cable, in its group's own frame: now, a step ago, and as modelled. */
  readonly pts: THREE.Vector3[] = [];
  readonly prev: THREE.Vector3[] = [];
  readonly rest: THREE.Vector3[] = [];
  private len: number[] = [];
  /** Moving (else the modelled tube is shown as it is). */
  active = false;
  /** Which ends held last frame, to notice one coming off. */
  wasAttached: [boolean, boolean] = [true, true];
  /** Frames of near stillness in a row. */
  calm = 0;
  private frame = 0;
  readonly restGeo: THREE.BufferGeometry;
  readonly restHit: THREE.BufferGeometry;

  private tube: THREE.Mesh;
  private hit: THREE.Mesh;
  readonly radius: number;

  constructor(curve: THREE.Curve<THREE.Vector3>, tube: THREE.Mesh, hit: THREE.Mesh, radius: number) {
    this.tube = tube;
    this.hit = hit;
    this.radius = radius;
    for (let i = 0; i < N; i++) {
      const p = curve.getPoint(i / (N - 1));
      this.pts.push(p.clone());
      this.prev.push(p.clone());
      this.rest.push(p.clone());
    }
    for (let i = 0; i + 1 < N; i++) this.len.push(this.rest[i].distanceTo(this.rest[i + 1]));
    this.restGeo = tube.geometry;
    this.restHit = hit.geometry;
  }

  /** Move one frame. `pin0` / `pin1`: where the first / last particle is held, or null when that end is free. `gravity`:
   *  the pull of weight in the cable's frame (units per second squared); `k`: the spring back toward the modelled shape.
   *  `floor`: the ground in the cable's frame, a plane every particle stays on the upper side of (`up`·p >= `at`). */
  step(dt: number, pin0: THREE.Vector3 | null, pin1: THREE.Vector3 | null, gravity: THREE.Vector3, k: number, floor?: { up: THREE.Vector3; at: number }) {
    const h = Math.min(dt, 1 / 30) / SUBSTEPS;
    const pins = [pin0, pin1];
    let moved = 0;
    for (let s = 0; s < SUBSTEPS; s++) {
      for (let i = 0; i < N; i++) {
        const pin = i === 0 ? pins[0] : i === N - 1 ? pins[1] : null;
        const p = this.pts[i], q = this.prev[i];
        if (pin) {
          p.copy(pin);
          q.copy(pin);
          continue;
        }
        const r = this.rest[i];
        const vx = (p.x - q.x) * DAMPING, vy = (p.y - q.y) * DAMPING, vz = (p.z - q.z) * DAMPING;
        q.copy(p);
        p.x += vx + (gravity.x + k * (r.x - p.x)) * h * h;
        p.y += vy + (gravity.y + k * (r.y - p.y)) * h * h;
        p.z += vz + (gravity.z + k * (r.z - p.z)) * h * h;
      }
      for (let it = 0; it < ITERATIONS; it++) {
        for (let i = 0; i + 1 < N; i++) {
          const a = this.pts[i], b = this.pts[i + 1];
          const fa = i === 0 && pins[0] !== null, fb = i + 1 === N - 1 && pins[1] !== null;
          if (fa && fb) continue;
          const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
          const l = Math.hypot(dx, dy, dz) || 1e-6;
          const diff = (l - this.len[i]) / l;
          const wa = fa ? 0 : fb ? 1 : 0.5, wb = fb ? 0 : fa ? 1 : 0.5;
          a.x += dx * diff * wa; a.y += dy * diff * wa; a.z += dz * diff * wa;
          b.x -= dx * diff * wb; b.y -= dy * diff * wb; b.z -= dz * diff * wb;
        }
      }
    }
    // It lies on the ground, never through it.
    if (floor) {
      const u = floor.up, uu = u.lengthSq();
      for (let i = 0; i < N; i++) {
        const p = this.pts[i], under = floor.at - u.dot(p);
        if (under > 0) p.addScaledVector(u, under / uu);
      }
    }
    for (let i = 0; i < N; i++) moved += this.pts[i].distanceToSquared(this.prev[i]);
    this.calm = moved < 1e-7 ? this.calm + 1 : 0;
  }

  /** The tube follows the particles (the invisible shape the pointer picks it by every few frames only). */
  rebuild() {
    const curve = new THREE.CatmullRomCurve3(this.pts.map((p) => p.clone()));
    const geo = new THREE.TubeGeometry(curve, 20, this.radius, 6);
    if (this.tube.geometry !== this.restGeo) this.tube.geometry.dispose();
    this.tube.geometry = geo;
    if (this.frame++ % 3 === 0) {
      const hit = new THREE.TubeGeometry(curve, 8, Math.max(0.1, this.radius * 2), 5);
      if (this.hit.geometry !== this.restHit) this.hit.geometry.dispose();
      this.hit.geometry = hit;
    }
  }

  /** Back to the modelled tube. */
  reset() {
    if (this.tube.geometry !== this.restGeo) this.tube.geometry.dispose();
    if (this.hit.geometry !== this.restHit) this.hit.geometry.dispose();
    this.tube.geometry = this.restGeo;
    this.hit.geometry = this.restHit;
    for (let i = 0; i < N; i++) {
      this.pts[i].copy(this.rest[i]);
      this.prev[i].copy(this.rest[i]);
    }
    this.active = false;
    this.calm = 0;
  }

  /** A shove to particle `i` and its neighbours (an end that has just come off). */
  kick(end: 0 | 1, v: THREE.Vector3) {
    const at = end === 0 ? [0, 1, 2] : [N - 1, N - 2, N - 3];
    at.forEach((i, n) => this.pts[i].addScaledVector(v, 1 - n * 0.3));
  }

  /** One frame of the cable in the disassembly mode (TeardownView.updateRope): `obj` its group, `lugs` the lugs or
   *  plugs on its ends, `attached` which ends still hold, `held` whether it is being shaken and `shaken` which ends
   *  that pulls about, `pulse` the mode's clock (s). Wakes it when shaken or an end is off; back to the modelled tube
   *  once it has been still a while with both ends holding. */
  drive(dt: number, obj: THREE.Object3D, lugs: THREE.Object3D[], attached: [boolean, boolean], held: boolean,
    shaken: [boolean, boolean], pulse: number, camera: THREE.Camera, site: { ground(x: number, z: number): number }) {
    const both = attached[0] && attached[1];
    if (!this.active) {
      if (!held && both) return;
      this.active = true;
    }
    // Weight and the camera's right, in the cable's own frame.
    obj.getWorldQuaternion(_q).invert();
    const scale = obj.getWorldScale(_d).x || 1;
    _u.set(0, 1, 0).applyQuaternion(_q);
    _g.set(0, -7, 0).applyQuaternion(_q).divideScalar(scale);
    camera.getWorldQuaternion(_q2);
    _r.set(1, 0, 0).applyQuaternion(_q2).applyQuaternion(_q).divideScalar(scale);
    // An end that has just come off is shoved away.
    for (const i of [0, 1] as const) {
      if (this.wasAttached[i] && !attached[i]) this.kick(i, _a.copy(_u).multiplyScalar(0.05 / scale));
      this.wasAttached[i] = attached[i];
    }
    const pins = [null, null] as (THREE.Vector3 | null)[];
    for (const i of [0, 1] as const) {
      if (!attached[i]) continue;
      const pin = _pins[i].copy(i === 0 ? this.rest[0] : this.rest[N - 1]);
      if (shaken[i]) {
        pin.addScaledVector(_r, Math.sin(pulse * 55) * 0.03);
        pin.addScaledVector(_u, Math.abs(Math.sin(pulse * 40)) * 0.012);
      }
      pins[i] = pin;
    }
    // Held at both ends it is stiff and light; with one end off it is limp and its weight takes it.
    // The ground under it, in its frame: world y = row 1 of its matrix · p + its y (it hangs within a step of the machine).
    const e = obj.matrixWorld.elements, at = obj.getWorldPosition(_a);
    const ground = site.ground(at.x, at.z) + this.radius * scale;
    _floor.up.set(e[1], e[5], e[9]);
    _floor.at = ground - e[13];
    this.step(dt, pins[0], pins[1], _g.multiplyScalar(both ? 0.15 : 1), both ? 120 : 1.5, _floor);
    this.rebuild();
    // The lugs ride the ends: pulled about with a held end, hanging from a loose one.
    for (const i of [0, 1] as const) {
      const idx = i === 0 ? 0 : N - 1;
      lugs[i].position.copy(this.pts[idx]);
      const plug = lugs[i].userData.base as THREE.Quaternion | undefined; // a connector plug: its cable leaves it along +Y
      if (attached[i]) {
        if (plug) lugs[i].quaternion.copy(plug);
        else lugs[i].quaternion.identity();
      } else {
        const out = _d.copy(this.pts[idx]).sub(this.pts[i === 0 ? 1 : N - 2]).normalize();
        lugs[i].quaternion.setFromUnitVectors(_u.set(0, 1, 0), plug ? out.negate() : out);
      }
    }
    // Still, with both ends holding: back to the tube as modelled.
    if (!held && both && this.calm > 40) {
      this.reset();
      lugs.forEach((l, i) => {
        l.position.copy(i === 0 ? this.rest[0] : this.rest[N - 1]);
        l.quaternion.identity();
      });
    }
  }

  static readonly N = N;
}
