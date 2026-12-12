// The building blocks of the synthesised shots and impacts (src/audio/gunSound.ts, rifleSound.ts, colossusSound.ts):
// a burst of filtered noise and a swept oscillator, each rising in `a` s to `peak` and decaying exponentially over `len`.

/** Noise from `noise.buffer` (at a random offset, looping if `noise.loop`) through `filter` from t for `len` s: attack `a`,
 *  exponential decay from `peak`. */
export function hiss(ctx: BaseAudioContext, noise: { buffer: AudioBuffer; loop?: boolean }, to: AudioNode, t: number, len: number,
  filter: { type: BiquadFilterType; f: number; q: number }, peak: number, a = 0.002): BiquadFilterNode {
  const n = ctx.createBufferSource();
  n.buffer = noise.buffer;
  if (noise.loop) n.loop = true;
  const bp = ctx.createBiquadFilter();
  bp.type = filter.type;
  bp.frequency.value = filter.f;
  bp.Q.value = filter.q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  n.connect(bp).connect(g).connect(to);
  n.start(t, Math.random());
  n.stop(t + len + 0.05);
  return bp;
}

/** An oscillator from t: frequency f0 → f1 over `len`, attack `a`, exponential decay from `peak`. */
export function tone(ctx: BaseAudioContext, to: AudioNode, t: number, len: number, type: OscillatorType, f0: number, f1: number, peak: number, a = 0.003): OscillatorNode {
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + len);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(peak, t + a);
  g.gain.exponentialRampToValueAtTime(0.0001, t + len);
  o.connect(g).connect(to);
  o.start(t);
  o.stop(t + len + 0.05);
  return o;
}
