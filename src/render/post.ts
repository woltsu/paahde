// Post-processing (docs/perf.md, docs/look.md): heat haze and ambient occlusion → the weather's dust (sandstorms, the
// front, the vortex and poison gas: src/render/dust.ts) → bloom → sun glare / lens flare (src/render/flare.ts) → eye
// adaptation → grade, tone map, vignette, the body's state and grain (src/render/grade.ts, tone.ts). One scene pass, a
// half-res bloom chain, the vortex's reduced-resolution pass, and a single full-screen composite.
import * as THREE from 'three/webgpu';
import { comfort } from '../input/comfort.ts';
import { graphics } from './graphics.ts';
import {
  Fn, abs, exp, float, max, mix, mx_noise_float, pass, smoothstep, step, uniform, uv, vec2, vec3, vec4, sin,
  perspectiveDepthToViewZ, If, min, rtt, textureSize, mrt, output, dot,
} from 'three/tsl';
import type { Node } from 'three/webgpu';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import { heightAt } from '../../shared/terrain.ts';
import { heatHaze, heatstroke, sunDirection, sunDiscRadius, time } from '../world/env.ts';
import { BLOOM, HOT_RANGE, hotBloom } from './glow.ts';
import { grade, finish } from './grade.ts';
import { dustLight, grit, sunThroughDust } from './storm.ts';
import { vortexPass } from './vortex.ts';
import { dust } from './dust.ts';
import { sunFlare } from './flare.ts';
import type { F, N } from './nodes.ts';

/**
 * What a stage (src/levels/stage.ts) wants of the post passes while it is active, all through uniforms (Post.setProfile):
 * switching costs no shader compile. The weather's dust (storms, the front, vortices, gas, grit) is not here: it follows
 * the weather systems, which a level without `weather` feeds nothing, and its marches skip at strength 0.
 */
export type PostProfile = {
  /** Heat haze near the horizon, 0..1. */
  heatHaze: number;
  /** The sun: glare, flares and the eye adapting to staring at it (and the CPU sun ray against the dunes), on or off. */
  sunGlare: boolean;
  bloom: { strength: number; radius: number };
  /** What the eye adapts to (×): the grade's own exposure stays the art bench's. */
  exposure: number;
  /** The grade (linear colours): white balance, shadow lift, saturation, contrast. */
  grade: { balance: THREE.Color; lift: THREE.Color; saturation: number; contrast: number };
  /** Ambient occlusion, × the player's setting. */
  ao: number;
};

/** The desert's profile: what Post started with before there were levels. */
export const DESERT_POST: PostProfile = {
  heatHaze: 1, sunGlare: true, bloom: { strength: BLOOM.strength, radius: BLOOM.radius }, exposure: 1,
  grade: { balance: grade.balance.value.clone(), lift: grade.lift.value.clone(), saturation: grade.saturation.value, contrast: grade.contrast.value },
  ao: 1,
};

/** Ambient occlusion fades out between these view distances (m). Far off, GTAO (half resolution, normals
 *  rebuilt from depth) sees the ground at grazing angles a metre or more per pixel, and the depth step
 *  grows with distance² (near plane 5 cm: ~1 m at 1 km, as big as its 1.2 m radius): it read that as
 *  creases and peppered distant dunes and rock faces with dark dots, worst through the scope. Past
 *  ~100 m the haze has flattened any real occlusion anyway. */
const AO_FADE_START = 40;
const AO_FADE_END = 90;

export class Post {
  private renderer: THREE.WebGPURenderer;
  private camera: THREE.PerspectiveCamera;
  private pipeline: THREE.RenderPipeline;

  // Per-frame uniforms written on the CPU.
  private sunUV = uniform(new THREE.Vector2(0.5, 0.3));
  /** 1 when the sun is in front of the camera, fading out as it leaves the screen. */
  private sunOnScreen = uniform(0);
  /** Sun disc radius in uv-y units. */
  private sunRadiusUV = uniform(0.03);
  private horizonY = uniform(0.5);
  private aspect = uniform(16 / 9);
  private exposure = uniform(1);
  /** How directly we are staring into the (unoccluded) sun, 0..1 — drives veiling glare. */
  private stare = uniform(0);
  private comfortGlare = uniform(1).onRenderUpdate(() => comfort.glare);
  private comfortGrain = uniform(1).onRenderUpdate(() => comfort.grain);
  private comfortMotion = uniform(1).onRenderUpdate(() => comfort.motion);
  /** Ambient occlusion strength, 0 (off) .. 1; set from the Esc menu. */
  private aoIntensity = uniform(0.7);
  /** The player's occlusion setting (setAoIntensity) and the stage profile's (setProfile). */
  private aoUser = 0.7;
  private profile: PostProfile = DESERT_POST;
  private hazeK = uniform(1);
  private aoDenoise = uniform(1).onRenderUpdate(() => graphics.sandDetail >= 2 ? 1 : 0);
  private camNear = uniform(0.1);
  private camFar = uniform(6000);
  private camWorld = uniform(new THREE.Matrix4());
  private projInv = uniform(new THREE.Matrix4());
  private camPos = uniform(new THREE.Vector3());

