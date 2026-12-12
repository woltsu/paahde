import * as THREE from 'three/webgpu';
import { EYE_HEIGHT } from '../../shared/dig.ts';
import { climbingOn } from '../../shared/towers.ts';
import { carriedGear, gearTiers, wornGear } from '../../shared/gearBits.ts';
import type { Item } from '../../shared/items.ts';
import { Avatar } from '../players';
import { Bike } from '../vehicles/bike';
import { Quad } from '../vehicles/quad';
import { Tug } from '../vehicles/tug';
import { ScavengerModel } from '../models/scavenger';
import { tools } from '../input/input';
import { playerHands } from '../held/hands.ts';
import type { FirstPersonCamera } from '../camera';
import type { FlyCam } from '../flyCam';
import type { Net, RemotePlayer } from '../net/net';
import type { Tower } from '../world/carts';

const RIDE_EYE_AHEAD = 0.15;
// On a ladder the same, less: the rungs are close (shared/towers.ts CLIMB_D).
const LADDER_EYE_AHEAD = 0.1;

/** Which kind draws what a rider rides. */
const rideKind = (p: { quad?: boolean; tug?: boolean }) => (p.tug ? Tug : p.quad ? Quad : Bike);

/** What drawing our own body this frame found out, for the camera, the tools and the interactions after it. */
export type MyPose = {
  /** Drawn between the last two ticks (net.view). */
  v: ReturnType<Net['view']>;
  /** On the back of a quad: whoever rides it, as we see them. */
  driver: RemotePlayer | undefined;
  /** The heading the camera turns with (the bike's, or the driver's on its back); NaN on foot. */
  rideHeading: number;
  /** What's in hand (the selected hotbar slot). */
  inHand: Item | null | undefined;
  /** On our own bike (drawn). */
  riding: boolean;
  /** On the back of a quad, seated on it (drawn). */
  backSeat: boolean;
};

/** Every player's body drawn each frame: ours (`me`, first person: a shadow unless shown) and the others' (`remotes`,
 *  by id), with the bikes, quads and tugs they ride (`bikes`) and who sits on the back of whose quad. */
export class Avatars {
  readonly me = new Avatar(0xffffff);
  readonly remotes = new Map<number, Avatar>();
  // Sand bikes and quads (and the beginning's tug), one per riding player (keyed by their id, 0 for us): drawn here,
  // simulated in shared/sim.ts.
  readonly bikes = new Map<number, Bike | Quad | Tug>();
  private readonly scene: THREE.Scene;
  private readonly net: Net;
  private bodyHidden = true;
  private lastHeading = NaN;
  private readonly eye = new THREE.Vector3();

  constructor(scene: THREE.Scene, net: Net) {
    this.scene = scene;
    this.net = net;
    this.me.setShadowOnly(true); // first person: your body casts a shadow but is not drawn
    const myModel = new ScavengerModel();
    myModel.ready.then(() => this.me.setModel(myModel, net.color), () => myModel.dispose());
    scene.add(this.me.root);
  }

  /** Draw player `id`'s bike (or quad) while they ride, with `avatar` seated on it, and drop it when they get off.
   *  False when not riding: then the caller updates the avatar on foot. */
  ride(id: number, avatar: Avatar, p: { riding: boolean; pitch?: number; bike: number; quad?: boolean; tug?: boolean } & Parameters<Bike['update']>[0], dt: number): boolean {
    let bike = this.bikes.get(id);
    if (bike && (!p.riding || !(bike instanceof rideKind(p)))) {
      bike.dispose();
      this.bikes.delete(id);
      avatar.root.rotation.set(0, avatar.root.rotation.y, 0);
      bike = undefined;
    }
    if (!p.riding) return false;
    if (!bike) this.bikes.set(id, (bike = new (rideKind(p))(this.scene)));
    bike.setTier(Math.max(0, Math.min(3, Math.floor(p.bike - 1 + 1e-6)))); // PlayerState.bike: 1 + its quality
    bike.update(p, dt);
    bike.seat(avatar.root);
    avatar.update({ x: p.x, y: p.y, z: p.z, facing: p.heading, speed: 0, grounded: true, pitch: p.pitch, ride: bike.rider() }, dt);
    return true;
  }

