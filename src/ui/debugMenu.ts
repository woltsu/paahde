// Debug menu: with `debug` in the URL (?debug), F3 (or `) toggles a small panel; without it the keys do nothing. Opening it frees the mouse so the controls can be clicked.
// The panel is collapsible sections (Time, Spawn, Weather, Give, Travel, Camera & look, Player & world; which are open is
// remembered per browser) and scrolls when taller than the screen. "Working bike" / "Broken bike" (Spawn) put a motorcycle 3 m in front of you, "Working quad" / "Broken quad" a quad.
// Time of day: a slider that holds the sky at that time (local view only), or, with "Apply to all players",
// moves the shared server clock for everyone, production included. "Sandstorm here" summons one on you
// (for everyone, after the usual warning); "Local sandstorm" sends one at you from just upwind at once, seen only by you;
// "Storm front" rolls a mega-storm front in over everyone (30 s to the first of them); "Poison gas" creeps gas in over
// everyone the same way (shared/gas.ts), by day too.
// "Guardian here" / "Drone here" bring the nearest guardian, or a drone (by day too), to you, for everyone; "Jet here"
// sends a jet over you (the drone and the flying wing take turns); "Crawlers here" sets a pack of crawlers on you.
// "Tone" switches the tone curve live (src/render/tone.ts toneControl); "white" is the filmic curve's white point.
// "Audio workbench" (at the top) opens src/audio/audioBench.ts on the left: any sound event, sample or synth played round you,
// levels tuned live; it closes with its own Close button or this one again.
// "Fly camera" (src/flyCam.ts) leaves the body and flies the view freely, for shooting video; "Hide HUD" clears the
// screen while flying, and FOV / smooth / bank shape the shot.
// "Give gear" puts one of every piece of gear (shared/gear.ts), repaired with Scrap parts, and a laser rifle, pistol and jammer in your bag and equipment.
// "Give materials" puts a full stack each of scrap, cloth and wiring in your bag, to build with.
// "Go to level" moves you into a level (shared/levels.ts), or back out to the desert, through the server's door move.
// "Give item" puts any one item (shared/items.ts ITEMS; type to search by name or id) in your bag: a count of it, or gear
// repaired with parts of the chosen tier, or broken.
// "Scenarios" (the header's other view, dev server only): gameplay test scenarios as world-state snapshots
// (server/snapshot.ts, docs/scenarios.md), in the test world (?w=test) only. Load replaces the whole world with one, you
// its protagonist (the page reloads into it); Save keeps the world as it is now as one (scenarios/<id>.json).
import { isBound } from '../input/bindings';
import { BEATS } from '../../shared/levels/beginning.ts';
import { LEVELS } from '../../shared/levels.ts';
import { onCloseMenus, ui } from '../input/input';
import { BOSS_KINDS, BOSSES, type BossKind } from '../../shared/bosses.ts';
import { isGear } from '../../shared/gear.ts';
import { CLOTH, ITEMS, RETIRED, SCRAP, stackOf, WIRING } from '../../shared/items.ts';
import { TONE_CURVES, toneControl, type ToneCurve } from '../render/tone';
import { summonLocalStorm } from '../weather/storm';
import { clockText, timeControl } from '../world/dayNight';
import type { Net } from '../net/net';
import type { SummonWhat } from '../../shared/protocol.ts';
import { labAllowed, SNAPSHOT_ID_RE, TEST, TEST_WORLD } from '../../shared/world.ts';
import type { FlyCam } from '../flyCam';

const PRESETS: [string, number][] = [['Dawn', 0.27], ['Noon', 0.5], ['Golden hour', 0.7], ['Dusk', 0.77], ['Midnight', 0]];

export class DebugMenu {
  private panel = document.createElement('div');

