// Guardians and night drones on the client (shared/guardians.ts): interpolates the server's 'bots' messages
// (src/bots/frames.ts), walks the guardians (src/world/guardians.ts) and flies the drones
// (src/world/drones.ts), and does what makes them feel big and dangerous: footfall sound, dust and camera shake,
// the horn when one comes for you, the cannon (src/world/bolts.ts: charge whine, zap, burst), the missiles a drone
// calls down (src/world/missiles.ts: jet roar, blast), a chirp when a drone locks on. Also flies the fixed-wing
// drones (src/world/jets.ts) and their roar, and the harvesters (src/world/harvesters.ts): their rumble (a roar when
// one charges), the ground trembling near one, the shots that land in their maws, their death.
import * as THREE from 'three/webgpu';
import { BOT_DELAY_MS, dronesAt, guardiansAt, runnersAt, wardensAt } from './frames';
import { Drones } from '../world/drones';
import { Guardians, type Footfall } from '../world/guardians';
import { BLASTS, blasts } from '../world/blasts';
import { Bolts } from '../world/bolts';
import { Missiles } from '../world/missiles';
import { Jets } from '../world/jets';
import { Harvesters } from '../world/harvesters';
import { Brood } from '../world/brood';
import { NEST_N, NEST_STRIDE, nestPerches, type Perch } from '../../shared/nest.ts';
import { SP_DIE, SP_PERCH } from '../../shared/queen.ts';
import { solarAt } from '../../shared/solarfarms.ts';
import { harvesterSound } from '../audio/harvesterSound';
import { SPEED } from '../../shared/harvester.ts';
import { jetAt, jetPose, type JetPose } from '../../shared/jets.ts';
import { SPEED_OF_SOUND } from '../audio/acoustics';
import { CHARGE_MS, CRAWLER, FIRE_R, FOOT_CRUSH_R, GUARDIAN, KINDS, LUNGE_DASH, LUNGE_HIT_R, LUNGE_WIND, LUNGE_WIND_MS } from '../../shared/guardians.ts';
import { guardianSound } from '../audio/guardianSound';
import { rifleSound } from '../audio/rifleSound';
import { gunSound } from '../audio/gunSound';
import { play } from '../audio/sounds';
import { tyreDust } from '../vehicles/tyreDust';
import { zaps } from '../world/zaps';
import type { Net } from '../net/net';
import { claim } from '../ui/kills';
import { Runners } from '../world/runner';
import { Wardens } from '../world/warden';
import { WARDEN_CHARGE_MS } from '../../shared/warden.ts';
import { GUN_CHARGE_MS as RUNNER_CHARGE_MS } from '../../shared/runner.ts';
import { heightAt } from '../../shared/terrain.ts';
import { groundAt } from '../ground.ts';

/** Footfalls shake the camera within this distance (m), up to SHAKE metres at the foot. */
const SHAKE_R = 90;
const SHAKE = 0.35;
const DUST_R = 600;
/** A harvester shakes the ground within TREMBLE_R m; one charging within CHARGE_NEAR counts as a fight. */
const TREMBLE_R = 90;
const CHARGE_NEAR = 250;
/** A harvester charging within this (m) is coming for us. */
const RAM_NEAR = 90;
/** A crawler's bite jolts the camera this much (m). */
const BITE_SHAKE = 0.18;
/** Nest spiderlings awake this close (m) are a fight. */
const NEST_NEAR = 60;

/** Which mirror the nest spiderling at offset o of 'bots' `n` is on (shared/nest.ts), if any. */
function perchAt(n: number[], o: number): Perch | null {
  const i = n[o + 6];
  if (!(i >= 0)) return null;
  const f = solarAt(n[o + 1], n[o + 2]);
  return f ? nestPerches(f)[i] ?? null : null;
}


/** What can turn on us, and what we can kill (the character's remarks: src/speechLines.ts). */
export type Aggro = 'guardian' | 'crawler' | 'drone' | 'harvester' | 'runner' | 'warden';
export type Kill = Aggro | 'jet';