  private lastTime = performance.now();
  private exposureValue = 1;
  /** The bloom chain: its `strength`, `radius` and `threshold` uniforms can be set live (the art bench). */
  readonly bloom: ReturnType<typeof bloom>;
  private stareValue = 0;
  private ndc = new THREE.Vector3();
  private fwd = new THREE.Vector3();

  constructor(renderer: THREE.WebGPURenderer, scene: THREE.Scene, camera: THREE.Camera) {
    this.renderer = renderer;
    this.camera = camera as THREE.PerspectiveCamera;
    renderer.toneMapping = THREE.ACESFilmicToneMapping; // the composite tone maps itself (toneControl)
    renderer.toneMappingExposure = 1;

    const scenePass = pass(scene, camera);
    // Lights' glow (glowsThroughDust) also into a target of its own, added back after the dust: the vortex is marched to
    // the scene's depth, which these never write, so it painted over a beam shining in front of it. Opaque things write
    // none (and cover it), smoke in front fades it, as on the colour.
    scenePass.setMRT(mrt({ output, glow: vec4(0) }).setBlendMode('glow', new THREE.BlendMode(THREE.MaterialBlending)).setClearColor('glow', 0, 0));
    scenePass.getTexture('glow').type = THREE.UnsignedByteType;
    // Hot things' glow (glowsHot) into a target of its own, for the bloom alone: the threshold sits above lit sand for the
    // sun, so a fireball's core barely crossed it. Opaque things write none and cover it; blended as their colour.
    scenePass.setMRT(scenePass.getMRT()!.merge(mrt({ hot: vec4(0) })).setBlendMode('hot', new THREE.BlendMode(THREE.MaterialBlending)).setClearColor('hot', 0, 0));
    scenePass.getTexture('hot').type = THREE.UnsignedByteType;
    const hot = scenePass.getTextureNode('hot');
    const glow = scenePass.getTextureNode('glow');
    const color = scenePass.getTextureNode('output');
    const depth = scenePass.getTextureNode('depth');
    const viewZ = scenePass.getViewZNode();

    const { sunUV, sunOnScreen, sunRadiusUV, horizonY, aspect, exposure, stare, camNear, camFar, aoIntensity } = this;

    // Normals are rebuilt from depth (no MRT), at half resolution to keep it cheap. GTAO gathers from its
    // depth, which WGSL can't do on the multisampled (antialiased) depth buffer, so it reads a plain copy.
    const depthCopy = rtt(depth.r, null, null, {
      type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
    });
    const aoPass = ao(depthCopy, null as unknown as Node, camera);
    aoPass.resolutionScale = 0.5;
    aoPass.radius.value = 1.2;
    aoPass.thickness.value = 1;
    aoPass.scale.value = 1.5;
    // With the occlusion slider at 0 neither the depth copy nor the AO pass is drawn (the lookup then reads a stale texture times 0).
    for (const node of [depthCopy, aoPass] as unknown as { updateBefore(frame: unknown): void }[]) {
      const draw = node.updateBefore.bind(node);
      node.updateBefore = (frame) => (this.aoIntensity.value > 0 ? draw(frame) : undefined);
    }
    const aoTex = aoPass.getTextureNode();

    // --- Heat haze: vertically stretched, upward-scrolling noise warps the frame near the horizon,
    // only for distant ground (and a thin band of sky just above the horizon, so the sun's lower
    // edge and far crests wobble).
    const hazed = Fn(() => {
      // Heatstroke: the whole view swims, near things too: a slow, broad warp and a drunken sway.
      const p0 = uv();
      const hs = heatstroke.mul(heatstroke).mul(this.comfortMotion);
      const p = p0.toVar();
      If(hs.greaterThan(0), () => {
        const hq = vec3(p0.x.mul(aspect).mul(2.2), p0.y.mul(2.6).add(time.mul(0.35)), time.mul(0.45));
        const hn = vec2(mx_noise_float(hq), mx_noise_float(hq.add(vec3(7.3, 1.9, 4.1))));
        const sway = vec2(sin(time.mul(0.9)), sin(time.mul(0.67).add(1.3))).mul(0.006);
        p.addAssign(hn.mul(0.022).add(sway).mul(hs));
      });
      const isSky = step(0.99999, depth.sample(p).r);
      const dist = viewZ.negate();
      // Starts at 25 m: past ~150 m the haze has washed the ground flat, so there is nothing left to warp.
      const far = mix(smoothstep(25, 130, dist), float(0.45), isSky);
      const dy = p.y.sub(horizonY); // > 0 below the horizon
      // (eased across the horizon: a hard step there drew a line straight across the ground wherever it rises above the horizon)
      const band = smoothstep(0.22, 0.0, abs(dy)).mul(mix(float(0.35), float(1), smoothstep(-0.04, 0.04, dy)));
      const mask = far.mul(band).mul(heatHaze).mul(this.hazeK).mul(this.comfortMotion);
      const warped = p.toVar();
      If(mask.greaterThan(0), () => {
        const q = vec3(p.x.mul(aspect).mul(28), p.y.mul(110).add(time.mul(2.2)), time.mul(0.6));
        const n = vec2(mx_noise_float(q), mx_noise_float(q.add(vec3(13.7, 5.1, 2.3))));
        warped.addAssign(n.mul(vec2(0.003, 0.009)).mul(mask));
      });
      // Don't pull nearby objects (players) into the shimmer: keep the warp only if the warped
      // sample is itself far away.
      const wDist = perspectiveDepthToViewZ(depth.sample(warped).r, camNear, camFar).negate();
      const keep = smoothstep(15, 30, wDist);
      // Ambient occlusion darkens creases (GTAO from the scene depth); the slider scales it. None far
      // away (AO_FADE_END), where it only adds speckle.
      const aoNear = float(1).sub(smoothstep(AO_FADE_START, AO_FADE_END, dist));
      const filteredAo = Fn(() => {
        const sum = aoTex.sample(p).r.toVar();
        const weight = float(1).toVar();
        If(this.aoDenoise.greaterThan(0).and(aoIntensity.greaterThan(0)), () => {
          const pixel = vec2(1).div(vec2(textureSize(aoTex) as unknown as Node<'uvec2'>));
          for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const q = p.add(pixel.mul(vec2(x, y)));
            const other = perspectiveDepthToViewZ(depth.sample(q).r, camNear, camFar).negate();
            const w = exp(abs(other.sub(dist)).div(max(0.03, dist.mul(0.01))).negate());
            sum.addAssign(aoTex.sample(q).r.mul(w));
            weight.addAssign(w);
          }
        });
        return sum.div(weight);
      })();
      const lostAmbient = float(1).sub(filteredAo).mul(aoIntensity).mul(aoNear);
      const litColor = color.sample(mix(p, warped, keep)).rgb;
      // Bounded ambient approximation: preserve HDR emission/sun highlights instead of multiplying the complete lit image.
      // Exact ambient isolation would require an additional scene prepass or MRT attachment.
      return litColor.sub(min(litColor, vec3(0.16)).mul(lostAmbient));
    })();

