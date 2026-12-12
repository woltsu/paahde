// The landing page's look (src/shell/landing/landing.ts), also worn by the victory screen and the lobby (src/shell/lobby.ts).
export const LANDING_CSS = `
#landing { position: fixed; inset: 0; z-index: 40; display: block; color: #e8d2ae;
  background: #4a2414; font-family: var(--mono); overflow: hidden auto; }
#landing { user-select: none; -webkit-user-select: none; } /* a menu, not a page to copy from: only the boxes take a selection */
#landing input { user-select: text; -webkit-user-select: text; }
#landing .bg { position: fixed; inset: -3%; background: url(./landing.svg) 72% bottom / cover; animation: landing-drift 60s ease-in-out infinite alternate; }
#landing .shade { position: fixed; inset: 0; pointer-events: none;
  background: radial-gradient(ellipse 80% 70% at 50% 55%, transparent 60%, rgba(30, 14, 8, .45) 100%); }
#landing.over .bg, #landing.over .shade { display: none; }
#landing.over { background: rgba(17, 10, 6, 0.82); }
/* The title and what's under it are placed by stage() (transforms, not the layout): only the title moves between views,
   the rest fades in where it belongs. */
#landing h1 { position: absolute; top: 0; left: 0; right: 0; margin: 0; padding-left: .3em; text-align: center; will-change: transform;
  font: clamp(40px, 7vw, 88px) var(--title); letter-spacing: .3em; color: #fff4d0;
  text-shadow: 0 0 40px rgba(255, 179, 71, .45), 0 0 12px rgba(140, 50, 10, .5), 0 2px 3px rgba(60, 20, 5, .45); }
#landing .haze { position: absolute; top: 0; left: 0; width: 100%; height: 100%; pointer-events: none; }
#landing .below { position: absolute; top: 0; left: 0; right: 0; display: grid; justify-items: center; gap: 22px;
  padding: 0 16px 24px; text-align: center; }
#landing p { margin: 0; font: 14px var(--title); letter-spacing: .2em; color: #fff4d0; text-shadow: 0 1px 2px rgba(60, 20, 5, .6); }
#landing .link, #landing .row { display: flex; gap: 0; }
#landing input:not([type=color]) { font: 14px var(--mono); width: min(64vw, 380px); padding: 12px 14px; border: 1px solid rgba(255, 244, 208, .5);
  border-radius: 2px; color: #2a120a; background: rgba(255, 244, 208, .92); outline: none; box-sizing: border-box; }
#landing .link input, #landing .row input:not([type=color]) { border-right: 0; border-radius: 2px 0 0 2px; }
#landing input.bad { border-color: #ff8a6a; box-shadow: inset 0 0 0 1px #ff8a6a; }
#landing input[type=color] { width: 46px; height: auto; padding: 4px; border: 1px solid rgba(255, 244, 208, .5); border-right: 0;
  background: rgba(42, 18, 10, .55); cursor: pointer; }
#landing .link button, #landing .row button { border-radius: 0 2px 2px 0; padding: 12px 18px; }
#landing button { font: 13px var(--mono); padding: 12px 30px; color: #fff4d0; background: rgba(42, 18, 10, .55);
  border: 1px solid rgba(255, 244, 208, .45); border-radius: 2px; cursor: pointer; letter-spacing: .3em;
  text-transform: uppercase; backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
  transition: background .25s, border-color .25s, color .25s; }
#landing button:hover, #landing button.on { background: rgba(255, 244, 208, .92); border-color: #fff4d0; color: #2a120a; }
#landing button:disabled { opacity: .5; cursor: default; }
#landing button:disabled:hover { background: rgba(42, 18, 10, .55); color: #fff4d0; }
#landing .profile { display: grid; gap: 6px; justify-items: center; }
#landing .profile .swatches { display: flex; flex-wrap: wrap; gap: 6px; justify-content: center; }
#landing .profile .swatches button { width: 22px; height: 22px; padding: 0; border-radius: 2px; border: 1px solid rgba(255, 244, 208, .35);
  backdrop-filter: none; -webkit-backdrop-filter: none; }
#landing .profile .swatches button.on, #landing .profile .swatches button:hover { border: 2px solid #fff4d0; }
#landing .codeChip { padding: 6px 14px; font-size: 12px; letter-spacing: .15em; text-transform: none; }
#landing .profile.locked input { cursor: default; background: rgba(255, 244, 208, .7); border-right: 1px solid rgba(255, 244, 208, .5); }
#landing .profile.locked input[type=color] { border-radius: 0 2px 2px 0; }
#landing .why { min-height: 1em; font: 12px var(--mono); color: #ffb39a; text-shadow: 0 1px 2px rgba(60, 20, 5, .6); }
#landing .buttons { display: flex; flex-wrap: wrap; gap: 12px; justify-content: center; }
#landing .make { display: grid; gap: 10px; justify-items: center; }
#landing .seg { display: flex; gap: 8px; align-items: center; justify-content: center; }
#landing .seg button { padding: 10px 18px; }
#landing .seg .n { min-width: 2.5em; font: 15px var(--mono); color: #fff4d0; }
#landing .seg .label { font: 12px var(--mono); letter-spacing: .15em; text-transform: uppercase; opacity: .85; }
#landing .games { display: grid; gap: 8px; width: min(88vw, 440px); }
#landing .view, #landing .joinView { display: grid; gap: 16px; justify-items: center; }
#landing .tabs button { padding: 10px 22px; }
#landing .sorts button { padding: 4px 12px; font-size: 11px; letter-spacing: .15em; }
#landing .sorts[hidden] { display: none; }
#landing .games .none { font: 12px var(--mono); opacity: .7; padding: 12px 0; }
#landing .games ol { display: grid; gap: 6px; margin: 0; padding: 0 2px; list-style: none; max-height: 44vh; overflow-y: auto; }
#landing .games a { display: grid; grid-template-columns: 1fr auto; gap: 2px 16px; padding: 10px 14px; text-align: left;
  color: #fff4d0; text-decoration: none; background: rgba(42, 18, 10, .55); border: 1px solid rgba(255, 244, 208, .25);
  border-radius: 2px; backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); transition: background .25s, border-color .25s, color .25s; }
#landing .games a:hover { background: rgba(255, 244, 208, .92); border-color: #fff4d0; color: #2a120a; }
#landing .games a.dead { opacity: .55; }
#landing .games .id { font: 14px var(--mono); letter-spacing: .1em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#landing .games a { grid-template-columns: 1fr auto; grid-template-rows: auto auto auto; }
#landing .games .stats, #landing .games .you { font: 12px var(--mono); opacity: .8; grid-column: 1; }
#landing .up, #landing .crowd, #landing .mine { display: inline-flex; gap: 5px; align-items: center; justify-content: flex-end; font: 12px var(--mono); opacity: .8; }
#landing .games .crowd { grid-column: 2; grid-row: 2 / span 2; align-self: end; justify-self: end; }
#landing .dot { margin: 0 .5em; }
#landing .games .you { display: flex; align-items: center; }
#landing .games .you .mine { opacity: 1; }
#landing .on { color: #9fe39a; }
#landing .tip { position: fixed; z-index: 60; display: none; padding: 6px 8px; border-radius: 5px; pointer-events: none; font: 11px/1.4 var(--mono);
  letter-spacing: 0; text-transform: none; text-align: left; color: #fff4d0;
  background: rgba(20, 10, 4, 0.96); box-shadow: 0 0 0 1px rgba(255, 240, 220, 0.2), 0 6px 18px rgba(0, 0, 0, 0.5); }
#landing p.stats { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; }
#landing p.stats .up, #landing p.stats .crowd, #landing p.stats .mine { font: inherit; opacity: 1; }
#landing p.stats svg { width: 15px; height: 15px; }
#landing .games a:hover .on { color: #2f6b2a; }
@keyframes landing-drift { from { transform: scale(1) translateX(0); } to { transform: scale(1.06) translateX(-1.5%); } }
@media (prefers-reduced-motion: reduce) { #landing .bg { animation: none; } #landing h1, #landing .below { transition: none !important; } }
`;

/** The page's style, once. */
export function landingStyle() {
  if (document.getElementById('landingStyle')) return;
  const style = document.createElement('style');
  style.id = 'landingStyle';
  style.textContent = LANDING_CSS;
  document.head.appendChild(style);
}
