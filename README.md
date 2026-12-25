# AFTERBURN

A browser-based modern jet combat sim: Ace Combat-style third-person flight with mouse aim, a War Thunder-style
module damage model, and a forgiving, fun feel. It is a fully static web app: no backend, no accounts, no
asset downloads. Terrain, aircraft, textures and audio are all generated in code, so the repository is
self-contained and deploys straight to GitHub Pages.

> **Status: version 2.** 17 aircraft, five maps, an eight-mission campaign with a flight school, AI pilots from rookies to elite aces,
> wingman orders, aircraft and buildings that come apart piece by piece, kill replays, gamepad support, and synthesised engine sound and music.

## Run it

```bash
npm install
npm run dev        # http://localhost:5180
npm run build      # type-checks, then builds to dist/
npm run preview    # serve the production build locally
```

Requires a browser with WebGL2 (current Chrome, Edge, Firefox or Safari) and Node 18+ for development.

## Controls

Mouse-aim is the default scheme: the mouse moves a reticle, and the aircraft banks and pulls to bring its nose onto it.

| Input | Action |
|---|---|
| **Mouse** | Move the aim reticle (the jet follows it) |
| **W / S** or **mouse wheel** | Throttle up / down |
| **Space** (hold) | Afterburner |
| **B** (hold) | Airbrake / wheel brakes (Arcade also brakes by itself on the runway once the throttle is closed) |
| **G** | Landing gear |
| **R** | Signature move: every airframe has one (Cobra, Kvochur Bell, Kulbit, Immelmann, Split-S, Hammerhead, J-turn, Tail slide, Barrel roll). Needs speed and height, then a short cooldown |
| **A / D** | Rudder left / right: a firm pedal turns the jet about 38 degrees per second even at low speed (the reticle follows the nose, so there is no corrective roll) |
| **Q / E** | Manual roll (overrides the reticle while held) |
| **Left mouse** (hold) | Cannon |
| **Right mouse** | Fire the selected weapon (missile / bomb on click, rockets while held) |
| **1 2 3 4** | Select weapon group: IR missiles, radar missiles, rocket pods, bombs |
| **Tab / T** | Cycle target (air targets for 1-2, ground targets for 3-4) |
| **Y** | Lock the target nearest the nose |
| **F / C** | Flares / chaff |
| **X** (hold) | Target view: the camera swings round to keep the target in sight |
| **N** | Next weapon group |
| **H** | Orders to wingmen, then **1 to 4**: attack my target, cover me, form up, weapons free |
| **M** | Full-screen map (north-up) |
| **P** (hold) | Scoreboard |
| **J** (hold) | Eject |
| **V** | Camera: chase / cockpit (the cockpit has a full instrument panel: attitude, airspeed, altimeter, vertical speed, compass, warning lamps, a radar scope and a systems display) |
| **Z** or **middle mouse** (hold) | Look around |
| **F3** | FPS / render stats |
| **Esc** | Pause, settings, respawn options |

The other scheme (Settings > Controls) puts throttle back on Shift / Ctrl and W / S becomes manual pitch. Mouse sensitivity (0.1x to 5x) and a separate vertical sensitivity are the first two sliders in Settings. Invert-Y, FOV, graphics quality,
difficulty and HUD options are all in the pause menu. Settings persist in `localStorage`.

Every key above can be rebound: **Controls** in the main menu or the pause menu. Click a key, then press the new key or
mouse button (Esc cancels). A key that was already used by another action is taken from it (you are told which). Esc for pause is fixed
so you can never bind yourself out of the menu. Bindings are saved with the other settings.

### Gamepad

Any standard pad works, in the menus too. The layout is fixed (Xbox names):

| Input | Action | Input | Action |
|---|---|---|---|
| **Left stick** | Steer | **Right stick** | Look around |
| **RT / LT** | Cannon / fire weapon | **RB / LB** | Throttle up / down |
| **A** | Afterburner | **B** | Flares |
| **X** | Cycle target | **Y** | Next weapon |
| **D-pad up / down** | Gear / airbrake | **D-pad left / right** | Orders / chaff |
| **Press left stick** | Signature move | **Press right stick** | Camera |
| **View / Menu** | Map / pause | **Press both sticks** | Eject |

### Taking off and landing

