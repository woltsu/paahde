// The landing page (no world in the URL) and the end screens over the game (game over, unknown world), in views:
// the start (Join, Create, Character, Options); Character, your look (src/ui/lookView.ts); Join, with tabs for the games this browser joined (kept in localStorage when the
// server says hello, with how each is doing, your name there and how long you've played) and the public games
// (sortable), and in both a box to join a game by its code; Create, a new game's settings (name, public or private,
// most players, a password: server/index.ts /api/worlds), then straight to its lobby. Every
// game's link opens its lobby (src/shell/lobby.ts), whose Join goes through character creation on your first time there. Also the victory screen (every boss beaten), which goes away again: the world plays on. The landing
// page plays the desert guitar (the game's outdoor music, src/audio/music.ts) once the browser lets it, after the first
// click or key.
import { audio } from '../../audio/audio';
import { event, sample, sampleId, sampleUrl, trimGain } from '../../audio/audioConfig';
import { checkName, GAME_NAME, MAX_PLAYERS } from '../../../shared/names.ts';
import { TEXT } from '../../../shared/text.ts';
import { WORLD_ID, WORLD_ID_RE } from '../../../shared/world.ts';
import { HAZE_PARAM, haze } from '../haze';
import { lobbyView } from '../lobby';
import { lookView } from '../../ui/lookView';
import { MENU_CSS, bindOptions, bindTips, optionsHtml } from '../../ui/options';
import { setWorldKey } from '../../profile';
import { landingStyle } from './style';
import { browse, recent } from './worldList';

/** The menu's views, as history.state holds them: the browser's Back and Forward walk them, and moving between them
 *  never loads a page (the background and title stay put). `from`: the lobby was reached from another view. */
export type View = { v: 'intro' } | { v: 'join'; tab: 'mine' | 'pub' } | { v: 'create' } | { v: 'look' } | { v: 'lobby'; id: string; from?: boolean };

/** The page showing now: where views go, why it's up over a game (the end screens), and how to load this page's game. */
let shown: { view: HTMLElement; why?: 'over' | 'missing'; play?: () => void; place: () => void } | null = null;

/** A view's address; the dev flags in this one (debug, the haze's look: src/shell/haze.ts) come along. */
const urlOf = (v: View) => {
  const now = new URLSearchParams(location.search);
  const q = new URLSearchParams(v.v === 'lobby' ? { w: v.id } : {});
  for (const k of ['debug', HAZE_PARAM]) if (now.has(k)) q.set(k, now.get(k)!);
  const s = q.toString().replace(/=(&|$)/g, '$1'); // a bare "debug", not "debug="
  return s ? `${location.pathname}?${s}` : location.pathname;
};
const viewOfUrl = (): View => {
  const id = new URLSearchParams(location.search).get('w') ?? '';
  return WORLD_ID_RE.test(id) ? { v: 'lobby', id } : { v: 'intro' };
};

/** Show the page; `why` puts it over the game as an end screen. `start` is the view to open on (the start screen, or a
 *  game's lobby when its link was opened), `play` loads this page's game (src/shell/entry.ts). */
export function landing(why?: 'over' | 'missing', start: View = { v: 'intro' }, play?: () => void) {
  if (document.getElementById('landing')) return;
  document.exitPointerLock?.();
  // The loading cover (index.html) stays under the menu: Join loads the game behind it, and src/main.ts needs it. Only
  // over a game that's ended does it go.
  if (why) document.getElementById('cover')?.remove();
  landingStyle();
  const el = document.createElement('div');
  el.id = 'landing';
  if (why) el.className = 'over';
  const line = why === 'over' ? TEXT.landing.gameOver : why === 'missing' ? TEXT.landing.noSuchWorld : '';
  el.innerHTML = `${why ? '' : '<div class="bg"></div><div class="shade"></div>'}<h1>${TEXT.game.name}</h1><div class="below">${line ? `<p>${line}</p>` : ''}</div>`;
  // Typing here is not playing: the end screens sit over the game, whose listeners are on window.
  el.addEventListener('keydown', (e) => e.stopPropagation());
  document.body.append(el);
  bindTips(el);
  haze(el, el.querySelector('h1')!); // the title through hot air (src/shell/haze.ts)
  if (!why) music(el);
  const view = document.createElement('div');
  view.className = 'view';
  el.querySelector('.below')!.append(view);
  shown = { view, why, play, place: stage(el, !why) };
  if (!why) {
    history.replaceState(start, '', location.href);
    addEventListener('popstate', onPop);
  }
  render(start);
}