    // --- The weather's dust (src/render/dust.ts): storm columns, the front, the vortex (its own reduced-resolution pass)
    // and poison gas, marched along each pixel's view ray. Out: dust colour, and how much of the scene still shows through.
    const { camWorld, projInv, camPos } = this;
    const view = { camWorld, projInv, camPos, viewZ };
    const dustLit: N = dustLight();
    const dusted = dust(view, glow, vortexPass(renderer, view), dustLit);
    const storm = vec4(hazed.mul(dusted.w).add(dusted.xyz), dusted.w);

    // --- Bloom (half-res mip chain). Threshold sits just above lit sand so the sun, its halo and
    // glints bloom, and bloom bleeds over the dune crests that occlude the sun.
    const bloomPass = (this.bloom = bloom(color, BLOOM.strength, BLOOM.radius, BLOOM.threshold));
    // Its high pass (three's, then the hot glow on top, past the threshold).
    bloomPass.highPassFn = Fn(({ input, threshold, smoothWidth }: { input: Node<'vec4'>; threshold: F; smoothWidth: F }) => {
      const bright = input.mul(smoothstep(threshold, threshold.add(smoothWidth), dot(input.rgb, vec3(0.2126, 0.7152, 0.0722))));
      return vec4(bright.rgb.add(hot.rgb.mul(hotBloom.mul(HOT_RANGE))), 1);
    }) as unknown as typeof bloomPass.highPassFn;

    // --- The sun's glare and flares (src/render/flare.ts), where the scene leaves it visible.
    const flare = sunFlare({ sunUV, sunOnScreen, sunRadiusUV, aspect, stare }, depth);

    // --- In a sandstorm: grit flying past the eye, and sand caked on the edges of the view (src/render/storm.ts).
    const gritted = Fn(() => grit(dustLit, aspect, camWorld))();

