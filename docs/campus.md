# The campus: an office complex under a glass pyramid

Design for the campus (December 2026; step 1 built, see "As built"). Far out in the desert, one per world, stands a long, low, white
office complex from the 1980s, half drowned in dunes. Over its middle rises a huge glass pyramid. From kilometres away
the pyramid is the one sharp, clean triangle in a land of curves, and now and then it flashes in the sun. You ride to
it, walk in under the pyramid into a sunlit atrium of drifted sand, search the offices, bring the main terminal back to
life and climb to a lookout under the apex. Nothing tells you any of this.

Inspired by the IBM Somers Office Complex (I.M. Pei & Partners, 1989), but not a copy of it: its feel (modernist,
minimal, angular, white panels, ribbon windows, glass pyramids over the atria), not its plan or its name. Nothing in the
game names it; in code and docs it is **the campus**.

## As built (December 2026)

Step 1 (standing in the desert) and most of step 2 (a walkable atrium, a stair, a gallery) are built (`shared/campus.ts`,
`src/world/campus.ts`, test `tools/campus.test.mjs`), with these differences from the plan below:

- **The layout follows Somers' long walkways.** The main building is the **atrium building**: a square ring of offices
  three storeys high (116 m outside) round the atrium, stair cores in its four corners, the great pyramid over the
  atrium standing on the ring's inner edge. Two office **wings** (28 m deep, 100–150 m long) run out from it in an L
  on its windward side. From its lee side a long glazed **walkway** (200–280 m, 12 m wide, one storey) runs downwind
  to the **entrance pavilion**, where it branches in a T: two **arms** (120–180 m) out to two more office buildings
  (100–130 × 60–80 m), sealed, a lobby pyramid on each one's roof. The walkway has windows down both sides (real glass
  you see out through, one pane in seven gone), mullions every 3 m, a pair of columns every 9 m, one by each window
  wall (~0.8 m clear of the glass), and a tiled ceiling with runs of tiles fallen out. It's roofed (a ceiling you
  can't jump through, a roof you can stand on).
- **The way in** is the entrance pavilion's porch, on its lee side (out of the wind, where a forecourt would be). The
  pavilion (40 m square, two storeys of glass, a 24 m pyramid) is laid out like a real one: a **public half** at the
  front (reception, an L of wooden desk to one side; a waiting corner with benches to the other), a **security line**
  across the hall (turnstiles down the middle, lanes a metre wide; glass screens out to the walls, too high to hop) and
  the **secure half** behind it, where the stem leaves for the atrium and the arms for the office buildings, a
  mezzanine over the stem's way out. The arms end at sealed doors; the outer office buildings, one wing and every floor
  over the ground floor are solid for now.
- **The atrium** (80 m square) has a ring of columns round its open middle holding up the galleries. Round it on the
  ground floor runs an **arcade** under the first-floor gallery; behind the arcade, through glass shopfronts with
  doors, are the ground floor's **rooms** (3.4 m hung ceiling): on the lee side the walkway's passage through the
  building, with the post room and the security office either side of it and offices beyond; on the +b side the staff
  **restaurant** (quarry tiles, tables for six) and its kitchen; on the -b side the lobby to the office wing, an office
  and two meeting rooms; on the windward side the library (rows of shelves), the boardroom and a meeting room. Its
  floor is laid out down the axis from the walkway's way in to the **grand stair** at the far (windward) side: a long
  dry **pool** (a 0.3 m rim you step over, a stained basin, two plinths), two rows of planters with dead bleached
  trees, benches between them facing the pool, a café terrace on the restaurant's side, four big planters on the other.