export class GuardianFx {
  readonly guardians: Guardians;
  readonly drones: Drones;
  readonly bolts: Bolts;
  readonly missiles: Missiles;
  readonly jets: Jets;
  readonly harvesters: Harvesters;
  /** The solar farms' nests' spiderlings (shared/nest.ts). */
  readonly nest: Brood;
  /** The runners (shared/runner.ts, src/world/runner.ts). */
  readonly runners: Runners;
  /** Runners hunting us, and ones charging their guns (as of the latest message). */
  private stalked = new Set<number>();
  private gunCharging = new Set<number>();
  /** The wardens (shared/warden.ts, src/world/warden.ts); ones hunting us, and charging their cannons. */
  readonly wardens: Wardens;
  private wardenHunting = new Set<number>();
  private wardenCharging = new Set<number>();
  /** Nest spiderlings awake within NEST_NEAR m of us. */
  private nested = false;
  private scene: THREE.Object3D;
  /** A harvester is charging within CHARGE_NEAR m of us. */
  private charged = false;
  private jetPose: JetPose = jetPose();
  private bound = false;
  private locked = false;
  private charging = new Set<number>();
  private muzzle = new THREE.Vector3();
  private shake = 0;
  private hunted = new Set<number>();
  /** Something is after you: a guardian or crawlers hunting you, a drone's light on you, or a missile coming down. */
  combat = false;
  /** An epic battle: a guardian on the hunt within its cannon's range (FIRE_R). */
  epic = false;
  private crawled = new Set<number>();
  /** Crawlers crouched to lunge (as of the latest message), and springing at us (as drawn). */
  private crouched = new Set<number>();
  private lunging = new Set<number>();
  /** A harvester charging within RAM_NEAR m of us. */
  private rammed = false;
  /** Enemies alive last frame and this frame (src/ui/kills.ts keys), to catch the moment one dies. */
  private living = new Set<string>();
  private alive = new Set<string>();
  /** One turned on us: a walker started hunting us, a drone's light locked on, a harvester is charging at us. */
  onAggro: (kind: Aggro) => void = () => {};
  /** One we hit lately (src/ui/kills.ts) just died. */
  onKill: (kind: Kill) => void = () => {};
  private bitAt = 0;
  private ear = new THREE.Vector3();
  private net: Net | null = null;
  /** When we last told the server a foot came down on us (ms). */
  private stompedAt = 0;

