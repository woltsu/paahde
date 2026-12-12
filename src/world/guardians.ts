// The walkers (shared/guardians.ts): giant three- and four-legged guardians and the player-sized crawlers, one
// rig at different scales (KINDS). The server says where each body is and which way it faces; each walker drawn
// (model, procedural legs, cannon, weak points, death) is a Walker in src/world/guardianWalker.ts, whose header has
// how they move. This keeps the drawn ones in step with the server's frames and answers shots, blows and knocks.
import { knockSpeed, type Pusher } from '../../shared/knockback.ts';
import { Shoves } from './shoves';
import * as THREE from 'three/webgpu';
import { CRAWLER, FEMUR, REST_R } from '../../shared/guardians.ts';
import type { Gun } from '../../shared/rifle.ts';
import type { GuardianFrame } from '../bots/frames.ts';
import { breatheLenses, loadWalkerModel, modelLoaded, partsFor, placeholders, SHOW_R, Walker, type Footfall, type Part, type ShotHit, type WalkerEvent } from './guardianWalker.ts';

export type { Footfall, ShotHit, WalkerEvent };

const _v = new THREE.Vector3();

export class Guardians {
  private walkers = new Map<number, Walker>();
  /** Our own hits' knockback, shown before the server's frames do (src/world/shoves.ts). */
  private shoves = new Shoves();
  /** Every foot that lands (src/audio/guardianSound.ts, dust, shake). */
  onFootfall: (f: Footfall) => void = () => {};
  /** Weak points shattering, legs giving out, wrecks hitting the sand (src/bots/guardians.ts: sound, dust). */
  onEvent: (e: WalkerEvent) => void = () => {};

  private scene: THREE.Object3D;

  constructor(scene: THREE.Object3D) {
    this.scene = scene;
    loadWalkerModel();
  }

  update(frames: GuardianFrame[], dt: number, focus: { x: number; z: number }) {
    const seen = new Set<number>();
    for (const f of frames) {
      if (Math.hypot(f.x - focus.x, f.z - focus.z) > SHOW_R[f.kind]) continue;
      seen.add(f.id);
      this.shoves.apply(f);
      let w = this.walkers.get(f.id);
      if (!w) {
        // Crawlers get the merged parts (cheap), without shadows.
        const p = partsFor(f.kind) ?? (this.fallback ??= placeholders());
        this.walkers.set(f.id, (w = new Walker(f, this.scene, p, (e) => this.onFootfall(e))));
        w.onEvent = (e) => this.onEvent(e);
        w.usesModel = modelLoaded();
      } else if (!w.usesModel && modelLoaded()) {
        // The model arrived: swap the boxes out.
        w.dispose();
        this.walkers.delete(f.id);
        seen.delete(f.id);
        continue; // made from the model next frame
      }
      w.update(f, dt);
    }
    breatheLenses(performance.now());
    for (const [id, w] of this.walkers) {
      if (seen.has(id)) continue;
      w.dispose();
      this.walkers.delete(id);
    }
  }

  /** The first thing on any drawn walker the shot from `o` along unit `d` strikes within `max` m. */
  raycast(o: THREE.Vector3, d: THREE.Vector3, max: number): ShotHit | null {
    let best: ShotHit | null = null;
    for (const w of this.walkers.values()) {
      // Cheap reject: the ray passes nowhere near it.
      _v.set(w.x, w.y, w.z).sub(o);
      const along = _v.dot(d);
      if (along < -20 * w.s || along > max + 30 * w.s || _v.addScaledVector(d, -along).length() > (REST_R + FEMUR) * w.s * 1.3) continue;
      const hit = w.raycast(o, d, best?.dist ?? max);
      if (hit && (!best || hit.dist < best.dist)) best = hit;
    }
    return best;
  }

  /** A mace's blow on walker `id` at `at`: the crawler's whole weak point nearest it, -1 for none (a guardian's are out
   *  of reach: its body). */
  smashPoint(id: number, at: THREE.Vector3): number {
    const w = this.walkers.get(id);
    return !w || w.kind !== CRAWLER ? -1 : w.nearestWhole(at);
  }

  /** Walker `id` hit by us with `push` along (dx, dz): knocked at once by its weight (the server's knock follows). */
  knock(id: number, push: Pusher, dx: number, dz: number) {
    const w = this.walkers.get(id), d = Math.hypot(dx, dz);
    if (w && d > 1e-6) this.shoves.add(id, knockSpeed(push, w.kind === CRAWLER ? 'crawler' : 'guardian'), dx / d, 0, dz / d);
  }

  /** Weak point `i` of walker `id` shot by us: shatter it now. */
  breakLocal(id: number, i: number) {
    this.walkers.get(id)?.breakLocal(i);
  }

  /** Walker `id` struck by our shot of `gun` on weak point `i` (-1: its body): crack or shatter it now, as the server
   *  will (Walker.hitLocal). */
  hitLocal(id: number, i: number, gun: Gun) {
    this.walkers.get(id)?.hitLocal(i, gun);
  }

  /** Guardian `id` fired: its gun recoils; its muzzle (world) into `out`, or null if it isn't drawn. */
  fire(id: number, out: THREE.Vector3): THREE.Vector3 | null {
    return this.walkers.get(id)?.fire(out) ?? null;
  }

  /** Bodies, for sound and the locator: position, height, whether it hunts you. */
  *bodies(): Generator<{ x: number; y: number; z: number; hunt: number; speed: number; kind: number }> {
    for (const w of this.walkers.values()) yield { x: w.x, y: w.y, z: w.z, hunt: w.dead >= 0 ? 0 : w.hunt, speed: w.dead >= 0 ? 0 : Math.hypot(w.vx, w.vz), kind: w.kind };
  }

  private fallback?: Record<Part, THREE.Object3D>;
}
