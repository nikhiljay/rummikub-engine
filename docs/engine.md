Interactive API schema: http://localhost:8000/docs. POST `/analyze` accepts table melds, own rack, four rack counts, four opening flags, current player index, pile count, sample count and seed. Returns ranked moves and four simulated probabilities per candidate, plus completed/censored rollout counts. `null` move means draw/pass. Tile IDs: color * 13 + value - 1 (colors 0–3, values 1–13); 52 is joker.

## Implemented

- Exact exhaustive final-layout enumeration with duplicate tiles, runs, groups, and up to two jokers. No candidate pruning; exponential reference implementation.
- Four-player immutable state, shuffled deals, clockwise turns, draws, opening melds, greedy tile-count and point policies.
- Uniform hidden rack/pile sampling without replacement, common sampled worlds across candidates, terminal rollouts and ranked own-win estimates.
- FastAPI contract and deterministic tests.

## Rules and assumptions

106 tiles, 14 tiles per player. Opening requires at least 30 points entirely from rack; existing table remains unchanged on the opening turn. Jokers score their represented value. After opening, table jokers can be rearranged freely, but every table tile must remain on the table. This is a declared permissive variant, not an implementation of every edition's joker retrieval restrictions. No wrapping runs. A draw ends the turn; voluntary draws are allowed. Empty rack wins immediately. Four consecutive passes with an empty pile end the game; lowest rack penalty wins, ties split credit; jokers cost 30.

Estimates are simulated, not calibrated human win probabilities. They assume uniform hidden tiles and greedy opponents, ignore historical evidence, and use perfect-information-free greedy rollout moves (each player uses only their own rack and public table). Estimates exclude censored rollouts and report their count. Selecting the best estimate introduces selection bias. Paired benchmark confidence intervals are documented in [benchmarks.md](benchmarks.md); no established general advantage across player counts yet.

## Solver evaluation and next steps