  /** `scene`: the desert's (its stage's root); `common`: drawn in every level (the wardens keep indoors, in the
   *  datacenter too, and their bolts with them). */
  constructor(scene: THREE.Object3D, common: THREE.Object3D = scene) {
    this.guardians = new Guardians(scene);
    this.drones = new Drones(scene);
    this.bolts = new Bolts(common);
    this.missiles = new Missiles(scene);
    this.jets = new Jets(scene);
    this.harvesters = new Harvesters(scene);
    this.scene = scene;
    this.nest = new Brood(scene, NEST_N * 2);
    this.runners = new Runners(scene, heightAt);
    // A runner's feet: a heavy thud, louder at a gallop, and sand kicked up; its jaws snapping shut on someone (its wreck's too); dying,
    // its vents blow and it slumps down onto the sand.
    this.runners.onFootfall = (x, y, z, speed) => {
      guardianSound.footfall(x, y, z, 0.12 + 0.02 * Math.min(10, speed), this.ear);
      if (speed > 6 && Math.hypot(x - this.ear.x, z - this.ear.z) < 80) tyreDust.emit(x, y + 0.1, z, (Math.random() - 0.5) * 1.5, 0.6, (Math.random() - 0.5) * 1.5, 0.6);
    };
    this.runners.onSnap = (x, y, z) => {
      guardianSound.chitter(x, y, z, true);
      if (Math.hypot(x - this.ear.x, z - this.ear.z) < 12) this.jolt(BITE_SHAKE * 2);
    };
    // Its wreck waking with someone at its head: a groan and a ratchet as its jaws draw back, then the snap above.
    this.runners.onLunge = (x, y, z, s) => guardianSound.wake(x, y, z, s, this.ear);
    this.runners.onDeath = (x, y, z) => {
      zaps.burst(x, y, z, 0, 1, 0, 50, 6);
      for (let i = 0; i < 8; i++) zaps.puff(x + (Math.random() - 0.5) * 4, y + Math.random() * 2, z + (Math.random() - 0.5) * 4, 3 + Math.random() * 3, 3);
      play('weakPoint.break', { x, y, z }, this.ear);
      rifleSound.slam({ x, y, z }, this.ear, false);
      this.thump(x, y - 2, z, 0.8, 10, 3, 1.4);
    };
    this.wardens = new Wardens(common, (x, z) => groundAt(x, z));
    // A warden's feet: a lighter thud than a runner's. Its head blown apart: a small hot blast and the break of a weak
    // point; its stump spitting sparks and smoke; its back's battery going: a dirtier blast and a shower of sparks.
    this.wardens.onFootfall = (x, y, z, speed) => guardianSound.footfall(x, y, z, 0.05 + 0.012 * Math.min(6, speed), this.ear);
    this.wardens.onHeadBlown = (x, y, z) => {
      blasts.explode(x, y, z, 0, 1, 0, 'air', BLASTS.wardenHead);
      play('weakPoint.break', { x, y, z }, this.ear);
    };
    this.wardens.onStumpSpark = (x, y, z) => {
      if (Math.hypot(x - this.ear.x, z - this.ear.z) > 150) return;
      zaps.burst(x, y, z, 0, 1, 0, 4 + Math.floor(Math.random() * 8), 0.5);
      if (Math.random() < 0.35) zaps.puff(x, y + 0.1, z, 0.35, 1.2);
    };
    this.wardens.onBackBlown = (x, y, z, nx, ny, nz) => {
      blasts.explode(x + nx * 0.2, y, z + nz * 0.2, nx, ny, nz, 'air', BLASTS.wardenBack);
      zaps.burst(x, y, z, nx, ny, nz, 40, 1.5);
      play('weakPoint.break', { x, y, z }, this.ear);
    };
    this.wardens.onDeath = (x, y, z) => this.thump(x, y - 1.2, z, 0.4, 4, 2, 0.8);
    // A shot into a core: a heavy clang; one shot out: a burst of fire and sparks out of its maw.
    this.harvesters.onHit = (x, y, z) => guardianSound.footfall(x, y, z, 0.8, this.ear);
    this.harvesters.onCoreOut = (x, y, z, dx, dz) => {
      zaps.burst(x, y, z, dx, 0.5, dz, 40, 4);
      for (let i = 0; i < 6; i++) zaps.puff(x + dx * 2, y, z + dz * 2, 3 + Math.random() * 3, 3);
      guardianSound.boom(x, y, z, this.ear);
      play('harvester.coreOut', { x, y, z }, this.ear);
    };
    // The last core: the engine seizes, a blast through the hull, fire and a column of smoke, a shake felt far off.
    this.harvesters.onDeath = (x, y, z) => {
      blasts.explode(x, y, z, 0, 1, 0, 'air', BLASTS.crash);
      zaps.burst(x, y + 4, z, 0, 1, 0, 120, 14);
      zaps.shatter(x, y + 6, z, 0, 1, 0, 9);
      for (let i = 0; i < 24; i++) zaps.puff(x + (Math.random() - 0.5) * 16, y + Math.random() * 10, z + (Math.random() - 0.5) * 24, 8 + Math.random() * 10, 5 + Math.random() * 4);
      guardianSound.boom(x, y, z, this.ear);
      play('harvester.death', { x, y, z }, this.ear);
      rifleSound.slam({ x, y, z }, this.ear, true);
      this.thump(x, y - 8, z, 3, 60, 14, 8);
    };
    // Shot: a heavier bang than a drone's. Down: it hits the sand like a walker's hull, with the burst of a drone's crash.
    this.jets.onHit = (x, y, z) => guardianSound.footfall(x, y, z, 1, this.ear);
    // A jammed drone just settles.
    this.drones.onLand = (x, y, z) => rifleSound.slam({ x, y, z }, this.ear, false);
    // Nose first into the sand (shot or jammed): a fireball, a spray of sparks and torn panels thrown on the way it
    // was going, a ring of dust and a big shake, a bang and a slam.
    this.jets.onCrash = (x, y, z, dx, dy, dz) => {
      blasts.explodeOnSand(x, y, z, BLASTS.crash);
      zaps.burst(x, y + 1, z, dx * 0.6, 0.8, dz * 0.6, 90, 10);
      zaps.shatter(x, y + 1.5, z, dx * 0.8, 0.6 - dy * 0.3, dz * 0.8, 6);
      for (let i = 0; i < 16; i++) zaps.puff(x + (Math.random() - 0.5) * 12, y + Math.random() * 6, z + (Math.random() - 0.5) * 12, 8 + Math.random() * 8, 5 + Math.random() * 4);
      this.thump(x, y, z, 0, 40, 22, 7);
      guardianSound.boom(x, y, z, this.ear);
      play('jet.crash', { x, y, z }, this.ear);
      rifleSound.slam({ x, y, z }, this.ear, true);
      this.thump(x, y, z, 3, 48, 12, 5);
    };
    // A piece of the broken plane hitting the sand: a thud and sand thrown up, by its size.
    this.jets.onSplash = (x, y, z, size) => {
      this.thump(x, y, z, 0.3 + size * 0.25, 6 + Math.round(size * 5), 3 + size * 1.5, 2 + size);
      rifleSound.slam({ x, y, z }, this.ear, size > 2.5);
    };
    this.guardians.onFootfall = (f) => this.footfall(f);
    // A shot hitting a drone: a lighter bang than its crash (each one counts, so no firework like a weak point's).
    this.drones.onHit = (x, y, z) => guardianSound.footfall(x, y, z, 0.7, this.ear);
    // A shot-down drone hitting the sand: a softer firework than a weak point's, and a clatter.
    this.drones.onCrash = (x, y, z) => {
      play('drone.crash', { x, y, z }, this.ear);
      rifleSound.slam({ x, y, z }, this.ear, false);
      this.thump(x, y, z, 0.6, 0, 0, 0);
    };
    this.guardians.onEvent = (e) => {
      // A weak point shattered (whoever shot it), a dying walker's leg gave out, its hull hit the sand.
      const heavy = e.kind === GUARDIAN;
      if (e.what === 'break') {
        rifleSound.impact('glass', e, this.ear);
        play(heavy ? 'weakPoint.break' : 'crawler.weakPoint.break', e, this.ear);
      }
      else if (e.what === 'fail') rifleSound.fail(e, this.ear, heavy);
      else {
        rifleSound.slam(e, this.ear, heavy);
        if (heavy) this.thump(e.x, e.y, e.z, 2.4, 28, 6, 3.2);
        else this.thump(e.x, e.y, e.z, 0.3, 5, 1, 0.4);
      }
    };
  }

