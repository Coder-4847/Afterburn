# AFTERBURN: project memory

**Purpose of this file:** a complete hand-off for any AI (or person) picking this project up cold. Read it fully before touching
code. It records what the game is, how the code is organised, every system's current behaviour and numbers, how the user likes to
work, how to test things in this environment, what has been done, and what is still open. If you change something significant,
update the relevant section (and the "Change log" at the bottom) before you finish.

Last updated: 2026-12-25, after change 21 (overhaul phase 3). Sections 5.x describe earlier rounds; where change 19-21 differ, the change log wins.

---

## 1. What this is

AFTERBURN is a **browser jet combat sim**: Ace Combat-style third-person flight with War Thunder-style mouse aim and a module damage
model, tuned to be forgiving and fun. It is a **fully static web app**: Vite + TypeScript + Three.js (`three ^0.186`), no backend,
no accounts, and **no asset downloads**. Terrain, aircraft, textures, audio and music are all generated in code.

- Repo (local): `C:\Programming\Visual Studio Code\Afterburn`
- Remote: https://github.com/Coder-4847/Afterburn.git, branch `master`
- Live: https://coder-4847.github.io/Afterburn/ (GitHub Pages, deployed by `.github/workflows/deploy.yml` on every push to `main`/`master`)
- Git user: Ettan Bansal (`bansalettan@gmail.com`)
- Status: v1.0.0 feature set (6 phases) plus feedback rounds up to change 18, all committed and pushed (see the change log and `git log` for the latest commit). Change 16 commit was `20c7338` (Pages deploy for it completed with success; the live JS bundle matched the local build).

### Scripts

```bash
npm install
npm run dev        # http://localhost:5180 (port is pinned with strictPort; 5173 is occupied on the user's machine)
npm run build      # tsc --noEmit && vite build -> dist/   (must pass before every commit)
npm run preview    # serve dist (config "afterburn-preview" in .claude/launch.json uses port 4180)
```

`.claude/launch.json` has `afterburn-dev` (port 5180) and `afterburn-preview` (port 4180). `vite.config.ts` uses `base: './'` so it
works from a Pages sub-path, and splits `three` into its own chunk.

---

## 2. How the user works (important)

- The user iterates in **feedback rounds**: they playtest the live build, then send a message like "fix X, add Y, then commit and
  push it". Do the work, verify it, and when they say commit/push, **commit and push to `origin master`** (they have asked for this
  explicitly each time since the first deploy; before that the rule was "never push until told"). Confirm the Pages deploy finished.
- They want **result over ceremony**: short status, no recaps of obvious things, honest notes about anything that is not verified.
- Never push or deploy things they did not ask to be pushed. Do not claim a deploy succeeded without checking the Actions run.
- Commits end with the trailer the harness supplies (currently `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`).
- The user plays on the live site, in a normal browser with pointer lock. Their feedback so far has been about **feel**: where the
  enemies are, being killed too easily, turning too slow/too twitchy, landing too hard, brakes too weak, models too crude.
- They use the memory files to continue after deleting a chat: keep this file current.

---

## 3. Repository map

```
index.html, package.json, tsconfig.json, vite.config.ts, README.md, memory.md
.github/workflows/deploy.yml     GitHub Pages deploy (Node 22, npm ci, npm run build, upload dist)
public/                          (empty of required assets; an optional public/models/<id>.glb override is supported)
src/
  main.ts                        boots Game; in dev installs devtools and exposes window.afterburn
  core/   Game.ts (orchestrator, ~1900 lines)  Input.ts  Settings.ts  Emitter.ts  math.ts  devtools.ts
  flight/ FlightModel.ts  MouseAim.ts  TerrainAssist.ts  Maneuvers.ts (signature moves)
  aircraft/ AircraftDef.ts  Aircraft.ts  ProceduralJet.ts  Materials.ts  Afterburner.ts  Trails.ts  ModelLoader.ts
  weapons/ Combat.ts  Fighter.ts  WeaponSystem.ts  Loadout.ts  Targets.ts  types.ts
  damage/  DamageModel.ts
  ai/      Pilot.ts (PilotBrain + strike role)  Skirmish.ts  Drone.ts  Range.ts (training range)
  naval/   ShipModel.ts  Ship.ts  Fleet.ts                (carrier strike)
  modes/   Match.ts
  campaign/ missions.ts (data)  Mission.ts (runs one)  types.ts
  ground/  GroundWar.ts
  world/   World.ts  Terrain.ts  Heightmap.ts  Airstrip.ts  Water.ts  Sky.ts  Clouds.ts  NoiseTexture.ts  noise.ts  generators/
  render/  GameRenderer.ts  CameraRig.ts  HangarScene.ts  Particles.ts  PostFX.ts  quality.ts
  ui/      Hud.ts  Cockpit.ts (cockpit instrument panel)  CombatHud.ts  Menus.ts (title screen, setup, pause, settings)  Hangar.ts  Minimap.ts  Scoreboard.ts  palette.ts  style.css
  audio/   Audio.ts (procedural WebAudio)  Engines.ts (own engine layers, flybys)  Music.ts (procedural score)
  data/    tuning.ts  difficulty.ts  weapons.ts  stations.ts  aircraft/*.ts (14 + index)  maps/*.ts (4 + index + types)
```

### Key classes and who owns what

- `Game` (core/Game.ts): the single orchestrator. Holds settings, input, renderer, camera rig, HUD, menus, world, player
  `Aircraft`, player `Fighter`, `Combat`, `TrainingRange`, `Skirmish`, `Fleet`, `Match`. Fixed 60 Hz physics (`stepPhysics`),
  display-rate rendering with interpolation (`renderFrame`), input sampled once per rendered frame (`processInput`).
  State machine: `loading | ready | playing | paused | hangar | results`. `buildSortie()` creates the combat layer and everything a
  mode needs; `rebuild()` reloads world/sortie; `loadWorld()` creates the `World`. `this.mode` is the *effective* mode (a carrier
  sortie that cannot build a fleet falls back to TDM without changing the saved setting).
- `FlightModel` (flight/): arcade-ish 6-DOF-lite aerodynamics, ground handling, graded landings, catapult/arrestor.
- `MouseAim` (flight/): the mouse-aim control law (reticle -> pitch/roll/yaw commands). Used by the player and every AI.
- `Combat` (weapons/): owns all projectiles (bullets, rockets, bombs, missiles incl. ship SAMs), decoys, explosions, debris, events,
  kill crediting, eject/crash handling. Any `Attacker` (fighter or ship) can own a projectile. Ground targets live in `combat.ground`
  (training-range targets and ships), air dummies in `combat.dummies`, aircraft in `combat.fighters`.
- `Fighter` (weapons/): an aircraft + `DamageModel` + `WeaponSystem` + `Loadout` + stats; implements `Target`. Has `brain` (AI),
  `lives` (Infinity by default), `invulnerable` (set while being serviced), `respawn`.
- `SimpleTarget` (weapons/Targets.ts): base for balloons, ground targets, drones, and ships (`Ship extends SimpleTarget`).
- `Skirmish` (ai/): populates AI wingmen and opponents with `PilotBrain`s; respawns them near their strips/carrier. `setFleet()`
  switches it to carrier placement and strike roles.
- `Fleet` (naval/): builds each team's carrier group on water, runs ship gun/SAM AI, registers/deactivates carrier decks in
  `World.decks`, spawns sinking effects, provides `deckSpawn(team)`.
