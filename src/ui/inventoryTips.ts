// What the inventory (src/ui/inventory.ts) shows of an item: its icon (a Blender render, or a lettered tile), its name,
// a battery's charge bar, rarity colours and the hover tooltip (gear quality, parts, effects, how to use it).
import { GEAR, isGear, partsOf, quality, repaired, slotLabel, tierOf } from '../../shared/gear.ts';
import { effectsList } from '../../shared/effects.ts';
import { chargeOf, ITEMS, URANIUM, type Item } from '../../shared/items.ts';
import { partOf, URANIUM_LOOK } from '../../shared/parts.ts';
import { RARITY, SALVAGE, TIERS } from '../../shared/salvage.ts';
import { cells } from '../../shared/power.ts';
import { hintKeys } from '../input/bindings';
import { TEXT } from '../../shared/text.ts';

// Every item's icon is a Blender render (docs/icons.md), shown `fit`: stretched over the item's cells (--pw/--ph from
// iconScale) keeping its shape, so an icon rendered at the item's grid shape fills them. Gear (tools/blender/finds.py),
// the buildings and placeables (tools/blender/placeables.py), the base materials, the wrench, the mace, the carried machines
// and the cart (tools/blender/icons.py) are; the parts, relics and salvage are still square.
const fit = (src: string, extra = '') => `<img class="fit" src="./icons/${src}.png" alt="" draggable="false"${extra}>`;
const ICONS: Record<string, string> = {};
for (const k of [...Object.keys(GEAR), 'grinder', 'plant_bed', 'uv_lamp', 'bedroll', 'power_pole', 'tarp', 'scrap', 'cloth', 'wrench', 'scrap_mace',
  'robot_arm', 'control_cabinet', 'winch', 'solenoid_valve', 'beacon', 'pod_console', 'pod_powerbox', 'workbench', 'dismantle_bench', 'storage_chest']) ICONS[k] = fit(`items/${k}`);
// A radio tower's fixtures (shared/towers.ts) have no renders of their own: the nearest look-alikes'.
ICONS.tower_radio = fit('items/control_cabinet');
ICONS.tower_dish = fit('items/motor_basic');
ICONS.tower_feed = fit('items/coil_basic');
// Wiring is what a wiring coil comes out as (shared/parts.ts UNTIERED): the coil's render.
ICONS.wiring = fit('items/coil_basic');
// The beginning's relay (shared/items.ts tut_relay): a relay's render.
ICONS.tut_relay = fit('items/relay_basic');
// The uranium cell has no tier (shared/parts.ts UNTIERED): one of its renders.
ICONS[URANIUM] = fit(`items/uranium_${URANIUM_LOOK}`);
// The enemies' and bosses' own parts (tools/blender/relics.py).
for (const k of ['drone_transponder', 'brood_gland', 'servo_heart', 'hive_core', 'queen_eye', 'furnace_heart']) ICONS[k] = fit(`items/${k}`);
// The cart (shared/cart.ts) at each level, as src/world/carts.ts draws it (tools/blender/icons.py): packed, the shade, the workshop.
const CART_ICONS = ['cart', 'cart_shade', 'cart_workshop'].map((k) => fit(`items/${k}`));
ICONS.cart = CART_ICONS[0];
/** The cart's icon at `level` (0 packed, 1 shade, 2 workshop): the build menu's offer to raise it there. */
export const cartIcon = (level: number) => CART_ICONS[Math.min(level, CART_ICONS.length - 1)];
const hex = (c: number) => `#${c.toString(16).padStart(6, '0')}`;
/** "180 W", "1.2 kW". */
export const watts = (w: number) => (w < 1000 ? `${Math.round(w)} W` : `${(w / 1000).toFixed(1)} kW`);
/** Kilowatt-hours: two decimals under one, one above. */
export const kwh = (x: number) => x.toFixed(x < 1 ? 2 : 1);
/** Parts (shared/parts.ts) use their rendered icons, public/icons/items/<part>_<tier>.png (tools/blender/items.py); a lettered tile in the rarity colour if one fails. */
function partIcon(kind: string) {
  const letter = (ITEMS[kind]?.label.split(' ').pop() ?? '?')[0].toUpperCase();
  return fit(`items/${kind}`, ` onerror="this.outerHTML='<b class=&quot;tile&quot;>${letter}</b>'"`);
}
/** Carried salvage wrecks use their Blender-rendered icons, public/icons/salvage/<id>.png (tools/blender/salvage). */
const salvageIcon = (kind: string) => fit(`salvage/${kind}`);
export const itemIcon = (kind: string) =>
  ICONS[kind] ?? (partOf(kind) ? partIcon(kind) : kind in SALVAGE ? salvageIcon(kind) : `<b>${(ITEMS[kind]?.label ?? kind).slice(0, 3)}</b>`);