  private footfall(f: Footfall) {
    if (f.kind === CRAWLER) {
      guardianSound.tick(f.x, f.y, f.z, this.ear);
      if (Math.random() < 0.3 && Math.hypot(f.x - this.ear.x, f.z - this.ear.z) < 60) {
        tyreDust.emit(f.x, f.y + 0.05, f.z, (Math.random() - 0.5) * 0.6, 0.2, (Math.random() - 0.5) * 0.6, 0.25);
      }
      return;
    }
    // Came down on us: crushed (the server checks it; the feet are only animated here).
    const me = this.net?.me;
    const r = FOOT_CRUSH_R * KINDS[GUARDIAN].scale;
    if (me && Math.hypot(me.x - f.x, me.z - f.z) < r && Math.abs(me.y - f.y) < r && performance.now() - this.stompedAt > 1000) {
      this.stompedAt = performance.now();
      this.net!.stomped(f.id);
    }
    guardianSound.footfall(f.x, f.y, f.z, f.weight, this.ear);
    this.thump(f.x, f.y, f.z, f.weight, 9, 2.5 * KINDS[GUARDIAN].scale, 1.6 * KINDS[GUARDIAN].scale);
  }

  /** The jets where the sound reaching the ear now left them: the time te with te = now − distance(te) / c, found
   *  by a few fixed-point steps (they fly well under the speed of sound, so it settles fast). */
  private heardJets(net: Net) {
    const now = net.serverTime(), p = this.jetPose, e = this.ear, out = [];
    for (const j of net.jets) {
      let te = now, ok = false;
      for (let i = 0; i < 4; i++) {
        if (!(ok = jetAt(j, te, p))) break;
        te = now - (Math.hypot(p.x - e.x, p.y - e.y, p.z - e.z) / SPEED_OF_SOUND) * 1000;
      }
      if (ok && jetAt(j, te, p) && p.state === 0) out.push({ id: j.id, kind: j.kind, x: p.x, y: p.y, z: p.z, vx: p.vx, vz: p.vz });
    }
    return out;
  }

  /** Enemy `key` seen this frame, dead or alive: tells onKill if it just died and we had a hand in it. */
  private seen(key: string, dead: boolean, kind: Kill) {
    if (!dead) this.alive.add(key);
    else if (this.living.has(key) && claim(key)) this.onKill(kind);
  }

  /** Shake the camera this much (m) at least, from now. */
  jolt(amount: number) {
    this.shake = Math.max(this.shake, amount);
  }

