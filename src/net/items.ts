// Items from the server (shared/items.ts, docs/netcode.md): its answer replaces a box we may have predicted a move in,
// the packs of the dead and the loot on the sand come as changes, and the shared sessions of large crash sites and
// the disassembly table go on to the disassembly mode (src/main.ts hands onSite to it).
import { corpseBox, CORPSES } from '../../shared/corpse.ts';
import type { Handlers } from './handlers.ts';
import type { Net, SiteMsg } from './net.ts';

const site = (net: Net, msg: SiteMsg) => net.onSite?.(msg);

export const ITEMS = {
  items: (net, msg) => {
    net.boxes[msg.box] = msg.slots;
    net.onItems?.(msg.box, msg.got);
  },
  corpses: (net, msg) => {
    if (msg.reset) {
      for (const id of CORPSES.keys()) delete net.boxes[corpseBox(id)];
      CORPSES.clear();
    }
    for (const id of msg.remove) {
      CORPSES.delete(id);
      delete net.boxes[corpseBox(id)];
    }
    for (const c of msg.add) CORPSES.set(c.id, c);
    net.onCorpses?.();
  },
  loot: (net, msg) => {
    if (msg.reset) net.loot.clear();
    for (const id of msg.remove) net.loot.delete(id);
    for (const l of msg.add) net.loot.set(l.id, l);
    net.onLoot?.();
  },
  scrapGot: (net, msg) => net.onScrapGot?.(msg.n, msg.dropped),
  siteState: site, siteDone: site, siteTake: site, sites: site, siteReset: site, bench: site, siteTook: site, siteRolls: site,
} satisfies Partial<Handlers>;
