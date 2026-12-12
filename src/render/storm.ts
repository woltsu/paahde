// Sandstorm dust in the post pass (shared/storm.ts): the storm columns and the mega-storm front, marched along the view
// ray (src/render/dust.ts gathers them), the sun's light through them on the CPU, and the grit flying at the eye.
import * as THREE from 'three/webgpu';
import { If, abs, dot, exp, float, length, log, max, min, mix, mx_noise_float, normalize, saturate, smoothstep, sqrt, uv, vec2, vec3, vec4 } from 'three/tsl';
import { EDGE, FRONT_CALM_IN, FRONT_CALM_OUT, FRONT_TAIL, FRONT_WALL } from '../../shared/storm.ts';
import { hazeColor, stormCalm, stormDiscs, stormFront, stormFrontEnv, stormGround, stormHere, sunColor, time, windDir, windDrift } from '../world/env.ts';
import type { DustRay } from './dust.ts';
import type { F, N, V4 } from './nodes.ts';

/** Sandstorm dust: extinction per metre at full strength (~20 m to see 95% lost), how fast it thins
 *  upwards (m), and march steps through each storm. */
export const STORM_K = 0.15;
const STORM_H = 60;
const STORM_STEPS = 6;
/** The dust frays out to this many storm radii (the gameplay strength ends at 1). */
const STORM_OUTER = 1.3;
/** Dense core out to this fraction of the radius, and how thick it is (×STORM_K): ~15 m to see in its middle. */
const STORM_CORE = EDGE * 0.75;
const STORM_THICK = 1.3;
/** Mega-storm front dust: how fast it thins upwards (m; the head of the wall stands up to FRONT_HEAD times
 *  taller), how far (m) its billows reach out ahead of the leading edge, how far past where a ray enters it is
 *  marched (opaque long before), and the steps (closer together near the eye). */
const FRONT_H = 55;
const FRONT_HEAD = 2.5;
const FRONT_FRAY = 60;
const FRONT_REACH = 700;
const FRONT_STEPS = 8;
/** How bright the front's dust is next to a column's. */
const FRONT_LIT = 0.6;
/** How much thicker the front's dust is than a column's: inside it you see 3–10 m. */
const FRONT_THICK = 4;

/** The colour of lit storm dust: diffused sun on the sand colour plus the haze. */
export function dustLight(): N {
  return (sunColor as unknown as N).mul(vec3(0.5, 0.3, 0.16)).mul(0.17).add((hazeColor as unknown as N).mul(0.15));
}

/** How much sunlight gets through the sandstorms along the sun ray from `o`, 0..1: the shader's dust
 *  (marchStorms, marchFront) marched on the CPU, with the billows averaged out. */
