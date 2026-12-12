// The weather's dust in the post pass (src/render/post.ts): each pixel's view ray, clipped to the scene depth (and in a
// shelter to where it gets out), marched through the sandstorms and the front (src/render/storm.ts), the sand vortex
// (src/render/vortex.ts, marched in its own pass) and poison gas (src/render/gas.ts). Out: the dust's colour,
// premultiplied by how much it covers, and how much of the scene still shows through.
import { Fn, dot, exp, float, fract, max, min, mix, normalize, sin, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { hazeColorFor, hazeDensity, indoorHutMax, indoorHutMin, indoorSurface, stormIndoors } from '../world/env.ts';
import { STORM_K, marchFront, marchStorms } from './storm.ts';
import { addVortex, type vortexPass } from './vortex.ts';
import { gasLight, marchGas } from './gas.ts';
import type { F, N, V4 } from './nodes.ts';

/** What the camera sees with: its uniforms (set each frame by Post) and the scene pass's view-space depth. */
export type View = {
  projInv: { mul(v: V4): V4 };
  camWorld: { mul(v: V4): V4 };
  camPos: N;
  viewZ: F;
};

/** One pixel's view ray as the dust marches see it (inside the dust pass's Fn): where it starts and goes, where it
 *  hits the scene and gets out of a shelter, its jitter, and the accumulators the marches add to (variables): optical
 *  depth, optical-depth-weighted brightness, the optical depth those weights add up to, and where the dust starts. */
export type DustRay = {
  camPos: N; dir: N; tScene: F; tOut: F; jitter: F;
  tau: F; lit: F; seen: F; first: F;
};

/** The dust pass: rgb the dust (premultiplied), w how much of the scene shows through it. `glow`: the lights' glow
 *  target (glowsThroughDust), added back in front of the vortex; `dustLit`: lit storm dust's colour (dustLight). */
export function dust(view: View, glow: { sample(p: Node<'vec2'>): V4 }, vortex: ReturnType<typeof vortexPass>, dustLit: N): V4 {
  const { projInv, camWorld, camPos, viewZ } = view;
  const gasLit = gasLight();
  return Fn(() => {
    const p = uv();
    const ndc = vec4(p.x.mul(2).sub(1), float(1).sub(p.y.mul(2)), 1, 1);
    const v = projInv.mul(ndc);
    const dv = normalize(v.xyz.div(v.w));
    // As variables: the columns and the front both use these, and nodes first built inside one's If stay there.
    const dir = normalize(camWorld.mul(vec4(dv, 0)).xyz).toVar();
    const tScene = viewZ.div(dv.z).toVar(); // both negative: distance along the ray
    const tau = float(0).toVar();
    const lit = float(0).toVar(); // optical-depth-weighted brightness of the dust seen
    const seen = float(0).toVar(); // the optical depth those weights add up to
    const first = float(1e9).toVar(); // where the dust starts, for the haze in front of it
    const vxTau = float(0).toVar(); // the vortex's share of tau (the lights' glow shows in front of it)
    const jitter = fract(sin(dot(p.mul(vec2(911.3, 577.7)), vec2(12.9898, 78.233))).mul(43758.5453)).toVar();
    // In a shelter the dust only starts where the ray gets out: up past the sand's surface (the stairwell) and out
    // of the entrance hut (its door). Rays that end on the walls never get there.
    const ly = camPos.y.sub(indoorSurface);
    const rising = dir.y.greaterThan(1e-4);
    const tSurf = ly.greaterThanEqual(0).select(float(0), rising.select(ly.negate().div(max(dir.y, 1e-4)), float(1e9)));
    // Leaving the hut (and the stairwell under it, open below): the far side of its box along the ray.
    const inv = vec3(1).div(dir.add(vec3(dir.x.greaterThanEqual(0).select(1e-6, -1e-6), dir.y.greaterThanEqual(0).select(1e-6, -1e-6), dir.z.greaterThanEqual(0).select(1e-6, -1e-6))));
    const ta = indoorHutMin.sub(camPos).mul(inv);
    const tb = indoorHutMax.sub(camPos).mul(inv);
    const tNear = max(max(min(ta.x, tb.x), min(ta.y, tb.y)), min(ta.z, tb.z));
    const tFar = min(min(max(ta.x, tb.x), max(ta.y, tb.y)), max(ta.z, tb.z));
    const tHut = tFar.greaterThan(max(tNear, 0)).select(tFar, float(0));
    const tOut = max(tSurf, tHut).mul(stormIndoors).toVar();
    const ray: DustRay = { camPos, dir, tScene, tOut, jitter, tau, lit, seen, first };
    marchStorms(ray);
    marchFront(ray);
    // The sand vortex: marched at reduced resolution in its own pass (vortexPass), added in here.
    addVortex(ray, vortex, vxTau);
    const { gTau, gLit, gSeen } = marchGas(ray);
    const trans = exp(tau.add(gTau).mul(-STORM_K));
    // Lit dust: diffused sun on the sand colour plus the haze; far storms fade into the haze like dunes.
    const shade = lit.div(max(seen, 1e-4));
    const dustCol = dustLit.mul(shade);
    // The gas: a sickly yellow-green in whatever light there is, with a faint glow of its own so it reads at night.
    const gas = gasLit.mul(gLit.div(max(gSeen, 1e-4)));
    const both = dustCol.mul(seen).add(gas.mul(gSeen)).div(max(seen.add(gSeen), 1e-4));
    const far = float(1).sub(exp(first.mul(hazeDensity).negate()));
    // Premultiplied by how much it covers. The lights' glow is in the scene behind all the dust; taken as in front of
    // the vortex (they're near, it's vast), it gets back what the vortex took from it.
    const lights = glow.sample(p).rgb.mul(exp(tau.sub(vxTau).add(gTau).mul(-STORM_K)).sub(trans));
    return vec4(mix(both, hazeColorFor(dir), far.mul(0.35)).mul(float(1).sub(trans)).add(lights), trans);
  })();
}