- **Upstairs:** the grand stair (two flights and a landing, glass balustrades) goes up to the **first-floor gallery**,
  which you walk all round the atrium. Its balustrade holds you (higher than it's drawn). The second-floor gallery is
  there but out of reach; so are the offices behind the galleries (the blocks over the rooms are solid).
- **The office wing** (the one out across the wind, -b) is walked into from the atrium building's lobby: its ground
  floor is an open-plan office, ribbon windows down both sides (the windward ones half buried in the drift), two rows
  of columns, pods of four desks behind low partitions with a dead terminal on some, filing cabinets by the windows, a
  wide aisle down the middle to a plaster wall where the sealed far part begins. The other wing is solid; the dune runs
  up over its far end.
- **Bigger pyramid:** 80 m at the foot, 48 m tall over the three-storey ring (its apex ~61 m over the pad), so it
  clears the dunes round it (60–80 m crests within a few km). The spot is chosen for height as well as evenness.
- **Far off it's the glint that shows.** The haze is total by ~4.3 km and the camera's far plane is 6 km, so the
  silhouette shows only within a few km. Beyond that a glint (one additive quad, drawn inside the far plane in the
  campus's direction, hidden while dunes are in between by a line-of-sight check) flares when a pyramid face throws
  the sun your way (treated as a broad vertical mirror in plan, since a ~50° face can't reflect a low sun to the ground).
- **Drifts** are against every windward wall (the arms' windows are half buried on that side); the **dune** runs up over
  the windward wing's far end onto its roof; the lee side is bare.
- **Furnished, cheaply** (merged boxes and planes, a few capsules): stone in the atrium and the entrance, grey-blue
  carpet tiles in the walkways and offices (under every ceiling tile that has fallen the tile lies on the carpet: the
  same hash in both shaders), quarry tiles in the restaurant; plaster walls between rooms; now and then a loose panel
  leans on a walkway's glass. All of it collides (`Furn` in `shared/campus.ts`); low furniture stops shots but casts no
  shade (the shade check walks every solid).
- **How it's made:** `Block`s are solid (from under the pad, or from over a ground floor you walk in: `y0`), with a
  parapet but on their `bare` sides; `Wall`s carry their window band; `Hall`s are the spaces you walk in (a ceiling,
  their own roof or a block over them, columns); `Balcony`s are galleries (ground for feet on them, a ceiling under
  them, a balustrade along their open side); `Stair`s are ground by tread (`stairAt`), held by their cheeks.
- In the lab it stands 720 m behind the spawn. F3: "To campus" puts you outside the entrance's porch. With `?debug`,
  `dbg.fly` is the fly camera (`place(pos, yaw, pitch, fov)` puts the view anywhere, for pictures).
- **Not yet:** the campus doesn't count as indoors anywhere (`indoors()` is the shelters' only), so the rooms have
  wind, no reverb and the outdoor music (`todo-issues.md`).

## Decided

- **One per world**, a long journey's goal: ~9–12 km from the origin.
- **Inside:** the atrium under the pyramid and some rooms off it (one wing's ground floor, a stair core to the roof),
  in the desert level itself (sun, sand, wind; no loading). The other wings are sealed: their doors are buried or
  jammed and their glass is dark.
- **What's there:** loot stashes (better than a solar farm's), dead office terminals with one main terminal to bring
  back to life, and a lookout under the pyramid's apex.
- **No enemies at first.** It should feel empty and still. (Later: below.)

## The look

Stylised the way the rest of the desert is (`docs/look.md`): everything warm, low sun, crisp dark shadows.

- **Massing:** horizontal and calm. Wings two or three storeys high (4.2 m each, so 8.4–12.6 m plus a 1.2 m parapet),
  flat roofs, sharp corners, no ornament. The wings step down a storey where the ground falls away.
- **Skin:** white aluminium panels in a strict grid (1.5 × 1.4 m), with long unbroken **ribbon windows** of dark bronze
  glass, one band per floor, running the full length of each wing. Thin dark mullions. In this light the white goes
  peach and amber in the sun and deep rust in shadow, never grey: it's the brightest thing in the desert apart from
  the sun.
- **The pyramid:** square, ~52 m at the base and ~40 m from the atrium floor to the apex (the Louvre's slope, ~51°),
  so it stands ~28 m over the wings' roofs. A dark steel space frame (a lattice of struts and nodes, like Pei's) holds
  diamond-gridded glass panes. Two smaller pyramids (~14 m) sit over the entrance lobbies at the wings' far ends, to
  echo it.
- **Ruin, not rubble:** it's been empty a long time, but it's still standing. Panels hang by one corner or are gone,
  showing insulation and steel. Ribbon windows are cracked, with whole stretches blown in. Sand pours through the gaps
  in frozen tongues down the inner floors. Maybe one pane in ten of the pyramid is missing and a few are cracked white.
  The windward wings are buried to the first-floor windows; a dune flows up and over one wing's end so you can walk
  onto its roof.
- **Inside the atrium:** a plaza of sand drifted in over stone tiles, three square planters with dead, bleached
  trees, a dry fountain, the reception desk, and balcony rings at the second and third floors with glass balustrades
  (mostly smashed) and a grand open stair. The atrium is where the look pays off: the sun through the pyramid lays the
  space frame's grid across the sand, the floor and the balconies, and it moves through the day (the same trick as
  the hut's skylight, `docs/devlog.md` "skylight"). Through the broken panes falls a thin sift of sand in the light.
- **The office wing:** open-plan floor, rows of desks and low cubicle partitions, fallen ceiling tiles, a dead terminal
  on every third desk, filing cabinets, a water cooler on its side. Dim: light only through the ribbon windows and the
  sand-choked doors.

### It has to read from far away

- **Silhouette:** one cheap merged mesh (the wings as boxes, the pyramid as four triangles) drawn out to the haze,
  ~12 km. The pyramid has to clear the dunes around it: it stands on the highest gentle ground near its spot (below).
- **The glint:** when the sun, the pyramid's face and you line up, the face flashes: a bright glint sprite on the face
  that lights up as the mirror-reflected sun comes near your eye. With a low sun this happens morning and evening from
  the side facing the sun. This is how you find it: you notice a flash on the horizon. No map marker.
- **Night:** dark. Once the main terminal is alive (below), a few of the atrium's lamps come on and the pyramid glows
  faintly from inside, seen from far off.

## Where

Placed like the solar farms (`shared/solarfarms.ts`), but only one:

- The seed picks a bearing and a distance (9–12 km) from `ORIGIN`. Around that spot it searches for ground that is gentle
  enough to grade (dune height range under the pad, like `MAX_RANGE`), off canyon floors and mud flats (a biome
  property, a `campus` weight in `BIOMES`, never by naming biomes), and as high as it can find so the pyramid shows.
- **The pad** (`withCampusPad` in `baseHeight`): graded flat under the footprint, but **not** blended out cleanly the way
  a solar farm's is. On the windward side the dunes are let back in against the walls (the drifts that bury the wings
  and the ramp onto the roof), and on the lee side there's a scoured hollow. Sand inside the atrium and the open wing is
  a low drift height over the floor.
- Rocks, shelters, crash sites, scrap, wrecks, solar farms and radio towers keep off its reach (`campusWithin`), as
  they keep off the farms (`solarWithin`).
- Deterministic from the seed: client and server both know where it is and its layout. What's been taken or fitted
  since is server state.

## Walking it (`docs/netcode.md`, `docs/levels.md`)

Everything here moves players, so it goes through the desert level, deterministic:

- **Solids:** walls, columns, planters, desks, partitions and the reception desk as boxes or capsules
  (`collideCampus`, called from `desertLevel.collide`, like `collideSolar`). Sealed wings are solid boxes.
- **Floors:** the balconies, the stair (steps of stepUp height or a ramp), the open wing's floor and the roofs are
  desert ground (`campusGround`, taken by `desertGround` like `towerGround`), only for feet that were over them.
- **Ceilings:** the wing's ceilings and the balconies' undersides (`campusCeiling`, like `solarCeiling`).
- **Indoors:** the office wing counts as indoors (`indoors()`: no wind, reverb, shade). The atrium doesn't: it's under
  glass, so the sun and its heat come through (the pyramid's frame casts shade only through its struts), but the wind
  is muffled there. If that needs a third state (sheltered but sunlit), it should be a property, not a special case.
- **Shots:** walls, columns and desks stop shots (`campusSolid`). Glass doesn't (it's already broken).
- **Bikes:** you can ride into the atrium through the main entrance; nowhere else inside.

## The lookout

A service ladder runs up a steel mast in the atrium to a catwalk that hangs under the apex (the window cleaners'
gantry). It's the desert's `Level.ladder`, like the radio towers' ladder (`towerLadder`, `PlayerState.climb`): vertical, so
it needs no new climbing code. From the catwalk a hatch opens onto a small platform out at the apex, ~40 m up: the
whole desert below, the pyramid's glass falling away on four sides. It's also a gas refuge and a rifle perch.

The ladder starts from the third-floor balcony, so you climb the stairs first and then ~25 m of ladder: shorter than a
tower's, but with the atrium's drop under you.

## Loot

- **Stashes** (`CAMPUS_STASHES` in `shared/tables.ts`, rolled in `shared/lootRoll.ts` `campusStash`): at fixed spots in
  the layout (`campusLootSpot`): desk drawers, filing cabinets, the reception desk, the server cupboard in the open
  wing, the catwalk. Richer than `SOLAR_STASHES`: it's one place, far out, and worth the ride. Refill like the farms'
  (a new stash goes where fewest lie).
- Run `npm run econ -- --base origin/main` once it's in, and tune.

## The terminals

- **Dead terminals** on the desks: the existing net terminal model (`src/world/netTerminal.ts`), dark screens. Some
  smashed. Scenery only.
- **The main terminal** at the reception desk (the `console` kind) is fixable, like a radio tower's fixtures: gear
  with part slots (`GEAR.campus` in `shared/gear.ts`), its fitted parts kept in a shared box (`cmp0`,
  `shared/boxes.ts`), saved in the world DB. Parts already in the game, so the econ simulator only sees new uses for
  them: say a `compute` (its board), a `relay` and a `battery` (or wired to a grid through a connector,
  `shared/wires.ts` `CONNECTORS`).
- **Alive:** the screen wakes and runs a program (`docs/terminals.md`), the atrium's lamps come on, the building hums,
  and the pyramid glows at night. What the screen shows is open (below); it starts with the boot text and a building
  directory. Its words live in `TEXT` (`shared/text.ts`).

## Sound

- The wind through the broken panes: a thin, shifting whistle from high up in the pyramid, louder with `windSpeed`.
- The glass and steel ticking as the sun heats and the night cools them.
- Sand trickling where it pours through gaps.
- Inside the open wing: dead quiet, the wind muffled, a door or a hanging panel knocking now and then.
- Alive: a fluorescent hum, the terminal's fan.
- All levelled per `docs/audio.md`, through `EVENTS`/`SAMPLES`/`SYNTHS` in `src/audio/audioConfig.ts`.

## Text and speech

No text needed apart from the parts panel's labels and the terminal's screen. Maybe a speech line or two
(`docs/speech.md`): the first time under the pyramid, the first time on the apex platform.

## Code (following the solar farms' and radio towers' patterns)

- `shared/campus.ts`: placement (`campusSpot`), the layout (wings, atrium, pyramid, balconies, stair, ladder, stash
  and terminal spots), `withCampusPad`, `campusWithin`, `collideCampus`, `campusGround`, `campusCeiling`,
  `campusSolid`, the ladder for `Level.ladder`.
- `shared/biomes.ts`: a `campus` weight. `shared/levels.ts`/`shared/sim.ts`: the desert level asks the campus.
- `shared/gear.ts` `GEAR.campus`, `shared/boxes.ts` box kind `cmp`, `shared/tables.ts` `CAMPUS_STASHES`,
  `shared/lootRoll.ts`.
- `server/campus.ts`: the terminal's box, alive or not; `server/loot.ts`: the stashes.
- `src/world/campus.ts`: the wings (panels and glass as instanced tiles), the pyramid (space frame instanced, panes
  as one mesh with the broken ones left out), the interior props, the far silhouette, the glint, the lamps.
  `src/campusSound.ts`.
- Models: `tools/blender/campus.py` for the props (desks, partitions, planters and dead trees, reception desk,
  fountain, filing cabinet, catwalk); the building itself made in code from the layout so collision and mesh agree.
- F3: "To campus", "Fix campus terminal".
- Test: `tools/campus.test.mjs`: placement is one per world and clear of the others; walk in, up the stair, onto the
  balconies, up the ladder to the apex and down; the walls hold; fit the terminal's parts and it's alive.

## Order

1. Standing in the desert: placement, pad and drifts, the exterior (wings, pyramid), the far silhouette and the glint.
2. The atrium: walkable, the grid of light on the floor, the balconies and stair.
3. The office wing: rooms, props, dead terminals, the stashes.
4. The lookout: the ladder, the catwalk, the apex platform.
5. The main terminal: slots, power, alive (lamps, hum, the glow at night).
6. Sound throughout.

## Open

- **What the alive terminal shows and does.** A directory and boot text to start with. Later it could carry
  something: a bearing to another place, the bosses, the mothership.
- **Glass rendering.** From outside, the pyramid's glass has to be reflective (the glint, the sky in it) but cheap; from
  inside, you see the sky through it. One thin tinted transparent pass, or opaque reflective from outside with the
  inside drawn open? Measure against `docs/perf.md`.
- **Enemies later.** Something nesting in the sealed wings, or drones about the pyramid, once the place itself works.
- **The sealed wings.** A later way into them (a door you dig out, a floor below).
