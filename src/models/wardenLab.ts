// The models lab's wardens (models-lab.html?warden; src/models/lab.ts): the warden (src/world/warden.ts) walking and
// running over the lab's dunes, its torso turned on its waist to watch the camera whichever way its legs go.
//   ?warden            four: walking a small circle and running a wide one, both watching (and aiming at) the camera;
//                      one walking a middling circle looking where it goes; one standing in the middle looking about
//                      (now and then a full turn on its hips)
//   ?warden=4          one circling at that speed (m/s), watching the camera, the camera following it; &free: looking
//                      where it goes
//   ?warden=patrol     one hunting round the middle: runs round it, walks off (backing away, sidestepping), stops to
//                      aim, watching the camera throughout; the camera following it
//   ?warden=sleep      one curled up in its storage form in the middle, waking every so often: its lamp stutters on,
//                      its head comes up, it rises turning to the camera and aims a while, then curls up again;
//                      &still: it stays curled up
// Click (without dragging) to shoot one with a rifle: sparks off its armour; its face (WARDEN_HP hits) blows its head
// apart and it goes on headless, firing blind; its back's vents kill it. With the game's own explosions and sparks.
// &headless: all of them headless from the start.
import * as THREE from 'three/webgpu';
import { loadWarden, Patrol, Warden, type Ground } from '../world/warden';
import { blasts, BLASTS } from '../world/blasts';
import { zaps } from '../world/zaps';
import { WARDEN_FOLD_MS, WARDEN_HP, WARDEN_RUN, WARDEN_WAKE_MS, WARDEN_WALK, WP_FACE, wardenDead } from '../../shared/warden.ts';


type Driver = (dt: number, now: number) => { x: number; z: number; look: boolean; fold?: number };

/** Asleep SLEEP_S, woken (unfolding over WARDEN_WAKE_MS, turning to the camera), up and aiming AWAKE_S, curling up
 *  again (WARDEN_FOLD_MS); round again. `still`: asleep throughout. */
const SLEEP_S = 4, AWAKE_S = 5;
function sleeper(still: boolean): Driver {
  let t = 0;
  return (dt) => {
    t += dt;
    const wake = WARDEN_WAKE_MS / 1000, fold = WARDEN_FOLD_MS / 1000, cycle = SLEEP_S + wake + AWAKE_S + fold;
    const k = still ? 0 : t % cycle;
    const f = k < SLEEP_S ? 1 : k < SLEEP_S + wake ? 1 - (k - SLEEP_S) / wake : k < SLEEP_S + wake + AWAKE_S ? 0 : (k - SLEEP_S - wake - AWAKE_S) / fold;
    return { x: 0, z: 0, look: !still && k >= SLEEP_S && k < SLEEP_S + wake + AWAKE_S, fold: f };
  };
}

/** Goes round a circle of radius r about (cx, cz) at `speed`, anticlockwise seen from above. */
function circle(cx: number, cz: number, r: number, speed: number, a0: number, look: boolean): Driver {
  let a = a0;
  return (dt) => {
    a += (speed / r) * dt;
    return { x: cx + r * Math.cos(a), z: cz + r * Math.sin(a), look };
  };
}

