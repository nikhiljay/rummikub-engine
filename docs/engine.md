Interactive API schema: http://localhost:8000/docs. POST `/analyze` accepts table melds, own rack, four rack counts, four opening flags, current player index, pile count, sample count and seed. Returns ranked moves and four simulated probabilities per candidate, plus completed/censored rollout counts. `null` move means draw/pass. Tile IDs: color * 13 + value - 1 (colors 0–3, values 1–13); 52 is joker.

## Implemented

- Exact exhaustive final-layout enumeration with duplicate tiles, runs, groups, and up to two jokers. No candidate pruning; exponential reference implementation.
- Four-player immutable state, shuffled deals, clockwise turns, draws, opening melds, greedy tile-count and point policies.
- Uniform hidden rack/pile sampling without replacement, common sampled worlds across candidates, terminal rollouts and ranked own-win estimates.
- FastAPI contract and deterministic tests.

## Rules and assumptions

106 tiles, 14 tiles per player. Opening requires at least 30 points entirely from rack; existing table remains unchanged on the opening turn. Jokers score their represented value. After opening, table jokers can be rearranged freely, but every table tile must remain on the table. This is a declared permissive variant, not an implementation of every edition's joker retrieval restrictions. No wrapping runs. A draw ends the turn; voluntary draws are allowed. Empty rack wins immediately. Four consecutive passes with an empty pile end the game; lowest rack penalty wins, ties split credit; jokers cost 30.

Estimates are simulated, not calibrated human win probabilities. They assume uniform hidden tiles and greedy opponents, ignore historical evidence, and use perfect-information-free greedy rollout moves (each player uses only their own rack and public table). Estimates exclude censored rollouts and report their count. Selecting the best estimate introduces selection bias. No confidence interval or proven strategic advantage yet.

## Solver evaluation and next steps

[rummikub_solver](https://rummikub-solver.readthedocs.io/en/stable/) provides CVXPY MILP with HiGHS and other backends. It optimizes immediate plays and omits certain redundant joker sets, so is a good future fast baseline/candidate adapter, not a drop-in exhaustive strategic action enumerator.

[DP research](https://arxiv.org/abs/1604.07553) offers a rank-based alternative. [RummySolver](https://github.com/vxirau/RummySolver) is another integration candidate. Neither has been installed or runtime-benchmarked here. The current independent exhaustive implementation is the correctness oracle for future acceleration.

Large real-game tables can be intractable with this reference generator. Do not expose this synchronous API publicly: it has no execution deadline, authentication, or job queue. Full-game speed/win-rate/calibration benchmarks, MILP adapter, independent solver cross-checks, and Next.js bar chart remain unfinished. Before claiming a strategic gain, run paired seeded deals with seat rotation, held-out outcome calibration (Brier score/reliability bins), runtime distributions, and confidence intervals against both greedy policies. Keep fitting and evaluation seeds separate.

Future layers: bounded solver workers; history-conditioned beliefs; information-set MCTS; self-play networks. Camera recognition should emit the same structured position with confidence and require human correction before analysis.

## Interactive simulation

`POST /games` accepts `players` (2–8) and `seed`. `POST /games/{id}/step` accepts the current `revision` to prevent duplicate turns. Clients carry signed snapshots that expire after 24 hours. A capped local cache supports older local clients; production does not depend on it. The simulation viewer is `/`; the earlier four-player analysis screen remains at `/analyze`.

2–4 players use 106 tiles; 5–8 use 212. Everyone receives 14. The declared variant permits at most two jokers in a meld. Turns and blocked-game termination adapt to player count. A SciPy/HiGHS MILP maximizes tile count with a two-second solve budget. Every table tile must stay on the table; opening plays meet 30 rack-only points. A feasible time-limited result is explicitly labeled, and missing incumbents draw. This optimizes immediate tile count, not probability of winning. All racks are shown to the spectator, but the policy only receives its own rack and table as solver inputs.

The simulation has no user accounts or saved-game database. Signed snapshots allow safe stateless replay; reusing a snapshot forks the simulation. Strategic whole-game play and calibrated probabilities remain future work.

## Vercel

The root `vercel.json` deploys `web/` and `engine/` together. Only Next.js is publicly routed; its `ENGINE_URL` binding calls Python privately. `GAME_STATE_SECRET` must be configured separately in Production and Preview; never commit its value. The browser sends each signed snapshot back with the next turn, so cold starts and instance changes do not lose a game. Snapshots contain the draw pile and are not encrypted: this is a spectator simulator, not a competitive hidden-information service.

The personal Vercel project is `rummikub-engine`, connected to `nikhiljay/rummikub-engine`; pushes to `main` publish production. Keep the project Root Directory unset so both services build. Use `vercel deploy --prod` from the repository root for manual deployment.

### Spectator win estimates

`POST /games/{id}/probabilities` accepts the signed snapshot and revision. It runs
64 simulations with all visible racks fixed and the remaining draw order shuffled.
The lightweight rollout policy forms rack melds and extends table melds; it does
not perform the full rearrangements used by the live MILP player. Estimates are
uncalibrated, conditional on completed rollouts, and split tied wins equally.
Unfinished rollouts are reported separately, never counted as losses. These are
spectator estimates, not the hidden-rack candidate analysis at `/analyze`.

The viewer loads estimates independently of playback and caches them per game and
turn. Estimates finish in the background even while turns advance. The latest available
percentage stays visible during updates; its source turn is shown in the tooltip.
