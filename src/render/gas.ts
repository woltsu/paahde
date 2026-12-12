// Poison gas in the post pass (shared/gas.ts): a low layer over the dune floor (a plane through the floor under the
// camera, gasEnv) behind its leading edge, rising to GAS_DEPTH over it: from above, a sea of fog in the hollows with the
// crests standing out; in it, a murk ~30 m deep. In a shelter it has seeped in: the rooms fill as soon as it lies outside.
import { If, dot, exp, float, max, min, mx_noise_float, saturate, smoothstep, step, vec3 } from 'three/tsl';
import { GAS_DEPTH, GAS_RISE_S, GAS_SPEED, GAS_TAIL_S } from '../../shared/gas.ts';
import { gasEnv, gasLayer, hazeColor, sunColor, time } from '../world/env.ts';
import { STORM_K } from './storm.ts';
import type { DustRay } from './dust.ts';
import type { N } from './nodes.ts';

/** How thick it is (×STORM_K: ~30 m to see in it), how soft its surface is (m), how far its wisps reach ahead of the
 *  leading edge (m), how far a ray is marched through it (m), and the steps. */
const GAS_THICK = 0.65;
const GAS_SOFT = 0.9;
const GAS_FRAY = 25;
const GAS_REACH = 500;
const GAS_STEPS = 8;

/** The gas's colour: a sickly yellow-green in whatever light there is, with a faint glow of its own so it reads at night. */
export function gasLight(): N {
  return (sunColor as unknown as N).mul(0.12).add((hazeColor as unknown as N).mul(0.5)).mul(vec3(0.42, 0.85, 0.16)).add(vec3(0.007, 0.016, 0.003));
}

/** In the dust pass (inside its Fn): the gas along the ray, behind the dust the ray has met so far. Its own optical
 *  depth, lit and seen weights. */
export function marchGas(ray: DustRay) {
  const { camPos, dir, tScene, tOut, jitter, tau, first } = ray;
  const gTau = float(0).toVar();
  const gLit = float(0).toVar();
  const gSeen = float(0).toVar();
  If(gasEnv.x.greaterThan(0), () => {
    const gd = gasLayer.xy;
    const a0 = dot(camPos.xz, gd);
    const ad = dot(dir.xz, gd);
    const inv = float(1).div(ad.greaterThanEqual(0).select(max(ad, 1e-5), min(ad, -1e-5)));
    const ta = gasLayer.z.sub(gasLayer.w).sub(a0).mul(inv);
    const tb = gasLayer.z.add(GAS_FRAY).sub(a0).mul(inv);
    // Under its highest surface: y − floor(xz) is linear along the ray, so clip to where it's under GAS_DEPTH + a bit.
    const floorCam = gasEnv.y.add(gasEnv.z.mul(camPos.x)).add(gasEnv.w.mul(camPos.z));
    const room = floorCam.add(GAS_DEPTH + 2).sub(camPos.y); // > 0: the eye is under the cap
    const climb = dir.y.sub(gasEnv.z.mul(dir.x).add(gasEnv.w.mul(dir.z)));
    const tc = room.div(climb.greaterThanEqual(0).select(max(climb, 1e-5), min(climb, -1e-5)));
    const t0 = max(max(min(ta, tb), 0), climb.lessThan(0).select(tc, float(0)));
    const t1 = min(min(min(max(ta, tb), tScene), GAS_REACH), climb.greaterThanEqual(0).select(tc, float(1e9)));
    If(t1.greaterThan(t0), () => {
      first.assign(min(first, t0));
      const len = t1.sub(t0);
      for (let k = 0; k < GAS_STEPS; k++) {
        const f = jitter.add(k).div(GAS_STEPS);
        const t = t0.add(len.mul(f.mul(f)));
        const dt = len.mul((2 * k + 1) / (GAS_STEPS * GAS_STEPS));
        const q = camPos.add(dir.mul(t));
        // Slow, heavy rolls: drifting with the creep, barely rising.
        const w = vec3(q.x.sub(gd.x.mul(time.mul(GAS_SPEED * 0.6))), q.y.mul(2.5).sub(time.mul(0.6)), q.z.sub(gd.y.mul(time.mul(GAS_SPEED * 0.6))));
        const n = mx_noise_float(w.mul(0.03)).mul(0.65).add(mx_noise_float(w.mul(0.11)).mul(0.35));
        const u = gasLayer.z.sub(dot(q.xz, gd)).add(n.mul(GAS_FRAY));
        const deep = smoothstep(0, GAS_SPEED * GAS_RISE_S, u).mul(float(1).sub(smoothstep(gasLayer.w.sub(GAS_SPEED * GAS_TAIL_S), gasLayer.w, u)))
          .mul(gasEnv.x).mul(GAS_DEPTH);
        const top = gasEnv.y.add(gasEnv.z.mul(q.x)).add(gasEnv.w.mul(q.z)).add(deep).add(n.mul(1.2));
        // Full under its surface, with a thin haze of wisps just over it; filled where the ray is still in the shelter.
        const under = smoothstep(-GAS_SOFT, GAS_SOFT, top.sub(q.y));
        const indoor = step(t, tOut).mul(smoothstep(0.5, 1.5, deep));
        const dens = max(under, indoor).mul(saturate(n.mul(0.6).add(0.75))).mul(step(0.05, deep));
        const d = dens.mul(dt).mul(GAS_THICK);
        const ds = d.mul(exp(tau.add(gTau).mul(-STORM_K)));
        gTau.addAssign(d);
        gSeen.addAssign(ds);
        gLit.addAssign(ds.mul(n.mul(0.5).add(0.8)));
      }
    });
  });
  return { gTau, gLit, gSeen };
}