  /** Shake and dust for something heavy at (x, y, z). */
  thump(x: number, y: number, z: number, weight: number, puffs: number, speed: number, size: number) {
    const d = Math.hypot(x - this.ear.x, z - this.ear.z);
    if (d < SHAKE_R) this.shake = Math.max(this.shake, SHAKE * weight * (1 - d / SHAKE_R) ** 2);
    if (d < DUST_R) {
      for (let i = 0; i < puffs; i++) {
        const a = (i / puffs) * Math.PI * 2 + Math.random() * 0.5, v = speed + Math.random() * speed;
        tyreDust.emit(x + Math.cos(a) * 1.2, y + 0.3, z + Math.sin(a) * 1.2, Math.cos(a) * v, 0.6 + Math.random() * speed * 0.5, Math.sin(a) * v, size);
      }
    }
  }

  /** The harvesters: drawn and heard; near one the ground trembles under it, more as it charges. */
  private updateHarvesters(net: Net, dt: number) {
    this.harvesters.update(net.harvesters, net.serverTime(), this.ear, dt);
    let nearest: { id: number; x: number; y: number; z: number; v: number; cores: number } | null = null, best = Infinity;
    const rammed = this.rammed;
    this.charged = this.rammed = false;
    for (const b of this.harvesters.bodies()) {
      const d = Math.hypot(b.x - this.ear.x, b.z - this.ear.z);
      if (b.alive && d < best) (best = d), (nearest = b);
      if (b.alive && b.v > SPEED * 1.5 && d < CHARGE_NEAR) this.charged = true;
      if (b.alive && b.v > SPEED * 1.5 && d < RAM_NEAR) this.rammed = true;
      this.seen(`h${b.id}`, !b.alive, 'harvester');
    }
    if (this.rammed && !rammed) this.onAggro('harvester');
    harvesterSound.update(nearest, this.ear);
    const v = nearest ? nearest.v / SPEED : 1;
    if (best < TREMBLE_R) this.shake = Math.max(this.shake, 0.06 * Math.min(4, v) * (1 - best / TREMBLE_R));
  }

  /** The nests' spiderlings, from the newest 'bots' (they ease towards it themselves): drawn, heard, and a fight once
   *  they're awake round us. */
  private updateNest(net: Net, dt: number, time: number, focus: { x: number; z: number }) {
    const n = net.bots[net.bots.length - 1]?.n ?? [];
    this.nest.update({
      s: n, start: 0, stride: NEST_STRIDE, cap: NEST_N * 2,
      from: (o, out) => {
        const q = perchAt(n, o);
        return q ? out.set(q.x, q.y, q.z) : null;
      },
      perch: (o) => perchAt(n, o),
    }, { scene: this.scene, ear: this.ear, me: null, time, dt, thump: (...a) => this.thump(...a), shake: (a) => this.jolt(a) }, false);
    const was = this.nested;
    this.nested = false;
    for (const l of this.nest.each()) {
      if (l.st !== SP_PERCH && l.st !== SP_DIE && Math.hypot(l.x - focus.x, l.z - focus.z) < NEST_NEAR) this.nested = true;
      this.seen(`n${l.id}`, l.st === SP_DIE, 'crawler');
    }
    if (this.nested && !was) this.onAggro('crawler');
  }

  /** The runners: drawn; the horn-less dread of one starting to hunt us, its gun's whine as it charges (heard as soon as
   *  we hear of it: drawn BOT_DELAY_MS late, it would be half over). */
  private updateRunners(net: Net, dt: number, t: number, focus: { x: number; z: number }) {
    const rs = runnersAt(net.bots, t);
    this.runners.update(rs, dt, performance.now(), focus);
    const was = this.stalked.size > 0;
    this.stalked.clear();
    for (const r of rs) {
      if (!r.dead && r.hunt === 2) this.stalked.add(r.id);
      this.seen(`r${r.id}`, r.dead > 0, 'runner');
    }
    if (this.stalked.size && !was) this.onAggro('runner');
    for (const r of runnersAt(net.bots, net.serverTime())) {
      if (r.gun === 1 && !this.gunCharging.has(r.id) && Math.hypot(r.x - focus.x, r.z - focus.z) < 250) {
        guardianSound.charge(r.x, heightAt(r.x, r.z) + 5, r.z, (RUNNER_CHARGE_MS - BOT_DELAY_MS) / 1000);
      }
      if (r.gun === 1) this.gunCharging.add(r.id);
      else this.gunCharging.delete(r.id);
    }
  }

