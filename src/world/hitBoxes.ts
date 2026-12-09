// Shots against an enemy's drawn pose (the runner's, the warden's): boxes in a part's frame, some of them weak points.
// A weak point the shot reaches before (or within WEAK_FIRST m behind) the armour round it takes the hit.
import * as THREE from 'three/webgpu';

/** A hit box in a part's frame (its units): min, max, and the weak point it is (its index), -1 armour. */
export type HitBox = { min: readonly [number, number, number]; max: readonly [number, number, number]; i: number };
export type Hit = { index: number; dist: number; normal: THREE.Vector3 };

/** A weak point counts if the shot gets to it no more than this (world m) past the armour round it. */
const WEAK_FIRST = 0.25;
const _inv = new THREE.Matrix4(), _ro = new THREE.Vector3(), _rd = new THREE.Vector3(), _hn = new THREE.Vector3();

/** Where the ray o + t·d (local frame; t in world metres) enters box b, before `max`: t, its face's normal into `n`;
 *  -1 if it doesn't (from inside: 0). */
function slab(b: HitBox, o: THREE.Vector3, d: THREE.Vector3, max: number, n: THREE.Vector3): number {
  let t0 = 0, t1 = max, axis = -1, sign = 0;
  for (let k = 0; k < 3; k++) {
    const ok = k === 0 ? o.x : k === 1 ? o.y : o.z, dk = k === 0 ? d.x : k === 1 ? d.y : d.z;
    if (Math.abs(dk) < 1e-12) {
      if (ok < b.min[k] || ok > b.max[k]) return -1;
      continue;
    }
    let a = (b.min[k] - ok) / dk, c = (b.max[k] - ok) / dk, s = -1;
    if (a > c) ([a, c] = [c, a]), (s = 1);
    if (a > t0) (t0 = a), (axis = k), (sign = s);
    t1 = Math.min(t1, c);
    if (t0 > t1) return -1;
  }
  n.set(axis === 0 ? sign : 0, axis === 1 ? sign : 0, axis === 2 ? sign : 0);
  return t0;
}

/** What a shot from `o` along unit `d` (world) meets of `boxes` in `obj`'s frame within `max` m: a weak point not
 *  yet `broken` (bit mask by index) or the armour, its distance and the face's world normal; null for nothing. */
export function castBoxes(obj: THREE.Object3D, boxes: readonly HitBox[], o: THREE.Vector3, d: THREE.Vector3, max: number, broken: number): Hit | null {
  obj.updateWorldMatrix(true, false);
  _inv.copy(obj.matrixWorld).invert();
  _ro.copy(o).applyMatrix4(_inv);
  _rd.copy(o).add(d).applyMatrix4(_inv).sub(_ro);
  let weak = -1, weakAt = Infinity, armour = Infinity;
  const wn = new THREE.Vector3(), an = new THREE.Vector3();
  for (const b of boxes) {
    if (b.i >= 0 && broken & (1 << b.i)) continue;
    const t = slab(b, _ro, _rd, max, _hn);
    if (t < 0) continue;
    if (b.i >= 0 && t < weakAt) (weakAt = t), (weak = b.i), wn.copy(_hn);
    if (b.i < 0 && t < armour) (armour = t), an.copy(_hn);
  }
  const isWeak = weak >= 0 && weakAt < armour + WEAK_FIRST;
  const t = isWeak ? weakAt : armour;
  if (t === Infinity) return null;
  return { index: isWeak ? weak : -1, dist: t, normal: (isWeak ? wn : an).transformDirection(obj.matrixWorld) };
}

/** The nearer of two hits. */
export const nearer = (a: Hit | null, b: Hit | null) => (!a ? b : !b ? a : b.dist < a.dist ? b : a);
