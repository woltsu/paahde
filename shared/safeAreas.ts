// Safe areas (docs/cart.md "Spawn"): where a dead player's own vehicle and its cart are brought, and they wake beside
// them (server/vehicles.ts rescue, server/world.ts homeOf). For now the only one is the spawn: round each crashed pod
// (shared/pods.ts), or in the dev lab round where you start. Where in it a vehicle stands: shared/lootRoll.ts safeParking.
import { cartToWorld } from './cart.ts';
import { LAB_SPAWN } from './lab.ts';
import { PODS } from './pods.ts';

/** A safe area reaches this far (m) from its middle: a pod's (the rings safeParking tries end inside it), or where you
 *  start in the lab. */
export const SAFE_R = 40;

/** The safe areas' middles. */
export function safeAreas(): { x: number; z: number }[] {
  return PODS.length ? PODS.map((p) => ({ x: p.x, z: p.z })) : [LAB_SPAWN];
}

/** Is (x, z) in a safe area. */
export function inSafeArea(x: number, z: number): boolean {
  return safeAreas().some((a) => Math.hypot(x - a.x, z - a.z) < SAFE_R);
}

/** Beside a bike or quad standing at `v` (forward is (−sin, −cos)): the first spot `free` says a body may wake at, to
 *  either side of the seat, then a step ahead of it, then off the front (its cart, if any, is behind), facing it; or
 *  null. */
export function vehicleWakeSpot(v: { x: number; z: number; heading: number }, free: (x: number, z: number) => boolean): { x: number; z: number; facing: number } | null {
  for (const [lx, lz] of [[-1.6, 0], [1.6, 0], [-1.6, -1.2], [1.6, -1.2], [0, -2.6]]) {
    const p = cartToWorld(v, lx, lz);
    if (!free(p.x, p.z)) continue;
    // Facing (forward (−sin, −cos), shared/sim.ts) the vehicle's middle.
    return { x: p.x, z: p.z, facing: Math.atan2(p.x - v.x, p.z - v.z) };
  }
  return null;
}