Pause > **Start on the runway**: throttle up, hold Space, pull the reticle up at about 270 km/h. To land, line up with a runway,
lower the gear (**G**), throttle back and touch down. After touchdown the lift dumps and the wheel brakes (**B**; automatic in Arcade
with the throttle closed) stop you.

Landings are graded rather than pass/fail. Within the difficulty's limits (sink rate, speed, bank, pitch) it is a **good landing**.
Past them, but not wildly, it is a **crash landing**: the aircraft survives with damage (the gear breaks first, then the airframe,
engines and wings in proportion to how hard it was). A gear-up belly landing on a runway, or a wheels-down landing on open ground, is
also survivable; water, or a truly violent impact, destroys the aircraft. A broken gear can't be lowered again.

You can land anywhere, but you can only be serviced **stopped on a Blue runway** (the apron and open ground do not count). A big
countdown appears: **10 seconds** to refuel and rearm, **20 seconds** if there is damage to repair. Nothing can hurt you while the
crew is working. Move off the runway and the countdown resets.

**PULL UP** warns when you are about to hit the ground. By default it only warns; Settings has an option that also pulls up for you when
impact is imminent.

**Bombs.** Pick group 4 and press the target key: in a mission the objective comes up first. A guided bomb (GBU-12, KAB-500L, LS-500J) needs the
lock ring and then steers itself, coming down from above; guided bombs always leave the jet first. With only unguided ones left, there is no
lock: put the falling cross on the target instead.

## Aircraft roster

Open the **Hangar** from the main menu or the pause menu: a 3D viewer (drag to rotate, scroll to zoom) with gear, afterburner and
control-surface demos, and a stat sheet with 1-5 star ratings for Speed, Agility, Firepower, Durability and Stealth. Changing aircraft
respawns you. Your choice is saved.

| West | Russia | China |
|---|---|---|
| F-22 Raptor | Su-57 Felon | J-20 Mighty Dragon |
| F-16C Fighting Falcon | Su-35S Flanker-E | J-10C Vigorous Dragon |
| F/A-18E Super Hornet | Su-27 Flanker | J-16 |
| F-15C Eagle | MiG-29 Fulcrum | J-35 |
| Rafale C | | |
| Eurofighter Typhoon | | |
| F-35 Lightning II | | |
| F-14 Tomcat | | |
| A-10 Thunderbolt II | | |

