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

Large real-game tables can be intractable with the legacy `/analyze` reference generator. Do not expose that synchronous API publicly: it has no execution deadline, authentication, or job queue. Larger paired benchmarks, latency distributions and diagnostic calibration bins are available in [benchmarks.md](benchmarks.md). Independent solver cross-checks, demonstrated superiority, calibrated spectator probabilities and a Next.js bar chart remain unfinished. Keep fitting and evaluation seeds separate.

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
optional signed evaluation `cursor`. A first request returns a quick preliminary
estimate from up to 16 simplified rollouts within a 0.5-second soft budget.
Subsequent requests resume eight full games using `policy.engine_move`, the same
policy used by live players. Each continuation has a two-second soft budget;
an individual search can overrun it. A position can require many requests.

The response identifies `stage` (`preliminary`, `engine`, or `exact`), `pending`,
`engine_completed`, `engine_target`, and `cursor`. The browser retains the initial
percentage and spinner while refinement runs, then replaces it with engine-play
results once the batch finishes with at least four completed games. Unfinished
games at 400 turns are censored, not losses. Too few completed games leave the
preliminary result explicitly labeled as such. Terminal results are exact.

Spectator racks are known; future pile order is sampled. Each simulated player's
policy still sees only its own rack, the public table, rack counts and opening
flags. The inner strategic search retains its bounded, simplified rollouts: the
outer forecast follows actual engine decisions without recursively nesting full
engine forecasts inside each decision. This models our engine, not perfect play.
Eight samples are coarse and uncalibrated; even 0% or 100% is not a guarantee.

Policy decisions share an information-only cache and a seed derived from that
information, rather than the revision number. Signed continuations preserve the
common sequence of predicted non-drawing moves and outcomes across requests and
instances. If the next actual move matches that sequence, the forecast reuses its
sampled continuations instead of rerolling them. A draw, different move, or skipped
history restarts evaluation from the resulting position. This also supports
future human positions: evaluate the actual resulting state assuming engine play
resumes, without judging a past move using a later draw.

The viewer caches estimates per game/turn, resumes work in the background, and
keeps the last available percentage visible. Tooltips identify preliminary vs
engine-play estimates, completed samples, refinement progress, and stale turns.
Frequent draws or rapid skipping can prevent refinement from finishing until play
pauses. These estimates are separate from `/analyze` hidden-rack candidate scores.

The process-local decision cache is an optimization, not persistent game storage.
Cold instances may choose different equally ranked or time-limited plans; a move
that differs from the recorded prediction invalidates that forecast continuation.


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
strategic search or full MILP rearrangements. This approximation, the bounded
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
