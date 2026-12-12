// Terrain edits from the server (docs/netcode.md "Terrain edits"): the edit layer is the server's, sent as absolute
// values, chunk by chunk as we come near, live edits before each snapshot, and the wind's healing as one word.
import { heal } from '../../shared/dig.ts';
import { decodeChunk } from '../../shared/network.ts';
import { EDIT_CHUNK, edits, TerrainEdits } from '../../shared/terrain.ts';
import type { Handlers } from './handlers.ts';

/** Chunks we held before a (re)join; whatever the server doesn't resend is dropped. Kept with `edits`, which is one
 *  for the page too. */
const staleChunks = new Set<string>();

export const TERRAIN = {
  terrainChunks: (_net, msg) => {
    if (msg.reset) {
      staleChunks.clear();
      for (const [cx, cz] of edits.entries()) staleChunks.add(TerrainEdits.key(cx, cz));
    }
    for (const c of msg.chunks) {
      const mm = decodeChunk(c);
      if (!mm) continue;
      staleChunks.delete(TerrainEdits.key(c.cx, c.cz));
      edits.setChunk(c.cx, c.cz, mm);
    }
    for (const [cx, cz] of msg.remove ?? []) edits.deleteChunk(cx, cz);
    if (msg.done) {
      for (const k of staleChunks) {
        const [cx, cz] = k.split(',').map(Number);
        edits.deleteChunk(cx, cz);
      }
      staleChunks.clear();
    }
  },
  terrainEdit: (_net, msg) => {
    for (const [cx, cz, cells] of msg.chunks) {
      // A live edit can arrive before that chunk's baseline. Clear the previous connection's version first;
      // the later full chunk supplies the rest, or this was a new chunk whose untouched cells are zero.
      if (staleChunks.delete(TerrainEdits.key(cx, cz))) edits.deleteChunk(cx, cz);
      for (let i = 0; i + 1 < cells.length; i += 2) {
        const index = cells[i];
        edits.setMm(cx * EDIT_CHUNK + index % EDIT_CHUNK, cz * EDIT_CHUNK + Math.floor(index / EDIT_CHUNK), cells[i + 1]);
      }
    }
  },
  terrainHeal: () => void heal(edits),
} satisfies Partial<Handlers>;
