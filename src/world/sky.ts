// Sky, sun and scene lighting: TSL sky dome (dusky zenith → hot orange horizon, huge HDR sun disc with
// Mie halo), orange aerial-perspective fog, the shadow-casting sun light and a warm rust ambient fill.
// dayNight.ts moves the sun and moon and recolours all of it through the day; at night the moon takes
// over the shadow-casting light.
//
// Sun shadows are cascaded shadow maps (parallel-split, Zhang et al. 2006; cascades.ts): the
// view out to the shadow distance is cut into slices by distance and each slice gets its own 2048² map fitted to
// it, so a player's shadow at your feet is a few cm per texel while a dune 1 km away still casts its
// 200 m shadow. Terrain casts too. Biases are set per cascade in world units, scaled to its texel size.
import * as THREE from 'three/webgpu';
import { cameraPosition, fog, min, normalize, positionWorld, vec3 } from 'three/tsl';
import { comfort } from '../input/comfort.ts';
import { SHADOW_QUALITY, cascadeEnds, graphics, onGraphics, startup } from '../render/graphics.ts';
import { CascadedShadows, FIRST_CACHED } from './cascades.ts';
import { ShadowLod, SHADOW_LOD_FIRST, lodLayer } from './shadowLod.ts';
import { farShadowFilter, nearShadowFilter, setShadowNoiseAxes } from './shadowFilter.ts';
import { HeightShadow } from './heightShadow.ts';
import { viewCull } from './viewCull.ts';
import { desertEnvironment, updateMaterialLighting } from './materialLighting.ts';
import { DayNight } from './dayNight.ts';
import { NightSky, nightSky } from './nightSky.ts';
import { Mothership, shipCover, shipLight } from './mothership.ts';
import { hazeColorFor, hazeFactor, moonColor, moonDirection, moonDisc, sandStorm, SHADOW_ONLY_LAYER, skyAir, stars, sunColor, sunDirection, sunDisc, sunLight, time } from './env.ts';

/** Sun elevation (radians) below which the moon is the shadow-casting light. Both are ~dark here. */
const MOON_TAKES_OVER = THREE.MathUtils.degToRad(-3);
/** Far end of each cascade (m from the camera), from the graphics options. Past the last one the haze is ~95%, so no shadows. */
// (Dev experiments for the GPU cost: `?cascades=2..3` uses fewer, `?shadows=0` none.)
const QUERY = new URLSearchParams(typeof location === 'undefined' ? '' : location.search);
const QUALITY = SHADOW_QUALITY[startup.shadowQuality];
const CASCADES = Math.min(5, Math.max(2, Number(QUERY.get('cascades')) || QUALITY.cascades));
const CASCADE_ENDS = cascadeEnds(graphics.shadowDistance, CASCADES);
const SHADOW_MAP = QUALITY.map; // per cascade; 2048 looked crisper but cost GPU time on every frame
/** How far sunwards of a slice casters are still drawn: a 30 m crest at 10° throws a ~170 m shadow. */
const LIGHT_MARGIN = 300;
/** Depth bias and normal offset, in texels of each cascade (normal-offset shadows, Holbert 2011). */
const DEPTH_BIAS_TEXELS = 1;
const NORMAL_BIAS_TEXELS = 2;
/** PCF filter radius in texels per cascade. The dunes are not in the shadow maps (their shadows come from the heightfield,
 *  src/world/heightShadow.ts), so the maps only hold things (players, wrecks, the pod, bosses) and can stay sharp: they used to blur
 *  5-8 texels to hide the stairs a low sun makes of a dune's shadow edge. */
const PCF_RADIUS_TEXELS = [1.5, 1.5, 2, 2, 2];

export class Sky {
  readonly sun = sunLight;
  private dome: THREE.Mesh;
  private ambient: THREE.HemisphereLight;
  csm: CascadedShadows;
  private fittedAspect = NaN;
  private fittedFov = NaN;
  private lod = new ShadowLod();
  private lodMin: number[] = [];
  private scene: THREE.Scene;
  /** The desert's aerial perspective, set on the scene while the desert is the stage (enter). */
  private fogNode: THREE.Node;
  private lodSet = false;
  readonly day: DayNight;
  /** The dunes' shadows (src/world/heightShadow.ts). */
  readonly heights = new HeightShadow(QUALITY.height as unknown as ConstructorParameters<typeof HeightShadow>[0]);
  /** Set by main.ts: the heightfield shadow draws with it. */
  renderer: THREE.WebGPURenderer | null = null;
  readonly night = new NightSky();
  /** The mothership in its orbit (src/world/mothership.ts). */
  readonly mothership = new Mothership();

