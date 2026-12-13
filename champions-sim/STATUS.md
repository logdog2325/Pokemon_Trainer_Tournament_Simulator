# Champions Offline Battle Sim — Status

Goal: an **offline** Pokémon Champions (Reg M-B VGC doubles) sandbox to
1. **spar vs AI bots** running the most-used meta teams,
2. **find which teams my team performs poorly against** (AI-vs-AI matchup matrix),
3. **test whether minor tweaks make a meaningful difference**,
4. and support the **bring-6 / pick-4** Team Preview decision.

Eventual home: ideally wired into the `champions-team-building` app; a standalone tool is fine too.

## AI bar (agreed)
The bot does **not** need to be Wolfe-level. It needs to be smart enough to **follow a game plan**
(e.g. set Tailwind or Trick Room, then leverage it) and hold its own against **beginner-to-intermediate**
VGC players. Correct doubles fundamentals (targeting, Protect, Fake Out, spread moves, redirection,
sensible bring-4) matter more than deep prediction.

## ✅ Step 1 — Offline engine (DONE, verified)
Real Champions **Reg M-B doubles** battles run fully offline.
- Engine rebased to Smogon Showdown **0.11.10** so the engine and the official `champions` mod are
  version-consistent (fixed the 0.11.9-vs-0.11.10 skew: missing `checkMoveBypassesProtect`, valued
  `Item Clause = 1`, new `ts-chacha20` PRNG dep).
- Formats registered: `gen9championsvgc2026regmb` and `gen9championsvgc2026regmbbo3` (Best-of-3).
- Z-A megas load (Emboar-Mega, Sceptile-Mega/Lightning Rod, Metagross-Mega/Tough Claws, Gardevoir-Mega/
  Pixilate, Feraligatr-Mega/Dragonize, ...) and the **point-stat system** works.
- Team **validation enforces real Champions legality** (Item Clause, ability legality, etc.).
- Verified: a 6-mon team validates LEGAL and a doubles AI-vs-AI battle runs to a winner.

Reproduce: `bash champions-sim/setup-champions-engine.sh`  →  `node champions-sim/battle-test.js`

