// Vehicles standing in the world (shared/vehicles.ts, from the server via src/net/world.ts): the sand bike's model
// (src/vehicles/bike.ts) or the quad's (src/vehicles/quad.ts) where each one is, nobody riding it. A broken bike lies on its side, half
// sunk in the sand (a broken quad stands nose down in it, tipped over onto one front wheel), glowing
// along its edges in the colour of its parts' tier like broken gear on the sand (src/world/loot.ts); a working one
// stands on its wheels, pitched along the slope and leaning a little on its stand. While someone rides it, it isn't
// drawn here: src/main.ts draws it under its rider (src/vehicles/bike.ts Bike). Your own ones are on the locator bar
// (src/ui/locator.ts), however far, as a little bike in your colour; and each one standing within sight has a small green
// standby lamp on its dash, breathing slowly like a parked thing left armed, to tell it from everyone else's on the
// sand, by day or night. Others' bikes never show it.
import * as THREE from 'three/webgpu';
import { float, length, mix, sin, smoothstep, uv, vec3 } from 'three/tsl';
import { parsePart } from '../../shared/items.ts';
import { slopeAt } from '../../shared/sim.ts';
import { parked, vehicles, type Vehicle } from '../../shared/vehicles.ts';
import { HITCH, loadBikeModel, towBar } from '../vehicles/bike';
import { loadQuadModel } from '../vehicles/quad';
import type { LocatorTarget } from '../ui/locator';
import { applyTier } from '../held/tierLook';
import { nightLevel, time } from './env';
import { addRims, glowColor, RIM_VIEW } from './loot';

/** Drawn within this distance (m). */
const VIEW = 350;
/** A broken one lies over on its side by this much (rad), its low side this far (m) above the sand origin. */
const ROLL = 1.3;
const LIFT = 0.12;
/** A working one leans on its stand (rad, to the left). */
const STAND_LEAN = 0.12;

/** The standby lamp on your own: on the dash gauge (bike frame, tools/blender/sandbike.py), its colour, brightness (HDR,
 *  before bloom) by day and night, and its glow's size (m): never smaller than this, and from afar this much per metre
 *  of distance (a few pixels: a point of light, not a marker). One breath every BREATH s. */
const LED = new THREE.Vector3(0.08, 1.2, -0.33);
/** The quad's: on its gauge (tools/blender/quadbike.py). */
const QUAD_LED = new THREE.Vector3(0.07, 1.06, -0.34);
/** A broken quad: sunk this far (m), nose down and tipped onto its left front wheel (rad). */
const QUAD_SINK = 0.1;
const QUAD_NOSE = -0.1;
const QUAD_TIP = 0.14;
const LED_COLOR = vec3(0.35, 1, 0.45);
const LED_DAY = 3.2;
const LED_NIGHT = 1.4;
const LED_SIZE = 0.09;
const LED_PER_M = 0.0055;
const BREATH = 2.8;

/** One material for every standby lamp: a soft additive dot breathing between dim and full. */
let ledMat: THREE.SpriteNodeMaterial | null = null;
function ledMaterial() {
  if (ledMat) return ledMat;
  ledMat = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const g = float(1).sub(smoothstep(0, 1, length(uv().sub(0.5)).mul(2)));
  const breath = sin(time.mul((2 * Math.PI) / BREATH)).mul(0.35).add(0.65);
  ledMat.colorNode = LED_COLOR.mul(mix(float(LED_DAY), float(LED_NIGHT), nightLevel)).mul(breath);
  ledMat.opacityNode = g.mul(g).mul(g);
  return ledMat;
}

type Shown = { obj: THREE.Group; key: string; rims: THREE.Mesh[] | null; tilt: THREE.Group; led: THREE.Sprite | null; bar: THREE.Group | null;
  /** A cart is linked to it (hung from its tow ball: the bike's on a tow bar, the quad's own). */
  linked: boolean; quad: boolean };

/** The tier its parts look (0 Scrap .. 3 Space-grade): the mean of the fitted parts', rounded down, as gear's. */
function tierOf(v: Vehicle): number {
  const tiers = v.parts.flatMap((p) => (p ? [parsePart(p)?.tier ?? 0] : []));
  return tiers.length ? Math.floor(tiers.reduce((a, b) => a + b, 0) / tiers.length + 1e-6) : 0;
}

const tmpSlope = { gx: 0, gz: 0 };

/** Locator ids for vehicles: players are positive, home -1, wrecks count down from -100, packs from -1e9. */
const LOCATE_ID = -500_000_000;

/** Your own bikes (`mine`: their ids) standing in the world, for the locator bar, in your `color`. Not one being
 *  ridden: where it stood is no use then. */
export function ownVehicleTargets(mine: ReadonlySet<number>, color: number): LocatorTarget[] {
  if (!mine.size) return [];
  return vehicles.flatMap((v) => (!mine.has(v.id) || !parked(v) || v.kind === 'cart' ? []
    : [{ id: LOCATE_ID - v.id, color, x: v.x, y: v.y + 1, z: v.z, shape: 'bike' as const }]));
}

/** The world's cart is on everyone's locator bar (shared/cart.ts: it's everyone's), in a neutral colour. Not while it's
 *  towed (nor parked linked to a bike of yours, `mine`: the bike marks them both). */
