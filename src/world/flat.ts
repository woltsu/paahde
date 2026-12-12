import * as THREE from 'three/webgpu';

/** The geometry with its faces unshared (hard edges, mergeable with other non-indexed parts). Already non-indexed
 *  geometry (polyhedra, merged parts) comes back as is: three's own `toNonIndexed()` warns on it. */
export function flat(g: THREE.BufferGeometry): THREE.BufferGeometry {
  return g.index ? g.toNonIndexed() : g;
}