Each has its own silhouette (canards, delta or swept wings, twin or canted tails, ventral fins, chin or side intakes, wingtip pods,
thrust-vectoring nozzles, the F-14's wings that sweep with speed) and its own handling: stall speed, thrust, G limit, pitch and roll rate, how quickly it bleeds energy in
hard turns, and whether thrust vectoring keeps it controllable at low speed. Ailerons, flaps, tailplanes, canards, rudders, the
airbrake and the landing gear animate from the actual flight controls.

### Adding an aircraft

1. Copy any file in `src/data/aircraft/` and edit the numbers (`flight` for handling, `model` for the shape, `ratings` for the hangar).
2. Import it in `src/data/aircraft/index.ts` and append it to `AIRCRAFT_LIST`.

That's all: the hangar, selection and flight model pick it up.

### Using your own model (.glb)

Drop `public/models/<aircraft id>.glb` into the project (for example `public/models/f22.glb`) and that aircraft uses it instead of the
procedural build, with no code changes. If the file is missing, the procedural model is used. Conventions: nose toward -Z, up +Y; any
scale (it is resized to the aircraft's length and centred). Optional node names animate: `aileron_l` / `aileron_r`,
`elevator_l` / `elevator_r`, `rudder`, and anything starting with `gear` is hidden when the gear is up. The afterburner is attached
automatically.

## Maps

Pick one under **Quick battle**; the world loads when you press **Fly**. Each map has three Blue and three
Red airstrips, its own lighting (day and sunset), and a spawn point for the player.

| Map | Look | Flying |
|---|---|---|
| **Coral Archipelago** | Tropical islands and reefs round a smoking volcano, a container port and fishing villages | Sea arches and stacks to thread, island hopping |
| **Sandstorm Basin** | Mesas, canyons, an oil field, a refinery and desert towns, with dust storms on the move | Two canyon routes, one straight through the great mesa under a bridge |
| **Frostline Alps** | Snowy peaks up to 2,700 m, a dam, valley towns and frozen lakes | The gorge from the great lake to the dam: under the viaduct, through the arch |
| **Port Meridian** | A harbour city of towers and streets, docks, a factory district and a refinery under coastal hills | Between the towers, along the river, under the suspension bridge |

Every map can be flown by day, at dawn, at sunset or in a storm.

**Ground targets.** Buildings are solid and can be destroyed: hangars, fuel tanks (which set each other off), bridges, dams, factories, radars
and ships at the quay. Each side has anti-aircraft guns and SAM sites. A SAM site needs its radar, and cannot see you below about 110 m:
bomb the radar, or go in low. SAMs come one at a time with a pause between launches, shorter at higher enemy skill. Warships are damaged by section (bow, midships, stern): guns fall silent, fires spread, and a ship hit hard
enough amidships breaks in two.

Terrain is generated per map from a seed (`src/world/generators`: `archipelago`, `desert`, `alpine`, `coast`), so a map is just a data file in
`src/data/maps/` plus a generator kind. Adding a map: copy one of the map files, change the numbers (and the generator settings in
`terrain`; landmarks in `features` and `sites`), and add it to `src/data/maps/index.ts`.

## Campaign

Eight missions, each with a briefing, a map, stages, wingmen on the radio and up to three stars. Finishing missions unlocks later ones.

| # | Mission | Task |
|---|---|---|
| 1 | First Light | Two scouts over the islands at dawn |
| 2 | Blind Spot | Under the radar to put out its eyes |
| 3 | Black Gold | Escort two A-10s to the refinery |
| 4 | Canyon Run | Low through the canyons to the ammunition dump |
| 5 | Harbour Watch | Scramble: bombers inbound to Meridian |
| 6 | Cold Water | Up the gorge to break the dam |
| 7 | Steel Sea | Catapult launch against the Red fleet |
| 8 | Red Star | The best squadron they have |

**Flight school** teaches flying, shooting and landing in about ten minutes. Missions are data in `src/campaign/missions.ts`.

After a kill that ends your sortie or the match, a short **replay** shows it from outside. Any key skips it.

## Game modes, AI pilots and the minimap

**Quick battle** has five modes, four maps (plus the Carrier Strike map), and per-mode options:

- **Team Deathmatch**: you and AI wingmen (Blue) against an AI team (Red), 1v1, 2v2, 3v3, 5v5 or 10v10. Pick a score limit (10 to 50
  kills), a time limit (none, 5, 10 or 15 minutes) and the AI skill. Only kills against the other team score (crashes do not).
  The score and clock sit at the top of the screen; hold **P** for the scoreboard (kills, assists, deaths and gun accuracy per
  pilot). When a team reaches the score limit, or the clock runs out (most kills wins, equal is a draw), the results screen shows
  the winner and the final table, with a rematch, the setup or the hangar. Everyone respawns near their own airstrips a few
  seconds after dying.
- **Last Stand**: 1v1 up to 10v10, **three lives each** (three spawns). Every aircraft destroyed with its pilot aboard costs a life. The
  first team with no pilots left loses. When you are out of lives you spectate (Tab switches the view) until the match is decided.
  **Eject** (hold **J**, about one second) when the aircraft is doomed. In the air it is a coin toss: 50% the pilot is recovered and
  keeps the life, 50% the pilot is lost and it costs a life like any other kill. If you have landed and are stopped (or nearly), ejecting
  always works and the life is kept. Ejecting from a falling wreck can also win a spent life back. AI pilots never eject.
  There is an optional time limit: when it runs out, the team with more pilots left wins, then the team with more lives left.
- **Carrier Strike** (its own map, **Cobalt Sea**: open ocean, an island chain across the middle, an airfield island behind each fleet; there is no
  map choice for this mode): each team has one **carrier** (a 400 m anchored flight deck) with two
  **destroyers** (guns and surface-to-air missiles) and two **submarines** (surfaced, with missiles) steaming round it. Sink the other
  carrier before yours is sunk. You have **infinite lives** and choose where each sortie starts, from the **carrier deck** (hold throttle up to full and the catapult takes over: it flings you off the bow at about 120 m/s,
  steers the nose up, holds full power and raises the gear for you) or **in the air** over your fleet (press **1** or **2** on the respawn screen). Land
  on your own deck (gear down, throttle closed: the arrestor wire stops you in about 100 m) and stop to rearm and repair, the same
  10 / 20 seconds as on a runway. Select bombs (**4**) or rockets (**3**) and cycle to a ship with **Tab**; a bomb does about a
  ninth of a carrier, escorts take one or two. Some AI pilots on each side carry bombs and fly strike runs on your carrier, so you
  also have to defend. The score line shows each carrier's remaining integrity plus the range and bearing to the enemy carrier; when
  the clock runs out the carrier in better shape wins.
- **Training Range**: target balloons dead ahead, a ground-target site and three Red drones that evade (or, set to *Hostile*, hunt you).
- **Free Flight**: an empty sky for practising takeoffs, landings and aerobatics.

**AI pilots** (`src/ai/Pilot.ts`) fly the same mouse-aim control law you do. They patrol, close to missile range and fire radar missiles
(then turn 40 degrees off to keep the datalink), merge and dogfight with guns and IR missiles, break when someone is on their tail,
beam the missile and use flares or chaff when one is inbound, avoid mountains by looking ahead, and return to an airstrip to rearm when
hurt, low on fuel or out of weapons.

**Opposition** picks the line-up: **Rookies**, **Mixed** (mostly rookies and regulars, led by an ace marked with a star), **Aces** or
**Elite aces**. Rookies fly wide, react late and waste shots; aces manage energy, fight as pairs and set you up. Each pilot's skill sets reaction time, aim error, gun and missile range, how often
they fire, how well they use countermeasures, how much thrust they have, how hard they hit and how readily they close in for a gun
kill. Missiles are fired from beyond about 1.3 to 1.8 km: inside that the cannon is the weapon, so the sharper pilots come to you.
Ace and above throw their jet's signature move at a gun on their tail. They share targets so a team spreads out instead of piling onto one jet.

**Rearm and repair:** stop on a friendly (Blue) runway or carrier deck (ten seconds to rearm, twenty to repair; you cannot be hurt while
the crew works). AI pilots do this on a low pass over their own strip or carrier.

**Minimap:** a heading-up radar in the top-left shows terrain, airstrips and aircraft (enemies only inside a 16 km detection radius;
your selected target is circled; inbound missiles flash). **M** opens the whole map, north-up. The minimap can be switched off in
Settings > HUD.

## Accessibility

Settings > Accessibility:

- **Colour-blind safe colours**: blue against orange instead of blue against red (HUD, minimap, scoreboard and the jets' team colours;
  applies when the next mission loads). The gun pipper turns white so it never competes with the orange enemy marks.
- **Reduce motion**: no screen shake, speed streaks, sun glare, G-load vignette or blinking warnings, and less field-of-view push.
- **HUD size** (80% to 150%) and **high-contrast HUD** (heavier outlines, darker panels).
- Every key and mouse button can be rebound; menus work with the keyboard (Tab / Enter) and show a focus outline; every audio warning
  (missile alarm, radar lock, lock tone) has a visual counterpart (MISSILE / LOCKED text, the warning ring, the RWR scope).
- Flight assists: three difficulty levels, terrain warning with optional auto pull-up, and Arcade mode's stall protection and
  auto-levelling.

## Performance notes

- Each jet's static parts (fuselage, wings, pods, intakes, canopy, fins) are merged into a handful of meshes at build time, weapon
  geometry is shared between all copies, and effects use pooled particle systems, so a 10v10 match (20 aircraft) stays well within a
  frame budget on a mid-range laptop. Control surfaces, nozzles, landing gear and weapon stores stay separate because they move.
- Graphics quality (Low to Ultra, auto by default), render resolution and adaptive resolution are in Settings; **F3** shows live
  frame time, draw calls and triangles.
- Switching maps and missions frees the old world's GPU memory (checked by repeated reloads: geometry and texture counts stay flat).
- If the browser reclaims the graphics context, or the game hits a repeating error, a panel offers a reload instead of freezing.

## Music and sound

Each engine is layered from roar, rumble, crackle, whine and wind, and passing jets have a Doppler shift.

All audio is generated in the browser. Effects (cannon, missiles, explosions, engine, warnings) and a procedural score: a slow pad and
arpeggio in the menus, and in flight a driving theme (bass, hats, kick, snare, a lead line) whose layers fade in as enemies get close,
missiles are inbound or you are hurt. Effects volume and music volume are separate sliders in Settings. Browsers only allow audio
after a click, so the menu music starts on your first click.

## Weapons and damage

**Weapons.** Each aircraft has real stations (wingtips, wing pylons, fuselage, internal bays on the stealth jets) built from its model,
and a payload limit. Stores hang visibly on the jet and drop off as you fire them. The cannon (calibre, rounds and rate follow the
aircraft) shows a lead pipper on the selected target; bombs show a CCIP impact marker.

- **IR missiles** (AIM-9X, IRIS-T, R-73, PL-10, MICA-IR): a seeker cone and a lock range that grows with the target's heat
  (afterburners are beacons) and is best from behind. They can be fired uncaged and will hunt for heat. **Flares** (F) seduce them.
- **Radar missiles** (AIM-120D, Meteor, R-77, PL-15, MICA-EM): need a lock, with a range that depends on the target's radar cross-section
  (stealth jets are hard to lock). They fly on a datalink, then go active; **chaff** (C) and notching (flying across the missile's line)
  can defeat them.
- **Rocket pods** ripple while the right button is held. **Bombs** are unguided, or laser-guided if you hold a lock on a ground target.
- Missiles use proportional navigation with real G and speed limits, so a missile that is out of energy cannot catch a hard turn.

**Damage** is per module, War Thunder style: cockpit (pilot), engines, fuel tanks, wings, tail, landing gear and fuselage, each
with hit boxes and hit points. The HUD lists what is damaged and what it does to you (for example "ENGINE 40% · thrust 52%",
"LEFT WING 30% · lift and roll reduced"). One explosion cannot destroy a healthy airframe on its own: parts fail first. Cannon rounds hit the module they strike; explosions damage everything in range. Lost wings roll you off, a hurt tail
wobbles the nose and weakens control, engines lose thrust and burn, fuel leaks drain you (BINGO at 20%) and can ignite. Fires burn the
fuselage until they go out, and speed helps put them out. The HUD shows a damage silhouette. A destroyed aircraft tumbles, burning,
until it hits the ground; wings and tail can be ripped off as flaming debris.

**Loadouts.** Hangar > pick an aircraft > **Loadout** tab: a dropdown per station, four presets (Dogfighter, Beyond-visual-range, Strike,
Balanced), a payload bar, and named custom loadouts you can save and load. Loadouts are stored per aircraft in `localStorage`.

**Training range.** The range sits east of the Blue island: hovering target balloons dead ahead, a ground-target site (bunker, radar,
trucks, tents) on the foothills of the volcano, and three Red drones (Su-27, MiG-29, J-10C) that orbit, dispense flares and chaff and
break across inbound missiles. Set **Red drones** to *Hostile* in Settings and they hunt you with guns and missiles (watch the
MISSILE warning and the RWR scope). Targets respawn after a while. Kills, deaths, a kill feed and floating damage numbers are on the HUD.

**Audio.** All sound is synthesised with WebAudio (cannon, launches, explosions, hits, engine, seeker tone, missile alarm, radar
warning chirp); volume is in Settings. Audio starts on your first click, as browsers require.

## Tuning the feel

Everything lives in config files, no code changes needed.

| What | File |
|---|---|
| Flight constants (control response, stall behaviour, drag, ground handling) | `src/data/tuning.ts` (`FLIGHT`) |
| Mouse-aim control law (gains, bank limits, push/pull) | `src/data/tuning.ts` (`AIM`) and `src/data/difficulty.ts` |
| Camera lag, FOV kick, look-around | `src/data/tuning.ts` (`CAMERA`) |
| Terrain assist (warning time, auto pull-up) | `src/data/tuning.ts` (`TERRAIN_ASSIST`) |
| Difficulty presets (assists, G multiplier, landing tolerances) | `src/data/difficulty.ts` |
| Per-aircraft handling (stall speed, thrust, turn rates, G limit) | `src/data/aircraft/*.ts` |
| Maps (terrain, palette, lighting, airstrips) | `src/data/maps/*.ts` |
| Graphics tiers (shadows, LOD, resolution, fog) | `src/render/quality.ts` |
| Missiles, rockets, bombs, cannon profiles | `src/data/weapons.ts` |
| Stations, presets, payload limits per aircraft | `src/data/stations.ts` |
| Hit points per module, fire and leak behaviour | `src/damage/DamageModel.ts` (aircraft `hp` in `src/data/aircraft/*.ts`) |
| Training range layout and drones | `src/ai/Range.ts`, `src/ai/Drone.ts` |
| AI skill levels and behaviour | `src/ai/Pilot.ts` (`SKILLS`) |
| Match rules, limits | `src/modes/Match.ts`, setup options in `src/ui/Menus.ts` |
| Music themes (tempo, chords, layers) | `src/audio/Music.ts` (`THEMES`) |

Quick guide for the most common tweaks:

- *Turns feel too slow / fast:* `AIM.maxOffset`, the aircraft `pitchRate`/`gLimit`, and `maxBank` per difficulty.
- *Nose hunts or wobbles:* lower `FLIGHT.pitchResponse`, or increase `AIM.pitchFullError`.
- *Too much / too little altitude loss in turns:* `maxBank` in `difficulty.ts` and `AIM.trimGain`.
- *Takes off too early / late:* `stallSpeed` in the aircraft file (lift scales from it).

## Graphics quality

Low / Medium / High / Ultra, with auto-detect by default (GPU string and device hints). Low renders directly with no
post-processing. Medium and above render in HDR with MSAA, bloom (sun, afterburners, runway lights, glints) and ACES tone mapping,
plus sun glare, speed streaks, contrails (above about 3,600 m), wingtip vortices (hard pulls), cumulus clouds you can fly through
and shadows. Cloud count, shadow resolution, terrain detail and effect density all scale per tier (`src/render/quality.ts`). **Adaptive resolution** lowers the
render scale automatically if the frame rate drops and raises it again when things are stable. Press **F3** for live stats.
Target: 60 FPS on a mid-range laptop, including 10v10 matches.

## Project layout

```
src/
  core/      game loop, input, settings, math helpers
  flight/    flight model, mouse-aim controller, terrain assist
  aircraft/  aircraft schema, procedural jet builder (+ materials, afterburner, trails), .glb override loader, aircraft entity
  world/     terrain (chunked LOD), sky, water, clouds, airstrips, noise, heightmap
  render/    renderer + post-processing chain, camera rig, quality presets, particle system, hangar scene
  ui/        HUD (canvas + DOM), combat HUD, minimap, menus, styles
  data/      aircraft, maps, difficulty, tuning (all data-driven)
  weapons/   combat manager (projectiles, missiles, decoys, explosions), fighter, weapon system, loadouts, targets
  damage/    module damage model
  ai/        pilots (skirmish AI), training-range drones, range layout, skirmish manager
  campaign/  missions, stages, goals
  ground/    air defences, fires, chain explosions
  naval/     ships and fleets
  audio/     procedural WebAudio: effects and the music score
  modes/     match rules (team scores, limits, winner)
```

Aircraft, maps, weapons and (later) modes are plain data objects: adding content means adding a file under
`src/data`.

## Deploying to GitHub Pages

The build uses a relative base (`./`), so it works from `https://<user>.github.io/<repo>/` without changes.

1. Create a GitHub repository and push this project to the `main` (or `master`) branch.
2. In the repository, open **Settings > Pages** and set **Source** to **GitHub Actions**.
3. The included workflow (`.github/workflows/deploy.yml`) builds and deploys on every push to `main`.

Nothing is deployed until you push.

## Notes

- No licence file is included: add the one you want before publishing the repository. The interface fonts (B612, B612 Mono, Barlow
  Condensed) are under the SIL Open Font License; their licence texts are in `src/assets/fonts`.
- Saved data lives in the browser's `localStorage` (settings, key bindings, loadouts). Settings > Saved data resets the settings.
- Aircraft and weapon names (F-16C, Su-57, AIM-120, ...) are used as in-game labels only. All models are original
  procedural builds. If you publish commercially, check trademark rules for the real-world names and replace them where needed.
- Development builds expose the game on `window.afterburn` (with a `debug` helper for scripted flight tests); production
  builds do not.

## Roadmap

1. Foundation, flight, world (done)
2. Aircraft roster (14 jets), animated surfaces, post-processing, clouds, hangar (done)
3. Weapons, countermeasures, module damage model, loadouts, training targets, audio (done)
4. AI pilots, all three maps, airstrip rearm/repair, minimap (done)
5. Game modes (1v1 to 10v10, Training), menus, scoreboards, rebinding, music (done)
6. Optimisation, balance, bug sweep, accessibility, release prep (done)
7. Overhaul: flight, destruction and models; world and maps; AI, campaign, interface, sound and three new jets (done)
