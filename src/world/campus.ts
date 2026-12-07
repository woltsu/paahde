// The campus (shared/campus.ts, docs/campus.md): the white 1980s office complex under its glass pyramid, built here
// from the same layout the physics collides with, and drawn from BUILD_R off (the camera's far plane is 6 km, the haze
// total well inside it).
//
// The wings are plain boxes; their skin is the shader's: a grid of white aluminium panels, one ribbon window of dark
// bronze glass per storey (reflecting the sky), some panes broken or cracked, a few panels gone, sand dust at the foot.
// The atrium's walls are glass curtain walls the same way. The pyramids are a dark steel frame (real bars: their shadow
// is the grid on the atrium's floor) over thin, tinted, reflective glass (one pane in ten gone).
//
// Further than the haze lets you see, the campus is found by its glint: when the sun stands where one of the pyramid's
// faces throws it towards you, a star of light flares on the horizon (one additive quad, drawn inside the far plane in
// the campus's direction, hidden while the dunes between are in the way).
import * as THREE from 'three/webgpu';
import {
  abs, cameraPosition, clamp, color, dot, exp, float, floor, fract, fwidth, max, mix, normalLocal, normalWorld, positionLocal,
  mx_noise_float, positionWorld, reflect, select, sin, smoothstep, step, uniform, uv, vec2, vec3,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  ATRIUM, BALCONY, campus, FOOTING, FOUNTAIN, PARAPET, STOREY, WALK, type Block, type Campus, type Furn, type Hall, type Pyramid, type Wall,
} from '../../shared/campus.ts';
import { heightAt } from '../../shared/terrain.ts';
import { hazeFactor, skyRadiance, sunDirection, time } from './env.ts';

/** Built within this distance of the camera (m), dropped a little further. */
const BUILD_R = 6500, DROP_SLACK = 400;
/** Shadows only this near (a 250 m building in every cascade costs). */
const SHADOW_R = 1500;
/** The glint: drawn no further than this (m, inside the far plane), its size per metre off (a few pixels at any range),
 *  faded out this near (the glass itself shows), how much of the haze it takes. */
const GLINT_AT = 5200, GLINT_SIZE = 0.012, GLINT_NEAR = [700, 1800] as const, GLINT_HAZE = 0.45;
/** How tight the glint's beam is (a power of the cosine): the faces' panes are not quite in line, so it's broad. */
const GLINT_TIGHT = 40;
/** How often (s) the line of sight to the glint is checked against the dunes, and the step along it (m). */
const SIGHT_EVERY = 0.4, SIGHT_STEP = 60;

type N = Node<'float'>;

/** The windows in the walkway's and junction's walls: sill and head over each storey's floor (m), mullions this far apart. */
const GLAZE = { sill: 0.8, head: 3.6 };
const GLAZE_EVERY = 3;

/** Cheap hash of a 2D cell, 0..1. */
const hash = (v: Node<'vec2'>) => fract(sin(dot(v, vec2(12.9898, 78.233))).mul(43758.5453)) as unknown as N;

/** Distance (m) from x to the nearest multiple of `every`. */
const toLine = (x: N, every: number) => abs(fract(x.div(every).add(0.5)).sub(0.5)).mul(every) as unknown as N;

/** A thin dark line at multiples of `every` along x, `w` m wide, fading out where it would alias. */
const lines = (x: N, every: number, w: number) => {
  const d = toLine(x, every), fw = fwidth(x);
  return float(1).sub(smoothstep(w * 0.5, w * 0.5 + 0.02, d)).mul(float(1).sub(smoothstep(w * 0.4, w * 2.5, fw))) as unknown as N;
};

/**
 * The skin of the wings and the atrium's walls (campus frame: x along a, z along b, y over the pad). Per storey, glass
 * from `lo` to `hi` m over its floor (a ribbon window; nearly all of it for a curtain wall), white panels the rest; the
 * glass in 1.5 m lights between mullions, the panels in a 1.5 m grid. Roofs (facing up) are pale gravel.
 */