const onPop = (e: PopStateEvent) => shown && render((e.state as View | null) ?? viewOfUrl());

/** Go to view `v` in place; the address follows (a lobby's is the game's link). Over a game (the end screens) a lobby is
 *  a page of its own: the game behind has to go. */
export function nav(v: View, how: 'push' | 'replace' = 'push') {
  if (!shown) return;
  if (shown.why) return void (v.v === 'lobby' ? location.assign(urlOf(v)) : render(v));
  if (how === 'push') history.pushState(v, '', urlOf(v));
  else history.replaceState(v, '', urlOf(v));
  render(v);
}

/** Back to where you were: the view before, or the start screen when there's none in this page (a link opened). */
const back = (v: View) => () => (shown?.why || (v.v === 'lobby' && !v.from) ? nav({ v: 'intro' }) : history.back());

const FAST = '.1s ease-out';
const SLOW = '2.8s cubic-bezier(.3, 0, .2, 1)';
/** Title to what's under it (px). */
const GAP = 22;

/** Lay out `page`'s title (h1) over what's under it (.below), the two centred together. Only the title travels: up out of
 *  the way fast (0.1 s) when a view needs more room, back down slowly when it needs less; a new view (the returned
 *  `place`, after each change) appears where it belongs and fades in (render). When the view grows on its own (a list
 *  or lobby filling in) both go up fast to make room; when it shrinks they stay. With `rise` (the first load) the title
 *  rises slowly into place, and once it has stopped the rest fades in. Too tall to fit, it all sits at the top and the
 *  page scrolls. */
function stage(page: HTMLElement, rise: boolean): () => void {
  const logo = page.querySelector<HTMLElement>('h1')!;
  const below = page.querySelector<HTMLElement>('.below')!;
  let logoAt: number | null = null;
  let belowAt = 0;
  let size = '';
  let fading = false; // the first load's title is still rising: its opacity keeps its own transition
  const target = () => {
    const top = Math.max(16, Math.round((page.clientHeight - logo.offsetHeight - GAP - below.offsetHeight) / 2));
    return { logo: top, below: top + logo.offsetHeight + GAP };
  };
  const moveLogo = (y: number, how: string) => {
    logo.style.transition = how === 'none' ? 'none' : `transform ${how}${fading ? ', opacity 1.4s ease-out' : ''}`;
    logo.style.transform = `translateY(${y}px)`;
    logoAt = y;
  };
  const moveBelow = (y: number, how: string) => {
    below.style.transition = `${how === 'none' ? '' : `transform ${how}, `}opacity .9s ease`;
    below.style.transform = `translateY(${y}px)`;
    below.style.marginBottom = `${y}px`; // the scroll height follows the shift (a transform takes no room)
    belowAt = y;
  };
  const sizeNow = () => `${page.clientHeight}:${below.offsetHeight}`;
  /** A new view: it goes where it belongs, the title follows (fast up, slowly down). */
  const place = () => {
    const t = target();
    size = sizeNow();
    moveBelow(t.below, 'none');
    if (logoAt !== null) return moveLogo(t.logo, t.logo < logoAt ? FAST : SLOW);
    if (!rise || matchMedia('(prefers-reduced-motion: reduce)').matches) return moveLogo(t.logo, 'none');
    // First load: from a little low, slowly up into place; once it has stopped the rest fades in.
    moveLogo(Math.max(t.logo + 60, Math.round((page.clientHeight - logo.offsetHeight) / 2)), 'none');
    logo.style.opacity = '0';
    below.style.transition = 'none'; // hidden at once, not faded out
    below.style.opacity = '0';
    void logo.offsetHeight; // start from there
    below.style.transition = 'opacity .9s ease';
    fading = true;
    moveLogo(t.logo, '2.2s cubic-bezier(.25, .1, .2, 1)');
    logo.style.opacity = '1';
    let done = false;
    const fade = () => {
      if (done) return;
      done = true;
      fading = false;
      below.style.opacity = '1';
    };
    logo.addEventListener('transitionend', (e) => e.propertyName === 'transform' && fade());
    setTimeout(fade, 2600); // if the rise never ends (interrupted by a move)
  };
  // The view grew (or the window changed): make room, both up together, fast. Shrinking, they stay.
  const watch = new ResizeObserver(() => {
    if (!below.isConnected) return void watch.disconnect();
    const now = sizeNow();
    if (now === size || logoAt === null) return;
    const resized = now.split(':')[0] !== size.split(':')[0];
    size = now;
    const t = target();
    if (!resized && t.below >= belowAt) return;
    moveBelow(t.below, FAST);
    moveLogo(t.logo, FAST);
  });
  watch.observe(below);
  watch.observe(page);
  return place;
}