- `Match` (modes/): score/clock/end conditions for TDM, Last Stand (lives) and Carrier Strike (carrier integrity).
- `World` (world/): terrain, water, sky, clouds, airstrips, `surfaceAt(x,z)` (height, onRunway, onApron, onDeck/deckTeam),
  `decks[]`, `nearestAirstrip`.

---

## 4. Controls (defaults)

Default scheme is `mouse-throttle-ws` (the alternate `mouse` scheme puts throttle on Shift/Ctrl and W/S becomes manual pitch).
Everything is rebindable in the Controls screen (Esc is fixed). Defaults from `core/Input.ts`:

| Input | Action |
|---|---|
| Mouse | move the aim reticle; the jet banks/pulls onto it |
| W / S, mouse wheel | throttle up / down (Shift / Ctrl also work as throttleUp / throttleDown) |
| Space (hold) | afterburner |
| B (hold) | airbrake / wheel brakes |
| G | landing gear |
| R | Signature move (per airframe, see 5.12) |
| A / D | rudder (the reticle follows the nose, so no corrective roll) |
| Q / E | manual roll |
| LMB (hold) / RMB | cannon / fire selected weapon (rockets while held) |
| 1 2 3 4 | weapon group: IR missiles, radar missiles, rocket pods, bombs |
| Tab or T | cycle target (air for 1-2, ground/ships for 3-4) |
| Y | lock target nearest the nose |
| F / C | flares / chaff |
| X (hold) | target camera |
| J (hold ~0.9 s) | eject |
| V | chase/cockpit camera (cockpit has the instrument panel, 5.10); Z or MMB (hold) look around |
| M / P (hold) | full map / scoreboard; F3 FPS |
| N / H | next weapon group / wingman orders, then 1-4 (attack, cover, form, free) |
| Gamepad | fixed layout, `PAD_BINDINGS` in `core/Input.ts`; menus via `ui/PadNav.ts` |
| Esc | pause |

On the carrier respawn screen: **1** = next sortie in the air, **2** = from the carrier deck.

---

## 5. Systems and their current numbers

All the "feel" knobs are in `src/data/tuning.ts` (`FLIGHT`, `CAMERA`, `AIM`, `TERRAIN_ASSIST`, `WORLD_BOUNDARY`), `src/data/difficulty.ts`
and each aircraft's `flight` block.

### 5.1 Flight and control
- Fixed step 1/60 s, `maxSubSteps` 5. Atmosphere: density scale height 9500 m, floor 0.45, thrust ~ density^0.7.
- Soft stall (never spins; nose falls through), weathervane stability, authority scales with airspeed vs stall speed.
- Drag: `inducedDrag 5`, **`gearDrag 2.2`** (was 0.55; landing configuration, see 5.2), **`airbrakeDrag 4.2`** (was 1.6). `idleThrust 0.03` (was 0.06).
- **Acceleration (change 11)**: `FLIGHT.thrustScale 1.7` multiplies every jet's T/W; parasitic drag is only `parasiticShare 0.4` of AB thrust at top speed and thrust fades as `1 - (1-share) * (v/vmax)^8`, while induced / gear / brake / sideslip drags are divided by (share x scale) so they keep their old absolute size. Engine spool `spoolUp 1.6`, `spoolDown 1.2`, `abSpool 3.2`, AB engages above 80% power. Store penalty on a full load is now 12% drag / 4% thrust (was 22% / 7%). Measured (full external load): rotation speed in 3.5-5.5 s (was 7-10 s); 200 m/s to 80% of top speed in 19-24 s (90% never reached in 4 min before); 150 m/s from idle to 300 m/s in 9-13 s (was 16-26 s). **AI jets get thrust x0.62** (`Fighter.prePhysics`) so their speeds and turn radii stay as before and the arena logic still holds.
- Mouse aim: `AIM.radiansPerCount 0.0021`, reticle max offset 40 deg. Dynamic bank cap (`bankRef 0.6, bankExp 0.8, bankMin 0.14`),
  `errDecay 0.45`, `rollScale 0.7`, `yawSuppress 0.2`. This was tuned over two feedback rounds: small corrections must not
  over-turn, big U-turns must not take forever. The Arcade difficulty adds `flatTurn` (rudder turns the heading without banking).
- Difficulties (`difficulty.ts`): `arcade` (default; gMul 2, damageTaken 0.35, aimAssist 0.85, lockSpeed 2.2, auto flares/chaff,
  auto terrain pull-up), `standard` (damageTaken 0.7), `realistic` ("Realistic-lite", damageTaken 1, no assists). Each has landing
  tolerances (sink/roll/speed/pitch).
- Terrain assist: warn at 5.5 s, auto pull-up at 2.6 s (Arcade), suppressed while landing.
- World boundary: leaving the combat zone starts a **30 s** countdown (`WORLD_BOUNDARY.countdown`), then you crash. **AI gets the same rule** (`PilotBrain.outT`, same countdown -> `crashFighter(f, 'Left combat zone')`).
- **Rudder (change 16):** the A / D pedals feed `FlightInput.rudder` on top of `yaw`: `FLIGHT.rudderTurn 0.42` rad/s direct path turn (authority-scaled) and `rudderYawBoost 0.9` on the yaw rate, `groundSteer 0.85`. Measured at 160 m/s: 40 -> 76 degrees of heading in 2 s of full pedal.
- **Mouse sensitivity:** `mouseSensitivity` (0.1-5x) and `mouseSensitivityY` (0.3-2x, vertical multiplier) in Settings, first two rows.

### 5.12 Signature moves (flight/Maneuvers.ts)
One key (`maneuver`, default R) flies the airframe's scripted move: `AircraftDef.maneuver` is one of `cobra` (F-22, F/A-18E, Su-27), `bell` (Su-57), `kulbit` (Su-35S, J-16), `immelmann` (F-16C, J-10C), `splitS` (J-20), `hammerhead` (F-15C), `jTurn` (Typhoon), `tailslide` (MiG-29), `barrelRoll` (Rafale, J-35). A `ManeuverDef` is data: `pose(t, Pose)` (pitch/roll/yaw chain relative to the entry attitude), `speed(t)` (multiple of entry speed, floored at 26 m/s), `track(t)` (how much of the nose rotation the velocity direction follows: 1 = loop on rails, 0 = nose swings only), optional `path(t)` (explicit flight-path pitch angle, replaces `track`; used by the Bell), `thrust(t)` (flame/sound only), `stick(t)` (control-surface animation), `align(t)` (blend the nose to the flight path for a clean hand-back), `level` (roll the wings level over the first 0.45 s so a pitch move from a bank flies in the vertical plane; set on cobra, bell, kulbit, hammerhead, jTurn, tailslide), `cam` (cinematic camera hint: distance multiple, swing angle, extra FOV), plus entry limits `minSpeed/maxSpeed/minAgl` and `cooldown`. `FlightModel.startManeuver/maneuverBlock/stepManeuver` replace the control law while it runs (`maneuver`, `maneuverCool`, `maneuverEnd`); Game skips the control law, re-centres the reticle on the nose and shows `[R] NAME READY/TOO SLOW/n s` in the weapon panel; the STALL warning is suppressed while a move runs. AI pilots at skill `maneuver` > 0 start it when a gun is within 800 m behind them (`Pilot.fight`, defend branch).