function facade(lo: number, hi: number, seed: number): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0 });
  const p = positionLocal, n = normalLocal;
  const along = select(abs(n.x).greaterThan(0.5), p.z, p.x) as unknown as N;
  const y = p.y as unknown as N;
  const fy = fract(y.div(STOREY)).mul(STOREY);
  const storey = floor(y.div(STOREY));
  // Which wall face (snapped: the interpolated normal wobbles a hair from pixel to pixel, and the hash below would blow
  // that up into per-pixel noise, a cell flickering between its looks).
  const face = floor(n.x.add(0.5)).mul(101).add(floor(n.z.add(0.5)).mul(211)).add(seed % 97);
  const inBand = step(lo, fy).mul(step(fy, hi)).mul(step(0, y));
  const pane = hash(vec2(floor(along.div(1.5)).add(face), storey.add((seed * 7) % 89)));
  const broken = step(pane, 0.1), cracked = step(0.1, pane).mul(step(pane, 0.17));
  // Panels: one in twenty gone in places (the yellowed insulation behind), the rest white, dusted toward their foot.
  const panelCell = hash(vec2(floor(along.div(1.5)).add(face.mul(3)), floor(y.sub(hi).div(1.4)).add(seed % 83)));
  const gone = step(panelCell, 0.045).mul(step(1.5, y));
  const sand = color(0xc98a52), white = color(0xe9e2d5), dark = color(0x1f1813);
  const dust = smoothstep(3.2, 0, y).mul(0.7).add(hash(vec2(floor(along.div(6)), face)).mul(0.08));
  let panel = mix(white, color(0x9c7a46), gone) as unknown as Node<'vec3'>;
  panel = mix(panel, sand, dust).mul(float(1).sub(lines(along, 1.5, 0.04).mul(0.35)).mul(float(1).sub(lines(y.sub(hi), 1.4, 0.04).mul(0.3))));
  const glass = mix(mix(color(0x2c2119), color(0x8a7c6c), cracked), color(0x090605), broken);
  const mullion = max(lines(along, 1.5, 0.08), max(lines(fy.sub(lo), 1000, 0.1), lines(fy.sub(hi), 1000, 0.1)));
  const wall = mix(panel, mix(glass, dark, mullion), inBand);
  const roof = step(0.5, n.y);
  m.colorNode = mix(wall, mix(color(0xb59d7f), sand, hash(vec2(floor(p.x.div(9)), floor(p.z.div(9)))).mul(0.35)), roof);
  const shine = inBand.mul(float(1).sub(broken)).mul(float(1).sub(roof)).mul(float(1).sub(mullion));
  m.roughnessNode = mix(mix(float(0.6), float(0.95), roof), mix(float(0.08), float(0.5), cracked), shine);
  m.metalnessNode = shine.mul(0.3);
  // The sky in the glass, more of it at a grazing look (Fresnel), less where cracked.
  const view = positionWorld.sub(cameraPosition).normalize();
  const r = reflect(view, normalWorld);
  const fres = float(0.06).add(float(0.6).mul(float(1).sub(abs(dot(view, normalWorld))).pow(4)));
  m.emissiveNode = skyRadiance(vec3(r.x, max(r.y, 0.03), r.z)).mul(fres).mul(shine).mul(mix(float(0.5), float(0.2), cracked));
  return m;
}

/** A box from x0..x1, y0..y1, z0..z1 (campus frame: x = a, z = b). */
const box = (x0: number, x1: number, y0: number, y1: number, z0: number, z1: number) =>
  new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);

/** A bar from p0 to p1, `w` wide across, `d` deep along `n` (going in from the surface the points are on). */
function bar(p0: THREE.Vector3, p1: THREE.Vector3, n: THREE.Vector3, w: number, d: number): THREE.BufferGeometry {
  const dir = p1.clone().sub(p0), len = dir.length();
  dir.divideScalar(len);
  const across = new THREE.Vector3().crossVectors(n, dir).normalize();
  const up = new THREE.Vector3().crossVectors(dir, across).normalize();
  const g = new THREE.BoxGeometry(len, d, w);
  const mid = p0.clone().add(p1).multiplyScalar(0.5).addScaledVector(up, -d / 2);
  g.applyMatrix4(new THREE.Matrix4().makeBasis(dir, up, across).setPosition(mid));
  return g;
}

/** A pyramid's four faces: its foot's corners and apex (campus frame), each face's outward normal and the point at
 *  face coordinates (X across, -1..1 at the foot; T up, 0..1) . */
function faces(p: Pyramid) {
  const apex = new THREE.Vector3(p.a, p.y + p.h, p.b);
  const out: { n: THREE.Vector3; at: (X: number, T: number) => THREE.Vector3 }[] = [];
  // Face k's foot: its middle `mid`, half of it `half` (counter-clockwise seen from above, from outside).
  for (const [ma, mb, ha, hb] of [[1, 0, 0, -1], [0, 1, 1, 0], [-1, 0, 0, 1], [0, -1, -1, 0]]) {
    const mid = new THREE.Vector3(p.a + ma * p.half, p.y, p.b + mb * p.half), half = new THREE.Vector3(ha * p.half, 0, hb * p.half);
    const at = (X: number, T: number) => mid.clone().multiplyScalar(1 - T).addScaledVector(apex, T).addScaledVector(half, X);
    const n = new THREE.Vector3().crossVectors(at(1, 0).sub(at(-1, 0)), apex.clone().sub(at(-1, 0))).normalize();
    if (n.x * ma + n.z * mb < 0) n.negate();
    out.push({ n, at });
  }
  return out;
}

/** A pyramid's steel: the diamond grid (bars parallel to the face's sloping edges), the ridges and the foot's ring. */
function pyramidFrame(p: Pyramid): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const w = p.half > 20 ? 0.24 : 0.14, d = p.half > 20 ? 0.4 : 0.22;
  for (const f of faces(p)) {
    for (let k = 1; k < p.grid; k++) {
      const c = -1 + (2 * k) / p.grid;
      // X + T = c, from the foot up to the left edge; X - T = c, up to the right edge.
      const t1 = (1 + c) / 2, t2 = (1 - c) / 2;
      parts.push(bar(f.at(c, 0), f.at(c - t1, t1), f.n, w, d));
      parts.push(bar(f.at(c, 0), f.at(c + t2, t2), f.n, w, d));
    }
    parts.push(bar(f.at(1, 0), f.at(0, 1), f.n, w * 2.2, d * 1.6)); // the ridge
    parts.push(bar(f.at(-1, 0), f.at(1, 0), f.n, w * 3, d * 2)); // the foot
  }
  return mergeGeometries(parts.map((g) => g.toNonIndexed()));
}