export function sunThroughDust(o: THREE.Vector3, sd: THREE.Vector3): number {
  const ground = stormGround.value;
  const gs = [ground.x, ground.y, ground.z, ground.w];
  let tau = 0;
  stormDiscs.forEach((u, i) => {
    const disc = u.value;
    if (disc.w <= 0) return;
    const R = disc.z * STORM_OUTER;
    const ox = o.x - disc.x, oz = o.z - disc.y;
    const a = Math.max(sd.x * sd.x + sd.z * sd.z, 1e-6);
    const b = ox * sd.x + oz * sd.z;
    const h = b * b - a * (ox * ox + oz * oz - R * R);
    if (h <= 0) return;
    const t0 = Math.max((-b - Math.sqrt(h)) / a, 0);
    const top = (gs[i] + STORM_H * 3 - o.y) / Math.max(sd.y, 1e-4);
    const t1 = Math.min((-b + Math.sqrt(h)) / a, top);
    if (t1 <= t0) return;
    const n = 16, dt = (t1 - t0) / n;
    for (let k = 0; k < n; k++) {
      const t = t0 + dt * (k + 0.5);
      const r = Math.hypot(ox + sd.x * t, oz + sd.z * t) / disc.z;
      const fade = 1 - THREE.MathUtils.smoothstep(r, STORM_CORE, STORM_OUTER);
      const hh = Math.max(o.y + sd.y * t - gs[i], 0);
      const up = Math.exp(-hh / STORM_H) * (1 - THREE.MathUtils.smoothstep(hh, STORM_H, STORM_H * 3));
      tau += disc.w * fade * fade * up * 0.7 * STORM_THICK * dt;
    }
  });
  // The front: the sun ray marched out to FRONT_REACH through the slab (billows averaged out).
  const f = stormFront.value, fe = stormFrontEnv.value;
  const cv = stormCalm.value;
  const calmAt = (x: number, z: number) => cv.z ? THREE.MathUtils.smoothstep(Math.hypot(x - cv.x, z - cv.y), FRONT_CALM_IN, FRONT_CALM_OUT) : 1;
  if (fe.x > 0) {
    const top = (fe.y + FRONT_H * FRONT_HEAD * 2.5 - o.y) / Math.max(sd.y, 1e-4);
    const n = 16, len = Math.min(FRONT_REACH, top), dt = len / n;
    for (let k = 0; k < n; k++) {
      const t = dt * (k + 0.5);
      const u = f.z - ((o.x + sd.x * t) * f.x + (o.z + sd.z * t) * f.y);
      const wall = THREE.MathUtils.smoothstep(u, -FRONT_FRAY, FRONT_WALL) * (1 - THREE.MathUtils.smoothstep(u, f.w - FRONT_TAIL, f.w))
        * calmAt(o.x + sd.x * t, o.z + sd.z * t);
      const H = FRONT_H * (1 + (FRONT_HEAD - 1) * Math.exp(-Math.max(u, 0) / 300));
      const hh = Math.max(o.y + sd.y * t - fe.y, 0);
      tau += fe.x * wall * Math.exp(-hh / H) * 0.7 * dt;
    }
  }
  return Math.exp(-STORM_K * tau);
}

/** Each storm (shared/storm.ts) is a dust column, a vertical cylinder whose dust fades out towards its rim and thins
 *  upwards. The view ray is clipped to the cylinder and to the scene depth, and marched in a few jittered steps with a
 *  billowing noise, so from outside a storm reads as a thick rolling wall and from inside as dust fog ~25 m deep. */
export function marchStorms(ray: DustRay) {
  const { camPos, dir, tScene, tOut, jitter, tau, lit, seen, first } = ray;
  const ground = [stormGround.x, stormGround.y, stormGround.z, stormGround.w];
  stormDiscs.forEach((disc, i) => {
    If(disc.w.greaterThan(0), () => {
      const oc = camPos.xz.sub(disc.xy);
      const a = max(dot(dir.xz, dir.xz), 1e-6);
      const b = dot(oc, dir.xz);
      const R = disc.z.mul(STORM_OUTER);
      const c = dot(oc, oc).sub(R.mul(R));
      const h = b.mul(b).sub(a.mul(c));
      If(h.greaterThan(0), () => {
        const sq = sqrt(h);
        const t0 = max(b.negate().sub(sq).div(a), tOut);
        // Rays climbing out of the dust: stop where it has thinned to ~5% (3 STORM_H up).
        const top = ground[i].add(STORM_H * 3).sub(camPos.y).div(max(dir.y, 1e-4));
        const t1 = min(min(b.negate().add(sq).div(a), tScene), top);
        If(t1.greaterThan(t0), () => {
          first.assign(min(first, t0));
          // Steps closer together near where the ray goes in: from inside, the few metres you can see.
          const len = t1.sub(t0);
          for (let k = 0; k < STORM_STEPS; k++) {
            const f = jitter.add(k).div(STORM_STEPS);
            const t = t0.add(len.mul(f.mul(f)));
            const dt = len.mul((2 * k + 1) / (STORM_STEPS * STORM_STEPS));
            const q = camPos.add(dir.mul(t));
            const w = vec3(q.x.sub(windDrift.x.mul(1.5)), q.y.mul(1.6).sub(time.mul(4)), q.z.sub(windDrift.y.mul(1.5)));
            const n = mx_noise_float(w.mul(0.035));
            // Soft, ragged rim: density tapers from well inside the core out past the radius (the
            // billows push the edge in and out), so the column frays into the air instead of ending.
            const r = length(q.xz.sub(disc.xy)).div(disc.z).add(n.mul(0.18));
            const fade = float(1).sub(smoothstep(STORM_CORE, STORM_OUTER, r));
            const rim = fade.mul(fade);
            // Thins upwards, and the last of it fades out before the march stops at the top.
            const h = max(q.y.sub(ground[i]), 0);
            const up = exp(h.div(-STORM_H)).mul(float(1).sub(smoothstep(STORM_H, STORM_H * 3, h.mul(n.mul(0.25).add(1)))));
            const billow = saturate(n.mul(0.9).add(0.7));
            const d = disc.w.mul(rim).mul(up).mul(billow).mul(dt).mul(STORM_THICK);
            // Shaded by the dust actually seen (weighted by what gets through), as the front's.
            const ds = d.mul(exp(tau.mul(-STORM_K)));
            tau.addAssign(d);
            // Billows catch the light; the low, thick dust at the foot of the wall is in its own shade.
            lit.addAssign(ds.mul(n.mul(0.45).add(0.75)).mul(float(1.25).sub(up.mul(0.6))));
            seen.addAssign(ds);
          }
        });
      });
    });
  });
}

