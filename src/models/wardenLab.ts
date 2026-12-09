// The models lab's wardens (models-lab.html?warden; src/models/lab.ts): the warden (src/world/warden.ts) walking and
// running over the lab's dunes, its torso turned on its waist to watch the camera whichever way its legs go.
//   ?warden            four: walking a small circle and running a wide one, both watching (and aiming at) the camera;
//                      one walking a middling circle looking where it goes; one standing in the middle looking about
//                      (now and then a full turn on its hips)
//   ?warden=4          one circling at that speed (m/s), watching the camera, the camera following it; &free: looking
//                      where it goes
//   ?warden=patrol     one hunting round the middle: runs round it, walks off (backing away, sidestepping), stops to
//                      aim, watching the camera throughout; the camera following it
import * as THREE from 'three/webgpu';
import { loadWarden, Patrol, Warden, type Ground } from '../world/warden';
import { WARDEN_RUN, WARDEN_WALK } from '../../shared/warden.ts';

type Driver = (dt: number, now: number) => { x: number; z: number; look: boolean };

/** Goes round a circle of radius r about (cx, cz) at `speed`, anticlockwise seen from above. */
function circle(cx: number, cz: number, r: number, speed: number, a0: number, look: boolean): Driver {
  let a = a0;
  return (dt) => {
    a += (speed / r) * dt;
    return { x: cx + r * Math.cos(a), z: cz + r * Math.sin(a), look };
  };
}

export async function wardenLab(scene: THREE.Scene, ground: Ground, mode: string) {
  await loadWarden();
  const free = new URLSearchParams(location.search).has('free');
  const drivers: Driver[] = [];
  const single = mode !== '';
  if (mode === 'patrol') {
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
  const wardens = drivers.map(() => {
    const w = new Warden(ground);
    scene.add(w.root);
    return w;
  });
  Object.assign(window, { wardenLab: { wardens } }); // for poking at from the console
  const focus = new THREE.Vector3();
  return {
    label: mode === 'patrol' ? 'warden hunting round the middle' : single ? `warden ${mode} m/s` : `wardens: walk ${WARDEN_WALK} · run ${WARDEN_RUN} m/s watching you · walking · standing`,
    /** Where the camera should look, following the one warden (null: the camera's own target). */
    update(dt: number, now: number, eye: THREE.Vector3): THREE.Vector3 | null {
      drivers.forEach((d, i) => {
        const at = d(dt, now);
        wardens[i].update(dt, at.x, at.z, at.look ? eye : null, now);
      });
      if (!single) return null;
      return mode === 'patrol' ? focus.set(0, 1.2, 0).lerp(wardens[0].position, 0.5) : focus.copy(wardens[0].position);
    },
  };
}