const CART_MARK = 0xd8cdb4;
export function cartTargets(mine: ReadonlySet<number>): LocatorTarget[] {
  return vehicles.flatMap((v) => (v.kind !== 'cart' || !parked(v) || (v.hitched !== undefined && mine.has(v.hitched)) ? []
    : [{ id: LOCATE_ID - v.id, color: CART_MARK, x: v.x, y: v.y + 1, z: v.z, shape: 'cart' as const }]));
}

export class VehicleView {
  private group = new THREE.Group();
  private shown = new Map<number, Shown>();

  constructor(scene: THREE.Object3D) {
    scene.add(this.group);
  }

  /** Every frame: the vehicles near `me` that nobody is riding (`riding`: is player `id` on their bike now); `mine`
   *  the ids of yours. */
  update(list: Vehicle[], mine: ReadonlySet<number>, me: { x: number; y: number; z: number }, riding: (id: number) => boolean) {
    const want = new Map<number, Vehicle>();
    for (const v of list) {
      if (v.kind === 'cart') continue; // (src/world/carts.ts)
      if (v.rider !== undefined && riding(v.rider)) continue;
      if (Math.hypot(v.x - me.x, v.z - me.z) > VIEW) continue;
      want.set(v.id, v);
    }
    for (const [id, s] of this.shown) {
      const v = want.get(id);
      if (v && s.key === keyOf(v)) continue;
      this.group.remove(s.obj);
      this.shown.delete(id);
    }
    for (const v of want.values()) {
      let s = this.shown.get(v.id);
      if (!s) this.shown.set(v.id, (s = this.build(v)));
      const d = Math.hypot(v.x - me.x, v.z - me.z);
      if (s.rims) {
        const on = d < RIM_VIEW;
        for (const r of s.rims) r.visible = on;
      }
      const lit = v.up && mine.has(v.id);
      if (lit && !s.led) {
        s.led = new THREE.Sprite(ledMaterial());
        s.led.position.copy(s.quad ? QUAD_LED : LED);
        s.led.castShadow = s.led.receiveShadow = false;
        s.tilt.add(s.led);
      } else if (!lit && s.led) {
        s.tilt.remove(s.led);
        s.led = null;
      }
      s.led?.scale.setScalar(Math.max(LED_SIZE, Math.hypot(d, v.y - me.y) * LED_PER_M));
      // Its tow bar while a cart is linked to it (shared/cart.ts): the cart hangs from its ball (src/world/carts.ts).
      s.linked = v.up && list.some((c) => c.kind === 'cart' && c.hitched === v.id);
      if (s.linked && !s.bar && !s.quad) s.tilt.add((s.bar = towBar()));
      if (s.bar) s.bar.visible = s.linked;
    }
  }

  /** Parked bike `id`'s tow ball where it's drawn (world), its pitch and heading, or null if it isn't drawn standing. */
  ball(id: number): { at: THREE.Vector3; pitch: number; heading: number } | null {
    const s = this.shown.get(id);
    if (!s?.linked) return null;
    s.obj.updateMatrixWorld(true);
    return { at: s.tilt.localToWorld(new THREE.Vector3().copy(HITCH)), pitch: s.tilt.rotation.x, heading: s.obj.rotation.y };
  }

  private build(v: Vehicle): Shown {
    const obj = new THREE.Group();
    obj.position.set(v.x, v.y, v.z);
    obj.rotation.y = v.heading;
    const tier = tierOf(v);
    const rims = v.up ? null : ([] as THREE.Mesh[]);
    const tilt = new THREE.Group();
    tilt.rotation.order = 'YXZ';
    const quad = v.kind === 'quad';
    if (v.up) {
      // Along the slope (the sim's nose: shared/sim.ts stepBike), on its stand (a quad on its four wheels).
      const g = slopeAt(v.x, v.z, tmpSlope);
      tilt.rotation.x = Math.atan(-g.gx * Math.sin(v.heading) - g.gz * Math.cos(v.heading));
      tilt.rotation.z = quad ? 0 : STAND_LEAN;
    } else if (quad) {
      tilt.rotation.set(QUAD_NOSE, 0, QUAD_TIP);
      tilt.position.y = -QUAD_SINK;
    } else {
      tilt.rotation.z = ROLL;
      tilt.position.y = LIFT;
    }
    obj.add(tilt);
    (quad ? loadQuadModel() : loadBikeModel()).then((gltf) => {
      const m = gltf.scene.clone(true);
      m.traverse((o) => {
        o.castShadow = o.receiveShadow = true;
        o.userData.shared = true; // its geometry is the ridden bikes' too: never disposed
      });
      if (!v.up && quad) for (const n of ['Handlebar', 'SteerFL', 'SteerFR']) m.getObjectByName(n)?.rotation.set(0, 0.4, 0);
      else if (!v.up) m.getObjectByName('Handlebar')?.rotation.set(0, 0.45, 0);
      applyTier(m, tier);
      tilt.add(m);
      if (rims) addRims(m, rims, glowColor(tier));
    }, () => {});
    this.group.add(obj);
    return { obj, key: keyOf(v), rims, tilt, led: null, bar: null, linked: false, quad };
  }
}

/** What it's drawn from: a change rebuilds it. */
const keyOf = (v: Vehicle) => `${v.up ? 1 : 0}|${tierOf(v)}|${v.x}|${v.y}|${v.z}|${v.heading}`;
