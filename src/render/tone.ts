// Tone curves for the post pass's composite (src/render/grade.ts): Hable's filmic by default, ACES or AgX, switchable live.
import { acesFilmicToneMapping, agxToneMapping, float, saturate, select, uniform } from 'three/tsl';
import type { N } from './nodes.ts';

/** Hable's filmic curve, per channel (Godot's "Filmic", exposure bias 2 baked in). Keeps hue and
 *  saturation in bright oranges, where ACES and AgX wash them towards yellow-white. */
const A = 0.22 * 4, B = 0.3 * 2, C = 0.1, D = 0.2, E = 0.01, F_ = 0.3;
const hable = (x: number) => (x * (A * x + C * B) + D * E) / (x * (A * x + B) + D * F_) - E / F_;
/** 1 / hable(white point): scales the curve so the white point maps to 1. */
const filmicScale = uniform(1);
function filmic(c: N): N {
  const top = c.mul(c.mul(A).add(C * B)).add(D * E);
  const bottom = c.mul(c.mul(A).add(B)).add(D * F_);
  return top.div(bottom).sub(E / F_).mul(filmicScale);
}

export const TONE_CURVES = ['aces', 'agx', 'filmic'] as const;
export type ToneCurve = (typeof TONE_CURVES)[number];
const toneIndex = uniform(0);

/** Tone curve, switchable live (debug menu). Filmic by default; `?tone=aces|agx` (or `?agx`) starts on
 *  another, `?white=` sets the filmic white point. */
export const toneControl: { curve: ToneCurve; white: number; set(curve: ToneCurve, white?: number): void } = {
  curve: 'filmic',
  white: 2,
  set(curve, white = toneControl.white) {
    toneControl.curve = curve;
    toneControl.white = white;
    toneIndex.value = TONE_CURVES.indexOf(curve);
    filmicScale.value = 1 / hable(white);
  },
};
{
  const params = new URLSearchParams(location.search);
  const name = params.get('tone') ?? (params.has('agx') ? 'agx' : 'filmic');
  toneControl.set((TONE_CURVES as readonly string[]).includes(name) ? (name as ToneCurve) : 'filmic', Number(params.get('white') ?? 2));
}

/** Linear HDR `c` through the tone curve picked now. */
export function toneMap(c: N): N {
  return select(toneIndex.equal(2), saturate(filmic(c)), select(toneIndex.equal(1), agxToneMapping(c, float(1)) as N, acesFilmicToneMapping(c, float(1)) as N));
}
