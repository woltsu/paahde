// The post pass's last step (src/render/post.ts): grade linear HDR, tone map it (src/render/tone.ts), then what the
// screen itself does: vignette, heatstroke, choking, poison gas, fainting, death's grey, and film grain.
import * as THREE from 'three/webgpu';
import { abs, dot, float, fract, length, max, mix, mx_noise_float, pow, renderOutput, saturate, sin, smoothstep, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import { choking, deathGrade, fainting, gassed, heatstroke, stormHere, time } from '../world/env.ts';
import { toneMap } from './tone.ts';
import type { F, N, V4 } from './nodes.ts';

/** The grade's tunables (the art bench, src/artBench.ts, sets them live). Colours are linear. */
export const grade = {
  /** On top of the eye adaptation: the overall brightness. */
  exposure: uniform(1),
  /** Warm white balance, a gain per channel. */
  balance: uniform(new THREE.Color(1.06, 0.98, 0.86)),
  /** Rust lift added in the shadows (never grey/blue blacks), fading out by a quarter of white. */
  lift: uniform(new THREE.Color(0.03, 0.009, 0.002)),
  /** Saturation, 1 unchanged (AgX desaturates; the default pushes the orange back). */
  saturation: uniform(1.18),
  /** Contrast before the tone curve, a power about mid-grey (0.18): 1 unchanged. */
  contrast: uniform(1),
  /** How dark the corners get, 0 none. */
  vignette: uniform(0.28),
  /** Film grain strength (a sandstorm at the eye adds to it). */
  grain: uniform(0.028),
};

/** In the post pass's composite (inside its Fn): linear HDR `c` graded, tone mapped and finished, as the output colour.
 *  `exposure` is the eye's adaptation; `motion` and `grain` the comfort settings' scales. */
export function finish(c: N, exposure: F, aspect: F, motion: F, grain: F): V4 {
  c = c.mul(exposure).mul(grade.exposure);
  // Warm white balance and a rust lift in the shadows (never grey/blue blacks).
  c = c.mul(grade.balance as unknown as N);
  const lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = c.add((grade.lift as unknown as N).mul(saturate(float(1).sub(lum.mul(4)))));
  // Saturation boost (AgX desaturates; push the orange back).
  c = mix(vec3(lum), c, grade.saturation);
  c = max(c, vec3(0));
  c = pow(c.div(0.18), vec3(grade.contrast)).mul(0.18);
  let o: N = renderOutput(vec4(toneMap(c), 1), THREE.NoToneMapping, THREE.SRGBColorSpace).rgb;
  // Vignette.
  const p = uv();
  const v = length(p.sub(0.5).mul(vec2(aspect.mul(0.8), 1)));
  o = o.mul(mix(float(1), float(1).sub(grade.vignette), smoothstep(0.45, 1.05, v)));
  // Heatstroke: colour drains towards a hot red and a pulsing blood-red vignette closes in, the
  // pulse quickening as the meter fills.
  const hs = heatstroke;
  const beat = pow(abs(sin(time.mul(hs.mul(2.2).add(2.6)))), 6).mul(motion);
  const ol = dot(o, vec3(0.2126, 0.7152, 0.0722));
  o = mix(o, vec3(ol).mul(vec3(1.25, 0.72, 0.55)), hs.mul(0.4));
  const ragged = v.add(mx_noise_float(vec3(p.sub(0.5).mul(vec2(aspect, 1)).mul(2.5), time.mul(0.4))).mul(0.06));
  const edge = smoothstep(mix(float(0.62), float(0.18), hs), 1.0, ragged);
  o = mix(o, vec3(0.32, 0.015, 0.005), saturate(edge.mul(hs).mul(beat.mul(0.25).add(0.8)).mul(1.15)));
  // Choking in a storm front: the light dims and a dark, ragged dust-brown closes in from the edges, over the
  // whole view, until it goes black as you die.
  const ch = choking;
  o = o.mul(float(1).sub(ch.mul(0.35)));
  const cEdge = smoothstep(mix(float(0.7), float(-0.15), ch), mix(float(1), float(0.3), ch), ragged);
  o = mix(o, vec3(0.07, 0.04, 0.02), saturate(cEdge.mul(ch).mul(1.3)));
  o = o.mul(float(1).sub(smoothstep(0.75, 1, ch)));
  // Breathing poison gas: the whole view slowly darkens, a sick dark green closing in from the edges, black at death.
  const gs = gassed;
  o = o.mul(float(1).sub(gs.mul(0.6)));
  const gEdge = smoothstep(mix(float(0.75), float(-0.2), gs), mix(float(1), float(0.25), gs), ragged);
  o = mix(o, vec3(0.012, 0.02, 0.006), saturate(gEdge.mul(gs).mul(1.3)));
  o = o.mul(float(1).sub(smoothstep(0.8, 1, gs)));
  // Fainting of heatstroke (meter full): the same darkening, a scorched blood-dark closing in, black at death.
  const ft = fainting;
  o = o.mul(float(1).sub(ft.mul(0.6)));
  const fEdge = smoothstep(mix(float(0.75), float(-0.2), ft), mix(float(1), float(0.25), ft), ragged);
  o = mix(o, vec3(0.03, 0.004, 0.002), saturate(fEdge.mul(ft).mul(1.3)));
  o = o.mul(float(1).sub(smoothstep(0.8, 1, ft)));
  // Dead: grey, with the contrast pushed (the pivot a little under mid-grey keeps the sand from blowing out).
  const dl = dot(o, vec3(0.2126, 0.7152, 0.0722));
  o = mix(o, vec3(saturate(dl.sub(0.42).mul(1.6).add(0.42))), deathGrade);
  // Film grain.
  const g = fract(sin(dot(p.mul(vec2(1237.1, 913.7)).add(fract(time.mul(13.37))), vec2(12.9898, 78.233))).mul(43758.5453));
  o = o.add(g.sub(0.5).mul(stormHere.mul(0.05).add(grade.grain)).mul(grain));
  return vec4(o, 1);
}