**Glitch fixes (change 17).** The old Bell pitched a full 360 degrees with `track` 1 and an `align` blend whose output fed back into the velocity rotation: the nose snapped about 155 degrees in one tick at 4.9 s and the velocity direction jumped 47 degrees. Now: (1) the velocity direction in `stepManeuver` comes from the pose *before* any `align` easing (or from `path(t)`), so the hand-back can never feed back into the flight path; (2) the Bell is a real bell (nose to 96 degrees, hang with a sway, nose swings back down through the vertical to -26, flight path climbs to 72 degrees then falls away to -28) and ends with the nose exactly on the flight path (mismatch 0 degrees); (3) onsets are eased (`ease`, no instant angular rate); (4) pose quaternion sign is kept continuous with the previous attitude; (5) G load comes from the real bend of the flight path; (6) the new Bell only sinks about 110-210 m below its entry height (the old one 470 m), which is what allowed the lenient limits in change 18. Headless sim (`scratchpad/sim.ts`, bundled with `npx rolldown`): worst per-tick nose rotation is now 1.8-6 degrees for every move (was 155 for the Bell), velocity turn <= 3.2 degrees per tick, hand-back mismatch <= 2.4 degrees, also from a 70 and 120 degree bank, at 130 m/s and at 330 m/s.

**Cinematic camera (change 17, `render/CameraRig.ts`).** The chase camera used to lerp its forward vector toward the *nose*, so through a 100-360 degree pitch the view whipped through the sky, flipped when the lerp passed through zero and tracked a banking roll. Now `RigTarget.cine` (from `Game.rigTarget`, active while `flight.maneuver` is set) drives a blend weight `rig.cineW` (0.5 s in, 0.8 s out, smoothstep). While it is up the camera is built on a steady frame: heading follows the velocity (held through a vertical stretch, smoothed 5/s), pitch is 40% of the flight-path pitch, roll is ignored; it pulls out to `cam.dist` x the normal distance (1.5-1.8x, plus 20% height), swings `cam.azim` rad to one side (the side alternates every move: `Game.cineSide`), looks at the jet (lead cut by 80%), FOV +6..10 degrees, a slower lag, shake cut by 70%. In cockpit view the exterior shot is blended over the cockpit view for the move and the cockpit panel and DOM HUD swap to chase while `cineW > 0.25` (the airframe is shown while `cineW > 0.02`). A lagged forward vector that collapses through zero is re-seeded instead of normalised.

