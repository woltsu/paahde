// Bloom settings, and the glow targets materials write into the scene pass (src/render/post.ts reads them back):
// `glow` for lights that show through the dust, `hot` for things that bloom whatever the threshold.
import * as THREE from 'three/webgpu';
import { float, mrt, uniform, vec3, vec4 } from 'three/tsl';
import type { F, N } from './nodes.ts';

/** Bloom: strength, radius and threshold of the half-res bloom chain, in Post's constructor. */
export const BLOOM = { strength: 0.4, radius: 0.45, threshold: 2.0 };
/** What hot things (explosions, sparks, molten metal: `glowsHot`) add to the bloom past its threshold, × their glow. */
export const HOT_BLOOM = 2;
/** The `hot` target is 8-bit: it holds a hot glow ÷ this (blending stays linear), so up to this much before it clips. */
export const HOT_RANGE = 8;
/** How much hot things' own glow blooms (`glowsHot`), on top of the threshold's; live, like the bloom's uniforms. */
export const hotBloom = uniform(HOT_BLOOM);

/** A light's glow (an additive beam, glare) shows in front of the sand vortex: it's drawn into the scene behind all the
 *  dust, and the vortex, marched to the depth behind it, covered it. Call once its colour and opacity are set. */
export function glowsThroughDust(m: THREE.NodeMaterial) {
  addMrt(m, mrt({ glow: vec4((m.colorNode ?? vec3(1)) as N, (m.opacityNode ?? float(1)) as F) }));
}

/** Something hot (a fireball, sparks, molten metal) blooms on its own, whatever the threshold: `glow` (its colour unless
 *  given, linear HDR; premultiplied where the material's blending is) goes into the bloom alone. Call once its colour and
 *  opacity are set. */
export function glowsHot(m: THREE.NodeMaterial, glow?: N) {
  addMrt(m, mrt({ hot: vec4(((glow ?? m.colorNode ?? vec3(1)) as N).div(HOT_RANGE), (m.opacityNode ?? float(1)) as F) }));
}

function addMrt(m: THREE.NodeMaterial, n: THREE.MRTNode) {
  m.mrtNode = m.mrtNode ? m.mrtNode.merge(n) : n;
}
