import { biome } from '../../shared/biomes.ts';
import { indoors, inShelter } from '../../shared/shelters.ts';
import { waterAt, wellAt, wellSpec } from '../../shared/wells.ts';
import { placed } from '../../shared/placed.ts';
import { nearPod } from '../../shared/podSpot.ts';
import { TOWER, towersNear } from '../../shared/towers.ts';
import type { level } from '../../shared/levels.ts';
import { towerSound } from '../audio/towerSound';
import type { Speech } from '../speech';
import type { Survival } from '../survival';
import type { StormFx } from '../weather/storm';
import type { GasFx } from '../weather/gas';
import type { Net } from '../net/net';
import type { DesertStage } from '../levels/desert';
import type { Stage } from '../levels/stage';
import type { Reach } from './interactions';

/** At an electric well that doesn't run (shared/wells.ts), and why: its pump's parts, or its power. */
function dryWell(m: { x: number; y: number; z: number }): 'parts' | 'power' | null {
  if (waterAt(m.x, m.y, m.z)) return null;
  const w = wellAt(m.x, m.y, m.z, 0, placed, true);
  return w ? (wellSpec(w.parts) ? 'power' : 'parts') : null;
}

export type RemarkDeps = {
  net: Net;
  speech: Speech;
  sky: DesertStage['sky'];
  survival: Survival;
  storm: StormFx;
  gas: GasFx;
  bossFx: DesertStage['bossFx'];
};

/** What the character says (src/speech.ts): each frame, what goes on round them, and once each what comes in reach
 *  or into the bag. */
export class Remarks {
  private readonly d: RemarkDeps;
  /** The find last looked at, so the character remarks on it once per look (src/speechLines.ts 'see'). */
  private seenFind: number | null = null;
  /** The vehicle (id and whether it works) we last looked at, for the speech. */
  private seenVehicle: string | null = null;
  /** The machine or wreck last in reach ('near'), and the item ids in the bag at the last frame ('got'; null until the
   *  bag first arrives: what we log in with is old news). */
  private seenSite: string | null = null;
  private bagIds: Set<number> | null = null;

  constructor(deps: RemarkDeps) {
    this.d = deps;
  }

  update(frameDt: number, L: ReturnType<typeof level>, stage: Stage, reach: Reach) {
    const { net, speech, sky, survival, storm, gas, bossFx } = this.d;
    const { vehicle, find, site, small, wreck } = reach;
    const s = net.me;
    const w = net.water;
    const m = net.me;
    speech.update(frameDt, { day: sky.day.elevation > 0, indoors: L.indoors || indoors(m.x, m.y, m.z), shelter: L.things && inShelter(m.x, m.y, m.z),
      atPump: L.things && !!waterAt(m.x, m.y, m.z), dryWell: L.things ? dryWell(m) : null, mudflat: L.things && biome('mudflat', m.x, m.z) > 0.7, heat: survival.heatLevel, rising: w.rising, shade: w.shade, sips: w.sips, maxSips: w.maxSips,
      storm: storm.level, stormWarning: storm.warning, frontComing: storm.frontComing, choking: storm.choking, lee: storm.lee, gasComing: gas.coming, gassed: gas.gassing, riding: s.riding && !s.tug, boss: bossFx.combat,
      bag: net.boxes.bag ?? [], dead: survival.dead || net.down !== null, atPod: L.things && nearPod(m.x, m.z, 4),
      underTower: L.things && towersNear(m.x, m.z, 14).some((t) => m.y < t.y + 3),
      towerTop: L.things && towersNear(m.x, m.z, 8).some((t) => m.y > t.y + TOWER.height - 0.5), towerVoice: towerSound.hearing,
      beat: stage.level === m.level && stage.beat ? { ...stage.beat(m), gates: m.gates } : null });
    const vehicleKey = vehicle ? `${vehicle.v.id}:${vehicle.v.up}` : null;
    if (vehicleKey !== this.seenVehicle) {
      this.seenVehicle = vehicleKey;
      if (vehicle) speech.event('vehicle', vehicle.v);
    }
    if ((find?.id ?? null) !== this.seenFind) {
      this.seenFind = find?.id ?? null;
      if (find) speech.event('see', find);
    }
    const nearKey = site ? `m${site.site.id}` : wreck ? `w${wreck.id}` : null;
    if (nearKey !== this.seenSite) {
      this.seenSite = nearKey;
      if (site) speech.event('near', { kind: site.site.kind, carry: small });
      else if (wreck) speech.event('near', { kind: wreck.kind, carry: true });
    }
    if (net.boxes.bag) {
      for (const it of net.boxes.bag) if (it && this.bagIds && !this.bagIds.has(it.id)) speech.event('got', it);
      this.bagIds = new Set(net.boxes.bag.flatMap((it) => (it ? [it.id] : [])));
    }
  }
}