  /** Seat `avatar` on the back of the quad drawn under rider `driver` (its key in `bikes`: 0 for us), as its passenger.
   *  False if that quad isn't drawn: then the caller updates the avatar where its pose says. */
  pillion(driver: number, avatar: Avatar, pitch: number, dt: number): boolean {
    const quad = this.bikes.get(driver);
    if (!(quad instanceof Quad)) return false;
    quad.seat(avatar.root);
    avatar.update({ x: quad.root.position.x, y: quad.root.position.y, z: quad.root.position.z, facing: quad.root.rotation.y, speed: 0, grounded: true, pitch, ride: quad.passenger() }, dt);
    return true;
  }

  /** Player `id` towing cart `tow` (src/world/carts.ts), their bike drawn as bikes.get(`bike`). */
  tower(id: number, bike: number, tow: number, x: number, y: number, z: number, heading: number, hitch: number): Tower {
    const b = this.bikes.get(bike);
    const t: Tower = { id, tow, x, y, z, heading, hitch };
    if (b) {
      const at = b.hitchAt(new THREE.Vector3());
      t.at = { x: at.x, y: at.y, z: at.z };
      t.pitch = b.drawnPitch;
    }
    return t;
  }

  /** Our own body this frame: on the bike, on foot, or (seated after the others' quads are drawn, in `others`) on the
   *  back of someone's quad. Turns the camera with what we ride. */
  mine(orbit: FirstPersonCamera, look: number, others: RemotePlayer[], aiming: boolean, accumulatorAlpha: number, dt: number): Omit<MyPose, 'backSeat'> {
    const { me, net } = this;
    me.setColor(net.color);
    me.setLook(look);
    const s = net.me;
    // Drawn between the last two ticks (the leftover accumulator), so motion is even at any frame rate.
    const v = net.view(accumulatorAlpha);
    // On the back of a quad: whoever rides it, as we see them (their quad is drawn from their pose).
    const driver = s.pillion ? others.find((o) => o.id === s.pillion && o.riding) : undefined;
    // On the bike (or the back of the quad) the camera turns with it; the mouse still looks around on top.
    const rideHeading = s.riding ? v.heading : driver ? driver.facing : NaN;
    if (Number.isFinite(rideHeading) && Number.isFinite(this.lastHeading)) orbit.yaw += Math.atan2(Math.sin(rideHeading - this.lastHeading), Math.cos(rideHeading - this.lastHeading));
    this.lastHeading = rideHeading;
    // What's in hand (the selected hotbar slot) and worn (shared/gear.ts): drawn on the body, and sets what the tools can do.
    const inHand = tools.slot >= 0 ? net.boxes.bag?.[tools.slot] : null;
    me.setOutfit(inHand?.kind ?? null, wornGear(net.boxes.equip) | carriedGear(net.boxes.bag, tools.slot), gearTiers(net.boxes.equip, net.boxes.bag, tools.slot));
    const riding = this.ride(0, me, { ...s, x: v.x, y: v.y, z: v.z, heading: v.heading, nose: v.nose, pitch: orbit.pitch }, dt);
    if (!riding && !driver) {
      me.update(
        { x: v.x, y: v.y, z: v.z, facing: v.facing, speed: Math.hypot(s.vx, s.vz), vx: s.vx, vz: s.vz, grounded: s.grounded, powerSlide: s.sliding, crouching: s.crouching,
        pitch: orbit.pitch, drinking: playerHands.drinking, aiming: aiming || net.justFired(net.id), down: net.down,
        look: orbit.freeYaw, climb: s.climb },
        dt,
      );
    }
    return { v, driver, rideHeading, inHand, riding };
  }