export async function wardenLab(scene: THREE.Scene, ground: Ground, mode: string, camera: THREE.Camera) {
  await loadWarden();
  scene.add(blasts.root, zaps.root);
  blasts.setCamera(camera);
  zaps.setCamera(camera);
  const free = new URLSearchParams(location.search).has('free');
  const drivers: Driver[] = [];
  const single = mode !== '';
  if (mode === 'sleep') drivers.push(sleeper(new URLSearchParams(location.search).has('still')));
  else if (mode === 'patrol') {
    const p = new Patrol(0, -8);
    drivers.push((dt, now) => {
      p.update(dt, 0, 0, now);
      return { x: p.x, z: p.z, look: true };
    });
  } else if (single) {
    const v = Number(mode) || WARDEN_WALK;
    drivers.push(circle(0, 0, Math.max(4, v * 1.6), v, 0, !free));
  } else {
    drivers.push(circle(0, 0, 5, WARDEN_WALK, 0, true));
    drivers.push(circle(0, 0, 13, WARDEN_RUN, 2, true));
    drivers.push(circle(0, 0, 9, WARDEN_WALK * 1.3, 4, false));
    drivers.push(() => ({ x: 0, z: 0, look: false }));
  }
  const headless = new URLSearchParams(location.search).has('headless');
  const wardens = drivers.map(() => {
    const w = new Warden(ground);
    scene.add(w.root);
    w.onHeadBlown = (x, y, z) => blasts.explode(x, y, z, 0, 1, 0, 'air', BLASTS.wardenHead);
    w.onBackBlown = (x, y, z, nx, ny, nz) => {
      blasts.explode(x + nx * 0.2, y, z + nz * 0.2, nx, ny, nz, 'air', BLASTS.wardenBack);
      zaps.burst(x, y, z, nx, ny, nz, 40, 1.5);
    };
    w.onStumpSpark = (x, y, z) => {
      zaps.burst(x, y, z, 0, 1, 0, 4 + Math.floor(Math.random() * 8), 0.5);
      if (Math.random() < 0.35) zaps.puff(x, y + 0.1, z, 0.35, 1.2);
    };
    if (headless) w.setBroken(1 << WP_FACE, false);
    return w;
  });
  /** Hits each weak point has left, per warden; what's broken. */
  const hp = wardens.map(() => [...WARDEN_HP]);
  const broken = wardens.map(() => (headless ? 1 << WP_FACE : 0));
  /** Where each was last driven to. */
  const last: ReturnType<Driver>[] = wardens.map(() => ({ x: 0, z: 0, look: false }));
  Object.assign(window, { wardenLab: { wardens } }); // for poking at from the console
  const focus = new THREE.Vector3();
  return {
    label: mode === 'sleep' ? 'warden curled up, waking now and then' : mode === 'patrol' ? 'warden hunting round the middle' : single ? `warden ${mode} m/s` : `wardens: walk ${WARDEN_WALK} · run ${WARDEN_RUN} m/s watching you · walking · standing`,
    /** A rifle shot from `o` along unit `d`: sparks off what it hits; a weak point losing its last hit breaks. */
    shoot(o: THREE.Vector3, d: THREE.Vector3) {
      let best: { i: number; index: number; dist: number; normal: THREE.Vector3 } | null = null;
      wardens.forEach((w, i) => {
        if (w.dead > 0) return;
        const h = w.raycast(o, d, best ? best.dist : 200);
        if (h && (!best || h.dist < best.dist)) best = { i, ...h };
      });
      const hit = best as { i: number; index: number; dist: number; normal: THREE.Vector3 } | null;
      const end = o.clone().addScaledVector(d, hit ? hit.dist : 200);
      const from = o.clone().addScaledVector(d, 0.5).add(new THREE.Vector3(0, -0.25, 0));
      zaps.beam(from.x, from.y, from.z, end.x, end.y, end.z, false);
      if (!hit) return;
      const n = hit.normal;
      if (hit.index < 0) {
        zaps.burst(end.x, end.y, end.z, n.x, n.y, n.z, 8, 0.6);
        return;
      }
      zaps.burst(end.x, end.y, end.z, n.x, n.y, n.z, 18, 1);
      if (--hp[hit.i][hit.index] > 0) return;
      broken[hit.i] |= 1 << hit.index;
      wardens[hit.i].setBroken(broken[hit.i]);
    },
    /** Where the camera should look, following the one warden (null: the camera's own target). */
    update(dt: number, now: number, eye: THREE.Vector3): THREE.Vector3 | null {
      drivers.forEach((d, i) => {
        const w = wardens[i];
        if (wardenDead(broken[i])) w.dead += dt;
        // Dead, it stays where it fell.
        const at = w.dead > 0 ? last[i] : (last[i] = d(dt, now));
        if (at.fold !== undefined) w.fold = at.fold;
        w.update(dt, at.x, at.z, at.look && w.dead <= 0 ? eye : null, now);
      });
      blasts.update(dt);
      zaps.update(dt);
      if (!single) return null;
      if (mode === 'sleep') return focus.set(0, 0.9, 0);
      return mode === 'patrol' ? focus.set(0, 1.2, 0).lerp(wardens[0].position, 0.5) : focus.copy(wardens[0].position);
    },
  };
}