Note on architecture: the engine lives in the `pokemon-showdown` **submodule** (a fork we can't push to),
so the Champions integration is captured here as a **reproducible setup script** rather than committed
inside the submodule. `.gitmodules` marks the submodule `ignore = dirty` so local engine edits don't
show as repo changes.

## ✅ Step 2 — Fast statistical matchup / best-4 analyzer (SHIPPED v1)
`champions-sim/analyze.mjs` — offline, built on the in-repo Champions calc engine. For your team vs a
library of meta teams it prints, per matchup: a favorability verdict + rough win%, the **best 4 to bring**,
the **mode** to play (natural / Trick Room / Tailwind — it picks your best mode per matchup), coverage of
their team, and the **key threats to watch**. Worst matchups are listed first.

    node champions-sim/analyze.mjs        # edit MY_TEAM / META inside to your teams

Mode-aware (a Trick Room team is evaluated moving first under TR, not on natural speed), and it discounts
opposing mons you reliably KO before they act. Current sample output for the Quivern TR team: Delphox/
Blastoise control ~Favorable, Big 6 ~Even, Char-Y/Aerodactyl offense ~Hard (Garchomp flagged as #1 threat).

CAVEATS (why Step 3 exists): this is a static damage+speed HEURISTIC. It does not model turn-by-turn play
(protects, switches, redirection, double-targets, item/ability procs), and the bring-4 metric favors
attackers over enablers (e.g. it may skip Vivillon). Treat the win% as directional and the best-4/threats
as a strong starting read — the Step-3 engine sim plays games out for real win-rates.

## Step 3 — Simulation-based analyzer + smart bot

### ✅ Monte Carlo harness (foundation DONE)
`champions-sim/simulate-matchup.mjs` runs N real offline Reg M-B **doubles** battles between two teams
and reports the win rate. Verified: **100 games in ~4 seconds.** That speed means we can brute-force
every bring/lead/mega combo cheaply.

    node champions-sim/simulate-matchup.mjs 100

Currently uses the built-in RandomPlayerAI for both sides, so the win% reflects **raw team power, not
skilled play** — the game-plan bot below is what makes it a trustworthy matchup read.

### ✅ Game-plan doubles bot — BUILT + CALIBRATED
`champions-sim/gameplan-bot.js` — a hand-crafted heuristic doubles player (extends the sim's
RandomPlayerAI, peeks the live Battle for foe info). Implements: damage-based targeting + KO-seeking,
**focus-fire** (both attackers combine onto one foe to secure KOs), spread moves, sleep as premium
disruption, and game-plan rules for **Trick Room / Tailwind** (set TR when slower & not up, prioritized
early; Tailwind when fast-ish & no TR), **Fake Out** (turn 1), situational Protect, redirection, setup,
and **weather-war mega timing** (holds Char-Y / Froslass to set weather LAST and override the opponent).

Full move-category logic: damage/KO + **focus-fire**, spread moves, **priority revenge-KO** (+ Sucker
Punch conditionality), **Wide Guard / Quick Guard** (react to foe spread/priority kits), differentiated
status (Will-O-Wisp reads physical threats, Taunt vs setup/TR, Thunder Wave, Encore, Parting Shot),
screens, setup (only when safe), redirection (Rage Powder/Follow Me), Protect (situational), sleep
(premium), Trick Room / Tailwind timing, Fake Out (T1), and weather-war mega timing.

Strength (`champions-sim/calibrate.mjs`, vs RandomPlayerAI, sides alternated):
**Offense ~93%, Trick Room ~88%, avg ~91%** — clears the bar and executes game plans. Trustworthy
for the beginner-to-intermediate target, so matchup win-rates are believable.

**Anti-Trick-Room play (added):** the bot now (a) does NOT stall its *own* favorable TR (`myHasTR`
gate), and (b) actively fights *enemy* TR before it goes up — a live foe TR setter is the #1 **Taunt**
target (score 60) / **Encore** target (40), and both attackers get a focus-fire bonus to **KO the setter
before Trick Room lands**. Under enemy TR it stalls with Protect.

**Team-Preview intelligence (rewritten):** `chooseTeamPreview` now brings a *coherent four*, not four
attackers — it weights speed control (TR/Tailwind), **redirection** (Rage Powder/Follow Me, protects the
setter), disruption (sleep/Fake Out), weather & Intimidate abilities, and the Mega, above raw offense.
Leads are chosen as **setter + a partner that shields it** (redirect / Fake Out / a priority-blocking
ability like Farigiraf's **Armor Tail**), so Trick Room reliably goes up instead of the setter being
Fake-Out'd or revenge-KO'd. (For the Quivern team it now correctly leads **Gardevoir + Vivillon** and
brings Torkoal + Farigiraf back.)

### ✅ Bring-4 / mega optimizer — BUILT
`champions-sim/optimizer.mjs` (+ shared `teams.mjs`). The bot's Team-Preview choices are now injectable
(`config: { order, megaSpecies }`), so the optimizer enumerates every bring-4 × mega choice, runs N
games of each with the calibrated bot (opponent plays its own best), and reports the **best bring +
leads + Mega by measured win rate** with runners-up. Verified: for the Quivern TR team it correctly
recommends *lead Gardevoir + Farigiraf (the setters), back Mudsdale + Torkoal, Mega Gardevoir*.

    node champions-sim/optimizer.mjs 30      # games per config

    node champions-sim/optimizer.mjs 30      # games per config

The optimizer is now **truly exhaustive**: it brute-forces *every* bring-4 × *every* lead pairing ×
*every* Mega choice (incl. "none") — ~210 configs for a 6-mon team — and ranks by measured win rate.
This finds brings the general heuristic misses (e.g. for the bad Delphox matchup it surfaces
*lead Mudsdale + Vivillon, Mega Gardevoir ≈ 50%* vs the ~3% you'd get bringing your default four).

### ✅ Step 4 — Human-vs-bot sparring — SHIPPED
`champions-sim/spar.mjs` — play a real offline Reg M-B doubles battle from the terminal against the
calibrated bot. You pick your bring-4 + leads and each move **by number** (foes and HP% shown; `m` to
Mega, `s` to switch); the bot pilots a chosen meta team with its **smart** auto-selection. Renders
moves/damage/faints/Trick Room/weather and forced switches, plays to a winner.

    node champions-sim/spar.mjs list     # show opponent archetypes
    node champions-sim/spar.mjs 3        # spar vs archetype #3

### ✅ Real archetype teams — SOURCED
`champions-sim/teams.mjs` now holds **real current-meta tournament pastes** from The Champions Arena II
(Jul 2026): Char-Y/Aerodactyl offense (Marco #1), Big 6 (Toler #2), Blastoise/Floette control (Jorge #3),
Delphox/Blastoise (Juan #7), and a Rain (Pelipper/Archaludon) core. Pastes are spread-less; `autospread.mjs`
fills role-based Champions point spreads (TR/fast/bulky detection) so consumers get complete, legal teams.

### ✅ Step 3 — Matchup matrix — SHIPPED
`champions-sim/matrix.mjs` plays your team vs one real team per archetype (both sides the calibrated bot,
sides alternated) and prints a win-rate table, **worst matchup first**.

    node champions-sim/matrix.mjs 60

Current read for the Quivern TR team (honest self-play, both bots smart):

    Delphox / Blastoise (Juan #7)             3% ⚠️   (double Fire — Delphox + Incineroar — is the wall)
    Big 6 (Toler #2)                         27% ⚠️
    Blastoise / Floette control (Jorge #3)   63% ✓
    Char-Y / Aerodactyl offense (Marco #1)   83% ✓
    Rain (Pelipper / Archaludon)             83% ✓
    overall ~52%

The two ⚠️ matchups are real, actionable weaknesses (Fire spam vs a Grass/Fairy/Psychic TR core). Use
`optimizer.mjs` to search the best bring/lead/Mega for a specific bad matchup.

### ✅ Champions Arena — offline GRAPHICAL battle vs AI (SHIPPED)
`champions-sim/arena/` — a local Pokémon-Showdown-style client where you pilot your team
vs the calibrated bot, with **real Showdown animated sprites**, the classic grassy field,
move/HP/faint animations, weather + Trick Room overlays, and click-to-choose controls —
**fully offline** (all sprites/backgrounds bundled in `arena/sprites` + `arena/fx`).

    node champions-sim/arena/server.mjs      # open http://localhost:8790

- Pick any archetype/mega core to face, or **🎲 Random**.
- **Open Team Sheets**: you see the opponent's full **six** at Team Preview, then tap your
  **4 to bring** (first two lead). The AI brings & plays with the game-plan bot.
- Dependency-free Node server bridges the real sim (GameplanBot on p2) to the browser via
  Server-Sent Events; your choices go back over POST. See `arena/README.md`.

### ✅ App integration — SHIPPED  (unified "Champions Lab" server)
`champions-sim/server.mjs` is one local server that ties everything together:

    node champions-sim/server.mjs
      ·  http://localhost:8790/         Team Builder PWA
      ·  http://localhost:8790/arena/   graphical battle vs the AI
      ·  /api/matrix, /api/optimize, /api/new|stream|choose   (sim endpoints)

The Team Builder gains a **🧪 Battle Lab** screen (from the start menu or a
completed team): drop / reuse a pokepaste → it runs the real sim and shows your
**win rate vs each meta archetype** (worst first), with per-matchup **Optimize**
(exhaustive best bring/lead/Mega) and **Play ▶** (launches the Arena with your
team vs that archetype). The app auto-detects the server and, opened as a plain
static file, tells you how to start it. The Arena accepts a custom team via
`/arena/?opp=<name>&team=<base64 pokepaste>` (the Battle Lab hand-off).

The app's paste export uses `Stat Points:`; the server normalizes that to the
sim's EVs/point field, and `autospread` fills any team that ships without a spread.

### ✅ Baked into the browser — self-contained offline app (SHIPPED)
The real engine now runs **in the browser** (Web Worker), so the Team Builder needs
**no server**: Battle Lab + Arena + matrix + optimizer all run on-device.
- `champions-sim/web/` builds `champions-team-building/app/sim/engine.web.js`
  (`build-web-engine.sh`); `app/sim/worker.js` + `sim-client.js` drive it.
- Gauntlet widened to the **full 188-team deduped library** (`meta-teams.mjs` from
  `gen-meta.mjs`), **usage-ranked** (RESULTS pairing/Mega adoption) so the Battle
  Lab's Top-24 default is the most-faced archetypes. Sprites cover all 208 species.
- Arena setup screen: **pick which archetype you pilot (or paste your own)** and
  which you face (or Random).

### ✅ Mobile / hosting (SHIPPED / one manual step)
- **Android APK**: `.github/workflows/android-apk.yml` (Capacitor `mobile/`) builds
  a fully-offline `.apk` on CI and publishes it to the **`android-latest` Release**
  (permanent, no-login download). Verified: 42 MB, builds clean.
- **iOS PWA**: `pages.yml` deploys the app to GitHub Pages → open in Safari → Add to
  Home Screen. Needs the owner to flip **Settings → Pages → Source: "GitHub Actions"**
  once (the CI token can't create the Pages site itself).

### ⏳ Remaining / nice-to-have
- Optional: a difficulty toggle for the Arena AI.
- iOS: the one-time Pages enablement (owner-only).

## ✅ Step 5 — Reg M-C, search, matchup reports, human prior (2026-10)
Modeled on the Smogon PS! Bot Projects write-ups (mikumiku37, Wolfe_Alt6767, Nessie123, RotomDotExe)
and trickroom.dev. None of those bots are open source; this is our own version of the same ideas.

- **Reg M-C engine.** All scripts use `gen9championsvgc2026regmc` (official Showdown, Aura Guard etc.).
  `validate-paste.mjs` checks any paste against it. Opponent library = 326 M-C tournament teams.
- **`search/sync-battle.js`** — drives Showdown's Battle object synchronously: copy a battle mid-game
  (`toJSON`/`fromJSON` + fresh RNG), force choices, play out with GameplanBot. ~40 full games/s, ~19 ms
  per copy+playout.
- **`search/search.js`** — one-turn simultaneous-move search: top-K joint actions per side (GameplanBot
  scores), every pair played out over several RNG seeds, payoff table solved by regret matching.
  `bench.js`: search bot beats the plain bot **75% ± 13** in 40 mirror games (Wolfe's Sceptile team).
- **`search/report-core.js` + `matchup-report.js`** — trickroom.dev-style head-to-head: favoured %
  with a 95% range, best bring/leads for BOTH sides (90 plans each, screened then solved as a game),
  Pokémon importance, turn-1 lines vs best play and vs what humans click.
      node champions-sim/search/matchup-report.js <ours.txt> "meta:Swampert / Golisopod" [--quick]
  Also in the app: Battle Lab → "Head-to-head report" card and a **Report** button on every matrix row
  (runs in the browser worker; quick ≈ 30–60 s on a laptop).
- **`human/`** — `fetch-replays.mjs` downloads public M-C ladder replays (1 req/s), `build-prior.mjs`
  counts what players actually click per species (turn 1 vs later, protect repeats, double-targeting).
  The search plays a best response to a 50/50 blend of game-theory play and this human prior.
- **GameplanBot fixes:** Trick Room judged on the whole team's speed (and used to reverse enemy TR),
  Imprison logic, ability immunities (Levitate, absorb abilities) and Lightning Rod / Storm Drain
  redirection. Calibration still ~96% vs random.
- Browser bundle builds with `keepNames` — battle copies rebuild objects by class name.

Caveat: every number is bot-vs-bot. Directional, not perfect play.

## ✅ Step 6 — Reg M-D, policy network, self-play, genetic algorithm (2026-12)
- **Reg M-D engine** (`patches/regmd-2026-12-02.mjs`): real Serebii learnsets, Mega Tatsugiri Special Order,
  Battle Bond = +1 Atk/SpA/Spe once. Default format `gen9championsvgc2026regmd`.
- **Policy network** (`human/policy-net.js`, `train-policy.mjs`): hashed features → 16-d embedding → softmax
  over the legal moves, trained on ~1,000 public M-D Showdown replays (63% held-out top-1 vs 43% for counting).
  Used as the opponent model inside search ("hybrid"). `bot-arena.mjs`: hybrid beats the plain bot ~66%.
- **Self-play** (`human/selfplay.mjs <replayDir> [iters] [games] [gatePairs]`): hybrid plays itself, search's
  picks become extra training targets, a candidate net replaces `policy-net.json` only if it wins >52%
  head-to-head (expert iteration with a gate).
- **Genetic algorithm** (`evolve/evolve-core.js`, `evolve/evolve.mjs`): the Wisp Coach method. Mutate ONE piece
  (move / item / nature / spread template / whole Pokémon's standard set) using only pieces real Limitless
  teams used; fitness = win rate vs the top real teams (GameplanBot both sides, sides swapped).
      node champions-sim/evolve/evolve.mjs team my-team.txt 15 24 40 4 --lock "Heatran:move:Flash Cannon"
      node champions-sim/evolve/evolve.mjs meta 20 24 40 4 --out evolved-meta.md
  Team mode keeps a change only if it is ≥2 pts better AND holds up on a 2× re-test. Meta mode: a mutant
  joins if it beats the current meta ≥52%; the weakest team leaves; the meta re-ranks each round.
  In the app: Battle Lab → **Evolve this team** (runs on-device). Spreads it picks are templates, not
  calculated benchmarks — re-check bulk before adopting them.
- **Arena AI strength**: Game plan / Search / Hybrid. Fixed a long-standing stall: search copies shared the
  live battle's `log` array, so searching a streamed battle wiped its unsent log.
- **GA v2** (after the first runs + the bot research): paired evaluation (parent and children on the same
  opponents and dice each round), crossover of the two best children that changed different Pokémon,
  a search-pilot check on every kept change (rejects rules-bot artifacts such as four-attack sets),
  opponents weighted by real event frequency (Mega / pairing team counts), worst-matchup report,
  `Species:species` lock (keep the Pokémon, evolve its set). Choice / Assault Vest sets never keep Protect.
- **Search v2** (from mikumiku37 / Mew's Truck / PokaiTrainer write-ups): reserved Protect and switch lines
  in the joint shortlist, opponent shortlist ranked by the policy net, optional mixed strategy.
- **Policy net v2**: context features (threat, speed order, move effectiveness, foe Protected, partner, mons
  left) — 67.7% vs 63.3% held-out top-1 on 1500+ players; rating + impact weighting available (WEIGHT=1).
- **GA formats**: `--format bo3` (default; tournaments: open team sheets, best-of-3 series, loser re-picks its
  bring, Limitless field) and `--format ladder` (closed sheets, Bo1, field = 1,049 real ladder teams rebuilt from
  Showdown replays, bots only know revealed moves). Open-sheet Bo1 isn't a real format (kept as `ots`, a fast
  internal approximation only).