  /** The others' bodies (made as they appear, dropped as they go), then passengers on the quads just drawn: theirs,
   *  and ours on `driver`'s. True when we sit on its back. */
  theirs(others: RemotePlayer[], mine: Omit<MyPose, 'backSeat'>, pitch: number, fly: FlyCam, dt: number): boolean {
    const { me, net, remotes, bikes } = this;
    const seen = new Set<number>();
    for (const r of others) {
      seen.add(r.id);
      let avatar = remotes.get(r.id);
      if (!avatar) {
        const a = (avatar = new Avatar(r.color));
        a.remote = true;
        remotes.set(r.id, a);
        this.scene.add(a.root);
        // Placeholder until the rigged scavenger has loaded, then swap it in.
        const model = new ScavengerModel(r.color);
        model.ready.then(
          () => (remotes.get(r.id) === a ? a.setModel(model, r.color) : model.dispose()),
          () => model.dispose(),
        );
      }
      avatar.setLabel(net.names.get(r.id) || `#${r.id}`, r.color);
      avatar.showLabel(!(fly.active && fly.clean));
      avatar.setLook(r.look);
      avatar.setOutfit(r.item, r.gear, r.tiers);
      if (!this.ride(r.id, avatar, { ...r, heading: r.facing }, dt) && !r.pillion) {
        avatar.update({ ...r, sliding: undefined, powerSlide: r.sliding, crouching: r.crouching }, dt);
      }
    }
    // Passengers last, on the back of the quads just drawn under their riders.
    for (const r of others) {
      const avatar = r.pillion ? remotes.get(r.id) : undefined;
      if (avatar && !this.pillion(r.pillion === net.id ? 0 : r.pillion, avatar, r.pitch, dt)) {
        avatar.update({ ...r, sliding: undefined, powerSlide: r.sliding, crouching: r.crouching }, dt);
      }
    }
    const { driver, v } = mine;
    const backSeat = !!driver && this.pillion(driver.id, me, pitch, dt);
    if (driver && !backSeat) me.update({ x: v.x, y: v.y, z: v.z, facing: v.facing, speed: 0, grounded: true, pitch }, dt);
    for (const [id, avatar] of remotes) {
      if (!seen.has(id)) {
        avatar.dispose();
        remotes.delete(id);
        bikes.get(id)?.dispose();
        bikes.delete(id);
      }
    }
    return backSeat;
  }

  /** Where the camera's pivot goes (`focus`; the camera adds EYE_HEIGHT). */
  focus(pose: MyPose, focus: THREE.Vector3) {
    const { me, eye } = this;
    const { riding, backSeat, rideHeading, v } = pose;
    // Riding, the eye is the rider's (it leans and tucks with them), moved forward over the bars so the
    // shoulders and hood are behind it in first person: you see your hands on the grips. The camera adds EYE_HEIGHT.
    // On the back of a quad the same, looking past the rider's shoulder.
    if ((riding || backSeat) && me.eye(eye)) focus.set(eye.x - Math.sin(rideHeading) * RIDE_EYE_AHEAD, eye.y - EYE_HEIGHT, eye.z - Math.cos(rideHeading) * RIDE_EYE_AHEAD);
    else if (riding) focus.set(v.x, v.y, v.z);
    // On a ladder, the eye is the climber's too (leaning in to the rungs): your hands on them in front of you.
    // (Moved forward of the head, towards the rungs, so the shoulders and hood are behind it.)
    else if (this.net.me.climb && me.eye(eye)) {
      const f = climbingOn(v.x, v.y, v.z)?.facing ?? v.facing;
      focus.set(eye.x - Math.sin(f) * LADDER_EYE_AHEAD, eye.y - EYE_HEIGHT, eye.z - Math.cos(f) * LADDER_EYE_AHEAD);
    }
    // Dead: the camera backs off to third person and follows the body as it falls (the pivot a little above it).
    else if (me.downAt(focus)) focus.y += 0.5 - EYE_HEIGHT;
    else focus.copy(me.root.position);
  }

  /** Our body drawn in full (`shown`), headless (`headless`: holding on in first person), or as a shadow only.
   *  True while it is hidden (then the first-person hands are drawn instead). */
  show(shown: boolean, headless: boolean): boolean {
    if (shown === this.bodyHidden) this.me.setShadowOnly((this.bodyHidden = !shown));
    this.me.setHeadless(headless);
    return this.bodyHidden;
  }
}
