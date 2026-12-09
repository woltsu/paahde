# The warden

A humanoid hunting robot after Boston Dynamics' electric Atlas: a lean biped with smooth sand-bleached shells over dark
actuators, a narrow waist on a turntable, and a round ring-lamp head on a thin neck. It stands ~2.4 m. Its right forearm
is a heavy cannon (coil-ringed shroud, barrel, muzzle brake) and its left ends in a three-clawed hand. Glowing vents
cross the battery pack on its back.

What makes it the warden is that **its upper body turns freely on its waist**: all the way round and on, without
limit. Its legs walk where it's going; its chest, head and cannon face what it's after. It can run past you with its
chest turned to you, back away while it shoots, or stand and spin a full turn on its hips.

**Weak points** (`WP_*`, `WARDEN_HP`, shared/warden.ts): its **face** (the ring lamp's glass, 2 rifle hits, from the
front) and the **battery vents** across its back pack (3 hits, from behind). The rest is armour. Shoot out the face and
its **head blows apart, but it keeps going headless**: walking, turning and firing, blind. Break the vents and it dies.

In game (`?debug`, F3): Spawn → **Warden** / **Warden (headless)**: one 40 m from you, hunting you (the server's,
everyone sees it). The models lab drives its own, for looking at the model and the motion:

- `models-lab.html?warden`: four: walking a small circle and running a wide one, both watching (and aiming at) the
  camera; one walking a middling circle looking where it goes; one standing in the middle looking about.
- `?warden=4`: one circling at that speed (m/s), watching the camera, the camera following it; `&free`: looking where
  it goes.
- `?warden=patrol`: one hunting round the middle (`Patrol`): runs round it, walks off (backing away, sidestepping),
  stops to aim, watching the camera throughout.
- **Click** (without dragging) to shoot one with a rifle: sparks off its armour; the face's last hit blows its head
  apart, the back's kills it. `&headless`: all of them headless from the start. (The lab renders through a pass with
  the game's glow targets for this, so the game's own explosions and sparks work there.)

## Rig and dimensions

Built at game size in metres (`WARDEN`, shared/warden.ts, must match tools/blender/warden.py). Every part is rigid (no
skinning), one node each in `public/models/warden.glb`; bones hang down their part's -Y with their front at +Z.

| | |
|---|---|
| Pelvis centre | 1.16 m up standing (knees a little bent, as Atlas stands); hip balls ±0.15 m out, 0.06 below |
| Legs | thigh 0.56, shin 0.54, ankle 0.10 over the sole; foot ~0.31 long |
| Waist | the turntable 0.13 m over the pelvis centre |
| Torso | shoulders ±0.31 m out, 0.6 m over the waist; neck 0.74 m over it |
| Arms | upper 0.38, fore 0.36 (+ the hand); the cannon's muzzle 0.64 m down the right forearm |
| Head | a disc 0.3 m across facing forward, its ring lamp `WardenEye`; top ~2.4 m up |

Hierarchy (src/world/warden.ts): pelvis (placed in the world) → thighs → shins → feet; pelvis → torso (at the waist)
→ neck → head, and → upper arms → forearm / cannon.

