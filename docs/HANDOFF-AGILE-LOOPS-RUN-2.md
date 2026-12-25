# Snapling handoff: Agile Loops run 2 (v25 to v36)

Written 2026-12-25, at the end of the second Agile Loops refinement run. Read this first when you pick
the game up again, whether for another loop run or for ordinary work. The run-1 handoff
(`docs/HANDOFF-AGILE-LOOPS-RUN-1.md`) still holds for everything it says about the game before v25.

## Where things stand

- **The live game is v36**, the strongest version, on `main`. Cycles 1 and 2 (v25 to v32) are pushed;
  cycle 3 (v33 to v36) and this handoff are committed locally and wait for the lead to re-run the checks
  and push. Cloudflare (Workers project `snapling`) builds and deploys every push to `main`.
- **Run 2 is closed.** It ran as planned: 3 cycles of 4 rounds. `iteration-state.json` has
  `last_completed_version: 36` and `target_version: 36`, so the next invocation starts run 3 from v36.
- **The owner's request for this run:** "a new set of weapons to add to the game to complement the ones we
  already have. At least 1/4 of them should be absolutely outlandish like the overkill fist." The run added
  **8 weapons, 4 of them outlandish**. The toolbox now holds 18 tools in four sections.
- **Every check passed at the end of the run:** typecheck, unit tests, build, smoke, beat e2e, tools e2e
  (every tool with mouse and touch), the versions check (all 37 snapshots boot, the timeline viewer works)
  and the deploy-update check.
- Every version is playable at `/versions/v<N>/` and listed in the in-game timeline (the "Versions" link on
  the home screen, or `/?timeline=<N>`).

## Run report

- **Versions completed:** v25 to v36 (3 cycles of 4 rounds)
- **Winning version:** v36, "Toolbox review: time to K.O., and the mallet stays" (now the default at `/`)
- **Most successful change:** the two weapons of the last cycle that do something nothing else in the game
  does. The Doodle Express (v34): you draw a railway track, loops and all, and a train runs it, hits the
  creature, carries it to the end of the line and throws it on. The Gravity Switch (v35): you charge a
  lever and the room's gravity flips, so the creature and the tin cans slam into the ceiling and back.
  Evidence: both run on a 390 px phone and on desktop with mouse and touch, both read in a single frame
  sheet, both knock it out in 10 to 14 s on the same bot that gives the Sky Anvil 9.7 s, and a tap-spam
  does nothing with either.
- **Experiment moved away from:** cutting the mallet (v36), because the Sky Anvil also pancakes. The cut
  was built and measured: the phone belt got a tenth of a swipe shorter (2.11 to 2.00 belt widths, still
  8 buttons in view) for the loss of the only instant squash. The mallet stays. Also dropped: the
  8-second damage bot as the balance measure (eight tools reached 100%); time to K.O. replaced it.
- **Couldn't verify:** listed under "Not verified" below.

### The new weapons

| # | Weapon | Version | Section | Gesture | Outlandish |
|---|---|---|---|---|---|
| 1 | Sky Anvil | v26 | Way too much | tap: a gigantic anvil drops from the sky; drops in a row grow | yes |
| 2 | Slingshot | v27 | From afar | press, pull back, let go; bank shots off the walls | no |
| 3 | Bungee Plunger | v28 | From afar | press anywhere: it sticks; hold to drag it about, let go to fling | no |
| 4 | Pocket Black Hole | v29 | Way too much | tap anywhere: it is sucked in along a spiral and spat into the far wall | yes |
| 5 | Bubble Wand | v30 | Zap, soak & tease | hold to blow bubbles; it floats off in a big one; tap to pop | no |
| 6 | Banana Peel | v33 | From afar | tap the floor to lay a trap; it wanders over, slips, flips | no |
| 7 | Doodle Express | v34 | Way too much | draw a track; a train runs it, hits, carries and throws | yes |
| 8 | Gravity Switch | v35 | Way too much | hold to charge, let go: gravity flips, then snaps back | yes |

4 of 8 are outlandish (50%; the request was at least a quarter). Each has its own icon and cursor art,
mouse and touch use, physics reactions, generated sound, hit words, Pulp-o-meter damage, a toolbox card, a
coach line (`TOOL_TEACH`), unit tests and an entry in `tests/tools-e2e.mjs`.

Time to K.O. at the end of the run, each tool played as fast as it allows (`npm run balance`, phone touch,
Training Room): bat 7.0 s, mallet 7.1, boxing gloves 7.3, frying pan 7.4, bare hand 9.1, Overkill Fist 9.6,
Sky Anvil 9.7, Doodle Express 9.7, Pocket Black Hole 11.8, Gravity Switch 13.6, bungee plunger 16.2,
slingshot 16.3, wet rag 17.0, banana peel 17.1, taser 19.1; the bubble wand, the spray bottle and the
feather don't knock it out (by design). The bot taps the mallet and the pan about 12 times a second, twice
what a person manages.

