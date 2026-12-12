// The landing page's lists of games (yours and the public ones, src/shell/landing/landing.ts) and the marks on each
// row (clock, crowd, hourglass, lock, lives, bosses, seats), which the lobby (src/shell/lobby.ts) and the Esc menu's icons reuse.
import { BOSS_KINDS } from '../../../shared/bosses.ts';
import type { WorldStats } from '../../../shared/protocol.ts';
import { TEXT } from '../../../shared/text.ts';
import { WORLD_ID } from '../../../shared/world.ts';
import { getBrowserId } from '../../profile';
import { joined, saveJoined } from './recent';

export const CLOCK_SVG = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>`;
export const HOURGLASS_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round" aria-hidden="true"><path d="M6 3h12M6 21h12M7 3c0 5 10 5 10 9s-10 4-10 9M17 3c0 5-10 5-10 9s10 4 10 9"/></svg>';
export const GROUP_SVG = `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true"><circle cx="9" cy="8" r="3.4"/><path d="M2.5 20c0-3.6 2.9-6.2 6.5-6.2s6.5 2.6 6.5 6.2z"/><g opacity=".65"><circle cx="16.8" cy="8.8" r="2.7"/><path d="M15 14c.6-.2 1.2-.3 1.8-.3 2.9 0 4.7 2.2 4.7 5.3h-4.6c-.2-2-.8-3.7-1.9-5z"/></g></svg>`;

/** How long the game has been going, by a clock. */
export function uptimeEl(s: WorldStats): HTMLElement {
  const el = document.createElement('span');
  el.className = 'up';
  el.dataset.tip = TEXT.landing.tipUptime;
  el.innerHTML = CLOCK_SVG;
  el.append(TEXT.landing.uptime(Math.max(0, Math.floor((Date.now() - s.created) / 60_000))));
  return el;
}

/** Everyone who has ever played the game: a group and the number, like the clock. */
export function crowdEl(s: WorldStats): HTMLElement {
  const el = document.createElement('span');
  el.className = 'crowd';
  el.dataset.tip = TEXT.landing.players(s.players);
  el.innerHTML = GROUP_SVG;
  el.append(String(s.players));
  return el;
}

/** Your own time played in the game, by the hourglass (as in the Esc menu); exact on hover. */
export function playedEl(ms: number): HTMLElement {
  const min = Math.floor(ms / 60_000);
  const el = document.createElement('span');
  el.className = 'mine';
  el.dataset.tip = TEXT.menu.server.playedTip(min);
  el.innerHTML = HOURGLASS_SVG;
  el.append(TEXT.menu.server.played(min));
  return el;
}

/** The dot between marks on a line. */
export const dot = () => {
  const el = document.createElement('span');
  el.className = 'dot';
  el.textContent = '·';
  return el;
};

/** A bit of text with a hover tip (bindTips, src/ui/options.ts: the Esc menu's own). */
function tipped(text: string, tip: string, cls = ''): HTMLElement {
  const el = document.createElement('span');
  el.textContent = text;
  el.dataset.tip = tip;
  if (cls) el.className = cls;
  return el;
}

/** The lock by a game with a password. */
export const lockMark = () => tipped(TEXT.landing.lockedMark, TEXT.landing.tipLocked, 'lock');

/** Lives, bosses beaten and online now / max (lit when someone's on), each with its hover tip. */
export function statsLine(s: WorldStats, into: HTMLElement) {
  const n = BOSS_KINDS.filter((_, i) => s.beaten & (1 << i)).length;
  const life = s.lives > 0 ? tipped(TEXT.landing.lives(s.lives), TEXT.menu.server.lives(s.lives)) : tipped(TEXT.landing.gameOver, TEXT.landing.gameOver);
  const bosses = tipped('◆'.repeat(n) + '◇'.repeat(BOSS_KINDS.length - n), TEXT.menu.server.bosses(n, BOSS_KINDS.length));
  const seats = tipped(TEXT.landing.seats(s.online, s.max), TEXT.landing.tipSeats, s.online ? 'on' : '');
  into.replaceChildren(life, dot(), bosses, dot(), seats);
}