function render(v: View) {
  if (!shown) return;
  const el =
    v.v === 'join' ? joinView(v.tab, back(v))
    : v.v === 'create' ? make(back(v))
    : v.v === 'look' ? lookView(back(v))
    : v.v === 'lobby' ? lobbyView(v.id, back(v), v.id === WORLD_ID ? shown.play : undefined)
    : intro(shown.why);
  const first = !shown.view.childElementCount;
  shown.view.replaceChildren(el);
  shown.place();
  if (!first) el.animate?.([{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: 'ease-out' }); // a short fade in
  const tip = document.querySelector<HTMLElement>('#landing .tip');
  if (tip) tip.style.display = 'none'; // its row is gone
}

/** The page goes (Join: the game loads behind its cover). */
export function leave() {
  removeEventListener('popstate', onPop);
  document.getElementById('landing')?.remove();
  shown = null;
}

/** The start: Join, Create, Character (src/ui/lookView.ts), Options. Over an ended game (the end screens) Join and Create,
 *  and Main menu: the start screen as its own page, the game behind gone (as the Esc menu's, src/ui/menu.ts). */
function intro(why?: string): HTMLElement {
  const buttons = document.createElement('div');
  buttons.className = 'buttons';
  buttons.innerHTML = `<button class="join">${TEXT.landing.join}</button><button class="create">${TEXT.landing.create}</button>${why ? `<button class="mainMenu">${TEXT.menu.mainMenu}</button>` : `<button class="lookBtn">${TEXT.landing.character}</button><button class="optionsBtn">${TEXT.menu.options}</button>`}`;
  buttons.querySelector('.mainMenu')?.addEventListener('click', () => location.assign(urlOf({ v: 'intro' })));
  buttons.querySelector('.join')!.addEventListener('click', () => nav({ v: 'join', tab: 'mine' }));
  buttons.querySelector('.create')!.addEventListener('click', () => nav({ v: 'create' }));
  buttons.querySelector('.lookBtn')?.addEventListener('click', () => nav({ v: 'look' }));
  buttons.querySelector('.optionsBtn')?.addEventListener('click', options);
  return buttons;
}

/** Joining: your games or the public ones (tabs, kept in the history so Back from a lobby comes back to the same one),
 *  the box for a game's code, and back to the start. */
function joinView(start: 'mine' | 'pub', back: () => void): HTMLElement {
  const el = document.createElement('div');
  el.className = 'joinView';
  el.innerHTML = `<div class="seg tabs"><button class="mine">${TEXT.landing.recent}</button><button class="pub">${TEXT.landing.browse}</button></div>
<div class="code"></div><div class="seg sorts"></div><div class="games"></div><div class="buttons"><button class="back">${TEXT.landing.back}</button></div>`;
  el.querySelector('.code')!.replaceWith(codeBox());
  const mine = el.querySelector<HTMLButtonElement>('.mine')!;
  const pub = el.querySelector<HTMLButtonElement>('.pub')!;
  const sorts = el.querySelector<HTMLElement>('.sorts')!;
  const box = el.querySelector<HTMLElement>('.games')!;
  const tab = (t: 'mine' | 'pub') => {
    mine.classList.toggle('on', t === 'mine');
    pub.classList.toggle('on', t === 'pub');
    sorts.replaceChildren();
    sorts.hidden = t !== 'pub';
    box.replaceChildren();
    const open = (id: string) => nav({ v: 'lobby', id, from: true });
    if (t === 'pub') browse(box, sorts, open);
    else recent(box, open, !!shown?.why);
    if (shown && !shown.why) history.replaceState({ v: 'join', tab: t } satisfies View, '', location.href);
  };
  mine.addEventListener('click', () => tab('mine'));
  pub.addEventListener('click', () => tab('pub'));
  el.querySelector('.back')!.addEventListener('click', back);
  tab(start);
  return el;
}

/** Join a game by its code (the id in its link; a whole link pasted works too): to its lobby. */
function codeBox(): HTMLElement {
  const form = document.createElement('form');
  form.className = 'link';
  form.innerHTML = `<input autocomplete="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other"><button>${TEXT.landing.join}</button>`;
  const input = form.querySelector('input')!;
  input.placeholder = TEXT.landing.code;
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    let id = input.value.trim();
    try {
      id = new URL(id).searchParams.get('w') ?? id;
    } catch {} // not a link: the code itself
    id = id.toLowerCase();
    if (!WORLD_ID_RE.test(id)) return input.classList.add('bad');
    nav({ v: 'lobby', id, from: true });
  });
  input.addEventListener('input', () => input.classList.remove('bad'));
  return form;
}

