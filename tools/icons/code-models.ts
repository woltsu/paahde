// Dev-only page (vite dev serves it; not in the build): flattens the models built in code (the wrench, the mace, the carried
// crash-site machines, the beacon, the light pole, the tarp, the cart at each level) into triangles and flat materials for tools/icons/render.py to render as icons.
// `window.dump()` resolves to { kind: { tris: number[], mats: [...], mat: number[] } } (positions in metres, Y-up).
import * as THREE from 'three/webgpu';
import { wrenchModel } from '../../src/models/wrench.ts';
import { maceModel } from '../../src/models/mace.ts';
import { buildJunk } from '../../src/teardown/junk.ts';
import { beaconModel, LENS } from '../../src/world/beacons.ts';
import { lightPoleModel, POLE_LENS } from '../../src/world/lightPoles.ts';
import { BEACON_COLORS } from '../../shared/placed.ts';
import { tarpModel } from '../../src/world/tarps.ts';
import { CartView } from '../../src/world/carts.ts';
import { CART } from '../../shared/cart.ts';
import { heightAt } from '../../shared/terrain.ts';
import type { JunkKind } from '../../shared/salvage.ts';

/** The carried machines (shared/items.ts), at a fixed seed and level so the icon never changes. */
const MACHINES: JunkKind[] = ['robot_arm', 'control_cabinet', 'winch', 'solenoid_valve', 'beacon'];

const WHITE = new THREE.Color(0xffffff);

type Mat = { color: number; rough: number; metal: number; emit: number };

function flatten(root: THREE.Object3D) {
  root.updateMatrixWorld(true);
  const mats: Mat[] = [];
  const key = new Map<string, number>();
  const tris: number[] = [];
  const mat: number[] = [];
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const c = new THREE.Color();
  const matOf = (spec: Mat) => {
    const k = JSON.stringify(spec);
    if (!key.has(k)) { key.set(k, mats.length); mats.push(spec); }
    return key.get(k)!;
  };
  root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const src = mesh.material as THREE.MeshStandardMaterial;
    if (src.visible === false || (src.transparent && src.opacity < 0.3)) return;
    const em = src.emissive ? src.emissive.r + src.emissive.g + src.emissive.b : 0;
    const spec: Mat = { color: src.color?.getHex() ?? 0x888888, rough: src.roughness ?? 0.6, metal: src.metalness ?? 0, emit: em > 0.1 ? 1 : 0 };
    const mi = matOf(spec);
    const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry;
    const pos = g.attributes.position;
    // Vertex colours (the beacon): each triangle its first corner's colour.
    const col = src.vertexColors ? g.attributes.color : undefined;
    const inst = (mesh as THREE.InstancedMesh).isInstancedMesh ? (mesh as THREE.InstancedMesh).count : 1;
    for (let n = 0; n < inst; n++) {
      m.copy(mesh.matrixWorld);
      if (inst > 1 || (mesh as THREE.InstancedMesh).isInstancedMesh) {
        const im = new THREE.Matrix4();
        (mesh as THREE.InstancedMesh).getMatrixAt(n, im);
        m.multiply(im);
      }
      for (let i = 0; i + 2 < pos.count; i += 3) {
        for (let j = 0; j < 3; j++) {
          v.fromBufferAttribute(pos, i + j).applyMatrix4(m);
          tris.push(+v.x.toFixed(5), +v.y.toFixed(5), +v.z.toFixed(5));
        }
        // (three.js draws a vertex colour times the material's colour: the cart's rag and lid stripe are dyed so.)
        mat.push(col ? matOf({ ...spec, color: c.fromBufferAttribute(col, i).multiply(src.color ?? WHITE).getHex() }) : mi);
      }
    }
  });
  return { tris, mats, mat };
}

(window as unknown as { dump: () => Promise<unknown> }).dump = async () => {
  const out: Record<string, unknown> = {};
  out.wrench = flatten(wrenchModel().obj);
  // The mace stood up like the wrench (its shaft is +Z, along a gun's bore): head up.
  const mace = maceModel().obj;
  mace.rotation.x = -Math.PI / 2;
  out.scrap_mace = flatten(mace);
  const junks = MACHINES.map((k) => [k, buildJunk(k, 7)] as const);
  // The parts inside are loaded glTFs: give them time to arrive.
  await new Promise((r) => setTimeout(r, 4000));
  for (const [k, j] of junks) out[k] = flatten(j.root);
  // The beacon with its lens lit in its first colour.
  const beacon = beaconModel();
  const lens = beacon.getObjectByName(LENS) as THREE.Mesh;
  lens.material = new THREE.MeshStandardMaterial({ color: BEACON_COLORS[0], emissive: BEACON_COLORS[0] });
  out.beacon_light = flatten(beacon);
  // The light pole with its floodlight lit.
  const pole = lightPoleModel();
  (pole.getObjectByName(POLE_LENS) as THREE.Mesh).material = new THREE.MeshStandardMaterial({ color: 0xffe2b8, emissive: 0xffe2b8 });
  out.light_pole = flatten(pole);
  // The tarp on level sand, the high corner at the back.
  out.tarp = flatten(tarpModel(0, 0, 0, 0, 0, true));
  // The cart as the game draws it (src/world/carts.ts): packed (level 0), and unfolded at each level the build menu raises
  // it to: the shade (1) with its canopy up but without the guy lines and stakes (they'd only shrink it in its frame), the
  // workshop (2) without the canopy and its poles (the work lamps on them), so its benches fill the frame and read.
  for (const [kind, level] of [['cart', 0], ['cart_shade', 1], ['cart_workshop', 2]] as const) {
    const scene = new THREE.Scene();
    const view = new CartView(scene);
    const v = { id: 1, kind: CART, x: 0, y: heightAt(0, 0), z: 0, heading: 0, up: true, parts: [], open: level > 0, level };
    view.update(0, [v], [], v);
    await new Promise((r) => setTimeout(r, 1500)); // (the glb)
    view.update(10, [v], [], v);
    const canvas = scene.getObjectByName('canopy_canvas');
    canvas?.parent?.children.forEach((o) => {
      if (level > 1 || !['canopy_canvas', 'canopy_skirt', 'canopy_skirt_rolls'].includes(o.name)) o.visible = false;
    });
    if (level > 1) for (const n of ['pole_a', 'pole_b']) scene.getObjectByName(n)!.visible = false;
    out[kind] = flatten(scene);
  }
  return out;
};