/** The mega-storm front (shared/storm.ts): a slab of dust across the whole world behind its leading edge, a tall
 *  rolling wall from ahead (its head stands higher than the dust behind) and dust fog inside. Marched out to
 *  FRONT_REACH past where the ray enters, in steps that widen with distance. */
export function marchFront(ray: DustRay) {
  const { camPos, dir, tScene, tOut, jitter, tau, lit, seen, first } = ray;
  If(stormFrontEnv.x.greaterThan(0), () => {
    const fd = stormFront.xy;
    const a0 = dot(camPos.xz, fd);
    const ad = dot(dir.xz, fd);
    const inv = float(1).div(ad.greaterThanEqual(0).select(max(ad, 1e-5), min(ad, -1e-5)));
    const ta = stormFront.z.sub(stormFront.w).sub(a0).mul(inv);
    const tb = stormFront.z.add(FRONT_FRAY).sub(a0).mul(inv);
    const t0 = max(min(ta, tb), tOut);
    const top = stormFrontEnv.y.add(FRONT_H * FRONT_HEAD * 2.5).sub(camPos.y).div(max(dir.y, 1e-4));
    const t1 = min(min(min(max(ta, tb), tScene), top), t0.add(FRONT_REACH));
    If(t1.greaterThan(t0), () => {
      first.assign(min(first, t0));
      const len = t1.sub(t0);
      for (let k = 0; k < FRONT_STEPS; k++) {
        const f = jitter.add(k).div(FRONT_STEPS);
        const t = t0.add(len.mul(f.mul(f)));
        const dt = len.mul((2 * k + 1) / (FRONT_STEPS * FRONT_STEPS));
        const q = camPos.add(dir.mul(t));
        const w = vec3(q.x.sub(windDrift.x.mul(3)), q.y.mul(1.3).sub(time.mul(7)), q.z.sub(windDrift.y.mul(3)));
        const n = mx_noise_float(w.mul(0.011)).mul(0.6).add(mx_noise_float(w.mul(0.035)).mul(0.4));
        // How far behind the leading edge, the billows pushing it in and out.
        const u = stormFront.z.sub(dot(q.xz, fd)).add(n.mul(FRONT_FRAY));
        // Round where players arrive it never blows (shared/storm.ts frontCalm): the wall parts round it.
        const calm = mix(float(1), smoothstep(FRONT_CALM_IN, FRONT_CALM_OUT, length(q.xz.sub(stormCalm.xy))), stormCalm.z);
        const wall = smoothstep(-FRONT_FRAY, FRONT_WALL, u).mul(float(1).sub(smoothstep(stormFront.w.sub(FRONT_TAIL), stormFront.w, u))).mul(calm);
        const H = exp(max(u, 0).div(-300)).mul(FRONT_H * (FRONT_HEAD - 1)).add(FRONT_H);
        const h = max(q.y.sub(stormFrontEnv.y), 0);
        // A crisp, billowing top: full up to its height, gone within half as much again.
        const up = exp(h.div(H).negate()).mul(float(1).sub(smoothstep(H.mul(1.6), H.mul(2.4), h.mul(n.mul(0.35).add(1)))));
        const billow = saturate(n.mul(0.9).add(0.7));
        const d = stormFrontEnv.x.mul(wall).mul(up).mul(billow).mul(dt).mul(FRONT_THICK);
        // So thick that only the dust nearest the eye shows: weighted by how much of it is seen, or what's behind
        // it (the pillars far off in the fog) would show through in its shading.
        const ds = d.mul(exp(tau.mul(-STORM_K)));
        tau.addAssign(d);
        seen.addAssign(ds);
        // Darker than the haze it rises out of: lit billow tops over a deep brown body.
        lit.addAssign(ds.mul(n.mul(0.7).add(0.45)).mul(float(1).sub(up.mul(0.55))).mul(FRONT_LIT));
      }
    });
  });
}