/** Making a game: name, public or private, most players, a password; then straight to its lobby. */
function make(back: () => void): HTMLElement {
  const form = document.createElement('form');
  form.className = 'make';
  form.innerHTML = `<input class="gname" maxlength="${GAME_NAME.max}" autocomplete="off" spellcheck="false" data-1p-ignore data-lpignore="true" data-bwignore data-form-type="other">
<div class="seg"><button type="button" class="pub on">${TEXT.landing.public}</button><button type="button" class="priv">${TEXT.landing.private}</button></div>
<div class="seg"><span class="label">${TEXT.landing.maxPlayers}</span><button type="button" class="minus">−</button><span class="n"></span><button type="button" class="plus">+</button></div>
<input class="pw" type="password" maxlength="64" autocomplete="new-password" data-1p-ignore data-lpignore="true" data-bwignore>
<div class="why"></div>
<div class="buttons"><button class="create">${TEXT.landing.create}</button><button type="button" class="back">${TEXT.landing.back}</button></div>`;
  const name = form.querySelector<HTMLInputElement>('.gname')!;
  const pw = form.querySelector<HTMLInputElement>('.pw')!;
  const why = form.querySelector<HTMLElement>('.why')!;
  const n = form.querySelector<HTMLElement>('.n')!;
  const pub = form.querySelector<HTMLButtonElement>('.pub')!;
  const priv = form.querySelector<HTMLButtonElement>('.priv')!;
  const create = form.querySelector<HTMLButtonElement>('.create')!;
  name.placeholder = TEXT.landing.gameName;
  pw.placeholder = TEXT.landing.passwordOptional;
  let max = MAX_PLAYERS.default;
  let isPublic = true;
  const show = () => {
    n.textContent = String(max);
    pub.classList.toggle('on', isPublic);
    priv.classList.toggle('on', !isPublic);
  };
  show();
  pub.addEventListener('click', () => ((isPublic = true), show()));
  priv.addEventListener('click', () => ((isPublic = false), show()));
  form.querySelector('.minus')!.addEventListener('click', () => ((max = Math.max(MAX_PLAYERS.min, max - 1)), show()));
  form.querySelector('.plus')!.addEventListener('click', () => ((max = Math.min(MAX_PLAYERS.max, max + 1)), show()));
  name.addEventListener('input', () => {
    name.classList.remove('bad');
    why.textContent = '';
  });
  form.querySelector('.back')!.addEventListener('click', back);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = checkName(name.value, GAME_NAME);
    if (!c.ok) {
      name.classList.add('bad');
      why.textContent = TEXT.landing.nameWhy[c.why];
      return name.focus();
    }
    create.disabled = true;
    why.textContent = '';
    try {
      const res = await fetch('api/worlds', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: c.name, public: isPublic, max, password: pw.value }),
      });
      const out = (await res.json()) as { id?: string; key?: string; error?: string };
      if (!res.ok || !out.id) {
        const bad = out.error === 'short' || out.error === 'long' || out.error === 'chars' || out.error === 'banned';
        why.textContent = bad ? TEXT.landing.nameWhy[out.error as 'short'] : res.status === 429 ? TEXT.landing.busy : TEXT.landing.failed;
        create.disabled = false;
        return;
      }
      setWorldKey(out.id, out.key ?? '');
      nav({ v: 'lobby', id: out.id, from: true }, 'replace'); // its lobby in place of the form: Back goes to the start
    } catch {
      why.textContent = TEXT.landing.failed;
      create.disabled = false;
    }
  });
  queueMicrotask(() => name.focus());
  return form;
}