/** A pyramid's glass: one triangle a face, uv = face coordinates (X, T) for the panes. */
function pyramidGlass(p: Pyramid): THREE.BufferGeometry {
  const pos: number[] = [], uvs: number[] = [], nor: number[] = [];
  for (const f of faces(p)) {
    for (const [X, T] of [[-1, 0], [1, 0], [0, 1]]) {
      const v = f.at(X, T).addScaledVector(f.n, -0.08);
      pos.push(v.x, v.y, v.z);
      uvs.push(X, T);
      nor.push(f.n.x, f.n.y, f.n.z);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  return g;
}

/** The pyramids' glass: thin, tinted, the sky in it; one pane in ten gone, a few cracked white, dust low down. */
function glassMaterial(grid: number, seed: number): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.05, metalness: 0.2 });
  const X = uv().x as unknown as N, T = uv().y as unknown as N;
  const cell = vec2(floor(X.add(T).mul(grid / 2)), floor(X.sub(T).mul(grid / 2)).add((seed * 13) % 79));
  const h = hash(cell);
  const gone = step(h, 0.1), cracked = step(0.1, h).mul(step(h, 0.16));
  const dust = smoothstep(0.35, 0, T).mul(0.6);
  m.colorNode = mix(mix(color(0x3b3128), color(0xd8c8b0), cracked), color(0xc98a52), dust);
  const view = positionWorld.sub(cameraPosition).normalize();
  const r = reflect(view, normalWorld);
  const fres = float(0.12).add(float(0.75).mul(float(1).sub(abs(dot(view, normalWorld))).pow(3)));
  m.emissiveNode = skyRadiance(vec3(r.x, max(r.y, 0.03), r.z)).mul(fres).mul(float(1).sub(dust).mul(0.6)).mul(float(1).sub(cracked));
  m.opacityNode = mix(mix(float(0.42).add(fres.mul(0.4)), float(0.85), max(cracked, dust)), float(0), gone);
  m.roughnessNode = mix(float(0.05), float(0.7), max(cracked, dust));
  return m;
}

/** The windows' glass (the walkway's, the junction's): uv = (m along the wall, m up). Clearer than the pyramids' (you
 *  look out through it); one pane in seven gone, a few cracked, sand-dusted low down. */
function windowGlass(seed: number): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, roughness: 0.05, metalness: 0.1 });
  const u = uv().x as unknown as N, v = uv().y as unknown as N;
  const h = hash(vec2(floor(u.div(GLAZE_EVERY)), floor(v.div(STOREY)).add(seed % 61)));
  const gone = step(h, 0.14), cracked = step(0.14, h).mul(step(h, 0.21));
  const dust = smoothstep(2.4, GLAZE.sill, v).mul(0.55);
  m.colorNode = mix(mix(color(0x4a3e33), color(0xd8c8b0), cracked), color(0xc98a52), dust);
  const view = positionWorld.sub(cameraPosition).normalize();
  const r = reflect(view, normalWorld);
  const fres = float(0.06).add(float(0.7).mul(float(1).sub(abs(dot(view, normalWorld))).pow(4)));
  m.emissiveNode = skyRadiance(vec3(r.x, max(r.y, 0.03), r.z)).mul(fres).mul(0.5).mul(float(1).sub(max(cracked, dust)));
  m.opacityNode = mix(mix(float(0.16).add(fres.mul(0.5)), float(0.85), max(cracked, dust)), float(0), gone);
  return m;
}

/** The walkway's ceiling: a grid of off-white tiles (1.2 × 0.6 m), whole runs of them fallen out (the dark plenum). */
/** The ceiling tile over (x, z) (campus frame): its hash, and 1 if it has fallen (the carpet under it shows it). */
function ceilingTile(x: N, z: N, seed: number) {
  const tile = hash(vec2(floor(x.div(1.2)), floor(z.div(0.6)).add(seed % 53)));
  const run = hash(vec2(floor(x.div(7.2)), floor(z.div(3.6)).add(seed % 47)));
  return { tile, gone: max(step(tile, 0.05), step(run, 0.3).mul(step(tile, 0.7))) as unknown as N };
}

function ceilingMaterial(seed: number): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.95, metalness: 0 });
  const p = positionLocal;
  const x = p.x as unknown as N, z = p.z as unknown as N;
  const { tile, gone } = ceilingTile(x, z, seed);
  const grid = max(lines(x, 1.2, 0.03), lines(z, 0.6, 0.03));
  m.colorNode = mix(color(0xd6d0c4).mul(float(1).sub(grid.mul(0.3))).mul(tile.mul(0.08).add(0.92)), color(0x14100d), gone);
  return m;
}

/** Drifted sand over a floor (campus frame x, z): 0..1, in tongues and patches, thicker toward `more` (0..1). */
function sandOver(x: N, z: N, more: N): N {
  const big = mx_noise_float(vec3(x.mul(0.045), 0.5, z.mul(0.045))) as unknown as N;
  const fine = mx_noise_float(vec3(x.mul(0.4), 1.5, z.mul(0.4))) as unknown as N;
  return smoothstep(0.15, 0.55, big.add(fine.mul(0.15)).add(more.mul(0.6))) as unknown as N;
}

