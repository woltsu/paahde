// What a scavenger wears, as meshes (src/models/scavenger.ts setLook): the glb's pieces for each option of each slot
// of the look (shared/look.ts), and the body and chosen pieces merged into one skinned geometry per material, made
// once per set of pieces and shared by every instance (a small cache, trimmed by size and count).
import * as THREE from 'three/webgpu';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { type Look, lookOption } from '../../shared/look.ts';

/** The glb's meshes (tools/models/scavenger.py LOOK_MESH) for each option of each slot of the look (shared/look.ts);
 *  the dye slots have none. */
export const LOOK_PIECES: Record<string, Record<string, string[]>> = {
  hood: { hood: ['Hood'], cowl: ['Cowl'], ragged: ['HoodRagged'], shroud: ['Shroud'] },
  eyes: { goggles: ['Goggles'], monocle: ['Monocle'], round: ['RoundSpecs'], welder: ['Welder'], big: ['BigGoggles'] },
  face: { respirator: ['Respirator'], side: ['SideMask'], none: [], filter: ['FilterMask'], muzzle: ['MuzzleMask'], grille: ['GrillePlate'], bandages: ['FaceWrap'] },
  scarf: { scarf: ['Scarf'], long: ['ScarfLong'], bib: ['Bib'], veil: ['Veil'], none: [] },
  cape: { cape: ['Cape'], poncho: ['Poncho'], none: [], mantle: ['Mantle'] },
  shoulder: { none: [], plate: ['ShoulderPlate'] },
  gloves: { leather: ['Gloves'], wrapped: ['GlovesWrapped'], gauntlet: ['Gloves', 'Gauntlets'] },
  boots: { buckled: ['Boots'], wrapped: ['BootsWrapped'], guard: ['Boots', 'ShinGuards'], tall: ['Boots', 'BootTops'] },
  rags: { none: [], rags: ['Rags'] },
  stole: { none: [], stole: ['Stole'] },
  belt: { none: [], rope: ['RopeBelt'] },
  satchel: { none: [], satchel: ['Satchel'] },
};
export const ALL_PIECES = [...new Set(Object.values(LOOK_PIECES).flatMap((o) => Object.values(o).flat()))].map((n) => `Scavenger_${n}`);

export function piecesOf(look: Look): string[] {
  return Object.entries(LOOK_PIECES).flatMap(([slot, options]) =>
    (options[lookOption(look, slot as keyof typeof LOOK_PIECES & keyof Look)] ?? []).map((n) => `Scavenger_${n}`));
}

/** The body and pieces `names`, merged into one geometry per material (by material name), made once per set of pieces
 *  for the glb and shared by every instance. Null if they can't be merged. */
type MergedLook = { geometry: Map<string, THREE.BufferGeometry> | null; owned: THREE.BufferGeometry[]; refs: number; used: number; bytes: number };
const mergedCache = new WeakMap<GLTF, Map<string, MergedLook>>();
const MERGED_CACHE_BYTES = 16 * 1024 * 1024;
const MERGED_CACHE_LOOKS = 24;
let mergedClock = 0;

function trimMerged(cache: Map<string, MergedLook>) {
  let bytes = [...cache.values()].reduce((sum, entry) => sum + entry.bytes, 0);
  const unused = [...cache].filter(([, entry]) => entry.refs === 0).sort((a, b) => a[1].used - b[1].used);
  for (const [key, entry] of unused) {
    if (cache.size <= MERGED_CACHE_LOOKS && bytes <= MERGED_CACHE_BYTES) break;
    for (const geometry of entry.owned) geometry.dispose();
    bytes -= entry.bytes;
    cache.delete(key);
  }
}

export function mergedLook(gltf: GLTF, names: string[], pieces: Map<string, THREE.SkinnedMesh[]>) {
  let cache = mergedCache.get(gltf);
  if (!cache) mergedCache.set(gltf, (cache = new Map()));
  const key = names.join('|');
  const lease = (entry: MergedLook) => {
    entry.refs++;
    entry.used = ++mergedClock;
    trimMerged(cache!);
    let released = false;
    return { geometry: entry.geometry, release: () => {
      if (released) return;
      released = true;
      entry.refs--;
      trimMerged(cache!);
    } };
  };
  const hit = cache.get(key);
  if (hit) return lease(hit);
  const byMat = new Map<string, THREE.BufferGeometry[]>();
  const bones = pieces.get('Scavenger_Body')?.[0].skeleton.bones.map((b) => b.name).join() ?? '';
  let ok = true;
  for (const name of names) {
    for (const p of pieces.get(name) ?? []) {
      // every piece must be skinned to the same bones, in the same order, for its joint indices to mean the same
      if (p.skeleton.bones.map((b) => b.name).join() !== bones) ok = false;
      const m = (p.material as THREE.Material).name;
      if (!byMat.has(m)) byMat.set(m, []);
      byMat.get(m)!.push(p.geometry);
    }
  }
  let out: Map<string, THREE.BufferGeometry> | null = ok ? new Map() : null;
  const owned: THREE.BufferGeometry[] = [];
  for (const [m, geoms] of byMat) {
    if (!out) break;
    const g = geoms.length === 1 ? geoms[0] : mergeGeometries(conformed(geoms));
    if (!g) out = null;
    else {
      out.set(m, g);
      if (geoms.length > 1) owned.push(g);
    }
  }
  if (!out) { for (const geometry of owned) geometry.dispose(); owned.length = 0; }
  const bytes = owned.reduce((sum, g) => sum + (g.index?.array.byteLength ?? 0)
    + Object.values(g.attributes).reduce((n, a) => n + a.array.byteLength, 0), 0);
  const entry: MergedLook = { geometry: out, owned, refs: 0, used: 0, bytes };
  cache.set(key, entry);
  return lease(entry);
}

/** `geoms` with every attribute in one array type, as mergeGeometries needs: the exporter writes each mesh's joint
 *  indices (and quantized attributes) in the smallest type that fits it. Copies only what differs. */
function conformed(geoms: THREE.BufferGeometry[]): THREE.BufferGeometry[] {
  const mixed = Object.keys(geoms[0].attributes).filter(
    (k) => new Set(geoms.map((g) => g.getAttribute(k)?.array.constructor)).size > 1);
  if (!mixed.length) return geoms;
  return geoms.map((g) => {
    const c = new THREE.BufferGeometry();
    c.setIndex(g.getIndex());
    for (const [k, a] of Object.entries(g.attributes) as [string, THREE.BufferAttribute][]) {
      if (!mixed.includes(k)) {
        c.setAttribute(k, a);
        continue;
      }
      const out = k === 'skinIndex' ? new Uint16Array(a.count * a.itemSize) : new Float32Array(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) out[i * a.itemSize + j] = a.getComponent(i, j);
      c.setAttribute(k, new THREE.BufferAttribute(out, a.itemSize));
    }
    return c;
  });
}
