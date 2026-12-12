// Enemies and fights from the server: the walkers', drones' and bosses' recent states (src/bots/ interpolates them,
// like remote players), their shots, and the players' own (rifle zaps, thrown scrap, mace swings, broken shields).
import { F_STRIDE } from '../../shared/guardians.ts';
import type { ServerMsg } from '../../shared/protocol.ts';
import type { Handlers } from './handlers.ts';
import type { Net } from './net.ts';

const bolt = (net: Net, msg: Extract<ServerMsg, { t: 'shot' | 'boom' | 'missile' | 'blast' }>) => net.onBolt?.(msg);
const toss = (net: Net, msg: Extract<ServerMsg, { t: 'toss' | 'tossEnd' }>) => net.onToss?.(msg);

export const BOTS = {
  bots: (net, msg) => {
    // From another level than the last ones (we moved): nothing to blend them with.
    if ((msg.lv ?? 0) !== (net.bots.at(-1)?.lv ?? 0)) net.bots.length = 0;
    net.bots.push(msg);
    if (net.bots.length > 12) net.bots.shift();
  },
  bosses: (net, msg) => {
    net.bosses.push(msg);
    if (net.bosses.length > 12) net.bosses.shift();
  },
  bossFx: (net, msg) => {
    if (net.bossFx.length < 64) net.bossFx.push(msg);
  },
  called: (net, msg) => void (net.called = msg.b),
  shot: bolt, boom: bolt, missile: bolt, blast: bolt,
  zap: (net, msg) => {
    net.shotAt.set(msg.by, performance.now());
    net.onZap?.(msg);
  },
  toss, tossEnd: toss,
  swing: (net, msg) => net.onSwing?.(msg),
  shieldBreak: (net, msg) => net.onShieldBreak?.(msg),
} satisfies Partial<Handlers>;

/** The guardians' planted feet in a 'bots' message, as posts we can't walk through (shared/sim.ts collideLegs). */
export function legPosts(msg: Extract<ServerMsg, { t: 'bots' }> | undefined): number[] {
  const f = msg?.f ?? [], posts: number[] = [];
  for (let i = 0; i + F_STRIDE <= f.length; i += F_STRIDE) if (f[i + 5] === 0) posts.push(f[i + 2], f[i + 3], f[i + 4]);
  return posts;
}