  /** The wardens: drawn; one starting to hunt us, its cannon's whine as it charges (heard as soon as we hear of it, as
   *  the runners'). */
  private updateWardens(net: Net, dt: number, t: number, focus: { x: number; z: number }) {
    // Only those of the level we're in (the last we heard of were somewhere else: none here).
    const here = (net.bots.at(-1)?.lv ?? 0) === net.me.level;
    const ws = here ? wardensAt(net.bots, t) : [];
    this.wardens.update(ws, dt, performance.now(), focus);
    const was = this.wardenHunting.size > 0;
    this.wardenHunting.clear();
    for (const w of ws) {
      if (!w.dead && w.hunt === 2) this.wardenHunting.add(w.id);
      this.seen(`w${w.id}`, w.dead > 0, 'warden');
    }
    if (this.wardenHunting.size && !was) this.onAggro('warden');
    for (const w of here ? wardensAt(net.bots, net.serverTime()) : []) {
      if (w.gun === 1 && !this.wardenCharging.has(w.id) && Math.hypot(w.x - focus.x, w.z - focus.z) < 200) {
        guardianSound.charge(w.x, groundAt(w.x, w.z) + 2, w.z, (WARDEN_CHARGE_MS - BOT_DELAY_MS) / 1000);
      }
      if (w.gun === 1) this.wardenCharging.add(w.id);
      else this.wardenCharging.delete(w.id);
    }
  }

  /** A warden is after us: the fight in a level of its own, where nothing else hunts (src/main.ts music). */
  get wardenCombat(): boolean {
    return this.wardenHunting.size > 0;
  }