  /** `currentTod` reads the sky's present time of day (0..1) so the slider starts from it. */
  constructor(currentTod: () => number, shareTod: (tod: number) => void, resetShared: () => void, summonStorm: (front?: boolean | 'gas' | 'vortex' | 'vortexVisit' | 'solarVisit' | 'towerVisit' | 'campusVisit' | 'towerFix') => void, giveGear: (tier: number) => void, hit: () => void, summonBot: (what: SummonWhat) => void,
    resetYard: (all: boolean) => void = () => {}, noHeat: (off: boolean) => void = () => {}, noWeather: (off: boolean) => void = () => {},
    fly: FlyCam, startFly: () => void, giveItem: (kind: string, n: number, tier: number) => void = () => {}, spawnBike: (working: boolean, quad: boolean) => void = () => {},
    goLevel: (key: string) => void = () => {}, net?: Net, audioBench?: { toggle(open?: boolean): void; onToggle?: (open: boolean) => void }) {
    const style = document.createElement('style');
    style.textContent = `
#debugMenu { position: fixed; top: 48px; right: 12px; width: 280px; max-height: calc(100vh / var(--ui, 1) - 60px); overflow-y: auto;
  overscroll-behavior: contain; padding: 8px 10px 10px; display: none; box-sizing: border-box;
  font: 12px var(--mono); color: #ffe9cc; background: rgba(20, 10, 5, 0.86); border-radius: 8px;
  box-shadow: 0 0 0 1px rgba(255, 240, 220, 0.18); z-index: 10; scrollbar-width: thin; scrollbar-color: rgba(255, 233, 204, 0.3) transparent; }
#debugMenu h4 { margin: 0 0 4px; font-size: 11px; letter-spacing: .08em; text-transform: uppercase;
  display: flex; justify-content: space-between; align-items: center; }
#debugMenu h4 > span { opacity: .6; }
#debugMenu .tabs { display: flex; gap: 2px; }
#debugMenu .tabs button { padding: 1px 6px; font-size: 11px; letter-spacing: .08em; text-transform: uppercase; background: none; opacity: .5; }
#debugMenu .tabs button.on { opacity: 1; background: rgba(255, 233, 204, 0.12); }
#debugMenu .scen { border-top: 1px solid rgba(255, 240, 220, 0.12); padding: 6px 0 8px; }
#debugMenu .scen b { display: block; letter-spacing: .04em; }
#debugMenu .scen p { margin: 3px 0 0; opacity: .75; line-height: 1.35; }
#debugMenu .scen .facts { opacity: .5; font-size: 11px; }
#debugMenu details { border-top: 1px solid rgba(255, 240, 220, 0.12); padding: 5px 0 6px; }
#debugMenu summary { cursor: pointer; list-style: none; font-weight: bold; letter-spacing: .04em; opacity: .85;
  display: flex; justify-content: space-between; user-select: none; }
#debugMenu summary::-webkit-details-marker { display: none; }
#debugMenu summary::after { content: '+'; opacity: .5; }
#debugMenu details[open] > summary::after { content: '−'; }
#debugMenu summary:hover { opacity: 1; }
#debugMenu .sub { margin-top: 7px; font-size: 10px; text-transform: uppercase; letter-spacing: .06em; opacity: .5; }
#debugMenu input[type=range] { width: 100%; }
#debugMenu label input[type=range] { flex: 1; width: auto; }
#debugMenu select { font: inherit; color: inherit; background: rgba(255, 233, 204, 0.12); border: 0; border-radius: 4px; padding: 2px 3px; }
#debugMenu .row { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 5px; align-items: center; }
#debugMenu .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 4px; margin-top: 5px; }
#debugMenu button { font: inherit; color: inherit; background: rgba(255, 233, 204, 0.12); border: 0; border-radius: 4px;
  padding: 3px 7px; cursor: pointer; }
#debugMenu .grid button { text-align: left; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#debugMenu button:hover { background: rgba(255, 233, 204, 0.25); }
#debugMenu button:active { background: rgba(255, 233, 204, 0.4); }
#debugMenu button.go { background: rgba(255, 190, 110, 0.28); }
#debugMenu button.go:hover { background: rgba(255, 190, 110, 0.45); }
#debugMenu #dbgAudio.on { background: rgba(255, 190, 110, 0.6); }
#debugMenu #dbgItem { flex: 1; min-width: 0; }
#debugMenu input:not([type]), #debugMenu input[type=number] { font: inherit; color: inherit; background: rgba(255, 233, 204, 0.12); border: 0; border-radius: 4px; padding: 3px 5px; }
#debugMenu label { display: flex; gap: 6px; align-items: center; margin-top: 5px; }
body.clean > :not(canvas):not(#debugMenu):not(#menu):not(#artBench):not(#artBenchAB) { visibility: hidden !important; }`;
    document.head.append(style);

    const tiers = ['Scrap', 'Basic', 'Quality', 'Space'];
    const p = this.panel;
    p.id = 'debugMenu';
    const scenarios = labAllowed() ? `<div id="dbgScenarios" style="display:none">${TEST ? `
<p class="facts" style="margin:2px 0 4px">Load replaces the whole world with a snapshot, you its protagonist (everyone here reloads). Save keeps the world as it is now.</p>
<div id="dbgSnapList"><p class="facts">…</p></div>
<div class="sub">Save the world as it is now</div>
<div class="row"><input id="dbgSnapId" placeholder="id (a-z, 0-9, -)" style="flex:1;min-width:0"></div>
<div class="row"><input id="dbgSnapLabel" placeholder="label" style="flex:1;min-width:0"></div>
<div class="row"><input id="dbgSnapNote" placeholder="what it's for" style="flex:1;min-width:0"></div>
<div class="row"><button id="dbgSnapSave" class="go">Save</button><span id="dbgSnapMsg" class="facts"></span></div>` : `
<p class="facts" style="margin:2px 0 6px">Scenarios are snapshots of the test world (?w=${TEST_WORLD}, fixed seed), loaded and saved there.</p>
<div class="row"><button id="dbgToTest" class="go">Go to the test world</button></div>`}</div>` : '';
    p.innerHTML = `<h4>${scenarios ? '<div class="tabs"><button data-view="main" class="on">Debug</button><button data-view="scenarios">Scenarios</button></div>' : '<span>Debug</span>'}<span>F3</span></h4>
${scenarios}<div id="dbgMain">
<div class="row" style="margin:0 0 6px"><button id="dbgAudio" class="go" title="Open the audio workbench on the left: play any sound event, sample or synth from a spot round you and tune their levels (src/audio/audioBench.ts)">Audio workbench</button></div>
<details data-sec="time" open><summary>Time <b id="dbgTime"></b></summary>
<input id="dbgTod" type="range" min="0" max="1439" step="1">
<div class="row" id="dbgPresets"></div>
<label><input id="dbgLive" type="checkbox"> Follow shared clock</label>
<label><input id="dbgShare" type="checkbox"> Apply to all players (server)</label></details>
<details data-sec="spawn" open><summary>Spawn</summary>
<div class="sub">Vehicles</div>
<div class="grid"><button id="dbgBikeWorking" class="go" title="A working motorcycle 3 m in front of you, Scrap parts, yours once you ride it (for everyone)">Working bike</button>
<button id="dbgBikeBroken" title="A broken motorcycle 3 m in front of you, parts as found (for everyone)">Broken bike</button>
<button id="dbgQuadWorking" class="go" title="A working quad 3 m in front of you, Scrap parts, yours once you ride it; seats a passenger (for everyone)">Working quad</button>
<button id="dbgQuadBroken" title="A broken quad 3 m in front of you, parts as found (for everyone)">Broken quad</button></div>
<div class="sub">Enemies</div>
<div class="grid"><button id="dbgGuardian" title="The nearest guardian, brought 90 m from you (for everyone)">Guardian</button>
<button id="dbgDrone" title="A searchlight drone over you for a minute, even by day (for everyone)">Drone</button>
<button id="dbgJet" title="A jet flying over you in about 15 s (for everyone; the drone and the flying wing take turns)">Jet</button>
<button id="dbgHarvester" title="A harvester crawling past 50 m away in about a minute (for everyone)">Harvester</button>
<button id="dbgCrawlers" title="A pack of six crawlers 30 m off, coming for you (for everyone)">Crawlers</button>
<button id="dbgRunner" title="A runner 45 m from you, hunting you (for everyone): it stalks, then charges and bites">Runner</button>
<button id="dbgRunnerArmed" title="A runner with a rail gun on its back, 45 m from you, hunting you (for everyone): it keeps off and shoots">Runner (rifle)</button>
<button id="dbgRunnerWreck" title="A runner's wreck 12 m from you, facing you (for everyone, no spoils): go near its head and it bites">Runner (wreck)</button>
<button id="dbgWarden" title="A warden curled up asleep ~11 m from you where you can see it, in any level (for everyone): come close and it wakes and hunts you; its face, then its back">Warden</button>
<button id="dbgWardenHeadless" title="A warden 15 m from you, hunting you at once with its face already shot out (for everyone): headless, it fires blind">Warden (headless)</button></div>
<div class="sub">Bosses</div>
<div class="grid">${BOSS_KINDS.map((k) => `<button data-boss="${k}" title="The ${k} boss near you for ten minutes (for everyone)">${BOSSES[k].label}</button>`).join('')}</div></details>
<details data-sec="weather"><summary>Weather</summary>
<div class="grid"><button id="dbgStorm" title="A sandstorm on you, for everyone, after the 20 s warning">Sandstorm here</button>
<button id="dbgLocalStorm" title="A sandstorm rolling in from upwind right now, only you see it (no heat)">Local storm</button>
<button id="dbgFront" title="A mega-storm front rolling in over everyone, 30 s to the first player">Storm front</button>
<button id="dbgGas" title="Poison gas creeping in over everyone, 30 s to the first player (by day too)">Poison gas</button>
<button id="dbgVortex" title="One more sand vortex, short-lived, spun up 600 m upwind of you or the first clear spot round the pods (for everyone)">Sand vortex</button></div></details>
<details data-sec="give"><summary>Give</summary>
<div class="sub">Gear (all, repaired with)</div>
<div class="grid">${tiers.map((n, i) => `<button data-gear="${i}" title="One of every piece of gear, repaired with ${n} parts (what doesn't fit is skipped)">${n}</button>`).join('')}</div>
<div class="row"><button id="dbgMats" title="A full stack each of scrap, cloth and wiring, to build with">Materials: scrap, cloth, wiring</button></div>
<div class="sub">Item</div>
<div class="row"><input id="dbgItem" list="dbgItems" placeholder="search…" title="Any item, by name or id"></div>
<datalist id="dbgItems">${Object.entries(ITEMS).filter(([k]) => !RETIRED.has(k)).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('')}</datalist>
<div class="row"><input id="dbgItemN" type="number" min="1" value="1" style="width:4em" title="How many (stackable items)">
<select id="dbgItemTier" title="Gear: repaired with parts of this tier, or broken"><option value="-1">broken</option>${tiers.map((n, i) => `<option value="${i}"${i ? '' : ' selected'}>${n}</option>`).join('')}</select>
<button id="dbgGive" class="go">Give</button></div></details>
<details data-sec="travel"><summary>Travel</summary>
<div class="grid"><button id="dbgVortexVisit" title="Put you 600 m from the nearest sand vortex, just outside its pull">To vortex</button>
<button id="dbgSolarVisit" title="Put you at the edge of the nearest solar farm's heliostat field, facing its tower">To solar farm</button>
<button id="dbgTowerVisit" title="Put you at the foot of the nearest radio tower's ladder, facing it (F climbs)">To radio tower</button>
<button id="dbgCampusVisit" title="Put you outside the campus's way in (the entrance pavilion's porch), facing it">To campus</button>
<button id="dbgTowerFix" title="Fit every missing part of the nearest radio tower (Scrap) and charge its battery: it comes alive">Fix radio tower</button></div>
<div class="sub">Level</div>
<div class="grid">${LEVELS.map((l) => `<button data-level="${l.key}" title="Into ${l.key} the way its door takes you (out to the desert: by its door)">${l.key}</button>`).join('')}</div>
<div class="sub">Beginning beat</div>
<div class="row">${BEATS.map((b, i) => `<button data-level="beginning:${i}" title="At the start of the beginning's ${b} beat, what comes before it open">${i}</button>`).join('')}</div></details>
<details data-sec="camera"><summary>Camera & look</summary>
<div class="row"><button id="dbgFly" class="go" title="Leave the body and fly the view (WASD, Space/Ctrl up and down, Shift fast, Alt slow, wheel sets speed)">Fly camera</button>
<label style="margin-top:0"><input id="dbgClean" type="checkbox"> Hide HUD</label></div>
<div id="dbgFlyOpts" style="display:none">
<label>FOV <input id="dbgFov" type="range" min="15" max="100" step="1"> <b id="dbgFovVal"></b></label>
<label>Smooth <input id="dbgSmooth" type="range" min="0" max="1" step="0.05"></label>
<label>Bank <input id="dbgBank" type="range" min="0" max="1" step="0.05"></label></div>
<label>Tone <select id="dbgTone">${TONE_CURVES.map((c) => `<option>${c}</option>`).join('')}</select></label>
<label id="dbgWhiteRow">White <input id="dbgWhite" type="range" min="1" max="8" step="0.25"> <b id="dbgWhiteVal"></b></label></details>
<details data-sec="cheats"><summary>Player & world</summary>
<label title="No heat build-up for you (the meter drops to zero)"><input id="dbgNoHeat" type="checkbox"> Disable heat</label>
<label title="No random sandstorms in this world (clears the ones blowing)"><input id="dbgNoWeather" type="checkbox"> Disable weather</label>
<div class="row"><button id="dbgHit" title="A killing blow (a guardian's laser): try the shield plate">Hit me</button></div>
<div class="sub">Test lab (?w=lab)</div>
<div class="grid"><button id="dbgYard" title="Put the nearest lab machine back together (?w=lab)">Reset near</button><button id="dbgYardAll" title="Put every lab machine back together">Reset all</button></div></details></div>`;
    // Which sections are open is remembered per browser.
    for (const d of p.querySelectorAll<HTMLDetailsElement>('details[data-sec]')) {
      const key = `debugMenu.${d.dataset.sec}`;
      try { const v = localStorage.getItem(key); if (v !== null) d.open = v === '1'; } catch { /* no storage */ }
      d.addEventListener('toggle', () => { try { localStorage.setItem(key, d.open ? '1' : '0'); } catch { /* no storage */ } });
    }
    // The header's views: the debug controls, or the test scenarios (which one is remembered per browser).
    const views = { main: p.querySelector<HTMLElement>('#dbgMain')!, scenarios: p.querySelector<HTMLElement>('#dbgScenarios') };
    const tabs = [...p.querySelectorAll<HTMLButtonElement>('[data-view]')];
    const view = (v: string) => {
      if (v !== 'scenarios' || !views.scenarios) v = 'main';
      views.main.style.display = v === 'main' ? '' : 'none';
      if (views.scenarios) views.scenarios.style.display = v === 'scenarios' ? '' : 'none';
      for (const t of tabs) t.classList.toggle('on', t.dataset.view === v);
      try { localStorage.setItem('debugMenu.view', v); } catch { /* no storage */ }
    };
    for (const t of tabs) t.addEventListener('click', () => view(t.dataset.view!));
    try { view(localStorage.getItem('debugMenu.view') ?? 'main'); } catch { view('main'); }
    p.querySelector('#dbgToTest')?.addEventListener('click', () => (location.href = `${location.pathname}?w=${TEST_WORLD}&debug`));
    const snapList = p.querySelector<HTMLElement>('#dbgSnapList');
    if (snapList && net) {
      const esc = (t: string) => t.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
      const msg = p.querySelector<HTMLElement>('#dbgSnapMsg')!;
      const field = (id: string) => p.querySelector<HTMLInputElement>(id)!;
      net.onSnapshotList = (list, saved) => {
        snapList.innerHTML = list.map((s) => `<div class="scen"><b>${esc(s.label)}</b>${s.note ? `<p>${esc(s.note)}</p>` : ''}
<p class="facts">${esc(s.id)} · ${esc(s.savedAt.slice(0, 16).replace('T', ' '))}</p>
<div class="row"><button class="go" data-snap="${esc(s.id)}">Load</button></div></div>`).join('') || '<p class="facts">No snapshots yet.</p>';
        for (const b of snapList.querySelectorAll<HTMLElement>('[data-snap]')) b.addEventListener('click', () => {
          b.textContent = 'Loading…';
          net.snapshotLoad(b.dataset.snap!);
        });
        if (saved) msg.textContent = `saved scenarios/${saved}.json`;
      };
      for (const id of ['#dbgSnapId', '#dbgSnapLabel', '#dbgSnapNote']) field(id).addEventListener('keydown', (e) => e.stopPropagation()); // (typing is not the game's keys)
      p.querySelector('#dbgSnapSave')!.addEventListener('click', () => {
        const id = field('#dbgSnapId').value.trim();
        if (!SNAPSHOT_ID_RE.test(id)) { msg.textContent = 'id: a-z, 0-9 and -'; return; }
        msg.textContent = '';
        net.snapshotSave(id, field('#dbgSnapLabel').value.trim(), field('#dbgSnapNote').value.trim());
      });
      // The list is asked for whenever the view is shown.
      for (const t of tabs) if (t.dataset.view === 'scenarios') t.addEventListener('click', () => net.snapshotList());
    }
    p.addEventListener('wheel', (e) => e.stopPropagation()); // scrolling the panel is not the game's wheel
    document.body.append(p);
    const slider = p.querySelector<HTMLInputElement>('#dbgTod')!;
    const live = p.querySelector<HTMLInputElement>('#dbgLive')!;
    const share = p.querySelector<HTMLInputElement>('#dbgShare')!;
    const label = p.querySelector<HTMLElement>('#dbgTime')!;
    const row = p.querySelector<HTMLElement>('#dbgPresets')!;
    p.querySelector('#dbgStorm')!.addEventListener('click', () => summonStorm());
    p.querySelector('#dbgFront')!.addEventListener('click', () => summonStorm(true));
    p.querySelector('#dbgGas')!.addEventListener('click', () => summonStorm('gas'));
    p.querySelector('#dbgVortex')!.addEventListener('click', () => summonStorm('vortex'));
    p.querySelector('#dbgVortexVisit')!.addEventListener('click', () => summonStorm('vortexVisit'));
    p.querySelector('#dbgSolarVisit')!.addEventListener('click', () => summonStorm('solarVisit'));
    p.querySelector('#dbgTowerVisit')!.addEventListener('click', () => summonStorm('towerVisit'));
    p.querySelector('#dbgCampusVisit')!.addEventListener('click', () => summonStorm('campusVisit'));
    p.querySelector('#dbgTowerFix')!.addEventListener('click', () => summonStorm('towerFix'));
    p.querySelector('#dbgLocalStorm')!.addEventListener('click', summonLocalStorm);
    p.querySelector('#dbgRunner')!.addEventListener('click', () => summonBot('runner'));
    p.querySelector('#dbgRunnerArmed')!.addEventListener('click', () => summonBot('runnerArmed'));
    p.querySelector('#dbgRunnerWreck')!.addEventListener('click', () => summonBot('runnerWreck'));
    p.querySelector('#dbgWarden')!.addEventListener('click', () => summonBot('warden'));
    p.querySelector('#dbgWardenHeadless')!.addEventListener('click', () => summonBot('wardenHeadless'));
    for (const b of p.querySelectorAll<HTMLElement>('[data-gear]')) b.addEventListener('click', () => giveGear(Number(b.dataset.gear)));
    p.querySelector('#dbgHit')!.addEventListener('click', hit);
    p.querySelector('#dbgBikeBroken')!.addEventListener('click', () => spawnBike(false, false));
    p.querySelector('#dbgQuadBroken')!.addEventListener('click', () => spawnBike(false, true));
    p.querySelector('#dbgQuadWorking')!.addEventListener('click', () => spawnBike(true, true));
    for (const b of p.querySelectorAll<HTMLElement>('[data-level]')) b.addEventListener('click', () => goLevel(b.dataset.level!));
    p.querySelector('#dbgBikeWorking')!.addEventListener('click', () => spawnBike(true, false));
    const item = p.querySelector<HTMLInputElement>('#dbgItem')!;
    const itemN = p.querySelector<HTMLInputElement>('#dbgItemN')!;
    const itemTier = p.querySelector<HTMLSelectElement>('#dbgItemTier')!;
    const showItem = () => {
      const known = item.value in ITEMS;
      item.style.outline = item.value && !known ? '1px solid #f66' : '';
      itemTier.disabled = !isGear(item.value);
      itemN.disabled = isGear(item.value) && itemTier.value !== '-1';
    };
    const give = () => {
      if (item.value in ITEMS) giveItem(item.value, Math.max(1, Math.round(Number(itemN.value)) || 1), Number(itemTier.value));
    };
    item.addEventListener('input', showItem);
    itemTier.addEventListener('change', showItem);
    for (const box of [item, itemN]) box.addEventListener('keydown', (e) => {
      e.stopPropagation(); // typing in the box is not the game's keys
      if (e.key === 'Enter') give();
    });
    p.querySelector('#dbgGive')!.addEventListener('click', give);
    p.querySelector('#dbgMats')!.addEventListener('click', () => {
      for (const kind of [SCRAP, CLOTH, WIRING]) giveItem(kind, stackOf(kind), 0);
    });
    showItem();
    const noHeatBox = p.querySelector<HTMLInputElement>('#dbgNoHeat')!;
    noHeatBox.addEventListener('change', () => noHeat(noHeatBox.checked));
    const noWeatherBox = p.querySelector<HTMLInputElement>('#dbgNoWeather')!;
    noWeatherBox.addEventListener('change', () => noWeather(noWeatherBox.checked));
    p.querySelector('#dbgYard')!.addEventListener('click', () => resetYard(false));
    p.querySelector('#dbgYardAll')!.addEventListener('click', () => resetYard(true));
    p.querySelector('#dbgGuardian')!.addEventListener('click', () => summonBot('guardian'));
    p.querySelector('#dbgDrone')!.addEventListener('click', () => summonBot('drone'));
    p.querySelector('#dbgJet')!.addEventListener('click', () => summonBot('jet'));
    p.querySelector('#dbgHarvester')!.addEventListener('click', () => summonBot('harvester'));
    p.querySelector('#dbgCrawlers')!.addEventListener('click', () => summonBot('crawlers'));
    for (const b of p.querySelectorAll<HTMLElement>('[data-boss]')) b.addEventListener('click', () => summonBot(b.dataset.boss as BossKind));

    // The audio workbench: opened and closed here (or by its own Close); the button is lit while it's open.
    const audioBtn = p.querySelector<HTMLButtonElement>('#dbgAudio')!;
    if (audioBench) audioBench.onToggle = (open) => {
      audioBtn.classList.toggle('on', open);
      audioBtn.textContent = open ? 'Close audio workbench' : 'Audio workbench';
    };
    audioBtn.addEventListener('click', () => audioBench?.toggle());
    const flyBtn = p.querySelector<HTMLButtonElement>('#dbgFly')!;
    const flyOpts = p.querySelector<HTMLElement>('#dbgFlyOpts')!;
    const clean = p.querySelector<HTMLInputElement>('#dbgClean')!;
    const fov = p.querySelector<HTMLInputElement>('#dbgFov')!;
    const fovVal = p.querySelector<HTMLElement>('#dbgFovVal')!;
    const smooth = p.querySelector<HTMLInputElement>('#dbgSmooth')!;
    const bank = p.querySelector<HTMLInputElement>('#dbgBank')!;
    const showFly = () => {
      flyBtn.textContent = fly.active ? 'Stop flying' : 'Fly camera';
      flyOpts.style.display = fly.active ? '' : 'none';
      fov.value = String(fly.fov);
      fovVal.textContent = `${fly.fov}°`;
      smooth.value = String(fly.smooth);
      bank.value = String(fly.bank);
    };
    flyBtn.addEventListener('click', () => {
      if (fly.active) fly.stop();
      else {
        startFly();
        // Straight into the shot: close the panel and take the mouse.
        p.style.display = 'none';
        fly.dom.requestPointerLock();
      }
      showFly();
    });
    clean.addEventListener('change', () => fly.setClean(clean.checked));
    fov.addEventListener('input', () => { fly.fov = Number(fov.value); showFly(); });
    smooth.addEventListener('input', () => (fly.smooth = Number(smooth.value)));
    bank.addEventListener('input', () => (fly.bank = Number(bank.value)));
    showFly();


    const tone = p.querySelector<HTMLSelectElement>('#dbgTone')!;
    const white = p.querySelector<HTMLInputElement>('#dbgWhite')!;
    const whiteRow = p.querySelector<HTMLElement>('#dbgWhiteRow')!;
    const whiteVal = p.querySelector<HTMLElement>('#dbgWhiteVal')!;
    const showTone = () => {
      tone.value = toneControl.curve;
      white.value = String(toneControl.white);
      whiteVal.textContent = toneControl.white.toFixed(2);
      whiteRow.style.display = toneControl.curve === 'filmic' ? '' : 'none';
    };
    tone.addEventListener('change', () => { toneControl.set(tone.value as ToneCurve); showTone(); });
    white.addEventListener('input', () => { toneControl.set(toneControl.curve, Number(white.value)); showTone(); });
    showTone();

    const show = (tod: number) => {
      slider.value = String(Math.round(tod * 1440) % 1440);
      label.textContent = clockText(tod);
    };
    const hold = (tod: number) => {
      if (share.checked) {
        // Move the server's clock instead of holding a local time; the slider then follows the shared clock.
        timeControl.override = null;
        live.checked = true;
        shareTod(((tod % 1) + 1) % 1);
        show(tod);
        return;
      }
      timeControl.override = ((tod % 1) + 1) % 1;
      live.checked = false;
      show(timeControl.override);
    };
    slider.addEventListener('input', () => hold(Number(slider.value) / 1440));
    live.addEventListener('change', () => {
      if (live.checked) timeControl.override = null;
      else hold(currentTod());
    });
    const real = document.createElement('button');
    real.textContent = 'Real time';
    real.title = 'Shared clock back to the real time (needs "Apply to all players")';
    real.addEventListener('click', () => {
      timeControl.override = null;
      live.checked = true;
      if (share.checked) resetShared();
    });
    row.append(real);
    for (const [name, tod] of PRESETS) {
      const b = document.createElement('button');
      b.textContent = name;
      b.addEventListener('click', () => hold(tod));
      row.append(b);
    }

    live.checked = true;
    // While following the clock, keep the slider moving with it.
    setInterval(() => {
      if (p.style.display !== 'none' && live.checked) show(currentTod());
    }, 500);

    // Only reachable when the page URL has `debug` (same switch as the console handle in main.ts).
    if (!location.search.includes('debug')) return;
    onCloseMenus(() => (p.style.display = 'none'));
    addEventListener('keydown', (e) => {
      if (!isBound('debug', e.code)) return;
      e.preventDefault();
      const open = p.style.display !== 'block';
      p.style.display = open ? 'block' : 'none';
      if (open) {
        if (document.pointerLockElement) ui.debugFreed = true;
        document.exitPointerLock();
        if (live.checked) show(currentTod());
        if (views.scenarios && views.scenarios.style.display !== 'none') net?.snapshotList();
      }
    });
  }
}