[rummikub_solver](https://rummikub-solver.readthedocs.io/en/stable/) provides CVXPY MILP with HiGHS and other backends. It optimizes immediate plays and omits certain redundant joker sets, so is a good future fast baseline/candidate adapter, not a drop-in exhaustive strategic action enumerator.

[DP research](https://arxiv.org/abs/1604.07553) offers a rank-based alternative. [RummySolver](https://github.com/vxirau/RummySolver) is another integration candidate. Neither has been installed or runtime-benchmarked here. The current independent exhaustive implementation is the correctness oracle for future acceleration.

Large real-game tables can be intractable with the legacy `/analyze` reference generator. Do not expose that synchronous API publicly: it has no execution deadline, authentication, or job queue. Larger paired benchmarks, latency distributions and diagnostic calibration bins are available in [benchmarks.md](benchmarks.md). Independent solver cross-checks, demonstrated superiority, calibrated spectator probabilities remain unfinished. Keep fitting and evaluation seeds separate.

Future layers: bounded solver workers; history-conditioned beliefs; information-set MCTS; self-play networks. Camera recognition should emit the same structured position with confidence and require human correction before analysis.

## Interactive simulation

`POST /games` accepts `players` (2–8) and `seed`. `POST /games/{id}/step` accepts the current `revision` to prevent duplicate turns. Clients carry signed snapshots that expire after 24 hours. A capped local cache supports older local clients; production does not depend on it. The simulation viewer is `/`; the earlier four-player analysis screen remains at `/analyze`.

2–4 players use 106 tiles; 5–8 use 212. Everyone receives 14. The declared variant permits at most two jokers in a meld. Turns and blocked-game termination adapt to player count. A SciPy/HiGHS MILP generates legal candidate plans. The interactive policy ranks them by sampled win chance, as described below. Every table tile stays on the table; opening plays meet 30 rack-only points. All racks are shown to the spectator, but the search samples hidden tiles using only its own rack, table, public rack counts and opening flags.

The simulation has no user accounts or saved-game database. Signed snapshots allow safe stateless replay; reusing a snapshot forks the simulation. Calibrated probabilities and stronger search remain future work.

## Vercel

The root `vercel.json` deploys `web/` and `engine/` together. Only Next.js is publicly routed; its `ENGINE_URL` binding calls Python privately. `GAME_STATE_SECRET` must be configured separately in Production and Preview; never commit its value. The browser sends each signed snapshot back with the next turn, so cold starts and instance changes do not lose a game. Snapshots contain the draw pile and are not encrypted: this is a spectator simulator, not a competitive hidden-information service.

The personal Vercel project is `rummikub-engine`, connected to `nikhiljay/rummikub-engine`; pushes to `main` publish production. Keep the project Root Directory unset so both services build. Use `vercel deploy --prod` from the repository root for manual deployment.

### Spectator win estimates

`POST /games/{id}/probabilities` accepts the signed snapshot, revision, and an
optional signed evaluation `cursor`. Interactive forecasts use the live engine for
every player in the next round, then use the fast continuation policy for the rest of each simulated game. They
progressively simulate up to 256 games. First-round decisions are keyed only by
the acting player’s available information and retained in the signed cursor.
They are reused across sampled worlds and server instances, avoiding repeated
searches and inconsistent continuation policies. Offline non-progressive fast
forecasts retain their cheaper tactical continuation.
The two-second soft budget includes the root search. A search or single rollout
move can overrun it. After the budget, at least 32 completed games are required
before returning a number. Otherwise the cursor resumes work. If the verified next
move ends the game, the prediction is exact immediately and requires no simulations.

The first response targets 32 completed games, then subsequent responses target
64, 128, and 256 in total. The same accumulated outcomes are retained, rather
than restarting each batch. A response can have both numeric probabilities and
`pending: true`. This increases sampling evidence, not search depth; the rollout
policy stays the same. Refinement stops at the target or when the position changes.

The response identifies `stage` (`approximate`, `calculating`, `exact`, or
`unavailable`), `pending`, sample counts, and `cursor`. The tooltip explicitly
identifies the approximation. Spectator racks are known and future draw order is
sampled. Continuations use greedy melds, extensions and restricted rearrangements,
not the live strategic policy on every turn. These are coarse, uncalibrated odds.
A symmetric prior equivalent to two uniform outcomes reduces sampling
overconfidence: `(wins + 2 / players) / (completed + 2)`. This does not smooth
against previous turns. Approximate extremes display as `<1%` or `>99%` rather
than rounding to certainty. Terminal results and a recorded next move that ends
the game are exact and are not regularized.

Signed cursors retain the actual root engine decision. The viewer sends it with
`/step`; the server verifies its signature, game, revision, position and legality
before executing it. A completed estimate survives a predicted non-drawing move
only if the new root's live engine move reaches the same next state as the rollout
policy used in those simulations. The signed cursor records that projected move
so a cold server can compare with what was actually simulated. If the moves
diverge, or a draw changes the conditioned position, a new estimate is computed.
A rollout decision alone is never supplied as a recorded live engine plan.

The original full-engine evaluator remains available to offline callers via
`forecast(..., fast=False)`. It requires at least four completed games and preserves
its multi-turn engine prefix. It is too expensive for the interactive badge:
repeated draws during autoplay can invalidate the job before it finishes.

Games unfinished at 400 turns are censored, not losses. Estimates use only completed
games. Badges follow the displayed position, including during animations, and show
a loading indicator while that position has no result. These estimates are separate
from `/analyze` hidden-rack candidate scores. Future human move grading must use the
actor's available information rather than the spectator's known opponent racks.

### Bounded strategic move selection

The live `/games/{id}/step` route now uses `search.choose_strategic`, rather than
selecting the move that plays the most tiles. Its candidate set includes the
MILP tile-count baseline, holding back rack-only melds, a fast greedy move,
voluntary draw/pass, and MILP
variants prioritizing tile points, retaining jokers, and seeded tile weights.
Layouts are deduplicated and independently checked for legality. This is a
bounded set, not exhaustive enumeration or proof of optimal play.

Every candidate is evaluated on the same uniform hidden-rack/draw-pile samples.
The search never reads opponents' tile identities or the actual draw order to
form its beliefs. It supports 2–8 players, both deck sizes, opening flags, turn
order and blocked-game passes. Immediate wins bypass simulation. Otherwise it
aims for 64 shared worlds within a one-second soft budget, including candidate
generation. This is not a hard deadline: solver setup, solver internals and an individual
rollout step can overrun it. Interactive solves disable MILP presolve after dense
tables reproduced multi-second time-limit overruns; the latency fixture and
observed maximums are recorded in the benchmark report. Only worlds where all candidates finish contribute to the comparison;
unfinished and unattempted worlds are reported. Ties retain the baseline. Moving away from it requires at least eight completed
comparisons and an estimated paired advantage exceeding both three percentage
points and one paired standard error. This is a conservative search heuristic,
not a formal significance test after selecting among candidates. Otherwise the
search retains the baseline. The response includes `decision`
metadata with the policy, candidate count, completed worlds, elapsed time and
selected probabilities when available.

Rollouts use cached rack plans and local single-tile rearrangements, not recursive
strategic search or full MILP rearrangements. Borrowing a natural tile from the
table only checks natural groups and runs containing that tile instead of scanning
every shape. The indexed path preserves the feasible melds and their ordering,
including duplicate-rack and joker cases. This approximation, the bounded
candidate set, limited samples and selection bias all limit strength. Spectator
badges continue to use known racks and shuffled draws; they are distinct from the
acting player's hidden-information decision estimates.

Run `uv run python -m benchmarks.strategic` from `engine/` for paired seeded games
with seat rotation against the MILP greedy baseline. The checked-in two- and four-player smoke results report speed, win credit and
a diagnostic selected-forecast Brier score. A tiny
smoke run does not establish stronger play or calibration; larger held-out runs
are needed before those claims.

Initial smoke results (2026-11-27, 24 worlds, four-second budget): two-player
strategic win credit was 3/4 versus 2/4 for greedy; four-player win credit was
1/4 for both. Mean strategic decision time was 0.54s and 0.39s respectively on
the local machine. These are only two deals and one deal with seat rotation,
not independent large samples, and do not establish a statistically reliable gain.


### Progressive chart display

The chart animates numeric updates over 700ms and honors reduced motion. While a
new position has no numeric estimate, it retains the nearest earlier estimate in
the same game, grayed out and explicitly marked as belonging to the previous
position. Fresh partial estimates restore normal styling while refinement
continues. History never uses a future position's odds; new games start empty.
Changing position cancels the obsolete browser request. A response for an old
revision cannot replace the current revision's analysis.