export const itemLabel = (kind: string) => ITEMS[kind]?.label ?? kind;
/** A battery's charge bar to lay over its icon (in a positioned slot), '' for anything else. */
export function chargeBar(it: Item): string {
  const q = chargeOf(it);
  return q === null ? '' : `<div class="charge" style="--q:${q.toFixed(3)}"><i></i></div>`;
}

/** Quality as a rarity name (rounded down: three Scrap parts and one Quality is still Scrap... ish). */
export function qualityName(q: number) {
  return RARITY[TIERS[Math.max(0, Math.min(3, Math.floor(q + 1e-6)))]].name;
}

/** Rarity colour (shared/salvage.ts RARITY) of an item with a tier, as CSS, or null. */
export const rarityColor = (kind: string) => {
  const t = ITEMS[kind]?.tier;
  return t ? hex(RARITY[t].color) : null;
};

/** An item's rarity colour: a part's tier, or repaired gear's (shared/gear.ts tierOf: what it looks like, src/held/tierLook.ts). */
export const itemColor = (it: Item) => (isGear(it.kind) && repaired(it) ? hex(RARITY[TIERS[tierOf(it)]].color) : rarityColor(it.kind));

/** An item's gear effects (shared/effects.ts) as chips coloured by tone, held-only ones marked "in hand"; '' if none. */
function effectChips(kind: string): string {
  const fx = effectsList(kind);
  if (!fx.length) return '';
  return `<div class="fx">${fx.map(({ def, held }) => `<span class="chip ${def.tone}">${def.label}${held ? ` <i>${TEXT.inventory.inHand}</i>` : ''}</span>`).join('')}</div>`;
}

/** Tooltip for an item: its name in its rarity colour; gear says how good it is, the part in each slot (or what's
 *  missing) and how to use it; and its gear effects as chips. */
export function tipHtml(it: Item): string {
  const c = itemColor(it);
  let html = `<div class="name"${c ? ` style="color:${c}"` : ''}>${itemLabel(it.kind)}${it.n > 1 ? ` ×${it.n}` : ''}</div>`;
  const q = chargeOf(it);
  const cell = cells([it.kind])[0];
  if (q !== null && cell) html += `<div class="sub level">${chargeBar(it)}${kwh(q * cell.kwh)} / ${kwh(cell.kwh)} kWh</div>`;
  if (!isGear(it.kind)) return html + effectChips(it.kind);
  const ok = repaired(it);
  const parts = partsOf(it);
  html += `<div class="sub">${ok ? qualityName(quality(it)) : `<span class="miss">${TEXT.inventory.broken}</span>`}</div><div class="parts">`;
  GEAR[it.kind].slots.forEach((slot, i) => {
    const p = parts[i];
    const pc = p && rarityColor(p);
    html += `<span class="k">${slotLabel(slot)}</span>`
      + (p ? `<span${pc ? ` style="color:${pc}"` : ''}>${itemLabel(p)}</span>` : `<span class="miss">${TEXT.inventory.missing}</span>`);
  });
  html += '</div>';
  html += effectChips(it.kind);
  if (ok) html += `<div class="use">${GEAR[it.kind].use(hintKeys())}</div>`;
  return html;
}