    // --- Composite in linear HDR, then grade and tone map.
    const graded = Fn(() => {
      // Dust in front hides what blooms or flares behind it.
      let c: N = storm.xyz.add(bloomPass.rgb.add(flare.mul(this.comfortGlare)).mul(storm.w));
      c = mix(c, gritted.xyz, gritted.w);
      // Graded and tone mapped, then the screen's own effects (src/render/grade.ts).
      return finish(c, exposure, aspect, this.comfortMotion, this.comfortGrain);
    })();

    this.pipeline = new THREE.RenderPipeline(renderer, graded);
    this.pipeline.outputColorTransform = false;
  }

  setAoIntensity(v: number) {
    this.aoUser = v;
    this.aoIntensity.value = v * this.profile.ao;
  }

  /** The profile as it stands now (the art bench may have tuned the grade and bloom since it was set): a stage keeps it
   *  when it leaves, to set it again on its return. */
  liveProfile(): PostProfile {
    return {
      ...this.profile,
      bloom: { strength: this.bloom.strength.value, radius: this.bloom.radius.value },
      grade: { balance: grade.balance.value.clone(), lift: grade.lift.value.clone(), saturation: grade.saturation.value, contrast: grade.contrast.value },
    };
  }

  /** A stage took over (src/levels/stage.ts): its haze, sun, bloom, exposure, grade and occlusion. Uniforms only. */
  setProfile(p: PostProfile) {
    this.profile = p;
    this.hazeK.value = p.heatHaze;
    this.bloom.strength.value = p.bloom.strength;
    this.bloom.radius.value = p.bloom.radius;
    grade.balance.value.copy(p.grade.balance);
    grade.lift.value.copy(p.grade.lift);
    grade.saturation.value = p.grade.saturation;
    grade.contrast.value = p.grade.contrast;
    this.setAoIntensity(this.aoUser);
  }

  /** Project the sun and horizon to screen, run eye adaptation, render. */
  render() {
    const cam = this.camera;
    const now = performance.now();
    const dt = Math.min((now - this.lastTime) / 1000, 0.25);
    this.lastTime = now;
    cam.updateMatrixWorld();
    const size = this.renderer.getSize(new THREE.Vector2());
    this.aspect.value = size.x / Math.max(size.y, 1);
    this.camNear.value = cam.near;
    this.camFar.value = cam.far;
    this.camWorld.value.copy(cam.matrixWorld);
    this.projInv.value.copy(cam.projectionMatrixInverse);
    cam.getWorldPosition(this.camPos.value);

    // Sun position on screen (uv: origin top-left).
    const sd = sunDirection.value;
    this.ndc.copy(cam.position).addScaledVector(sd, 1000).project(cam);
    cam.getWorldDirection(this.fwd);
    const facing = this.fwd.dot(sd);
    this.sunUV.value.set(this.ndc.x * 0.5 + 0.5, 0.5 - this.ndc.y * 0.5);
    const off = Math.max(Math.abs(this.ndc.x), Math.abs(this.ndc.y));
    // No glare once it has set, nor where the stage has no sun (a level indoors).
    const sunUp = this.profile.sunGlare ? THREE.MathUtils.smoothstep(sd.y, -0.03, 0.02) : 0;
    // A sandstorm between us and the sun swallows its glare and flares like the disc itself.
    const clear = sunUp > 0 ? sunThroughDust(cam.position, sd) : 0;
    this.sunOnScreen.value = facing > 0 ? (1 - THREE.MathUtils.smoothstep(off, 0.95, 1.35)) * sunUp * clear : 0;
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
    this.sunRadiusUV.value = (Math.tan(sunDiscRadius.value) / tanHalf) * 0.5;

    // Horizon line straight ahead.
    const h = this.fwd.clone().setY(0);
    if (h.lengthSq() < 1e-6) h.set(0, 0, -1);
    this.ndc.copy(cam.position).addScaledVector(h.normalize(), 2000).project(cam);
    this.horizonY.value = 0.5 - this.ndc.y * 0.5;

    // Eye adaptation: CPU ray-march along the sun direction against the shared heightfield to tell
    // whether a dune hides the sun; staring into a visible sun blows exposure up, then settles.
    let visible = sunUp > 0 ? 1 : 0;
    for (let t = 4; visible && t < 600; t *= 1.18) {
      const x = cam.position.x + sd.x * t;
      const z = cam.position.z + sd.z * t;
      if (heightAt(x, z) > cam.position.y + sd.y * t) {
        visible = 0;
        break;
      }
    }
    const look = THREE.MathUtils.smoothstep(facing, 0.55, 0.995) * visible * sunUp * clear;
    const k = 1 - Math.exp(-dt * 1.5);
    this.stareValue += (look - this.stareValue) * k;
    this.exposureValue += ((1 + 0.18 * look) * this.profile.exposure - this.exposureValue) * k;
    this.stare.value = this.stareValue;
    this.exposure.value = this.exposureValue;

    this.pipeline.render();
  }
}