### Cycle highlights

- **Cycle 1 (v25–v28):** a belt and a toolbox sheet that fit many more tools (sections, sideways scroll),
  then the Sky Anvil, the Slingshot and the Bungee Plunger. The slingshot's and the plunger's first builds
  had a tap-spam exploit (88 balls in 8 s); one got a reload, the other a return trip.
- **Cycle 2 (v29–v32):** the Pocket Black Hole (the first weapon that changes the room), the Bubble Wand
  (the first held, area weapon), every tool teaching its own move in the coach, and a head-to-head of all
  15 tools that cut nothing and found the 8-second bot saturated.
- **Cycle 3 (v33–v36):** one weapon per unused gesture: the Banana Peel (a trap), the Doodle Express (a
  drawn path), the Gravity Switch (a charge); then the review: time to K.O. for all 18 tools, the mallet
  cut tried and dropped, boxing gloves and slingshot retuned, sound levels trimmed.

## Starting brief for the next run

Start from v36. Protect:
- the 18 tools in four sections, and each new weapon's own verb (drop, shoot, reel, swallow, float, trap,
  draw, flip)
- the impact-frame safety rules (flash cap, Calmer hits) for every effect
- the plumbing the last cycle added: traps that stay live across tools, gravity the engine exposes, throws
  credited to a tool, the bait nudge
- the Training Room and its readout, and the two instruments (`npm run balance`, `npm run sound-levels`)
- everything run 1 listed: the K.O. loop, the guard and counter, the cannon and cans, the coach, the voice

Open questions, most important first:

1. **Has anyone played it?** Two runs in, every judgement is still a bot, a frame sheet or an offline
   render. The run added 28 sounds that have been measured for level and never heard, and four weapons
   whose whole point is spectacle that nobody has watched at speed (headless Chrome ran at about 7 frames
   a second). Get the owner to play on the phone with sound on before tuning anything further.
2. **Is the toolbox too wide for a phone?** 18 tools make the belt 2.1 belt widths long; the 'way too much'
   tools are a full swipe from the start. Cutting a tool doesn't help (tried in v36). Try favourites the
   player picks, or the last-used tools first, and judge it with a person.
3. **Do the weapons combine?** Some already do by accident (lay peels, then bat it across them; soap it
   with bubbles, then zap; flip gravity in the Playroom and the cans come too). Nothing tells the player or
   rewards it.
4. **Small debts:**
   - The Gravity Switch's charge hum is a fixed 1.15 s one-shot; let go early and it keeps climbing.
   - Only the Doodle Express's engine hits; a creature that hops into the track behind it is passed through.
   - Banana peels stay on the floor through a room change (they fade after 30 s).
   - The boxing gloves were slowed (K.O. 5.9 s to 7.3 s) on the bot's word alone.

Ambitious direction: go deep instead of wide. A trick list in the Training Room (bank shot, wipeout,
loop-the-loop hit, ceiling slam with a clean sweep of the cans, a short circuit in a bubble) with its own
words and a tick per trick, so the 18 tools become a set of things to pull off, not a row of icons. Do it
after a person has played.

The same brief is stored in `iteration-state.json` as `next_run_starting_brief`.

## How to start the next run