/** The atrium's and junction's floor: pale stone in 1.2 m squares, each its own tone, drifted sand over it; inside the
 *  dry fountain (round the middle) stained dark where the water stood. */
function stoneFloor(seed: number): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const x = positionLocal.x as unknown as N, z = positionLocal.z as unknown as N;
  const tone = hash(vec2(floor(x.div(1.2)), floor(z.div(1.2)).add(seed % 41)));
  const joints = max(lines(x, 1.2, 0.02), lines(z, 1.2, 0.02));
  const B = FOUNTAIN.half - FOUNTAIN.t;
  const basin = step(abs(x), B).mul(step(abs(z), B));
  let stone = mix(color(0xd9cdb8), color(0xc4b39a), tone).mul(float(1).sub(joints.mul(0.35))) as unknown as Node<'vec3'>;
  stone = mix(stone, color(0x5d5446), basin.mul(smoothstep(-0.4, 0.6, mx_noise_float(vec3(x.mul(0.7), 2.5, z.mul(0.7))) as unknown as N).mul(0.6).add(0.25)));
  m.colorNode = mix(stone, color(0xc98a52), sandOver(x, z, basin.mul(0.3)).mul(0.92));
  return m;
}

/** The walkway's carpet: grey-blue 0.5 m tiles laid in a checker of pile, worn and stained, sand drifted in; under each
 *  ceiling tile that's fallen, the tile lying on it (shifted, some in pieces). */
function carpetFloor(seed: number): THREE.MeshStandardNodeMaterial {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const x = positionLocal.x as unknown as N, z = positionLocal.z as unknown as N;
  const cx = floor(x.div(0.5)), cz = floor(z.div(0.5));
  const checker = abs(fract(cx.add(cz).mul(0.5)).sub(0.25)).mul(4).sub(0.5);
  const stain = smoothstep(0.35, 0.8, mx_noise_float(vec3(x.mul(0.3), 3.5, z.mul(0.3))) as unknown as N);
  let carpet = color(0x59606a).mul(checker.mul(0.06).add(1)).mul(hash(vec2(cx, cz)).mul(0.08).add(0.94)) as unknown as Node<'vec3'>;
  carpet = mix(carpet, color(0x3d3a37), stain.mul(0.5));
  // The fallen tile in this cell: a 1 x 0.5 m piece shifted in it, or in shards (masked by noise).
  const { tile, gone } = ceilingTile(x, z, seed);
  const fx = fract(x.div(1.2)).mul(1.2), fz = fract(z.div(0.6)).mul(0.6);
  const ox = tile.mul(0.18), oz = hash(vec2(tile, 7.1)).mul(0.08);
  const onTile = step(ox, fx).mul(step(fx, ox.add(1))).mul(step(oz, fz)).mul(step(fz, oz.add(0.5)));
  const shards = mix(float(1), step(0.1, mx_noise_float(vec3(x.mul(6), 4.5, z.mul(6))) as unknown as N), step(0.5, hash(vec2(tile, 3.3))));
  carpet = mix(carpet, color(0xcfc8bb).mul(tile.mul(0.1).add(0.85)), gone.mul(onTile).mul(shards));
  m.colorNode = mix(carpet, color(0xc98a52), sandOver(x, z, float(0)).mul(0.85));
  return m;
}

/** The glint: a star of light, additive, its strength a uniform. */
function glintMaterial(strength: Node<'float'>): THREE.MeshBasicNodeMaterial {
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const q = uv().sub(0.5).mul(2);
  const r2 = dot(q, q);
  const core = exp(r2.mul(-60)).mul(6);
  const halo = exp(r2.mul(-6)).mul(0.5);
  const rays = exp(abs(q.y).mul(-70)).mul(exp(abs(q.x).mul(-3.5))).add(exp(abs(q.x).mul(-70)).mul(exp(abs(q.y).mul(-3.5)))).mul(1.4);
  const twinkle = sin(time.mul(9.1)).mul(sin(time.mul(3.7))).mul(0.25).add(0.85);
  const clear = float(1).sub(hazeFactor(positionWorld).mul(GLINT_HAZE));
  m.colorNode = vec3(1, 0.88, 0.66).mul(core.add(halo).add(rays)).mul(strength).mul(twinkle).mul(clear).mul(clamp(float(1).sub(r2), 0, 1));
  return m;
}

export class CampusView {
  private c: Campus | null = campus();
  private group: THREE.Group | null = null;
  private casters: THREE.Mesh[] = [];
  private glint: THREE.Mesh;
  private strength = uniform(0);
  private seen = false;
  private sinceSight = Infinity;
  private root: THREE.Object3D;
  /** The main pyramid's faces in world space: outward normal and middle, for the glint. */
  private faces: { n: THREE.Vector3; mid: THREE.Vector3 }[] = [];