~4.5k triangles, 13 parts, all casting shadows (and the stump and the head's 8 pieces, ~1k more, used once it loses its head).

## Movement

Speeds (shared/warden.ts): `WARDEN_WALK` 1.8 m/s, `WARDEN_RUN` 6 m/s (a player runs 7.5: it doesn't outrun you, it
outguns you). Turn rates: the torso on its waist `WARDEN_TORSO_TURN` 5 rad/s, the hips toward its path
`WARDEN_HIPS_TURN` 4 rad/s (60% of that running).

The gait is entirely client-side, from the path alone: `Warden.update(dt, x, z, look, now)` each frame.

- **Hips** turn to its velocity's heading; standing, they hold.
- **Legs:** one stride clock drives both, half a stride apart: a walk (feet down 62% of a stride, both down between
  steps) becomes a run (36%: in the air between steps) from ~2.5 to ~4.3 m/s. A planted foot stays put in the world.
  Late in its stance it rolls up onto the ball of its foot (pivoting about the toe), swings (higher the longer the
  stride and the faster it runs), and lands heel first where its rest spot will be a little under half a stance on
  (Raibert's rule), turned to the hips' heading (toes out a little). Stance length tops out at 0.85 m: strides
  quicken past that (~1.35 strides/s walking, ~2.5 running). Stopped, it steps until both feet stand at their rest
  spots, square to the hips (so turning the hips on the spot shuffles the feet round).
- **IK:** two-bone, from the hip ball to the ankle, the knee bending toward the foot's heading (a little out); the foot
  lies on the ground's slope where it's planted, level while it swings. Arms the same in the torso's frame, elbows back
  and out.
- **Pelvis:** bobs (low as each foot lands walking, low at mid-stance running), sways over the standing foot and drops
  the swinging hip walking, twists with the stride, crouches as it runs.
- **Torso:** turned on the waist toward what it looks at, by the shortest way round, never wrapped (the waist can wind
  on); held upright in the world whatever the pelvis does, leaning only into its run and its speeding up, along its
  path whichever way it faces. Without `look`: ahead as it goes; standing, following the head's darting about lazily,
  and every 8–18 s a full turn on its hips, either way.
- **Head:** leads the torso (±1.2 rad yaw, ±0.6 pitch), quick moves and stops like a machine's; without `look` it darts
  to a new spot every 0.4–2.2 s.
- **Arms:** walking, they hang and swing against the legs (reversed when the torso faces back); running, bent and
  pumping. Looking at something: the left comes up to guard before the chest, and the cannon rises (~0.5 s) to aim
  straight at it, the upper arm dropped a little so the forearm (the barrel) takes the line.
- **Firing** (looks only): on target and raised it fires every 2.2 s by itself (`auto`, the show's), or on `fire(now)`.
  The coils charge through the last 0.8 s, the forearm slams up and the elbow back, the muzzle flares.
  `muzzle(out)` gives the muzzle's world position for a bolt.
- **Lamp:** pale blue-white, pulsing; red as it hunts (`alert`) or aims.
- **Death:** `dead` (seconds): its feet stay put, its knees give and it sinks into a squat, the torso slumps forward,
  the head droops, the arms hang, the lamp and coils go out.
- **Footfalls:** `onFootfall(x, y, z, speed)` as each foot lands.

Measured in the lab: planted feet reach their ground spot within ~2.5 cm (the ankle sits along the slope's normal) in
99% of frames at a 6 m/s run; ~1% (landing heel first down a slope) fall up to 10 cm short.

## How it hunts (server/wardens.ts)

- **Meeting one:** none until the world has beaten **two** bosses (`shared/worldState.ts` `wardens`, set on
  `WardenServer.out` by server/world.ts; the debug summon ignores it). Then every 6–12 min (the first 3–6 min after
  they're let out) one is sent for someone out in the open desert past 250 m from the start, day or night, at most one
  at a time. It comes from 200–260 m off (running when far) and, once it sees them (`SIGHT` 120 m, line of sight from
  its head to their chest), hunts them.
- **On the move:** it never stands still for long. Its legs take it round them on a ring 22–42 m out (`RING`): a run a
  quarter to half a lap round, a walk off sideways, in or out a little, now and then a moment stood. Anyone within
  `CLOSE_R` (10 m) and it runs back out to the ring.
- **Firing:** its torso turns on its waist to them (as the clients draw it: `WARDEN_TORSO_TURN`), and with its cannon on
  them it fires a guardian's bolt every `WARDEN_FIRE_MS` (2.6 s), charged `WARDEN_CHARGE_MS` (0.9 s) first (clients
  hear it whine), while it sees them within `FIRE_R` (90 m): walking, running, backing off. Its first shot comes no
  sooner than `FIRST_SHOT_MS` (2.5 s) after it takes someone on. The bolts are the guardians' (`server/guardians.ts`
  bolts, 'shot' with `w`): sidestep them; a hit or a burst within 3 m kills ('laser').
- **Headless** (its face shot out): it can't see, but knows where they are within `HEAR_R` (60 m) and fires on, blind:
  at a spot 4.5–9 m to one side of them across its line of fire, never below their chest (`blindOffset`), always
  further off than a bolt's burst reaches. Standing still you live; walk into its fire and you don't.
- **Giving up:** lost for 10 s, further than 220 m, after 180 s, or once you're indoors, dead or just respawned: it walks
  off (`W_LEAVE`). Gone with nobody within 700 m. A storm front's static seizes it where it stands, gun down.
- **Hits are checked** against where it was over the last second (its history, with its torso's heading): a weak point
  within 1 m (`WARDEN_POINTS`, in the torso's frame), its plate within its column. Its plate is a walker's
  (`ARMOR.plate`): the rifle and pistol only ring off it (and anger it), the piercer takes 6 hits' worth, the graviton
  pistol one. The blaster's burst hurts weak points within its radius. Any hit turns it on the shooter.
- **Death and loot:** its back's vents broken (or its plate pierced through) and it dies; however it died, its battery
  goes (its back blows on clients). Its wreck lies 60 s. It leaves `shared/lootRoll.ts` `wardenDrops`
  (`shared/tables.ts` `WARDEN_SPOILS`: motors, bearings, a battery, a coil, compute, relays), a servo heart now and
  then, a broken receiver rarely, two wiring.
- **Tests:** `tools/warden.test.mjs` (hunting on the move with its torso turned, its first shot's grace, backing off,
  headless and firing wide, its face and back, plate vs piercer, giving up, the world-state gate, sending).

## Sync and the view

'bots' `w` (`WARDEN_STRIDE`, shared/warden.ts): id, x, z, yaw (hips), state, hunt (2: you), look and its point
(headless: the blind one), gun (-1 idle, 0 aiming, 1 charging), broken, dead (s). `wardensAt` (src/world/botFrames.ts)
interpolates it `BOT_DELAY_MS` behind; `Wardens` (src/world/warden.ts) drives a `Warden` per one (`auto` off: its
coils charge on `charging`, it fires on 'shot' through `fire()`, aims where it's told), breaks its weak points as
`broken` says (`setBroken`: blasts for new ones, none for one we came upon already broken), slumps when `dead`. The
rifle tests shots against `Wardens.raycast` (src/rifle.ts, 'fire' with `w`/`wi`). `GuardianFx.updateWardens`
(src/guardians.ts) does the rest: aggro ('warden' speech), combat, kills, the cannon's charge whine, its shots'
muzzle, the head's and back's blasts (`BLASTS.wardenHead`, `wardenBack`), the stump's sparks, footfalls.

## Weak points, losing its head

- **Hits:** `Warden.raycast(o, d, max)` tests a shot against boxes on the drawn pose (src/world/hitBoxes.ts, shared with
  the runner): the torso, pelvis, head and cannon are armour; the face's box sits on the front of the head, the vents'
  stands proud of the back pack's. A weak point takes the hit if the shot reaches it no more than 0.25 m past the
  armour round it, so the face is only hit from the front and the vents from behind. Not the legs or the left arm.
- **Breaking:** the owner keeps the hits and calls `setBroken(mask)` (bits by `WP_*`). Newly broken ones go then;
  `setBroken(mask, false)` for one already broken (no effects).
- **Its head blowing apart:** the head is swapped for `Warden_NeckStump` (the stalk torn short: bent shards, cables
  hanging out, a glow inside) and comes apart into its eight pieces (`Warden_HeadBit0..7`: six wedges of the disc,
  each with its shell, glass and a dark red arc of the lamp, and the brow and lidar bump). Each starts where it was,
  is flung out from the head's middle and up at 3–7 m/s (plus the warden's own speed), spinning, and falls, bouncing
  off the sand till it lies still (it stays). `onHeadBlown(x, y, z)` for the blast (the lab: a small hot fireball,
  `blasts.explode`).
- **Headless:** it walks on as before. The stump spits sparks every 0.15–0.95 s (`onStumpSpark`; the lab adds a puff of
  smoke now and then) and the torso jerks with some of them (its servos misfiring). It still turns to what it hunts
  and aims and fires, but blind (the server's blind aim; the show's own, `blindOffset`). Its head no longer
  turns.
- **Its back's vents breaking:** they go dark and `onBackBlown(x, y, z, nx, ny, nz)` (a dirtier blast out of its back
  and a shower of sparks). Its owner then sets `dead` (it dies: `wardenDead`).

## Not done yet

Its own sounds (it borrows: the guardian's footfall and charge whine, the weak point break for its head and back; the
stump's sparks are silent), steering round wrecks and rocks (it walks through them, as the runner does), death hints
of its own (its bolts kill as 'laser', the guardians' hints), and level-awareness (desert only, like the runner).
A full in-game rifle shot at its face wasn't confirmed by hand when this went in (the server's side of a hit is
tested, the client's raycast and blow-up are seen in the lab).

## Where it all is

| | |
|---|---|
| shared/warden.ts | rig numbers (`WARDEN`), speeds, turn rates, weak points, the blind aim, states, the 'bots' layout |
| server/wardens.ts | `WardenServer`: sending them out, the hunt, moving, shots, hits (ticked by server/guardians.ts) |
| tools/warden.test.mjs | its behaviour |
| src/world/warden.ts | `Warden` (rig, gait, IK, waist, head, arms, cannon, lamp, death, hit boxes, the head blowing apart, headless), `Patrol` (the show's driver), `Wardens` (the server's, drawn) |
| src/guardians.ts | hosts `Wardens` (`GuardianFx.wardens`, `updateWardens`): sound, effects, aggro, kills |
| src/world/hitBoxes.ts | shots against boxes on a drawn pose, weak points first (the runner's too) |
| src/models/wardenLab.ts | the models lab's wardens |
| tools/blender/warden.py | the model → public/models/warden.glb (pivots documented at its top; `--preview <dir>` renders PNGs) |