1. Say "run Agile Loops again on Snapling" (or give a run length, for example "4 rounds per cycle,
   3 cycles"). Since run 2 is complete, the skill starts run 3 at v36.
2. Read `docs/AGILE-LOOPS.md` and follow it. It is the binding runner brief: snapshot command, testing,
   git discipline and limits.
3. What worked again: one fresh subagent per cycle commits locally; the lead re-runs every check and then
   pushes (see the run-1 handoff for the push command). A push deploys the live site.

### Testing rules learned in this run

- **Give a new weapon a new gesture before you tune its damage.** Seven of 15 tools were "tap the
  creature" after cycle 2; the three weapons of cycle 3 each took an unused gesture and needed little
  balance work (one retune, of the Gravity Switch's flip length).
- **Check tap-spam on every first build.** The slingshot and the plunger had an exploit on theirs; a reload
  and a return trip fixed them. The later weapons were built with a reload, a cooldown or a gesture a tap
  can't make, and came out clean (a tap does nothing with the Doodle Express or the Gravity Switch).
- **Use time to K.O., and know what it over-rates.** `npm run balance` plays each tool as fast as it allows.
  Tools with no cadence limit (mallet, pan) get about 12 taps a second from the bot.
- **Headless Chrome is slow.** At phone size with a device scale of 2 the game ran at about 7 frames a
  second and `page.screenshot` took 200 ms. For a sequence, record a CDP screencast and lay the frames out
  as a sheet; judge what happens, not how fast it feels.
- **The impact frame traces the tool's overlay canvas.** A full-room wash drawn there shows up in the
  inverted frame as a grey slab; leave it out while a frame is up (`artFlags.shadows` is false then).
- **A grab handle's release credits the hand.** To credit what the creature hits next to a tool, release
  with zero speed and call `launch(vx, vy, spin, { shot: false, tool })`.
- **Don't edit `src/` while an e2e suite runs, and run one suite at a time.** The dev server has no file
  watcher but transforms modules on request, so a half-finished edit can be served to the next page.
  `npm run test:tools` now takes about eight minutes (18 tools, mouse and touch).
- **The full check before any push:**

  ```
  npm run typecheck
  npm test
  npm run build
  npm run smoke
  npm run test:beat
  npm run test:tools
  npm run test:versions
  npm run test:deploy
  ```

## Infrastructure added in this run

- **Toolbox sections** (`ToolInfo.group`, `TOOL_GROUPS` in `src/ui/tools.ts`): Punch & bonk; Zap, soak &
  tease; From afar; Way too much. The phone belt scrolls sideways and keeps 38 px buttons.
- **Traps that outlive the tool** (`ToolController.lingers` / `linger`, `ToolHit.tool`, the `tool`
  argument of `ToolHost.emit`): the hand keeps updating and drawing them while another tool is equipped.
- **Gravity** (`PhysicsWorld.gravityScale` / `setGravityScale`, `Game.setGravity`, `ToolHost.setGravity`):
  changing it wakes every sleeping body; the avatar's smash detector follows it.
- **Avatar additions** (`src/core/contracts.ts`): `lure(x)` (an idle creature wanders over),
  `launch(..., { tool })` (the next smash is that tool's).
- **Big effects and the HUD** (`ToolController.effectRect`): the training readout fades when a falling
  anvil, a black hole or a train passes behind it.
- **The coach teaches the equipped tool** (`TOOL_TEACH` in `src/ui/tools.ts`), and a tool's first equip
  shows its gesture ring.
- **Balance and sound instruments:** `tests/time-to-ko.mjs` (`npm run balance`) and
  `tests/sound-levels.mjs` (`npm run sound-levels`); level trims live in `LEVEL` in `src/audio/index.ts`.
- **Impact palettes:** `void` (the black hole) joined the list in `src/core/contracts.ts`; per-tool frames
  are in `src/hand/tools/impact-tuning.ts`.

## Decisions and checks waiting on the owner

- **A real-phone session with sound on.** This is now the main debt of two runs. Things to listen and look
  for: the train's whistle and chuffing, the gravity flip's swoop, the anvil's whistle and clang, the black
  hole's hum, the slide whistle of a banana-peel slip; whether drawing a loop with a thumb is comfortable;
  whether holding to charge reads as charging; whether the four outlandish weapons feel as big as the
  Overkill Fist.
- **Segmentation model licence** (unchanged from run 1): keep or replace the opt-in "Sharper cut-out".
- **The boxing gloves.** They were the fastest tool and were slowed by about a fifth. If they now feel
  weak, `TOOLS.boxingDamage` in `src/avatar/tuning.ts` is the one number.

## Not verified

The full list is in `iteration-state.json` under `unverified`. The main items from this run:

- **Sound.** None of the 28 new sounds was heard by a person. They play without errors and their levels
  were set from offline renders (loudest 50 ms of each), which says nothing about how they sound.
- **Speed and feel.** Every sequence was judged from frame sheets taken at about 7 frames a second in
  headless Chrome. Nobody watched a train, a flip or a slip at speed.
- **Devices.** No real-device touch test; only Playwright's touch emulation and CDP touch events. Drawing a
  loop, holding to charge with a thumb, and aiming the slingshot on a small real phone were not tried.
- **Player behaviour, never tried with people:**
  - whether "tap the floor" reads as laying a trap, and whether players notice the creature walk over to it
  - whether players find that peels stay live under other tools
  - whether "draw a line through it" is understood from the coach line and the tool's card
  - whether a first-time player notices the gesture ring on a tool's first equip
- **Gravity in the other rooms.** In the Laundromat, Kitchen and Garage a flip was checked for hits and
  errors once each, not looked at frame by frame. What a creature inside a gadget does during a flip is
  untested (the switch leaves stowed creatures alone).
- **Words not seen on screen:** the Doodle Express's K.O. word (END OF THE LINE!!) and the Gravity
  Switch's (WHAT GOES UP!!) come from code that the bots' K.O. runs did not capture.
- **Balance by bot only.** Time-to-K.O. numbers come from one scripted player per tool; the boxing-glove
  and slingshot retunes were not felt by anyone.
