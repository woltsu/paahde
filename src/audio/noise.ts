// Noise buffers for the synthesised sounds: white for one-shots (cached per module), and pink or brown loops with
// their ends crossfaded for beds (wind, slides, the vortex, the grinder).

export type NoiseColour = 'white' | 'pink' | 'brown';

/** Fills `d` with noise from `rand` (in [0, 1), one draw a sample): white, pink (Paul Kellet's economy filter) or
 *  brown (leaky integrated white). */
export function fillNoise(d: Float32Array, colour: NoiseColour, rand: () => number = Math.random): void {
  let b0 = 0, b1 = 0, b2 = 0, last = 0;
  for (let i = 0; i < d.length; i++) {
    const w = rand() * 2 - 1;
    if (colour === 'white') d[i] = w;
    else if (colour === 'brown') {
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    } else {
      b0 = 0.99765 * b0 + w * 0.099046;
      b1 = 0.963 * b1 + w * 0.2965164;
      b2 = 0.57 * b2 + w * 1.0526913;
      d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    }
  }
}

/** Crossfades the last 50 ms of `d` into its start, so the buffer loops without a click. */
export function crossfadeEnds(d: Float32Array, sampleRate: number): void {
  const len = d.length;
  const fade = Math.floor(sampleRate * 0.05);
  for (let i = 0; i < fade; i++) {
    const a = i / fade;
    d[i] = d[i] * a + d[len - fade + i] * (1 - a);
  }
}

/** A buffer of `seconds` of noise in each of `channels` (each its own), its ends crossfaded to loop. */
export function loopNoise(ctx: BaseAudioContext, colour: NoiseColour, seconds: number, channels = 1): AudioBuffer {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(channels, len, ctx.sampleRate);
  for (let c = 0; c < channels; c++) {
    const d = buf.getChannelData(c);
    fillNoise(d, colour);
    crossfadeEnds(d, ctx.sampleRate);
  }
  return buf;
}

/** A fresh buffer of `seconds` of white noise. */
export function whiteBuffer(ctx: BaseAudioContext, seconds: number): AudioBuffer {
  const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * seconds), ctx.sampleRate);
  fillNoise(buf.getChannelData(0), 'white');
  return buf;
}

/** A module's own white-noise buffer, `seconds` long: made on first use and again if the sample rate changes (an
 *  offline render). Each call makes its own, so two modules' noises never play the same samples together. */
export function whiteNoise(seconds: number): (ctx: BaseAudioContext) => AudioBuffer {
  let buf: AudioBuffer | null = null;
  return (ctx) => {
    if (!buf || buf.sampleRate !== ctx.sampleRate) buf = whiteBuffer(ctx, seconds);
    return buf;
  };
}