/** In a sandstorm (inside the composite's Fn): grit flying past the eye, and sand caked on the edges of the view, as a
 *  colour and how much it covers. Streaks run across the screen with the crosswind and burst out from the centre when
 *  facing into it. `camWorld`: the camera's world matrix. */
export function grit(dustLit: N, aspect: F, camWorld: { mul(v: V4): V4 }): V4 {
  // No storm at the eye: skip four full-screen noise evaluations.
  const result = vec4(0).toVar();
  If(stormHere.greaterThan(0), () => {
    const s = stormHere;
    const p = uv();
    const q = p.sub(0.5).mul(vec2(aspect, 1));
    const right = camWorld.mul(vec4(1, 0, 0, 0)).xz;
    const back = camWorld.mul(vec4(0, 0, 1, 0)).xz;
    const side = dot(windDir, normalize(right));
    const into = saturate(dot(windDir, normalize(back)));
    // Crosswind: long thin streaks sliding sideways, two layers at different depths.
    const t = time;
    const lat = mx_noise_float(vec3(q.x.mul(2.5).sub(t.mul(side).mul(9)), q.y.mul(70), t.mul(1.5)))
      .max(mx_noise_float(vec3(q.x.mul(1.2).sub(t.mul(side).mul(5)), q.y.mul(35).add(9), t)).mul(0.8));
    // Headwind: streaks rushing outwards from the middle.
    const r = length(q).max(1e-3);
    const a = q.div(r);
    const rad = mx_noise_float(vec3(a.x.mul(32), a.y.mul(32), log(r).mul(2.5).sub(t.mul(5))));
    const radW = into.mul(smoothstep(0.1, 0.5, r));
    const streak = smoothstep(0.55, 0.9, lat).mul(abs(side).mul(0.8).add(0.2)).max(smoothstep(0.45, 0.85, rad).mul(radW));
    // Caked edges, slowly shifting.
    const v = length(p.sub(0.5).mul(vec2(aspect.mul(0.8), 1)));
    const cake = smoothstep(0.45, 1.1, v.add(mx_noise_float(vec3(q.mul(3), t.mul(0.3))).mul(0.12)));
    const w = saturate(streak.mul(0.38).add(cake.mul(0.45))).mul(s);
    result.assign(vec4(dustLit.mul(mix(float(0.7), float(1.3), streak)), w));
  });
  return result;
}
