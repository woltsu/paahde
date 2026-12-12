// The players' side of the world from the server: our heat and canteen, the world's lives, names, chat, joins and
// deaths, short notices for the HUD, and the debug menu's world-state snapshots.
import type { Handlers } from './handlers.ts';

export const PLAYERS = {
  lives: (net, msg) => net.onLives?.(msg.n, msg.beaten),
  water: (net, msg) => {
    net.water = { heat: msg.heat, sips: msg.sips, maxSips: msg.maxSips, rising: msg.rising, temp: msg.temp, shade: msg.shade, at: performance.now() };
    net.onWater?.(msg);
  },
  names: (net, msg) => {
    if (msg.reset) net.names.clear();
    for (const [id, name] of msg.names) net.names.set(id, name);
  },
  chat: (net, msg) => net.onChat?.(msg),
  joined: (net, msg) => net.onJoined?.(msg),
  obituary: (net, msg) => net.onObituary?.(msg),
  obituaries: (net, msg) => net.onObituaries?.(msg.list),
  notice: (net, msg) => net.onNotice?.(msg.text),
  tended: (net, msg) => net.onTended?.(msg.what),
  snapshots: (net, msg) => net.onSnapshotList?.(msg.list, msg.saved),
  snapshot: (net, msg) => net.onSnapshot?.(msg.slot),
} satisfies Partial<Handlers>;
