// The sun in the post pass (src/render/post.ts): how much of its disc the scene leaves visible, and the glare, streaks,
// starburst, ghosts and halo ring it throws (all analytic, relative to where it is on screen).
import * as THREE from 'three/webgpu';
import { Fn, abs, atan, cos, exp, float, length, mix, pow, saturate, smoothstep, step, uv, vec2, vec3 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import type { F, N, V2 } from './nodes.ts';

/** Sun tint used for veiling glare and flares (linear). */
const GLARE_TINT = new THREE.Color(1.0, 0.5, 0.2);

/** Where the sun is (Post sets these each frame): its uv, 1 when in front of the camera (fading out as it leaves the
 *  screen), its disc radius in uv-y units, the screen's aspect, and how directly we stare into it (0..1). */
export type SunOnScreen = { sunUV: V2; sunOnScreen: F; sunRadiusUV: F; aspect: F; stare: F };

/** The sun's flare, given the scene's depth (players and dunes hide it). */
export function sunFlare({ sunUV, sunOnScreen, sunRadiusUV, aspect, stare }: SunOnScreen, depth: { sample(p: Node<'vec2'>): Node<'vec4'> }): N {
  // --- Sun visibility: fraction of depth taps around the sun that see sky (players and dunes occlude).
  const sunVis = Fn(() => {
    let acc: F = float(0);
    const taps: [number, number][] = [[0, 0], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6], [0.42, 0.42], [-0.42, 0.42], [0.42, -0.42], [-0.42, -0.42]];
    for (const [x, y] of taps) {
      const o = vec2(x, y).mul(sunRadiusUV).mul(vec2(float(1).div(aspect), 1));
      acc = acc.add(step(0.99999, depth.sample(sunUV.add(o)).r));
    }
    return acc.div(taps.length).mul(sunOnScreen);
  })();

  // --- Sun glare, streaks, starburst, ghosts and halo ring (all analytic, relative to sunUV).
  return Fn(() => {
    const p = uv();
    const d2 = p.sub(sunUV).mul(vec2(aspect, 1));
    const dist = length(d2);
    const tint = vec3(GLARE_TINT.r, GLARE_TINT.g, GLARE_TINT.b);
    // Wide veiling glare (scales with how directly we stare) + tight hot bloom core.
    const veil = pow(saturate(float(1).sub(dist.mul(0.75))), 2.5).mul(stare.mul(0.35).add(0.05));
    const core = exp(dist.div(sunRadiusUV).mul(-1.6)).mul(0.5);
    // Anamorphic horizontal streak.
    const streak = exp(abs(d2.y).mul(-260)).mul(exp(abs(d2.x).mul(-2.2))).mul(1.6);
    // Starburst rays.
    const ang = atan(d2.y, d2.x);
    const rays = pow(abs(cos(ang.mul(7).add(0.4))), 30).add(pow(abs(cos(ang.mul(11).add(1.3))), 60).mul(0.6));
    const burst = rays.mul(exp(dist.div(sunRadiusUV).mul(-0.4))).mul(0.45);
    // Halo ring (ice-halo-ish, warm with a faint chromatic edge).
    const ringR = float(0.34);
    const ringW = float(0.018);
    const ring = vec3(
      exp(pow(dist.sub(ringR.sub(0.006)).div(ringW), 2).negate()),
      exp(pow(dist.sub(ringR).div(ringW), 2).negate()),
      exp(pow(dist.sub(ringR.add(0.008)).div(ringW), 2).negate()),
    ).mul(vec3(1.0, 0.7, 0.4)).mul(0.15);
    // Ghosts mirrored through the screen centre.
    let ghosts: N = vec3(0);
    const gs: [number, number, number, [number, number, number]][] = [
      [0.45, 0.05, 0.25, [1.0, 0.55, 0.25]],
      [0.7, 0.025, 0.4, [1.0, 0.8, 0.45]],
      [1.15, 0.09, 0.12, [0.9, 0.45, 0.2]],
      [1.45, 0.04, 0.25, [1.0, 0.65, 0.35]],
      [1.9, 0.14, 0.07, [0.8, 0.5, 0.3]],
    ];
    for (const [t, r, k, c] of gs) {
      const gp = mix(sunUV, vec2(1, 1).sub(sunUV), t);
      const gd = length(p.sub(gp).mul(vec2(aspect, 1)));
      const disc = smoothstep(r, r * 0.6, gd).add(smoothstep(r * 0.15, 0, abs(gd.sub(r))).mul(0.6));
      ghosts = ghosts.add(vec3(...c).mul(disc.mul(k)));
    }
    const local = core.add(streak).add(burst).mul(tint).add(ring).add(ghosts.mul(0.5));
    return tint.mul(veil.mul(1.4)).add(local).mul(sunVis);
  })();
}