/** The options over the main menu, to set up before joining: the Esc menu's own view (src/ui/options.ts). */
function options() {
  if (!document.getElementById('menuStyle')) {
    const style = document.createElement('style');
    style.id = 'menuStyle';
    style.textContent = MENU_CSS;
    document.head.appendChild(style);
  }
  const menu = document.createElement('div');
  menu.id = 'menu';
  menu.className = 'open';
  menu.style.zIndex = '50';
  menu.innerHTML = `<div class="panel opts">${optionsHtml()}</div>`;
  document.body.append(menu);
  const unbind = bindOptions(menu, {});
  const close = () => { unbind(); menu.remove(); };
  menu.querySelector('.optBack')!.addEventListener('click', close);
  menu.addEventListener('pointerdown', (e) => e.target === menu && close());
}

/** The ambient music (music.ambient in src/audio/audioConfig.ts: "Desert ambience", exactly 112 s, looped whole) through the music slider,
 * faded in; it fades out if the page goes away without leaving (the victory screen's Play on, the lobby's Join). */
export function music(el: HTMLElement) {
  const id = sampleId(event('music.ambient').sounds[0]), LENGTH = sample(id).loop?.[1] ?? 112;
  /** Decoder delay (s) when the browser ignores the LAME header, as in src/audio/music.ts. */
  const MP3_DELAY = 1105 / 44100;
  const buffer = fetch(sampleUrl(id)).then((r) => r.arrayBuffer());
  audio.onStart(async (ctx) => {
    const buf = await ctx.decodeAudioData(await buffer);
    if (!el.isConnected || !audio.music) return;
    const lead = buf.duration > LENGTH + 0.001 ? Math.min(buf.duration - LENGTH, MP3_DELAY) : 0;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.loopStart = lead;
    src.loopEnd = lead + LENGTH;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    gain.gain.setTargetAtTime(event('music.ambient').gain * trimGain(id), ctx.currentTime, 1.5);
    src.connect(gain).connect(audio.music);
    src.start(ctx.currentTime, lead);
    const gone = new MutationObserver(() => {
      if (el.isConnected) return;
      gone.disconnect();
      gain.gain.setTargetAtTime(0, ctx.currentTime, 0.5);
      src.stop(ctx.currentTime + 3);
    });
    gone.observe(document.body, { childList: true });
  });
}

/** Every boss kind is beaten (shared/bosses.ts allBeaten): say so once per world on this browser, then play on. */
export function victory(world: string) {
  const key = `dadajam.won.${world}`;
  try {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(key, '1');
  } catch {}
  if (document.getElementById('landing')) return;
  document.exitPointerLock?.();
  landingStyle();
  const el = document.createElement('div');
  el.id = 'landing';
  el.className = 'over';
  el.innerHTML = `<h1>${TEXT.game.name}</h1><div class="below"><p>${TEXT.landing.won}</p><button>${TEXT.landing.playOn}</button></div>`;
  document.body.append(el);
  stage(el, false)();
  el.querySelector('button')!.addEventListener('click', () => {
    el.remove();
    Promise.resolve(document.querySelector('canvas')?.requestPointerLock()).catch(() => {});
  });
}
