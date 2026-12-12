// What the first-person hands hold and are doing right now: one shared record that the hotbar and survival
// (src/survival.ts) and each held thing (src/held/*.ts, src/teardown/teardown.ts) write, and the viewmodel
// (src/held/viewmodel.ts) and main.ts read.
import type { BossKind } from '../../shared/bosses.ts';

/**
 * What the first-person hands are doing, for the viewmodel (src/held/viewmodel.ts). `drinking` / `filling`
 * are true for the whole sip / refill action.
 */
export type Held = 'none' | 'canteen' | 'telescope' | 'rifle' | 'pistol' | 'blaster' | 'piercer' | 'graviton' | 'jammer' | 'receiver' | 'scrap' | 'grinder' | 'wrench' | 'mace';
/** `tier`: how good the item in hand is (shared/gear.ts tierOf), for its look (src/held/tierLook.ts).
 *  `looking`: spyglass being raised or at the eye; `scoped`: at the eye, view zoomed (hands hidden).
 *  `throwAt`: when the last throw of scrap started (performance.now(), src/held/throw.ts), for the hands' throw; `swingAt`:
 *  when the last swing of the mace started (src/held/mace.ts), for the hands' swing. */
/** Rifle or pistol (src/held/rifle.ts): `aim` 0..1 raised to the eye, `rifleScoped` looking through its scope (hands hidden), `kick`
 *  the recoil to show (1 on firing, decaying), `charge` the cell 0..1 (1: ready to fire). */
export const playerHands = {
  held: 'none' as Held, tier: 1, throwAt: 0, swingAt: 0, drinking: false, filling: false, looking: false, scoped: false,
  aim: 0, rifleScoped: false, kick: 0, charge: 1,
  /** The jammer's lamp (src/held/jammer.ts), 0 dark .. 1 fully lit. */
  jamLamp: 0,
  /** The grinder in hand: the disc's revs 0..1, the same as heard (src/audio/grinderSound.ts spin): they spool up, sag under load and coast down. */
  grind: 0,
  /** How hard the grinder shudders in the hands while it cuts, -1..1 (src/audio/grinderSound.ts judder). */
  grindShake: 0,
  /** What the grinder in hand is doing, for other players to hear (shared/protocol.ts Hands): 0 not running, 1 the disc runs, 2 it is cutting. */
  grinding: 0 as 0 | 1 | 2,
  /** Where the grinder in hand touches something hard (src/held/grinder.ts), or null. */
  grindAt: null as { x: number; y: number; z: number } | null,
  /** The receiver in hand (src/held/receiver.ts): its boss (null: none in hand), needle (rad, + to the left), lamp 0..1. */
  receiver: { kind: null as BossKind | null, needle: 0, lamp: 0 },
};