**Entry limits (change 18, made lenient on user request).** Speed is in m/s (the HUD shows the player's unit: 450 m/s = 1620 km/h). The user complained the Bell needed to be under 1220 km/h and above 600 m; the limits are now:

| move | airframes | min speed | max speed | min height | extra |
|---|---|---|---|---|---|
| Cobra | F-22, F/A-18E, Su-27 | 95 | 450 | 140 | |
| Kvochur Bell | Su-57 | 100 | 450 | 500 | |
| Kulbit | Su-35S, J-16 | 90 | 450 | 280 | |
| Immelmann | F-16C, J-10C | 120 | 520 | 260 | |
| Split-S | J-20 | 90 | 450 | 560 | +1.8 m per m/s above 200 m/s |
| Hammerhead | F-15C | 120 | 450 | 350 | |
| J-turn | Typhoon | 90 | 450 | 260 | |
| Tail slide | MiG-29 | 100 | 450 | 600 | +1.2 m per m/s above 250 m/s |
| Barrel roll | Rafale, J-35 | 70 | 520 | 220 | |

`aglNeeded(def, speed)` (Maneuvers.ts) = `minAgl + aglSlope x max(0, speed - aglKnee)`; `FlightModel.maneuverBlock` refuses with `low` when `agl - 5 x descent rate < aglNeeded` (a dive eats the margin), and Game shows `NEED n m` from the same function. (Before: Bell 110-340 m/s and 800 m, cobra 95-420, kulbit 90-390 / 340 m, immelmann 130-520 / 300 m, split-S 100-520 / 800 m, hammerhead 140-430 / 560 m, J-turn 100-400 / 420 m, tail slide 120-400 / 800 m, barrel roll 70-500.) These numbers were chosen with a gate sim (`scratchpad/gate.ts`): every airframe, all three difficulties, entry at the minimum / middle / maximum speed, nose -30 / 0 / +30 degrees, bank 0 / 80, starting exactly at the required height over flat ground at sea level, then 16 s of a crude level-off pilot (afterburner, wings level): 756 runs, no crash except one corner (realistic difficulty, Split-S at 449 m/s with the nose 30 degrees up). Immelmann got `level: true` (a banked entry otherwise looped sideways into the ground). Split-S exit speed gain cut from 1.3x to 1.12x.

### 5.2 Ground, landing, service
- Rolling friction `0.06 g`; **`idleRollFriction 0.3 g`** when the throttle is closed on the ground (so rollouts stop inside a
  runway); **`brakeFriction 1.6 g`** with the brake held (x1.2 on Arcade); Arcade also auto-brakes with throttle closed.
  Measured: 75 m/s rollout stops in about 150-175 m braking, about 1 km coasting on Standard.
- **Landing fix (change 12):** the acceleration change had left jets unable to slow down (idle thrust beat drag, 115-140 m/s on a 3.5 degree glideslope) so every touchdown exceeded the limits and the old rule "severity > 1.15 destroys the gear" fired. Now: `gearDrag 2.2` (landing configuration), `idleThrust 0.03`, wider difficulty limits (arcade sink 14, standard 10, realistic 6 m/s), `FLIGHT.firmLanding 1.3` (a runway touchdown up to 1.3x the limits is still "good" and breaks nothing), wheels count as down at gearPos > 0.6 (or > 0.3 while commanded down), runway margins +24 m wide / +70 m long, gear is only torn off by a belly landing or severity > 1.9 (otherwise "weakened", repaired on service), crash at severity > 2.4. Arcade auto-lowers the gear when low, slow, descending and within 1.8 km of a strip or active deck. `Game.distToStrip()` includes carrier decks (auto gear-up and terrain assist used to ignore them).
- Landings are **graded**, not pass/fail: within limits = good landing; past them but survivable = crash landing with damage (gear
  breaks first); gear-up belly landing on a runway or wheels-down on open ground is survivable; water or a truly violent impact
  destroys the aircraft. Rough ground friction and lift dump apply. A broken gear cannot be lowered again.
- **Service** only when **stopped on a friendly (Blue) runway or friendly carrier deck**: 10 s rearm/refuel, 20 s if repair is
  needed (`SERVICE_REARM`, `SERVICE_REPAIR` in Game.ts). The aircraft is `invulnerable` while the crew works; the countdown is a
  big HUD element and resets if you move.
- Eject (hold J): in the air 50/50 the pilot is recovered (life kept) or not (life lost); if landed and stopped (speed < 20) it
  always works. Ejecting from a falling wreck can win back a spent life. **AI pilots never eject.**

### 5.3 Damage model (damage/DamageModel.ts)
Module kinds: `fuselage, cockpit, engine(s), fuel, wingL, wingR, tail, gear`. Engine damage -> less thrust (out at 0), wing damage
-> lift/roll loss and wobble, tail damage -> pitch/yaw loss, fuel leaks, fires (engine fire, general fire, extinguish chance),
wings/tail can be ripped off (rip events hide the model part), pilot can be killed. Hit boxes are derived from the model spec using
`secAt(spec, f)` (so the smoothed fuselage sections matter). A typical fighter has 100-140 HP across modules.

### 5.4 Weapons (data/weapons.ts, data/stations.ts)
- Gun per aircraft; IR missiles (AIM-9X, IRIS-T, R-73, PL-10, MICA-IR), radar missiles (AIM-120D, Meteor, R-77, PL-15, MICA-EM),
  rocket pods (Hydra-70, S-8, Type 90), bombs (Mk 82 / FAB-250 / Type 250-2 dumb, GBU-12 / KAB-500L / LS-500J guided, ~260-300
  warhead). Stations and presets (`Dogfighter`, `Beyond-visual-range`, `Strike`, `Balanced`) in `stations.ts`. Hangar edits and
  saves loadouts per aircraft in localStorage.
- Ship SAMs (`SAMS` in weapons.ts): `ir` Sea Sparrow (warhead 150) and `radar` SM-2 (warhead 170). Flares/chaff work on them.
- Missiles: two-stage motor, proportional navigation, seeker cones, decoy seduction, radar missiles use datalink then active.
- AI Dogfighter preset is mostly heat-seekers so fights end up close and the cannon matters.

### 5.5 AI (ai/Pilot.ts)
`PilotBrain` modes: `patrol, bvr, wvr, defend, evade, rtb, strike`. Same `MouseAim` law as the player. Skills (`SKILLS`):
five levels (change 13): rookie, regular, ace, **veteran, elite** (reaction 1.1 -> 0.1 s, aimErr 0.026 -> 0.0016, missileCool 50 -> 26 s, thrust 0.68 -> 1.06 (was a flat 0.62), aggression 0.5 -> 1.0, damage dealt x1 -> x1.6, aim assist 0.45 -> 1, signature-move use 0 -> 0.85). `Fighter.damageOut` / `Fighter.aiThrust` carry the skill. Gun-fight bias: missiles only beyond `900 + 900 x aggression` m (so the cannon is the weapon inside ~1.3-1.8 km), one missile in flight per target for aggression > 0.7, crank shortened, lag pursuit only for the cautious, longer bursts, a wider firing cone under 450 m, the player is a preferred target, damaged pilots stay in the fight longer. Measured vs a harmless weaving target (3 min, 3 AI): fraction of time inside 1.2 km 23% (rookie) -> 34% (ace and up); gun hits on the target 7 -> 85-124. Default AI skill is now regular; settings v4 moves a saved `rookie` to `regular`. **Arena keeping** (`edgePressure` / `bendInward`): pressure 0..1 rises as the distance left along the heading to a safe square (0.8 x boundary) shrinks below ~2 turn radii (R = v^2 / (8 g x air density x damage factor)); whatever the goal the heading is bent toward the middle, evade picks the beam side that keeps it in, terrain-ray scoring penalises rays that leave the arena, and the arena wins over terrain avoidance unless the ground is < 5 s away. Above 0.4 pressure the pilot pulls full stick. Before this fix a bug in the "never dive" clamp (`max(_d.y, 0)` above 700 m AGL) stopped AI ever commanding a descent, so fights drifted up to 6-7 km where the air is too thin to turn. Measured over 4-minute fights on all maps: time outside the boundary fell from 25-40% of jet-seconds (max 2.5x boundary) to ~1% (max ~1.3x, only crippled jets). Avoids terrain with ray fans, keeps
level turns when the goal is behind (prevents vertical spirals), shares targets, RTBs to a strip/carrier (a low pass within 900 m
services instantly, then `rtbBlock` 45 s). **Strike role** (carrier mode): `strikeGoal` returns the enemy carrier; the pilot fights
only enemies within 1300 m (2400 m if that enemy is targeting it), otherwise flies a bombing run: low and straight, computes the
bomb release distance from ground speed and height (`hv * sqrt(2h/g)`), drops 2 bombs per run with a skill-dependent aim offset,
fires rockets inside 1500 m, egresses 5-6 s, then RTBs when out of bombs/rockets. Strikers use the `Strike` loadout and are every
third AI (`index % 3 === 1`, or the only AI on its side).

### 5.6 Game modes (Settings.sortie)
- `tdm` Team Deathmatch: 1v1 up to 10v10, score limit 10-50, time limit none/5/10/15 min. Only cross-team kills score.
- `elimination` **Last Stand**: three lives each; destroyed with the pilot aboard costs a life; first team out of pilots loses;
  spectate when out of lives; time-limit tie-break = more pilots left, then more lives.
- `carrier` **Carrier Strike** (see 5.7).
- `training`: balloons, a ground-target site, three drones (passive evade, or hostile via setting).
- `freeflight`: empty sky.
Team size default 2, AI skill default regular (settings v4 moved a saved rookie to regular), time limit default 10 min, difficulty default arcade, aircraft default F-16C.

### 5.7 Carrier Strike
- **Own map: Cobalt Sea** (`data/maps/cobalt.ts`, `exclusive: 'carrier'`). Always used for this mode; the map picker is replaced by
  a fixed line in mission setup; other modes never list it (`FREE_MAPS`, `mapIdFor(sortie, chosen)` in `data/maps/index.ts`).
- Each team: one anchored **carrier** (400 m x 64 m, 2400 hp), **2 destroyers** (520 hp, guns + SAMs) and **2 submarines** (300 hp,
  surfaced, missiles). Fleet placement: `Fleet.build()` finds open water near +/-0.42 x boundary, picks a carrier heading with
  open water ahead/behind (`openHeading`), puts escorts on clear water, and patrols small circles (radius 110-220 m) where there
  is room, else sits on station.
- Defences scale with AI skill (`GUNNERY` in Fleet.ts): rookie samCool 36 s, regular 26 s, ace 17 s, veteran 13 s, elite 10 s; gun bursts at the nearest
  enemy aircraft; SAMs not stacked on an aircraft that already has one inbound; first SAM delay 3-10 s. A pass at 180 m through
  the fleet cost 3-9% health in tests.
- **Deck**: a rectangle (`World.decks`, `Deck` interface) that `surfaceAt` returns as a runway at deck height. A sunk carrier's deck
  goes inactive. **Arrestor**: 3.2 g decel when on deck, throttle < 0.5 and no catapult run (about 100 m stop). **Catapult**: see below.
- **Launch (easy by design):** on the deck, bring throttle above 0.9 (hold throttle-up) and the shuttle engages (`catapult` in
  FlightModel, only from speed < 25 m/s). It accelerates at `catapultAccel 46 m/s^2` until `catapultSpeed 122 m/s` regardless of
  the throttle key. Game then holds full throttle + afterburner, steers the reticle ~13 deg above the horizon through a 3.4 s
  `launchAssist` window (6 deg while still on the deck above 70 m/s), and raises the gear at 30 m AGL and > 95 m/s. Measured:
  airborne in about 2 s, 140-170 m/s and 150-350 m of altitude by 8-13 s, on all difficulties. A hint appears on the deck.
- **Spawn choice**: `carrierSpawn: 'deck' | 'air'` setting (mission setup select, or keys 1/2 on the respawn screen). Deck spawn is
  at the stern lane (`halfLength - 70` behind the centre), clear of parked aircraft (they sit on the port edge, y = -0.37 x beam).
  Air spawn is 500 m toward the enemy carrier at 450 m altitude. Pause menu has "Launch from your carrier".
- **Win/lose**: `Match.setCarriers(blueFrac, redFrac)` each step (score fields hold percentages); a carrier at 0 ends the match
  after a 4.5 s sinking delay (`endTimer`); on the clock the healthier carrier wins. HUD shows both integrities plus range and
  bearing to the Red carrier, and warns when your carrier drops 8% ("YOUR CARRIER IS UNDER ATTACK").
- Bombs: ~270 each (3 = about 34% of a carrier), so about 3 sorties; escorts take 1-2 bombs, subs 1.
- If the fleet cannot be built the sortie runs as TDM with a note on the briefing (Game.briefNote).

### 5.8 Maps (data/maps)
Played at the authored size: `WORLD_SCALE 1` (Frostline 1.25) in `maps/index.ts`, i.e. about 1.8x wider than the 0.55 / 0.7 of earlier rounds (Coral 20.5 km, boundary 9.6 km; Cobalt 26 km; Frostline 25.6 km, boundary 12 km). `TERRAIN_RES` is 1281 (16-25 m cells; load 0.3-1.6 s). Seeds make terrain
reproducible; generators: `archipelago`, `desert`, `alpine` (`world/generators`).
- `coral` Coral Archipelago: tropical islands, Blue west / Red east, six airstrips, central volcano. Default map.
- `sandstorm` Sandstorm Basin: desert, mesas, haze, no sea (`groundPlane`).
- `frostline` Frostline Alps: mountain island, valleys, frozen lakes.
- `meridian` Port Meridian: mainland coast (`coast` generator), 46-tower city, industry, refinery, two ports, suspension bridge.
- Each map file also has `features` (volcano, canyon, ridge, pad: change the terrain before texturing) and `sites` (city, port, village, airbase defences, bridge, dam, arch...: expanded by `world/sites/layout.ts`). Coordinates there are final metres, NOT multiplied by the map scale; airstrips are.
- `cobalt` Cobalt Sea: **Carrier Strike only** (`T.map('cobalt')` in a harness silently gives Coral unless `sortie` is `carrier`), open ocean, middle island chain, an airfield island behind each fleet.
`Airstrip` lights only exist over land (lamps sample the heightmap; approach strings stop at the first lamp that would be over
water). Verified: zero lamps over water on all Coral strips.

### 5.9 Models (aircraft/ProceduralJet.ts, naval/ShipModel.ts)
- `JetModel` builds from `AircraftDef.model` (`ModelSpec`). **Every airframe is authored from real dimensions** (data files use `const L = <real length>; const m = (x) => x / L` and write distances in metres from the nose). Fuselage `sections [z, halfW, halfHeightAbove, yc, halfHeightBelow?, topExp?, bottomExp?]` are asymmetric super-ellipses; `pods` are extra lofted bodies (engine nacelles on the Flanker family and Su-57, DSI bumps on J-20/J-35); intakes take `n` (squareness), `toe`, `drop`; wing/tailplane take `xRoot` (where they leave the fuselage), fins take `y` (root height); canopy has real glass length/width/height and `tandem`; `nozzleAspect` flattens the F-22 nozzles; `features` toggles chines, IRST, probe (L/R), gun muzzle, bay doors, spine, hook; `gear` places wheels. `refineSections` smooths the stations with a monotone cubic (`secAt` returns hw, hh, yc, top, bot from the refined set). Gear/belly heights were set to realistic axis-above-ground values. Stations (`stations.ts`) and the damage model read `wing.xRoot` too.
- Surfaces use `foilPatch` (real aerofoil sections, rounded LE, sharp TE, closed tips): wings, flaps, ailerons, tailplanes, canards,
  fins, rudders; LE slat skins, team-colour tip band. Pivoting surfaces are separate groups driven by flight controls.
- Details: radome, nose band, pitot, dorsal spine, wing-root fillets, forebody chines (f22, su57, j20, j35), IRST ball (su27, su35s,
  j16, mig29, su57), teardrop canopy with bows/rails/seat/pilot, intake lips + splitters, nozzle petals, tail sting (twins), arrestor
  hook, nav lights (team-coloured), landing gear with launch bar and doors, store pylons.
- Performance: `bake()` merges every static mesh per material (all converted to non-indexed). About 45-55 meshes and 15-18k
  triangles per jet; 20 jets ~ 1070 draw calls / 880k triangles (a 10v10 scene). Weapon stores are one vertex-coloured mesh each,
  geometry cached per store type and shared.
- Ships (`ShipModel.buildShip`): `Builder` merges per material and must convert to non-indexed (ExtrudeGeometry hulls are
  non-indexed; mixing indexed and non-indexed made `mergeGeometries` fail and silently dropped hulls once).
- **Model pass 2 (detail geometry)**: sections gain a shoulder height `ys` (chined / diamond / flat-bottom hulls via exponents 1.3-1.8 for faceted forebodies, 3-4.5 for slab sides) and the fuselage/pods use creased normals (`toCreasedNormals`, 0.62 rad) so chines stay crisp; `details` (blister / box / cyl / cone / blade / vent) place antennas, vents, receptacles, sensor windows; `data/aircraft/kit.ts` has the shared sets (noseKit, blades, dispensers, bayVents, receptacle, windows). Builder extras: wing/fin hinge and panel seams, rudder gap, tailplane pivot bosses, RWR bulbs, intake lips with thickness / wedge ramp / bleed slot / compressor face, transparent canopy with sill, windscreen arch, bows, HUD glass, cockpit tub, seats, pilots, 2D (flat) and round petal nozzles, pylon stubs on every external station, tip rails with end fairing, flat national markings (`decal`: US star-and-bars, French / RAF roundels, Russian star, Chinese star-and-ring) on wings (both faces), fins and single-nacelle fuselage sides, bigger team-colour wing tips and fin tops. `sections.ts` holds the section maths (`secAt`), so `stations.ts` and `DamageModel` import it without a cycle. Skin material uses vertex colours (`shade()` darkens down-facing faces) and a brick-pattern panel texture with hatches, rivets, stencils and flow streaks (metal 0.22, rough 0.5). Cost: 17-24k triangles per jet, about 1400 draw calls in a 10v10 scene (was 1070).
- Optional `.glb` override per aircraft (`ModelLoader.ts`, `public/models/<id>.glb`).

### 5.10 Rendering, audio, UI
- Post chain (bloom, MSAA, tone mapping), shadows, LOD terrain streaming, procedural clouds/sky/water, particles for smoke/fire/trails.
  Quality presets `low/medium/high/ultra` + `auto` (detected from the GPU); adaptive resolution trims render scale if frames sag.
- Procedural WebAudio engine/lock tone/RWR/missile alarm + generated music (menu theme vs flight theme with intensity).
- HUD (change 14, `ui/Hud.ts`): a combiner-glass style flight HUD in phosphor green, all canvas: heading scale with caret and boxed digital heading (plus a marker for the nearest strip), speed tape (units per setting) with Mach / G / alpha stack and a throttle column, altitude tape with radar altitude, VS and fuel, gear lights, bank arc, 5-degree pitch ladder with a gapped horizon bar, waterline, flight path marker with an AoA bracket on approach (on-speed 8.5 deg), and a landing cue (sink rate vs the difficulty limit, FLARE prompt). The combat layer keeps its colours: target box, lead-computing pipper with a range arc, RWR, damage silhouette, weapon panel with a signature-move row. Weapon, kill feed, damage list, match bar, service countdown and briefing card are unchanged. Minimap (heading-up, 16 km detection radius) and full
  map (M). Scoreboard (hold P). Results screen with Rematch / Mission setup / Hangar / Main menu.
- **Title screen** (change 16): `Menus.showMain()` is what the game opens on (state `ready`): AFTER/BURN logo, tagline, a one-line summary of aircraft / mode / map / flight model, and FLY / MISSION / HANGAR / SETTINGS / CONTROLS. `Menus.showLaunch()` is the "mission loaded, click to fly" card shown after `rebuild()`; `showReady()` is the old mission-setup panel (kept, reached from MISSION). While state is `ready` or `hangar` the canvas shows `HangarScene` (`menu = true`: slow orbit, AB lit, gear up, jet in the band between title and buttons; `Game.menuBackdrop()` sets it). Pause and results have a Main menu entry (`Game.toMainMenu()` sets `builtSig = ''` so the next FLY rebuilds). FLY with a matching sortie captures the mouse at once; a changed sortie rebuilds and asks for one more click (the pointer-lock gesture would have expired).
- **Cockpit view** (change 16, `ui/Cockpit.ts`, drawn only when `rig.mode === 'cockpit'`): canopy rails and bow, raised dashboard, ADI (pitch and bank), airspeed dial with stall arc, altimeter (two hands plus digits), VSI (+-30 m/s), compass card with a bug to the nearest strip, ten warning lamps, a 12 km heading-up radar scope with contacts and missile warnings, and a systems page (weapon groups, gun / flares / chaff, fuel, THR / RPM bars, control-position box, damage silhouette, signature-move status). In cockpit view the DOM weapon panel, RWR and silhouette are hidden (the panel replaces them), the HUD tapes sit higher (`Hud.tapeCy/tapeH`) and `body.cockpit-view` lifts the damage list and messages. Layout unit is `min(h, w / 1.55) * 1.12`.
- Accessibility: colour-blind palette, reduce motion, HUD scale, high-contrast HUD.
- Settings persist in `localStorage` key `afterburn.settings.v1` (settings version 5: `aiSkill` is now a line-up, `campaign` holds stars and times; missing fields fall back to defaults).

### 5.11 Aircraft roster (17)
West: F-22, F-16C (default), F/A-18E, F-15C, Rafale C, Typhoon, F-35, F-14 (`WingSpec.swing`), A-10 (dry engines; not drawn for random battles). Russia: Su-57, Su-35S, Su-27, MiG-29. China: J-20, J-10C, J-16, J-35.
AI teams: Blue picks `faction === 'west'`, Red picks the rest. Add an aircraft by copying a file in `src/data/aircraft/`, then
importing and appending it in `index.ts`.

---

## 6. Testing in this environment

- The in-app browser pane has **no pointer lock** (the game falls back to a free cursor after two refused locks). Screenshot area is
  about 800x560: call `resize_window` 800x560. Screenshots lag a call behind and sometimes time out: retry. The tab must be fronted
  for `requestAnimationFrame` to run.
- Dev builds expose **`window.afterburn`** (the `Game` instance; private members are reachable in JS): `.debug` (player, fighter,
  combat, range, skirmish, fleet, match, tuning, `step(n)`, `setup(x,y,z,hdgDeg,spd,thr)`, `spawnAir`, `spawnRunway`, `aimAt`,
  `stats`, `hangarView(id, yaw, pitch, ab, gear, panels, wait)`), `.tools` (`sheet`, `handling`, `glbRoundTrip`, `clearSheet`),
  `.fleet`, `.match`, `.rebuild()`, `.settings`.
- **Re-fetch `g.debug` after any `rebuild()`/`setAircraft`**: its helpers capture the current player; a stale one moves the old jet.
- Scripted sim: `g.state = 'paused'`, then `g.debug.step(900)` is 15 sim-seconds (includes `combat.update`, fleet and AI). Call
  `g.checkDeath(); g.updateCrash(dt)` manually when testing the death flow. Reset `combat.decoys = []` / `missiles = []` between
  trials. 10,800 steps (3 min) run in about 1.3 s.
- Free-camera screenshots (HMR makes the page reload on every source edit, so wait ~5 s after editing): set `g.state = 'loading'`
  (the loop stops rendering), build `new g.rig.camera.constructor(50, 800/560, 1, 40000)`, position/`lookAt`, then
  `g.world.update(0, cam, cam.position); g.renderer.render(g.world.scene, cam, 0)`.
- Hangar views: `await g.debug.hangarView('f22', 0.7, 0.25, false, false, false, 1500)`; call `g.hangar.resize(800/560)` first if
  the pane aspect looks off.
- Console error capture: temporarily replace `console.error` and count calls around a `rebuild()`.
- Useful checks already scripted before: stopping distances (brake on/off per difficulty), catapult launch timeline per
  difficulty, deck landing/arrestor, carrier win flow (`rc.take(99999, g.fighter, 'Mk 82')`), 3-5 min AI strike simulations at all
  skills, lamps-over-water count per strip, draw calls via `renderer.gl.info.render`.

- **Browser pane visibility:** requestAnimationFrame only runs while the pane is visible (a hidden pane makes `innerWidth` 0 and the sim stands still, though `debug.step(n)` still works). `preview_start` with a `url` re-opens it; after an HMR reload the game is back on the title screen, so call `g.debug.enterPlay()` and `g.debug.setup(...)` again. The screenshot is 800 px wide in device pixels (DPR 1-2), so a 1280x720 viewport is captured whole only when the DPR is 1.
- Dev helpers used this round: `g.signatureMove()` (private, reachable), `g.kb.yaw = 1` then `g.debug.step(n)` for rudder tests, `g.rebuild()` after changing `mapId` / `sortie` / `aiSkill`, `g.combat.removeFighter(g.fighter)` plus `g.skirmish.build(a, b)` for AI-only benches, `g.applySetting('difficulty', true)` after `settings.set('difficulty')`.

### Testing in a cloud (Claude Code on the web) session (change 17-18)
- No in-app browser pane there. Use **Playwright's Chromium** (`/opt/pw-browsers/chromium-1194/chrome-linux/chrome`, module at `/opt/node-tools/node_modules/playwright`) with `--use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader`. Run `npm install` once, then `npx vite --port 5180` in the background. Software rendering is slow (about 1 real frame per 2-4 s at 960x540), so: set `g.dead = true` (the rAF loop then does nothing), drive the game yourself with `g.debug.step(1); g.alpha = 1; g.renderFrame(1/60)` per tick, and wrap `g.renderer.render` to skip the draw on every tick except the one you screenshot (the camera still updates every tick). Needed set-up: wait for `window.afterburn.player && state === 'ready'`, `g.setAircraft(id, true)`, `g.debug.setup(-3000, 2200, -3000, 40, 230, 0.8)`, `g.enterPlay()`, then `g.signatureMove()`.
- **Do not edit source files while a capture is running**: vite HMR reloads the page and the run dies (`window.afterburn` becomes undefined).
- Headless flight sims without a browser: bundle a TypeScript entry with `npx rolldown entry.ts -f esm -o out.mjs --platform node`, run with `node` and end with `process.exit(0)` (three keeps the loop alive otherwise). `FlightModel` runs fine with a stub `env.surfaceAt`. The scripts used in change 17-18 (`sim.ts` per-tick smoothness metrics, `limits.ts` altitude drop per move, `gate.ts` entry-limit gate) lived in the session scratchpad and are not in the repo; recreate them from the description in 5.12 if needed.
- Never `pkill -f <name>` or `pgrep -f` from the shell tool: it matches the tool's own command line and kills the shell. Use `pgrep -x node` or kill by PID.
- `npm install` rewrites `package-lock.json` (drops about 30 lines); `git checkout package-lock.json` before committing.

### Environment gotchas
- Shell is Git Bash on Windows. **Bash heredocs with backticks/quotes mangle edits and `python` hangs.** Write multi-line edit scripts
  with the Write tool as a scratchpad `.cjs` and run with `node`; use an `edit(path, pairs)` helper that throws when an anchor is
  missing (note: a script that throws part-way has already applied the earlier edits; do not blindly rerun it). Template literals
  inside such scripts need `\${...}` escaped.
- `mergeGeometries` requires all inputs indexed or all non-indexed.
- `UniformsUtils.merge` clones uniform objects (re-assign shared ones afterwards). With the HDR post chain fog is mixed pre-tone-mapping
  (`World.fogToneMapped = false`).
- LF/CRLF warnings on commit are harmless.

---

## 7. Change log (what each round changed)

1. **Phases 1-6** (`c860d2d` ... `e26898c`): foundation + flight model + Coral; 14 aircraft, procedural models, post, clouds, hangar;
   weapons, countermeasures, module damage, loadouts, range, audio; AI pilots, 3 maps, skirmish, minimap; modes, mission setup,
   scoreboard, key rebinding, music; optimisation, accessibility, bug sweep, v1.0.0. First push + Pages deploy.
2. **Playtest 1** (`e7eb154`): enemies hard to find (markers, arrow, minimap), gear auto-retracting and auto pull-up while landing,
   rudder barrel-rolling, constant missile pressure.
3. **Playtest 2** (`2a4d6e5`): maps made much smaller, easier combat, calmer controls, better enemy awareness, bigger jets.
4. **Landings/damage/eject/Last Stand** (`0a1cceb`): turning pass, graded and crash landings, richer module damage, eject, 3-life mode.
5. **Servicing/AI** (`9c55b9f`): runway-only servicing with protected countdown (10 s / 20 s), 50/50 air eject vs guaranteed ground
   eject, Last Stand clock, smarter AI.
6. **Carrier Strike** (`0e131ae`): stronger brakes, the mode itself, detailed aircraft models, shoreline-safe runway lights, plus
   fixes (ship hull merge, escort placement, assist bookkeeping for ship kills).
7. **Own carrier map** (`f27cd53`): Cobalt Sea, no map choice, parked jets moved off the spawn lane.
8. **Aerofoil models + easy catapult** (`f71fc67`): real aerofoil wings/tails, better canopies and details, one-key carrier launch.
9. **Real-proportion remodel + AI arena fix** (`da349a9`): all 14 jets re-authored from real dimensions with the extended builder
   (see 5.9); matte paint with quieter panel lines; smaller team-colour tip bands; AI no longer drifts out of bounds (5.5); AI that
   stays outside 15 s is lost like the player; ceiling/descent clamp bug fixed. Dev note: in the Browser pane the screenshot is a
   device-pixel crop (top-left), so use `camera.setViewOffset(W, H, W/6, H/6, W, H)` on `g.hangar.camera` and wait ~1 s before a screenshot.

10. **Detail-geometry pass** (`f37c3fd`): see 5.9 "Model pass 2". Triggered by feedback that the jets still read as tubes and pancakes.
11. **Acceleration** (`c6768ee`): faster spool, bigger thrust, thrust fade near top speed, lighter store penalty; see 5.1.
12. **Landing fix**: see 5.2. Gear no longer destroyed by ordinary landings.
13. **AI ladder**: five skill levels, stronger and more gun-oriented AI, see 5.5.
14. **Realistic HUD**: see 5.10.
15. **Signature moves**: R key, nine scripted moves, see 5.12.
16. **UI / cockpit / maps round** (2026-10-13): title screen (`Menus.showMain`, `showLaunch`, `HangarScene.menu` showroom backdrop, state `ready` renders the hangar scene), full cockpit instrument panel (`ui/Cockpit.ts`: ADI, ASI, altimeter, VSI, compass, lamps, radar scope, systems page; HUD tapes move up in cockpit view), stronger rudder, vertical sensitivity slider, maps 1.8x wider, 30 s outside the combat zone.

17. **Signature-move glitch fixes and cinematic camera** (2026-10-14): user reported the Kvochur Bell was very glitchy, the camera was meant to zoom out and be cinematic, and the other moves might be glitchy too. Findings and fixes are in 5.12 (Bell rewritten as an explicit flight-path move, no `align` feedback into the velocity, eased onsets, wings-level entry for pitch moves, quaternion sign continuity, G load from the real path bend, STALL warning off during a move) and the new `CameraRig` cine blend (steady frame, pull-out, side swing alternating per use, wider FOV, cockpit view cuts to the exterior shot). Verified: headless sim of every move (worst nose rotation per tick 1.8-6 degrees, was 155 for the Bell; hand-back mismatch <= 2.4 degrees) and headless screenshot runs of the Su-57 Bell (26 frames, clean through t = 5.2 s), F-22 cobra, Su-35S kulbit and F-15C hammerhead (14 frames each, through the blend back to chase). Commit `8c4f6e7`.
18. **Lenient move limits** (2026-10-14): user asked for higher speed caps (about 1500-1600 km/h) and a lower height for the Bell (500 m) and the same leniency for every move. See the table in 5.12; new `aglNeeded` / `aglSlope` / `aglKnee`, dive-aware height check, Immelmann wings-level entry, gentler Split-S exit speed. Commit `b0ef213` (Pages run 15; run 14 for `8c4f6e7` had completed with success).
19. **Overhaul phase 1: the jets** (2026-12-25). Three-phase plan agreed with the user (jets, world, fight + interface). **The user wants a stop after each phase**; master and the live site are only updated after phase 3. What phase 1 changed:
    - **Flight** (`flight/FlightModel.ts`, `flight/tuning.ts`, `data/difficulty.ts`): turning costs energy (`inducedDrag` x `energyBleed` x difficulty `energy` 0.32 / 1 / 1.4, load squared, worse when slow), post-stall drag, per-jet roll inertia and high-speed stiffness, buffet before the stall, G-strain, and on Realistic a spin after 1.1 s held far past the stall (thrust vectoring resists it). Let go of the stick, quicker with opposite rudder, to recover.
    - **Destruction** (`damage/parts.ts`, `damage/DamageModel.ts`, `aircraft/SkinDamage.ts`, `render/HitCam.ts`): about 20 parts per jet that come off separately; shells pass through; fragments; bullet holes and burns are uniforms (28 marks) drawn in the skin shader from the rest position; every lost part changes lift, drag, roll, yaw or pitch; break-ups by location; hit camera (settings toggle).
    - **Models** (`aircraft/ProceduralJet.ts`, `SkinProbe.ts`, `SimpleJet.ts`, `Cockpit3D.ts`): build groups `hull` and `wings` are shared out into `parts` by `bake()` and merged to one mesh per part. **Anything that moves must be in a `parts` group and in `movers`, or it is baked static.** Fittings are seated on the real skin with `SkinProbe`. Triangles crossing a break line are split (`splitAcross`) so nothing leaves long needles. Beyond about 950 m a jet is one small mesh (`lodGeometry`).
    - Checked headless: 37-103 cannon hits to kill depending on jet and angle, every part loss changes the flight on all 14 jets, landing on all difficulties, spin and recovery, respawn repairs everything, carrier start, 150 s AI battles without errors. Not checked: feel and frame rate on a real GPU.

20. **Overhaul phase 2: the world** (2026-12-25). What changed:
    - **Terrain**: noise, then droplet erosion, then `features`, then cover (`cover` RGBA: woods, wear, built-up, distance to road). Rock, soil, snow, woods and sharp roads are drawn in the terrain shader. No road geometry.
    - **Sky**: ray-marched volume clouds (`CloudField`, `CloudPass`), height haze, `dawn` / `storm` conditions, rain, lightning, moving dust walls.
    - **Trees** (`Vegetation.ts`): 240 m patches; `pack()` copies only patches in view into the instance buffers. Do not go back to fixed slots: empty slots were 3-4 M wasted triangles.
    - **Structures** (`world/sites`): `kit.ts` (building types with hp, boxes, ruin, fall mode, fuel), one InstancedMesh per type, `segment` / `blast` / `strike` / `ceiling`; bullets, missiles, bombs and jets all test the same oriented boxes; the AI flies above `ceiling`. Rings in `rocks.ts` may be wound either way: `skin` checks the volume.
    - **Ground war** (`ground/GroundWar.ts`): fires, chain explosions, flak and SAM sites. A SAM needs its own radar alive and a target above 110 m. Ground kills go to `stats.ground`, not the match score. Off in free flight unless drones are hostile; ignores `invulnerable` fighters.
    - **Ships**: three sections with their own hp, silenced mounts, fires, list; breaks in two if midships is wrecked. Sunk ships used to vanish at once; now they sink.
    - **Effects**: lit, lumpy smoke (`smokeLight`), staged explosions, water columns, dust skirts.
    - Checked headless: all maps in several conditions, low to ultra, 100 s AI battles on all five maps without errors, SAM rules, chain explosions, bridge collapse, reset on a new sortie, flying under the bridge, crashing into a tower, landings on all jets and difficulties, carrier start. Triangles 0.4-1.7 M, 100-400 draw calls. Not checked: feel and frame rate on a real GPU.

21. **Overhaul phase 3: the fight and the interface** (2026-12-25). What changed:
    - **AI** (`ai/Pilot.ts`, `ai/lineup.ts`, `ai/orders.ts`): line-ups rookie / mixed / ace / elite, starred ace in mixed, pairs, wingman orders. 400 s benches: rookies against aces lost 16 to 1, equal aces came out about level.
    - **Campaign**: eight missions and a school as data; goals kill / destroy / sink / reach / check / land, `keep` conditions, lives, bonus stars.
    - **Interface**: `Menus.ts` rewritten, `menu.css`, vendored OFL fonts, map art in `public/maps` (screenshots of the generated maps), gamepad, `render/Replay.ts` (records 11 s at 30 Hz; the sim stands still during playback; an undamaged proxy plays the victim).
    - **Audio**: layered engines, doppler flybys, delayed distant explosions, radio squelch.
    - **Jets**: F-35, F-14, A-10.
    - **Balance**: in tdm and Last Stand `GroundWar.baseOnly` halves SAM reach and rate; before that SAMs took about half of all kills. Ground SAMs are called "SAM", ships keep "SM-2".
    - Fixed: a first frame timestamp older than `lastTime` gave a negative dt and a black hangar.
    - Checked headless: every mission start to win, loss by lives and by `keep`, AI battles on all five maps, SAM rules, destruction, part loss on the new jets, carrier, replay, mocked gamepad. `explodeFighter` skips kill and life bookkeeping: use `crashFighter` in tests. Triangles 0.3-1.9 M.

22. **Play-test round** (2026-12-25), after the user reported a massive black box in the middle of the picture. What changed:
    - **Black box:** the engine flame shader called `pow()` on slightly negative numbers. That is undefined in GLSL: real GPUs may return NaN, SwiftShader does not, so
      no headless screenshot ever showed it. Bloom then spread a dozen NaN pixels over the whole frame. Fixed in `aircraft/Afterburner.ts`; `render/PostFX.ts` `guard()` and
      `CloudPass` also drop NaN, infinite and negative pixels so one bad pixel can never spread again. Reproduced only with emulated strict maths, not on the user's GPU.
    - **How to test for it:** patch `shaderSource` so `pow/sqrt/log2/normalize` return NaN for undefined input, render, read back the half-float target and count bad pixels.
    - **SAMs:** at least `samGap` seconds (`weapons/gunnery.ts`) between launches at the same jet; Canyon Run used to kill the test pilot three times.
    - **Bombs:** the F-16 (flight school) carried none in Balanced; `presetLoadout` now drops spare missiles until one fits. Guided bombs release first, only they show a lock, and
      they glide in from above instead of flying straight into a ridge. Tab offers mission targets first. AWACS says where to rearm when the bombs are gone.
    - **Missions:** school drones do not dodge and the school tops up weapons; Cold Water needs one breached section, and only the exposed ones count (the end sections are inside
      the rock); Cold Water and Blind Spot gunners one level easier; stopping anywhere on a home airfield counts as landed.
    - **Leak:** every map change kept about 16 MB of terrain textures and unused LOD meshes (`Terrain.dispose`).
    - **Bot:** a script that flies missions with the real inputs won all eight missions in Arcade and three of them in Standard/Realistic. Results vary from run to run; it often loses one to three jets.

---

## 8. Known limitations and ideas for later

- Jets share one procedural builder but each airframe now has its own real-proportion data (planform, intakes, nacelles, canopy, tail).
  They are still approximations (no wing twist/camber, simplified intake ducts and nozzles).
- Triangle count per jet rose to about 16-18k; low-end GPUs rely on adaptive resolution and the distance LOD.
- Carrier Strike on a land-heavy map is not supported (Sandstorm/Frostline have no usable sea); only Cobalt Sea.
- Carrier escorts mostly steam tight circles or sit on station; no convoy movement. Carriers are anchored.
- The carrier catapult run points toward the central island chain on Cobalt Sea (about 2.3 km of clear water ahead); if it feels
  tight, nudge the carrier sites or the middle island in `cobalt.ts`.
- No multiplayer. Campaign progress, settings and loadouts live in localStorage only.
- **Never judged by a human (changes 19-21):** frame rate and feel on a real GPU, how anything sounds, mission difficulty (a scripted bot has flown them, change 22), a physical gamepad (only a mocked one).
- Deploy status: the Pages run for `20c7338` completed with success and the live site served the new bundle. To check any later push:
  `curl -s "https://api.github.com/repos/Coder-4847/Afterburn/actions/runs?per_page=2"` (the `gh` CLI is not installed here), then compare the `assets/index-*.js` name in `curl -s https://coder-4847.github.io/Afterburn/` with `dist/assets`.
- Not yet judged by a human playtest (change 16 and 12-15 were verified by scripted sims and screenshots): rudder strength, Elite difficulty, landing forgiveness, the 1.8x maps, and how the cockpit panel sits on very wide or very narrow windows.
- Signature moves: no terrain awareness during a move (the script has the controls; only the entry height and descent-rate check protect you, and the wing/nose probes in `collide` crash you into a mountain ahead). The cinematic camera was verified frame by frame (headless screenshots) on the Su-57 Bell, the F-22 cobra, the Su-35S kulbit and the F-15C hammerhead, including the blend back to the normal chase view (`rig.cineW` 1 -> 0, camera distance back to about 24 m, move cooldown shown on the HUD). The other airframes' moves are covered by the headless flight sims only, and the cockpit-view blend (cockpit -> exterior shot -> cockpit) has not been looked at in a screenshot.
- Ideas: draw the cockpit stick and throttle, give the menu a map preview, restyle the mission-setup page, and make the AI use signature moves offensively.

---

## 9. Quick start for a new session

1. Read this file, then `README.md` (player-facing docs) and skim `src/core/Game.ts`.
2. `git status` / `git log --oneline | head`; make sure `npm run build` passes before starting.
3. Start the dev server (`afterburn-dev`, port 5180) and use the testing notes in section 6.
4. After each change: `npx tsc --noEmit`, check the console is error-free after a rebuild, test the behaviour with a script, then
   (when the user asks) `npm run build`, commit with the trailer, `git push origin master`, confirm the deploy.
5. Update this file's relevant sections and the change log.