  /** Built into `root` (the desert stage's, src/levels/desert.ts); `scene` is the one scene, whose fog, environment and
   *  background enter() sets while the desert is the stage. */
  constructor(root: THREE.Object3D, scene: THREE.Scene) {
    // Golden-hour sun (10°) through dusty air: warm, a little reddened. dayNight.ts keys the rest of the day off it.
    sunColor.value.setRGB(1.0, 0.7, 0.42).multiplyScalar(3.4);

    this.scene = scene;
    // Sky dome: big camera-centred sphere drawn first, without depth, so the depth buffer stays at 1
    // for sky pixels (post uses that to tell sky from ground).
    const mat = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false });
    const dir = normalize(positionWorld.sub(cameraPosition));
    // Space behind the mothership is covered by it; the air's glow is in front of it (src/world/mothership.ts).
    const space = stars(dir).add(sunDisc(dir)).add(moonDisc(dir)).add(nightSky(dir));
    mat.colorNode = skyAir(dir).add(space.mul(shipCover.oneMinus())).add(shipLight);
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(4000, 48, 24), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1000;
    this.dome.onBeforeRender = (_r, _s, camera) => this.dome.position.copy(camera.position);
    root.add(this.dome);

    // Aerial perspective for every node material with fog enabled: orange haze that glows towards the sun.
    const view = normalize(positionWorld.sub(cameraPosition));
    const flat = normalize(vec3(view.x, min(view.y, 0), view.z));
    this.fogNode = fog(hazeColorFor(flat), hazeFactor(positionWorld));

    // Warm rust fill: shadows stay deep maroon-brown, never grey or blue.
    this.ambient = new THREE.HemisphereLight(0xd27a40, 0x5a2810, 0.55);
    root.add(this.ambient);
    this.day = new DayNight(this.ambient);

    const sun = this.sun;
    // Keep the light's shader structure stable. CSM toggles drawing/sampling and map allocations itself.
    sun.castShadow = true;
    sun.shadow.mapSize.set(SHADOW_MAP, SHADOW_MAP);
    // Each cascade clones this shadow, layers included: also draw shadow-only objects (own body).
    sun.shadow.camera.layers.enable(SHADOW_ONLY_LAYER);
    this.csm = new CascadedShadows(sun, {
      cascades: CASCADE_ENDS.length,
      maxFar: graphics.shadowDistance,
      mode: 'custom',
      lightMargin: LIGHT_MARGIN,
      customSplitsCallback: (_n, _near, far, breaks) => breaks.push(...CASCADE_ENDS.map((d) => d / far)),
    });
    this.csm.onFit = (i) => this.fitLight(i);
    this.csm.setEnabled(QUERY.get('shadows') !== '0' && graphics.shadows);
    this.csm.extraLit = this.heights.litNode();
    this.csm.fade = true; // widens each cascade's map to cover the cross-fade into it
    sun.shadow.shadowNode = this.csm;
    root.add(sun, sun.target);
    this.enter(scene);
    onGraphics((g, changed) => {
      if (changed === 'shadows') {
        this.csm.setEnabled(g.shadows);
        this.heights.setEnabled(g.shadows);
      }
      if (changed === 'shadowDistance') this.setShadowDistance(g.shadowDistance);
    });
  }

  /** The desert took over the scene (src/levels/desert.ts): its haze, its sky/ground environment, no background (the dome
   *  is drawn instead). The sun, ambient and dome are under the stage's root, so they come and go with it. */
  enter(scene: THREE.Scene) {
    scene.background = null;
    scene.fogNode = this.fogNode;
    scene.environmentNode = desertEnvironment;
  }

  /** Cut the cascades again out to this distance (m); they are refitted on the next frame. */
  private setShadowDistance(distance: number) {
    CASCADE_ENDS.splice(0, CASCADE_ENDS.length, ...cascadeEnds(distance, CASCADES));
    this.csm.maxFar = distance;
    if (!this.csm.camera) return; // not built yet: its first render reads the above
    this.csm.updateFrustums();
    this.fittedAspect = NaN;
  }

  /** The clock (the time of day, the moon, the shaders' time): main.ts runs it every frame in whatever level, so the
   *  wrist clock, speech, music and smoke go on indoors too; update() does the sky's drawing work, the desert's only. */
  tickClock(dt: number, unixMs: number) {
    time.value += dt;
    this.day.update(unixMs);
    this.night.update(unixMs);
  }

  /**
   * Called every render frame. `focus` is the local player's position, `camera` the view, `unixMs` the
   * shared wall clock (Net.worldTime) that sets the time of day.
   */
  update(dt: number, focus: THREE.Vector3, camera: THREE.PerspectiveCamera, unixMs: number) {
    updateMaterialLighting(this.ambient, this.day.tod, this.day.elevation > 0);
    const moonlit = this.day.elevation < MOON_TAKES_OVER;
    this.sun.color.copy(moonlit ? moonColor.value : sunColor.value);
    this.sun.intensity = 1 - 0.3 * sandStorm.value; // dust in the air dims the sun
    // Only the direction matters: the cascades place their own shadow cameras.
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).add(moonlit ? moonDirection.value : sunDirection.value);
    this.sun.target.updateMatrixWorld();
    setShadowNoiseAxes(moonlit ? moonDirection.value : sunDirection.value);
    this.heights.light.value.copy(moonlit ? moonDirection.value : sunDirection.value);
    viewCull.shadowLight.copy(this.heights.light.value);
    viewCull.shadowDistance = this.csm.enabled.value ? graphics.shadowDistance : 0;
    if (this.renderer && this.csm.enabled.value) this.heights.update(this.renderer, this.scene, focus);
    if (this.renderer) this.mothership.update(this.renderer, camera, this.day.tod, unixMs);
    this.fitCascades(camera);
    this.cullSmall();
  }

  /**
   * Casters too small to survive a cascade's blur are not drawn into it (src/world/shadowLod.ts): a player's shadow is crisp in the first
   * cascade and fades out across its far end, instead of turning into a faint smear in the next ones. What is left there (dunes, rocks,
   * wrecks, the pod, bosses) is big enough to keep its shape under the blur.
   */
  private cullSmall() {
    const csm = this.csm;
    if (!csm.camera || !csm.lights.length) return;
    if (!this.lodSet) {
      this.lodSet = true;
      csm.lights.forEach((l, i) => i >= SHADOW_LOD_FIRST && l.shadow!.camera.layers.set(lodLayer(i)));
    }
    this.lodMin.length = csm.lights.length;
    for (let i = SHADOW_LOD_FIRST; i < csm.lights.length; i++) this.lodMin[i] = 0.66 * csm.lights[i].shadow!.radius * csm.texel(i);
    this.lod.update(this.scene, this.lodMin);
  }

  /**
   * Fit the cascades to the widest (sprint) FOV, so the FOV kick doesn't resize them (which would make
   * shadows swim), and set each cascade's depth range and biases from its texel size. The CSM node
   * creates its cascades on the first render; refit when the aspect changes.
   */
  private fitCascades(camera: THREE.PerspectiveCamera) {
    const csm = this.csm;
    const widestFov = comfort.fov + 9;
    if (!csm.camera || (camera.aspect === this.fittedAspect && widestFov === this.fittedFov)) return;
    this.fittedAspect = camera.aspect;
    this.fittedFov = widestFov;
    const fov = camera.fov;
    camera.fov = widestFov;
    camera.updateProjectionMatrix();
    csm.updateFrustums();
    camera.fov = fov;
    camera.updateProjectionMatrix();
    csm.lights.forEach((_light, i) => i < FIRST_CACHED && this.fitLight(i)); // the cached cascades fit themselves each time they are drawn
    csm.invalidate();
  }

  /** Depth range, biases and filter of cascade `i` from the width of its box. */
  private fitLight(i: number) {
    const shadow = this.csm.lights[i].shadow!;
    const cam = shadow.camera;
    const width = cam.right - cam.left; // bounds the slice in every direction, depth included
    const texel = width / SHADOW_MAP;
    cam.near = 1;
    cam.far = LIGHT_MARGIN + width;
    cam.updateProjectionMatrix();
    shadow.bias = (-DEPTH_BIAS_TEXELS * texel) / (cam.far - cam.near); // depth bias is in [0, 1] depth units
    shadow.normalBias = NORMAL_BIAS_TEXELS * texel;
    shadow.radius = PCF_RADIUS_TEXELS[i];
    (shadow as unknown as { texelWorld: number }).texelWorld = texel; // sizes the filter's world-pinned noise
    (shadow as unknown as { filterNode: unknown }).filterNode = i === 0 ? nearShadowFilter : farShadowFilter; // wider than the stock 5-tap PCF
  }
}
