// Ray tests against simple shapes, for shots on the walkers and bosses as drawn (src/world/guardians.ts,
// src/world/queen.ts, src/world/colossus.ts). Boxes in a part's frame: src/world/hitBoxes.ts.
import * as THREE from 'three/webgpu';

/** Distance along unit ray (o, d) to sphere (c, r), or null if it misses (0 if o is inside). */
export function raySphere(o: THREE.Vector3, d: THREE.Vector3, c: THREE.Vector3, r: number): number | null {
  const ox = o.x - c.x, oy = o.y - c.y, oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z, cc = ox * ox + oy * oy + oz * oz - r * r;
  const disc = b * b - cc;
  if (disc < 0) return null;
  const t = -b - Math.sqrt(disc);
  return t >= 0 ? t : cc < 0 ? 0 : null;
}

const _u = new THREE.Vector3(), _w = new THREE.Vector3();
/** Distance along unit ray (o, d) to the capsule a–b of radius r, or null: where the ray passes closest to the
 *  segment, within r, stepped back to where it enters r (good enough for shots and sparks). */
export function rayCapsule(o: THREE.Vector3, d: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, r: number): number | null {
  // Closest points between the ray and the segment.
  const u = _u.subVectors(b, a), w = _w.subVectors(o, a);
  const uu = u.dot(u), ud = u.dot(d), uw = u.dot(w), dw = d.dot(w);
  const den = uu - ud * ud;
  const sc = Math.max(0, Math.min(1, den > 1e-6 ? (uw - ud * dw) / den : 0)); // along the segment, 0..1
  const tc = Math.max(0, sc * ud - dw);
  const miss = Math.hypot(a.x + u.x * sc - (o.x + d.x * tc), a.y + u.y * sc - (o.y + d.y * tc), a.z + u.z * sc - (o.z + d.z * tc));
  return miss > r ? null : Math.max(0, tc - Math.sqrt(r * r - miss * miss));
}