/** A game in one of the lists: name and how long it's been going; lives, bosses and who's on; with `mine` your name
 *  and time there (the hourglass); in the corner everyone who has played it. */
function gameRow(s: WorldStats, open: (id: string) => void, mine = false): HTMLLIElement {
  const li = document.createElement('li');
  const a = document.createElement('a');
  a.href = `?w=${encodeURIComponent(s.id)}`;
  if (s.lives <= 0) a.className = 'dead';
  a.innerHTML = `<span class="id"></span><span class="stats"></span>`;
  const [id, line] = a.querySelectorAll('span');
  id.textContent = s.name;
  if (s.locked) id.append(' ', lockMark());
  id.after(uptimeEl(s));
  // Into its lobby in place; a new tab (Ctrl, middle click) still opens its link.
  a.addEventListener('click', (e) => {
    if (e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open(s.id);
  });
  statsLine(s, line);
  a.append(crowdEl(s));
  if (mine && (s.you || s.played)) {
    const y = document.createElement('span');
    y.className = 'you';
    if (s.you) y.append(s.you, dot());
    y.append(playedEl(s.played ?? 0));
    a.append(y);
  }
  li.append(a);
  return li;
}

/** A list of games, or `empty` if there are none. */
function gameList(box: HTMLElement, rows: HTMLLIElement[], empty: string) {
  if (!rows.length) {
    const none = document.createElement('div');
    none.className = 'none';
    none.textContent = empty;
    return box.replaceChildren(none);
  }
  const ol = document.createElement('ol');
  ol.append(...rows);
  box.replaceChildren(ol);
}

/** The games this browser joined before, once the server says how they're doing; worlds that are gone drop out.
 *  `over`: the page is over a game (an end screen), which stays out of the list. `open` goes to a game's lobby. */
export async function recent(box: HTMLElement, open: (id: string) => void, over: boolean) {
  const list = joined().filter((j) => j.id !== WORLD_ID || !over); // not the game you're in
  if (!list.length) return gameList(box, [], TEXT.landing.noMine);
  let stats: WorldStats[];
  try {
    // Posted: the browser id (who you are in each world, for your name and play time there) stays out of URLs.
    const res = await fetch('api/worlds/mine', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: list.map((j) => j.id), browserId: getBrowserId() }),
    });
    if (!res.ok) return;
    stats = await res.json();
  } catch {
    return;
  }
  const byId = new Map(stats.map((s) => [s.id, s]));
  saveJoined(joined().filter((j) => j.id === WORLD_ID || byId.has(j.id)));
  const rows = list.filter((j) => byId.has(j.id));
  if (!box.isConnected) return;
  gameList(
    box,
    rows.map((j) => {
      return gameRow(byId.get(j.id)!, open, true);
    }),
    TEXT.landing.noMine,
  );
}

type Sort = keyof typeof TEXT.landing.sortBy;
const SORTS: Record<Sort, (a: WorldStats, b: WorldStats) => number> = {
  online: (a, b) => b.online - a.online || b.players - a.players,
  name: (a, b) => a.name.localeCompare(b.name),
  lives: (a, b) => b.lives - a.lives,
};
let sort: Sort = 'online';

/** The public games still being played (server/index.ts /api/browse), in the order picked in `sorts`; `open` goes to a
 *  game's lobby. */
export async function browse(box: HTMLElement, sorts: HTMLElement, open: (id: string) => void) {
  let list: WorldStats[];
  try {
    const res = await fetch('api/browse');
    if (!res.ok) return;
    list = await res.json();
  } catch {
    return;
  }
  if (!box.isConnected) return;
  const draw = () => {
    sorts.replaceChildren(
      ...(Object.keys(SORTS) as Sort[]).map((k) => {
        const b = document.createElement('button');
        b.textContent = TEXT.landing.sortBy[k];
        b.classList.toggle('on', k === sort);
        b.addEventListener('click', () => ((sort = k), draw()));
        return b;
      }),
    );
    const again = document.createElement('button');
    again.textContent = TEXT.landing.refresh;
    again.addEventListener('click', () => browse(box, sorts, open));
    sorts.append(again);
    gameList(box, [...list].sort(SORTS[sort]).map((s) => gameRow(s, open)), TEXT.landing.noGames);
  };
  draw();
}