  constructor(root: THREE.Object3D) {
    this.root = root;
    this.glint = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), glintMaterial(this.strength));
    this.glint.frustumCulled = false;
    this.glint.renderOrder = 3;
    this.glint.visible = false;
    root.add(this.glint);
    if (!this.c) return;
    const c = this.c, turn = new THREE.Matrix4().makeRotationY(Math.atan2(-c.uz, c.ux)).setPosition(c.x, c.y, c.z);
    for (const f of faces(c.pyramids[0])) {
      const mid = f.at(0, 0.3).applyMatrix4(turn);
      this.faces.push({ n: f.n.clone().transformDirection(turn), mid });
    }
  }

  private build(c: Campus): THREE.Group {
    const g = new THREE.Group();
    const seed = Math.floor(c.seed * 1000);
    const steel = new THREE.MeshStandardNodeMaterial({ color: 0x2a2724, roughness: 0.5, metalness: 0.7 });
    const panels = facade(99, 99, seed + 3);
    const add = (geo: THREE.BufferGeometry, m: THREE.Material, cast: boolean) => {
      const mesh = new THREE.Mesh(geo, m);
      mesh.receiveShadow = true;
      if (cast) this.casters.push(mesh);
      g.add(mesh);
      return mesh;
    };
    const merged = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p)));
    // The office blocks: each a box down into the sand, a parapet round its roof (not where the ramp's sand buries it).
    // The parapets along a stop at the ones across it, so no two share a face at the corners (that z-fights).
    const wings: THREE.BufferGeometry[] = [];
    const P = 0.35;
    for (const k of c.blocks as Block[]) {
      wings.push(box(k.a0, k.a1, -FOOTING, k.top, k.b0, k.b1));
      const t = k.top, u = t + PARAPET;
      if (k.open !== 0) wings.push(box(k.a0, k.a0 + P, t, u, k.b0, k.b1));
      if (k.open !== 1) wings.push(box(k.a1 - P, k.a1, t, u, k.b0, k.b1));
      const a0 = k.open === 0 ? k.a0 : k.a0 + P, a1 = k.open === 1 ? k.a1 : k.a1 - P;
      if (k.open !== 2) wings.push(box(a0, a1, t, u, k.b0, k.b0 + P));
      if (k.open !== 3) wings.push(box(a0, a1, t, u, k.b1 - P, k.b1));
    }
    add(merged(wings), facade(1.1, 2.9, seed), true);
    // The walls (the layout keeps their boxes apart): the atrium's glass painted on; the walkway's and the junction's
    // real windows, a band of glass a storey between white sills and heads, mullions every GLAZE_EVERY m; solid panels
    // over the openings and at the sealed ends.
    const curtain: THREE.BufferGeometry[] = [], solid: THREE.BufferGeometry[] = [], mullions: THREE.BufferGeometry[] = [];
    const glassPos: number[] = [], glassUv: number[] = [];
    for (const w of c.walls as Wall[]) {
      if (w.kind === 'curtain') {
        curtain.push(box(w.a0, w.a1, w.y0, w.y1, w.b0, w.b1));
        continue;
      }
      if (w.kind === 'solid') {
        solid.push(box(w.a0, w.a1, w.y0, w.y1, w.b0, w.b1));
        continue;
      }
      const alongA = w.a1 - w.a0 >= w.b1 - w.b0;
      const s0 = alongA ? w.a0 : w.b0, s1 = alongA ? w.a1 : w.b1;
      const m0 = alongA ? w.b0 : w.a0, m1 = alongA ? w.b1 : w.a1, mid = (m0 + m1) / 2;
      /** A box from s0..s1 along the wall, y0..y1, `inset` in from both its faces. */
      const piece = (p0: number, p1: number, y0: number, y1: number, inset: number) => alongA
        ? box(p0, p1, y0, y1, m0 + inset, m1 - inset)
        : box(m0 + inset, m1 - inset, y0, y1, p0, p1);
      // The glass bands that fall in this wall, the panels round them.
      const bands: [number, number][] = [];
      for (let k = 0; k * STOREY < w.y1; k++) {
        const lo = Math.max(w.y0, k * STOREY + GLAZE.sill), hi = Math.min(w.y1, k * STOREY + GLAZE.head);
        if (hi - lo > 0.5) bands.push([lo, hi]);
      }
      let y = w.y0;
      for (const [lo, hi] of bands) {
        if (lo - y > 1e-3) solid.push(piece(s0, s1, y, lo, 0));
        y = hi;
        // Mullions (a little thinner than the wall, so their faces don't meet the sill's), one at each end too.
        const n = Math.max(1, Math.round((s1 - s0) / GLAZE_EVERY));
        for (let i = 0; i <= n; i++) {
          const at = Math.min(s1 - 0.07, Math.max(s0 + 0.07, s0 + ((s1 - s0) * i) / n));
          mullions.push(piece(at - 0.06, at + 0.06, lo, hi, 0.04));
        }
        // The glass: one quad down the wall's middle, uv = (m along it, m up).
        const v = (sx: number, yy: number) => {
          if (alongA) glassPos.push(sx, yy, mid);
          else glassPos.push(mid, yy, sx);
          glassUv.push(sx, yy);
        };
        v(s0, lo); v(s1, lo); v(s1, hi);
        v(s0, lo); v(s1, hi); v(s0, hi);
      }
      if (w.y1 - y > 1e-3) solid.push(piece(s0, s1, y, w.y1, 0));
    }
    add(merged(curtain), facade(0.35, STOREY - 0.35, seed + 5), true);
    add(merged(solid), panels, true);
    add(merged(mullions), steel, true);
    // The walkway: its roof slab over the plenum, the tiled ceiling under it (a plane facing down, below the slab: no
    // shared face), the columns.
    const slabs: THREE.BufferGeometry[] = [], ceilings: THREE.BufferGeometry[] = [], cols: THREE.BufferGeometry[] = [];
    for (const h of c.halls as Hall[]) {
      if (h.roofed) {
        slabs.push(box(h.a0, h.a1, WALK.slab, WALK.top, h.b0, h.b1));
        const ia0 = h.along === 'a' ? h.a0 : h.a0 + WALK.t, ia1 = h.along === 'a' ? h.a1 : h.a1 - WALK.t;
        const ib0 = h.along === 'b' ? h.b0 : h.b0 + WALK.t, ib1 = h.along === 'b' ? h.b1 : h.b1 - WALK.t;
        ceilings.push(new THREE.PlaneGeometry(ia1 - ia0, ib1 - ib0).rotateX(Math.PI / 2).translate((ia0 + ia1) / 2, WALK.ceil, (ib0 + ib1) / 2));
      }
      for (const k of h.cols) cols.push(new THREE.CylinderGeometry(WALK.colR, WALK.colR, WALK.ceil + 0.6, 16).translate(k.a, (WALK.ceil - 0.6) / 2, k.b));
    }
    if (slabs.length) {
      add(merged(slabs), panels, true);
      add(merged(ceilings), ceilingMaterial(seed), false);
      add(merged(cols), new THREE.MeshStandardNodeMaterial({ color: 0x8e8b86, roughness: 0.45, metalness: 0.35 }), true);
    }
    // The floors, a hair over the pad (and pulled forward in depth: the sand under them is flat there).
    const stone: THREE.BufferGeometry[] = [], carpet: THREE.BufferGeometry[] = [];
    for (const f of c.floors) {
      const geo = new THREE.PlaneGeometry(f.a1 - f.a0, f.b1 - f.b0).rotateX(-Math.PI / 2).translate((f.a0 + f.a1) / 2, 0.03, (f.b0 + f.b1) / 2);
      (f.kind === 'stone' ? stone : carpet).push(geo);
    }
    if (stone.length) add(merged(stone), stoneFloor(seed), false);
    if (carpet.length) add(merged(carpet), carpetFloor(seed), false);
    this.furnish(c, seed, add, merged, steel, glassPos, glassUv);
    // A steel ring beam under each pyramid that stands on walls (on them, a little proud of the glass: a face flush with
    // it would z-fight).
    const rings: THREE.BufferGeometry[] = [];
    for (const p of c.pyramids as Pyramid[]) {
      if (!p.ring) continue;
      const R = p.half + 0.5, B = 1.1, y = p.y;
      rings.push(
        box(p.a - R + B, p.a + R - B, y, y + 0.9, p.b - R, p.b - R + B), box(p.a - R + B, p.a + R - B, y, y + 0.9, p.b + R - B, p.b + R),
        box(p.a - R, p.a - R + B, y, y + 0.9, p.b - R, p.b + R), box(p.a + R - B, p.a + R, y, y + 0.9, p.b - R, p.b + R),
      );
    }
    add(merged(rings), steel, true);
    if (glassPos.length) {
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.Float32BufferAttribute(glassPos, 3));
      gg.setAttribute('uv', new THREE.Float32BufferAttribute(glassUv, 2));
      gg.computeVertexNormals();
      add(gg, windowGlass(seed), false).renderOrder = 2;
    }
    // The pyramids.
    for (const [i, p] of c.pyramids.entries()) {
      add(pyramidFrame(p), steel, true);
      const glass = add(pyramidGlass(p), glassMaterial(p.grid, seed + i * 31), false);
      glass.renderOrder = 2;
    }
    g.position.set(c.x, c.y, c.z);
    g.rotation.y = Math.atan2(-c.uz, c.ux);
    g.updateMatrixWorld(true);
    g.traverse((o) => (o.matrixAutoUpdate = false));
    return g;
  }

  /** The furniture (the fountain, planters with dead trees, desks, benches, loose panels) and the atrium's balconies
   *  (their balustrades' glass into glassPos/glassUv, drawn with the windows). */
  private furnish(
    c: Campus, seed: number, add: (g: THREE.BufferGeometry, m: THREE.Material, cast: boolean) => THREE.Mesh,
    merged: (p: THREE.BufferGeometry[]) => THREE.BufferGeometry, steel: THREE.Material,
    glassPos: number[], glassUv: number[],
  ) {
    const concrete: THREE.BufferGeometry[] = [], soil: THREE.BufferGeometry[] = [], wood: THREE.BufferGeometry[] = [];
    const laminate: THREE.BufferGeometry[] = [], dark: THREE.BufferGeometry[] = [], trees: THREE.BufferGeometry[] = [], rails: THREE.BufferGeometry[] = [];
    const up = new THREE.Vector3(0, 1, 0);
    /** A limb from `base` along unit `dir`, `len` long, radius r0 at its foot, r1 at its tip. */
    const limb = (base: THREE.Vector3, dir: THREE.Vector3, len: number, r0: number, r1: number) => {
      trees.push(new THREE.CylinderGeometry(r1, r0, len, 6, 1, true).translate(0, len / 2, 0)
        .applyQuaternion(new THREE.Quaternion().setFromUnitVectors(up, dir)).translate(base.x, base.y, base.z));
    };
    let n = seed;
    const rnd = () => ((n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296);
    for (const f of c.furniture as Furn[]) {
      const ma = (f.a0 + f.a1) / 2, mb = (f.b0 + f.b1) / 2;
      switch (f.kind) {
        case 'rim':
          concrete.push(box(f.a0, f.a1, f.y0, f.y1, f.b0, f.b1));
          break;
        case 'plinth': {
          const r = (f.a1 - f.a0) / 2;
          concrete.push(new THREE.CylinderGeometry(r, r, f.y1, 20).translate(ma, f.y1 / 2, mb));
          concrete.push(new THREE.CylinderGeometry(r * 1.9, r * 0.8, 0.35, 20).translate(ma, f.y1 + 0.175, mb));
          break;
        }
        case 'planter': {
          // A round concrete tub (outside, lip, inside down to the soil) and a dead tree in it, bleached white.
          const R = (f.a1 - f.a0) / 2, h = f.y1, s = h - 0.15;
          concrete.push(new THREE.LatheGeometry([new THREE.Vector2(R, 0), new THREE.Vector2(R, h), new THREE.Vector2(R - 0.12, h), new THREE.Vector2(R - 0.12, s)], 24).translate(ma, 0, mb));
          soil.push(new THREE.CircleGeometry(R - 0.12, 24).rotateX(-Math.PI / 2).translate(ma, s, mb));
          const trunk = 2.6 + rnd() * 1.6, lean = new THREE.Vector3(rnd() - 0.5, 6, rnd() - 0.5).normalize();
          limb(new THREE.Vector3(ma, s - 0.1, mb), lean, trunk, 0.17, 0.07);
          const limbs = 3 + Math.floor(rnd() * 3);
          for (let i = 0; i < limbs; i++) {
            const t = 0.45 + 0.5 * rnd(), ang = (i / limbs) * Math.PI * 2 + rnd();
            const base = new THREE.Vector3(ma, s - 0.1, mb).addScaledVector(lean, trunk * t);
            const dir = new THREE.Vector3(Math.cos(ang), 0.9 + rnd() * 0.8, Math.sin(ang)).normalize(), len = 0.8 + rnd() * 1.1;
            limb(base, dir, len, 0.07, 0.025);
            const tip = base.clone().addScaledVector(dir, len * 0.7);
            limb(tip, new THREE.Vector3(dir.x + rnd() - 0.5, 1, dir.z + rnd() - 0.5).normalize(), 0.5 + rnd() * 0.6, 0.03, 0.01);
          }
          break;
        }
        case 'desk': {
          // White laminate, a dark top a little proud of it.
          laminate.push(box(f.a0, f.a1, 0, f.y1 - 0.05, f.b0, f.b1));
          dark.push(box(f.a0 - 0.04, f.a1 + 0.04, f.y1 - 0.05, f.y1, f.b0 - 0.04, f.b1 + 0.04));
          break;
        }
        case 'bench': {
          // A slatted seat on two steel legs.
          const alongA = f.a1 - f.a0 > f.b1 - f.b0, L = alongA ? f.a1 - f.a0 : f.b1 - f.b0;
          wood.push(box(f.a0, f.a1, f.y1 - 0.07, f.y1, f.b0, f.b1));
          for (const e of [-1, 1]) {
            const p = (alongA ? ma : mb) + e * (L / 2 - 0.3);
            rails.push(alongA ? box(p - 0.04, p + 0.04, 0, f.y1 - 0.07, f.b0 + 0.05, f.b1 - 0.05) : box(f.a0 + 0.05, f.a1 - 0.05, 0, f.y1 - 0.07, p - 0.04, p + 0.04));
          }
          break;
        }
        case 'panel': {
          // A loose wall panel leaning on the glass: its foot ~0.65 m out from the wall, its top against it.
          const alongA = f.a1 - f.a0 > f.b1 - f.b0, side = f.lean ?? 1, H = 2.45, tilt = Math.asin(0.62 / H) * side;
          const wall = alongA ? (side > 0 ? f.b1 : f.b0) : (side > 0 ? f.a1 : f.a0), foot = wall - side * 0.66;
          laminate.push(alongA
            ? new THREE.BoxGeometry(1.2, H, 0.04).translate(0, H / 2, 0).rotateX(tilt).translate(ma, 0, foot)
            : new THREE.BoxGeometry(0.04, H, 1.2).translate(0, H / 2, 0).rotateZ(-tilt).translate(foot, 0, mb));
          break;
        }
      }
    }
    // The balconies: a slab each, a glass balustrade along its open edge, a steel rail on it.
    for (const k of c.balconies) {
      concrete.push(box(k.a0, k.a1, k.y0, k.y1, k.b0, k.b1));
      const alongA = k.a1 - k.a0 > k.b1 - k.b0;
      // The open edge: the one facing the atrium's middle.
      const edge = alongA ? (Math.abs(k.b0) < Math.abs(k.b1) ? k.b0 : k.b1) : (Math.abs(k.a0) < Math.abs(k.a1) ? k.a0 : k.a1);
      const s0 = alongA ? k.a0 : k.b0, s1 = alongA ? k.a1 : k.b1, y0 = k.y1, y1 = k.y1 + BALCONY.rail;
      const v = (sx: number, yy: number) => {
        if (alongA) glassPos.push(sx, yy, edge);
        else glassPos.push(edge, yy, sx);
        glassUv.push(sx, yy);
      };
      v(s0, y0); v(s1, y0); v(s1, y1);
      v(s0, y0); v(s1, y1); v(s0, y1);
      rails.push(alongA ? box(s0, s1, y1, y1 + 0.06, edge - 0.04, edge + 0.04) : box(edge - 0.04, edge + 0.04, y1, y1 + 0.06, s0, s1));
    }
    const mat = (hex: number, rough: number) => new THREE.MeshStandardNodeMaterial({ color: hex, roughness: rough, metalness: 0 });
    if (concrete.length) add(merged(concrete), mat(0xcfc4b3, 0.9), true);
    if (soil.length) add(merged(soil), mat(0x6b4c33, 1), false);
    if (trees.length) add(merged(trees), mat(0xc2b8a8, 0.85), true);
    if (laminate.length) add(merged(laminate), mat(0xe6dfd2, 0.45), true);
    if (dark.length) add(merged(dark), mat(0x3a322b, 0.5), true);
    if (wood.length) add(merged(wood), mat(0x6b4a2e, 0.7), true);
    if (rails.length) add(merged(rails), steel, true);
  }

  private drop() {
    if (!this.group) return;
    this.root.remove(this.group);
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.geometry.dispose();
        (m.material as THREE.Material).dispose();
      }
    });
    this.group = null;
    this.casters = [];
  }

  update(camera: THREE.Camera, dt: number) {
    const c = this.c;
    if (!c) return;
    const cam = camera.position;
    const d = Math.hypot(c.x - cam.x, c.z - cam.z);
    if (!this.group && d < BUILD_R) this.root.add((this.group = this.build(c)));
    else if (this.group && d > BUILD_R + DROP_SLACK) this.drop();
    for (const m of this.casters) m.castShadow = d < SHADOW_R;
    this.updateGlint(camera, d, dt);
  }

  /** The glint: as off a vertical mirror the size of each face (the panes are tilted every which way, so the beam is
   *  broad), towards the camera when the sun's reflection off a face points its way. */
  private updateGlint(camera: THREE.Camera, d: number, dt: number) {
    const c = this.c!, cam = camera.position, sun = sunDirection.value;
    let best = 0, face: { n: THREE.Vector3; mid: THREE.Vector3 } | null = null;
    if (sun.y > 0 && d > GLINT_NEAR[0]) {
      const sl = Math.hypot(sun.x, sun.z);
      for (const f of this.faces) {
        const nl = Math.hypot(f.n.x, f.n.z), nx = f.n.x / nl, nz = f.n.z / nl;
        const sx = sun.x / sl, sz = sun.z / sl, ns = nx * sx + nz * sz;
        if (ns <= 0) continue; // the sun is behind this face
        // The sun's light reflected (in plan) off the face, and the way to the camera from it.
        const rx = -sx + 2 * ns * nx, rz = -sz + 2 * ns * nz;
        let vx = cam.x - f.mid.x, vz = cam.z - f.mid.z;
        const vl = Math.hypot(vx, vz);
        vx /= vl;
        vz /= vl;
        if (vx * nx + vz * nz <= 0) continue; // the camera is behind it
        const s = Math.pow(Math.max(0, rx * vx + rz * vz), GLINT_TIGHT) * Math.min(1, sun.y * 12);
        if (s > best) {
          best = s;
          face = f;
        }
      }
    }
    best *= THREE.MathUtils.smoothstep(d, GLINT_NEAR[0], GLINT_NEAR[1]);
    // Hidden behind the dunes? Checked now and then along the line to the pyramid's upper part.
    this.sinceSight += dt;
    if (best > 0.01 && face && this.sinceSight > SIGHT_EVERY) {
      this.sinceSight = 0;
      const tx = face.mid.x, tz = face.mid.z, ty = c.y + ATRIUM.h + ATRIUM.pyramid * 0.6;
      const len = Math.hypot(tx - cam.x, tz - cam.z);
      this.seen = true;
      for (let s = SIGHT_STEP; s < len - 150; s += SIGHT_STEP) {
        const k = s / len, x = cam.x + (tx - cam.x) * k, z = cam.z + (tz - cam.z) * k;
        if (heightAt(x, z) > cam.y + (ty - cam.y) * k) {
          this.seen = false;
          break;
        }
      }
    }
    const shown = face && this.seen ? best : 0;
    this.strength.value += (shown - this.strength.value) * Math.min(1, dt * 4);
    this.glint.visible = this.strength.value > 0.005 && face !== null;
    if (!this.glint.visible || !face) return;
    // At the face, or (beyond the far plane) on the line to it, sized to stay a few pixels across.
    const g = this.glint.position.set(face.mid.x, c.y + ATRIUM.h + ATRIUM.pyramid * 0.45, face.mid.z).sub(cam);
    const far = g.length(), k = Math.min(1, GLINT_AT / far);
    g.multiplyScalar(k).add(cam);
    this.glint.scale.setScalar(Math.max(10, far * k * GLINT_SIZE));
    this.glint.quaternion.copy(camera.quaternion);
    this.glint.updateMatrix();
    this.glint.updateMatrixWorld();
  }
}
