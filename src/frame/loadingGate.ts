import * as THREE from 'three/webgpu';
import { prologue } from '../shell/prologue';
import { perf } from '../render/perf';
import { graphics } from '../render/graphics';
import { LOADING_FRAME_MS } from '../shell/yield';
import type { Warmup } from '../shell/warmup';

// The bar: every model and texture through three's default loading manager (never runs backwards as more loads
// are queued), then the shaders being built (src/shell/warmup.ts) for the last stretch.
const LOADS_SHARE = 0.6;

/** Resolves when the GPU has finished what was sent so far (WebGPU), else after a moment. */
export const gpuIdle = (renderer: THREE.WebGPURenderer): Promise<void> => {
  const queue = (renderer.backend as unknown as { device?: GPUDevice }).device?.queue;
  return queue ? queue.onSubmittedWorkDone() : new Promise((r) => setTimeout(r, 40));
};

/** The loading screen and the frame pacing round it: the cover (#cover in index.html) stays up, dark, until the player
 *  model has loaded and the first frame's shaders are built (src/shell/warmup.ts), or 30 s have gone by; behind it frames are
 *  drawn at a loading pace. Also the FPS target (Options → Graphics). */
export class LoadingGate {
  /** The models and the warmup are done (or the cover timed out): real frames are drawn. */
  loaded = false;
  private readonly cover = document.getElementById('cover')!; // in index.html, so it is up before this script has loaded
  private coverP = 0;
  private warmP = 0;
  private coverFrames = 0; // frames drawn behind the cover once loaded (lets shaders compile)
  private bodyLoaded = false;
  private coverTimedOut = false;
  private lastLoadFrame = 0;
  private warmed = false;
  private warming = false;
  /** When the next frame is due, with the FPS target (Options → Graphics): frames before it are skipped. */
  private nextFrameAt = 0;
  private readonly makeWarmup: () => Warmup;
  private warmup: Warmup | null = null;
  private readonly idle: () => Promise<void>;

  /** `models`: what has to load before the cover lifts (the player model, the hands); `makeWarmup`: the first frame's
   *  shader warmup, made once the renderer is up (its backend may have fallen back to WebGL2 by then). */
  constructor(models: Promise<unknown>[], makeWarmup: () => Warmup, idle: () => Promise<void>) {
    this.makeWarmup = makeWarmup;
    this.idle = idle;
    THREE.DefaultLoadingManager.onProgress = (_url, done, total) => {
      this.coverP = Math.max(this.coverP, done / total);
      this.progress();
    };
    Promise.allSettled(models).then(() => (this.bodyLoaded = true));
    setTimeout(() => (this.coverTimedOut = true), 30_000);
  }

  private get warm(): Warmup {
    return (this.warmup ??= this.makeWarmup());
  }

  private progress() {
    prologue.progress(LOADS_SHARE * this.coverP + (1 - LOADS_SHARE) * this.warmP);
  }

  /** False when this frame is skipped to keep to the FPS target. */
  due(time: number): boolean {
    if (graphics.fpsLimit) {
      const every = 1000 / graphics.fpsLimit;
      if (time < this.nextFrameAt - 1) return false;
      this.nextFrameAt = time - this.nextFrameAt > every ? time + every : this.nextFrameAt + every; // keeps the average on target; no catching up after a stall
    }
    return true;
  }

  /** Once joined, each frame: whether the models are in (`modelsIn`, null when this frame is skipped behind the
   *  loading screen). `terrainIn`: the terrain the level needs is built. `lifted`: the cover has just started to go. */
  frame(time: number, terrainBuilt: boolean, terrainIn: boolean, lifted: () => void): boolean | null {
    // Once the models and terrain are in, draw real frames a few materials at a time (src/shell/warmup.ts): the first full
    // frame would take seconds to build every shader and freeze the page. Nothing else is drawn until that is done.
    // (Joined inside a level, a new player's beginning above all, the desert's terrain isn't streamed: nothing to wait for.)
    const modelsIn = this.bodyLoaded && terrainIn;
    if (terrainBuilt) perf.milestone('terrain-built');
    if (modelsIn) perf.milestone('models-in');
    this.loaded ||= this.coverTimedOut || this.warmed;
    if (this.loaded) perf.milestone('loaded');
    // Behind the loading screen, draw at about 15 fps so the page has time for the game on it (src/shell/yield.ts).
    if (!this.loaded && time - this.lastLoadFrame < LOADING_FRAME_MS) return null;
    this.lastLoadFrame = time;
    if (this.loaded && prologue.told() && this.coverFrames < 3 && ++this.coverFrames === 3) {
      this.cover.style.opacity = '0';
      const cover = this.cover;
      setTimeout(() => (prologue.stop(), cover.remove(), perf.milestone('cover-gone')), 500);
      lifted();
    }
    return modelsIn;
  }

  /** The loaded game is on screen: the cover has gone, a few frames drawn after it. */
  get shown(): boolean {
    return this.loaded && this.coverFrames >= 3;
  }

  /** The frame's end: draw it (`render`) once loaded and the level switch draws, else go on warming up the shaders. */
  draw(drawing: boolean, modelsIn: boolean, render: () => void) {
    if (this.loaded && drawing) {
      this.warm.finish();
      render();
    } else if (this.warming) {
      this.warmP = this.warm.progress;
      this.progress();
    } else if (modelsIn) {
      // Everything sliceable is in: build the first frame's shaders, post passes included, a few materials per round
      // (src/shell/warmup.ts) while the prologue on the loading screen keeps going.
      this.warming = true;
      perf.milestone('warmup-start');
      const warm = this.warm;
      warm.run(this.idle).then(() => {
        this.coverP = this.warmP = 1;
        this.progress();
        this.warmed = true;
        perf.milestone('warmed');
        perf.warmup(warm.stats);
      });
    }
  }
}
