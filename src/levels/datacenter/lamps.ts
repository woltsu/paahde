// The datacenter's failing lights (docs/levels/datacenter.md "Broken lights"): each fixture is steady, dead or flickering
// (shared/levels/datacenter.ts Fixture.state). A dead one never gets a pool light and its box stays dark; a flickering
// one's pool light and its box (strip, disc, lamp) follow one brightness, set here each frame: the boxes read it through
// their `lamp` attribute, a slot of the uniform array dcLook.lamps (materials.ts), the pool through its weights.
import type { Fixture } from '../../../shared/levels/datacenter.ts';
import type { LightPool } from '../lightPool.ts';
import { dcLook, LAMP_DEAD, LAMP_SLOTS, LAMP_STEADY } from './materials.ts';

/** The ambient fill with no light near (just enough to make out shapes), and the light (intensity × falloff²) that gives
 *  it in full: a work light ~3 m off. */
const FILL_MIN = 0.05, FILL_FULL = 1.4;

/** A repeatable random in [0, 1) for two integers. */
function rnd(a: number, b: number): number {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h ^= h >>> 13;
  h = Math.imul(h, 0x27d4eb2d);
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}

/** A failing tube's brightness at time t (s): long stretches of light with a rare blink, then a fit of stuttering on and
 *  off for a few seconds. Each seed its own. */
export function flicker(t: number, seed: number): number {
  const u = t + seed * 1.37;
  if (rnd(Math.floor(u / 2.5), seed) < 0.35) return rnd(Math.floor(u * 13), seed + 101) < 0.45 ? 0.03 : 0.8 + 0.2 * rnd(Math.floor(u * 40), seed + 7);
  return rnd(Math.floor(u * 6), seed + 202) < 0.025 ? 0.12 : 1;
}

export class Lamps {
  /** Per fixture: its slot in dcLook.lamps. */
  private readonly slot: Int32Array;
  /** The flickering fixtures leading a slot of their own: fixture index, slot. */
  private readonly flickering: [number, number][] = [];
  private t = 0;
  private readonly fixtures: readonly Fixture[];

  constructor(fixtures: readonly Fixture[]) {
    this.fixtures = fixtures;
    this.slot = new Int32Array(fixtures.length);
    const lead = (i: number) => fixtures[i].follow ?? i;
    fixtures.forEach((f, i) => {
      if (lead(i) !== i) return;
      if (f.state === 'dead') this.slot[i] = LAMP_DEAD;
      else if (f.state === 'flicker' && 2 + this.flickering.length < LAMP_SLOTS) {
        this.slot[i] = 2 + this.flickering.length;
        this.flickering.push([i, this.slot[i]]);
      } else this.slot[i] = LAMP_STEADY;
    });
    fixtures.forEach((_, i) => { if (lead(i) !== i) this.slot[i] = this.slot[lead(i)]; });
  }

  /** The slot a layout box's `lamp` reads (boxGeometry's `lamp` attribute): steady for any box that isn't a light's. */
  slotOf = (lamp: number | undefined): number => (lamp === undefined ? LAMP_STEADY : lamp < 0 ? LAMP_DEAD : this.slot[lamp]);

  /** Dead lights out of the pool for good (a weight of 0 is never given a slot). */
  attach(pool: LightPool) {
    this.fixtures.forEach((_, i) => { if (this.slot[i] === LAMP_DEAD) pool.weight[i] = 0; });
  }

  /** The ambient fill (0..1) at p: the working lights near it, each by its brightness now and how close it is. */
  fillAt(p: { x: number; y: number; z: number }, pool: LightPool): number {
    let sum = 0;
    this.fixtures.forEach((f, i) => {
      const w = pool.weight[i];
      if (w <= 0 || this.slot[i] === LAMP_DEAD) return;
      const d = Math.hypot(f.pos[0] - p.x, f.pos[1] - p.y, f.pos[2] - p.z), k = Math.max(0, 1 - d / f.range);
      sum += f.intensity * w * k * k;
    });
    return Math.min(1, FILL_MIN + sum / FILL_FULL);
  }

  update(dt: number, pool: LightPool) {
    this.t += dt;
    const v = dcLook.lamps.array as number[];
    for (const [i, s] of this.flickering) v[s] = flicker(this.t, i);
    this.fixtures.forEach((_, i) => {
      const s = this.slot[i];
      if (s >= 2) pool.weight[i] = Math.max(0.02, v[s]); // (never 0: it keeps its slot)
    });
  }
}