  /** Every frame, after the camera has been placed: draws them and shakes the camera. */
  update(net: Net, dt: number, camera: THREE.Camera, focus: { x: number; y: number; z: number }) {
    this.net = net;
    this.ear.copy(camera.position);
    if (!this.bound) {
      this.bound = true;
      // A bolt that killed us comes late after a stall: we fall when it gets here on screen (src/net/net.ts).
      net.holdDeath = (id) => this.bolts.flying(id);
      this.bolts.onBurst = (id, x, y, z, ground) => {
        guardianSound.boom(x, y, z, this.ear);
        if (ground) this.thump(x, y, z, 2.6, 0, 7, 3.4); // the shake (the explosion throws the sand)
        net.boltArrived(id);
      };
      net.onBolt = (m) => {
        if (m.t === 'shot') {
          const muzzle = m.w !== undefined ? this.wardens.fire(m.w, performance.now(), this.muzzle) : m.r !== undefined ? this.runners.fire(m.r, performance.now(), this.muzzle) : this.guardians.fire(m.g, this.muzzle);
          this.bolts.fire(m, muzzle);
          const at = muzzle ?? this.muzzle.set(m.x, m.y, m.z);
          rifleSound.cannon(at, this.ear);
        } else if (m.t === 'boom') {
          this.bolts.boom(m.id, m.x, m.y, m.z, m.ground);
        } else if (m.t === 'missile') {
          this.missiles.launch(m);
        } else {
          this.missiles.land(m.id);
          blasts.explodeOnSand(m.x, m.y, m.z, BLASTS.missile);
          gunSound.explosion(m, this.ear);
          this.thump(m.x, m.y, m.z, 2.6, 0, 7, 3.4); // the shake (the explosion throws the sand)
        }
      };
    }
    this.bolts.update(dt, net.serverTime());
    this.missiles.update(dt, net.serverTime());
    guardianSound.missiles(this.missiles.heads(net.serverTime()), this.ear);
    this.jets.update(net.jets, net.serverTime(), this.ear, dt);
    for (const j of net.jets) this.seen(`j${j.id}`, !!j.down && net.serverTime() >= j.down.at, 'jet');
    guardianSound.jets(this.heardJets(net), this.ear);
    this.updateHarvesters(net, dt);
    const t = net.serverTime() - BOT_DELAY_MS;
    const gs = guardiansAt(net.bots, t);
    const ds = dronesAt(net.bots, t);
    this.epic = gs.some((g) => g.kind === GUARDIAN && !g.dead && g.hunt > 0 && Math.hypot(g.x - focus.x, g.z - focus.z) < FIRE_R);
    this.guardians.update(gs, dt, focus);
    this.drones.update(ds, dt, focus, net.storms, t);
    guardianSound.drones(ds.filter((d) => !d.down), this.ear); // shot-down ones are quiet
    // A crawler crouching to lunge rattles as soon as we hear of it: drawn BOT_DELAY_MS late, it would be half over.
    const latest = guardiansAt(net.bots, net.serverTime());
    for (const id of this.crouched) if (!latest.some((g) => g.id === id)) this.crouched.delete(id);
    for (const g of latest) {
      if (g.kind !== CRAWLER || g.dead) continue;
      if (g.gun === LUNGE_WIND && !this.crouched.has(g.id) && Math.hypot(g.x - focus.x, g.z - focus.z) < 40) {
        guardianSound.rattle(g.x, camera.position.y - 1, g.z, LUNGE_WIND_MS / 1000, this.ear);
      }
      if (g.gun === LUNGE_WIND) this.crouched.add(g.id);
      else this.crouched.delete(g.id);
    }
    // The horn, once, when one starts hunting you; the cannon's whine as it charges.
    for (const g of gs) {
      if (g.kind === GUARDIAN && g.gun === 1 && !this.charging.has(g.id) && Math.hypot(g.x - focus.x, g.z - focus.z) < 250) {
        guardianSound.charge(g.x, camera.position.y + 10, g.z, (CHARGE_MS - BOT_DELAY_MS) / 1000);
      }
      if (g.kind === GUARDIAN && g.gun === 1) this.charging.add(g.id);
      else this.charging.delete(g.id);
      if (g.kind === CRAWLER) {
        // Crawlers chitter when they come for you, and snap when a lunge at you gets you (it backs off as it bites, so
        // the frame it lands in has it no longer lunging).
        const d = Math.hypot(g.x - focus.x, g.z - focus.z);
        if (g.hunt === 2 && !this.crawled.has(g.id)) {
          guardianSound.chitter(g.x, camera.position.y - 1, g.z, false);
          if (!this.crawled.size) this.onAggro('crawler');
        }
        if (g.gun === LUNGE_DASH && g.hunt === 2) this.lunging.add(g.id);
        else if (g.gun !== LUNGE_DASH) {
          if (this.lunging.has(g.id) && d < LUNGE_HIT_R + 1.5 && performance.now() - this.bitAt > 1000) {
            this.bitAt = performance.now();
            guardianSound.chitter(g.x, camera.position.y - 1, g.z, true);
            this.shake = Math.max(this.shake, BITE_SHAKE);
          }
          this.lunging.delete(g.id);
        }
        if (g.hunt === 2) this.crawled.add(g.id);
        else this.crawled.delete(g.id);
        continue;
      }
      if (g.hunt === 2 && !this.hunted.has(g.id)) {
        guardianSound.horn(g.x, camera.position.y + 12, g.z);
        this.onAggro('guardian');
      }
      if (g.hunt === 2) this.hunted.add(g.id);
      else this.hunted.delete(g.id);
    }
    for (const id of this.crawled) if (!gs.some((g) => g.id === id)) this.crawled.delete(id);
    for (const id of this.lunging) if (!gs.some((g) => g.id === id)) this.lunging.delete(id);
    for (const id of this.hunted) if (!gs.some((g) => g.id === id)) this.hunted.delete(id);
    this.updateNest(net, dt, t, focus);
    this.updateRunners(net, dt, t, focus);
    this.updateWardens(net, dt, t, focus);
    const spotted = ds.some((d) => d.lock === 2);
    if (spotted && !this.locked) {
      guardianSound.chirp();
      this.onAggro('drone');
    }
    for (const g of gs) this.seen(`g${g.id}`, g.dead > 0, g.kind === CRAWLER ? 'crawler' : 'guardian');
    for (const d of ds) this.seen(`d${d.id}`, d.down > 0, 'drone');
    [this.living, this.alive] = [this.alive, this.living];
    this.alive.clear();
    this.locked = spotted;
    const incoming = this.missiles.incoming(focus.x, focus.z, 30, net.serverTime()).length > 0;
    this.combat = incoming || spotted || this.hunted.size > 0 || this.crawled.size > 0 || this.charged || this.nested || this.stalked.size > 0 || this.wardenHunting.size > 0;
    if (this.shake > 0.001) {
      const s = this.shake;
      camera.position.x += (Math.random() - 0.5) * s;
      camera.position.y += (Math.random() - 0.5) * s;
      camera.position.z += (Math.random() - 0.5) * s;
      this.shake *= Math.exp(-dt * 7);
    }
  }
}
