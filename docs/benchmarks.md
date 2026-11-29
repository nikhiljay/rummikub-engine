# Engine benchmarks — 2026-11-27

The current search uses cached rollout plans, run splits, joker reuse, shared
hidden worlds and a paired-evidence threshold before abandoning the greedy
candidate. Both move search and spectator estimates have one-second **soft**
budgets. They are not guaranteed deadlines or proof of optimal play.

## Method

Each deal is first played by all-greedy bots, then replayed with the strategic
bot in every seat. Opponents use the actual MILP tile-count policy with a two-second
solver limit, not the approximate rollout policy. Ties split win credit. Games
still unfinished at 400 turns are censored, not counted as losses. None of the
reported campaigns censored a game.

The primary comparison gives both policies the same solver configuration
(`presolve=False`), so gains cannot be attributed simply to fixing the opponent's
solver timeout. Search requests up to 64 shared worlds within one second and
retains greedy unless at least eight comparisons complete and the estimated gain
exceeds both 3 percentage points and one paired standard error. This selection
heuristic is not a formal significance test.

Confidence intervals resample whole deals (5,000 bootstrap replicates), preserving
correlation between seats. These intervals cover deal variation in these runs;
they do not establish strength against humans or other rules/policies. They are
not adjusted for comparisons across multiple development campaigns.

Measured locally on an Apple M5 Max with 48 GiB RAM, Python 3.13.12 and SciPy
1.18.1. Each campaign used six worker processes; some campaigns overlapped.
Wall-clock budgets make moves, completed samples and timing hardware/load dependent,
even with fixed seeds. Development seeds 2000–2005 were separate from evaluation.

## Results

The primary matched-solver four-player run shows an advantage in this setup; the two-player result remains inconclusive. Other configurations gave mixed results, so this is not evidence of universal superiority.

| Campaign | Players | Paired games / deals | Strategic / greedy win rate | Gain, 95% interval (pp) | Mean / p95 / max seconds |
|---|---:|---:|---:|---:|---:|
| [Matched solver, final](../engine/benchmarks/matched-two-player.json) | 2 | 80 / 40 | 52.5% / 50.0% | +2.5 [-7.5, +12.5] | 0.49 / 1.00 / 1.04 |
| [Matched solver, final](../engine/benchmarks/matched-four-player.json) | 4 | 96 / 24 | 33.3% / 25.0% | +8.3 [+3.1, +13.5] | 0.45 / 1.00 / 1.13 |
| [Final vs older greedy](../engine/benchmarks/final-two-player.json) | 2 | 80 / 40 | 52.5% / 50.0% | +2.5 [-7.5, +12.5] | 0.50 / 1.00 / 1.06 |
| [Final vs older greedy](../engine/benchmarks/final-four-player.json) | 4 | 96 / 24 | 24.0% / 25.0% | -1.0 [-7.3, +6.2] | 0.50 / 1.00 / 2.12 |
| [Before latency fix](../engine/benchmarks/heldout-two-player.json) | 2 | 80 / 40 | 52.5% / 50.0% | +2.5 [-7.5, +12.5] | 0.59 / 1.00 / 25.15 |
| [Before latency fix](../engine/benchmarks/heldout-four-player.json) | 4 | 96 / 24 | 28.1% / 25.0% | +3.1 [-4.2, +10.4] | 0.60 / 1.00 / 12.09 |

These six campaigns contain 720 complete games, including the all-greedy reference games. The primary final matched comparisons contain 240 games: 176 paired seat comparisons across 64 independent deals. Do not treat seats from the same deal as independent samples.

## Latency regression

A dense-table fixture reproduced a solver setup overrun: a requested 0.4-second
solve took 6.18 seconds and found no move with presolve enabled. With presolve
disabled, the same position solved optimally in 0.21 seconds, playing 19 tiles.
These are measured examples, not a universal speed guarantee. Earlier evaluation
runs saw strategic decisions as slow as 25.15 seconds; final maxima are above.

Fixture: `engine/benchmarks/fixtures/dense-table.json`. Replay from `engine/`:

```sh
uv run python -m benchmarks.latency
```

Probability estimates previously ran 64 simulations without a wall-time budget.
They now request up to 32 and stop between rollout turns at a one-second soft
budget. Completed, censored and unattempted counts remain explicit. This trades
sampling precision for responsiveness; unfinished games never become fake losses.

## Hosted latency check

Three seeded four-player starting positions were checked on production before and
after deployment. The sampled turn at seed 1 fell from 3.75s to 1.33s round trip.
The other two had only one candidate and stayed around 0.4s. Probability updates
fell from 4.40–4.73s to 1.23–1.31s. Raw measurements are in
`engine/benchmarks/live-before-full.json` and `live-after.json`. This small probe
is not a production latency distribution.

Vercel completed only three paired worlds for the sampled turn, below the eight
required to switch away from greedy. Spectator estimates completed 13–15 games.
The local machine completed more simulations within the same budget. Therefore
the local four-player win-rate gain is **not yet verified on hosted compute**.
The conservative fallback preserves responsiveness but may give up search
strength when the server cannot complete enough comparisons.

## Forecast quality

`engine/benchmarks/calibration-results.json` contains Brier scores and five
reliability bins. These use the first available selected-move forecast in each
game. They are diagnostic, have selection bias and correlated seats, and are not
a calibration test of the visible-rack spectator badges. In the matched four-player
run, Brier error was 0.259 versus 0.240 for a constant 25% forecast on the same
games (lower is better). The forecasts are not calibrated; better move selection
does not establish accurate absolute win percentages.

## Reproduce

From `engine/`:

```sh
uv run python -m benchmarks.league --start 9000 --seeds 24 --players 4 --workers 6 --output benchmarks/matched-four-player.json
uv run python -m benchmarks.league --start 10000 --seeds 40 --players 2 --workers 6 --output benchmarks/matched-two-player.json
uv run python -m benchmarks.calibration benchmarks/matched-four-player.json benchmarks/matched-two-player.json
uv run python -m benchmarks.live --output benchmarks/live-after.json
```

The `matched-*` files are the primary final comparisons. `final-*` keeps the final
search against the older greedy solver configuration; `heldout-*` predates the
presolve fix; `dev-*` records the development checks. All raw records are retained,
including losses and latency outliers. Do not pool different versions into one
strength claim. Future tuning should use new evaluation seeds.


## Engine-policy refinement — 2026-11-28

Spectator estimates now refine by playing the actual engine policy at every
future turn. `engine/benchmarks/refinement.py` probes three seeded positions,
retaining incomplete runs explicitly and recording time per continuation request.
Run `uv run python -m benchmarks.refinement` from `engine/` for raw results in
`engine/benchmarks/engine-refinement.json`. Each probe allows at most 30 requests;
it is a latency check, not a strength or calibration benchmark.

The live policy now derives its random seed from the player's information and
reuses cached decisions across live play and forecasts. The earlier win-rate
results predate that seed change and must not be presented as a fresh measurement
of this revision. Regression tests cover expected-move consistency with shared
draw samples, probability loss after declining an immediate win, signed resume,
cache loss, and separation of player information from spectator knowledge.

Local probe results (four players, eight engine games requested):

| Seed | Compute time | Engine games completed | Finished refinement |
|---:|---:|---:|---|
| 1 | 4.35s | 8/8 | Yes |
| 42 | 65.25s | 5/8 | No |
| 1000 | 63.29s | 4/8 | No |

These timings exclude network and polling delays. Incomplete cases stopped at the
30-request benchmark cap; the UI can continue them. Full-engine forecasts can
take over a minute, especially after draws create different continuations. The
preliminary estimate is deliberately labeled and stays visible during refinement.


### Consistency correction — 2026-11-28

The viewer no longer displays simplified preliminary percentages or carries an
old position's number into a new position. Live steps accept the authenticated
forecast plan, avoiding a different plan being chosen by a cold server. Prefix
reuse now covers multiple intervening predicted turns. Regression tests include
live API execution with an empty policy cache, signed-plan validation, multi-turn
reuse, and draw invalidation. The earlier refinement probe describes the previous
preliminary-estimate UI; it remains as historical timing evidence. Initial loading
now lasts until the engine batch completes. The engine is still bounded and
approximate, not proven optimal.


### Interactive forecast latency correction — 2026-11-28

The badge now uses the live engine for the next move and fast restricted rollouts
for the continuation. Full-engine rollout batches remain an offline option.
`engine/benchmarks/interactive-forecast.json` records seeds 1, 42 and 1000 with
2, 4 and 8 players: all nine positions completed eight games in one request,
0.181–1.203 seconds locally. The live policy cache was cleared between positions;
rollout caches were warm after the first position. These are initial-position
latency measurements, not evidence of calibration or engine strength.

Two further positions after 24 fast-policy turns finished in one request: 1.003s
with 45 table tiles (four players), and 0.298s with 12 table tiles (eight players).


### Spectator tactical checks and sampling — 2026-11-28

The interactive estimator now targets 64 games, requires at least eight, checks
imminent winning rearrangements, and applies a two-outcome symmetric prior.
An exploratory set (seeds 900–907) exposed a missed four-tile immediate win;
`spectator-development-v1.json` retains that intermediate three-tile-check result.
The final rack threshold is eight tiles, within the next round only.

A separate fixed suite, seeds 920–927, compared predictions against actual live
engine continuations on each original draw pile. Mean multiclass Brier score
(lower is better, range 0–2) fell from 0.9766 to 0.3906. The eight late-game
positions were selected using a fixed fast-policy rule before observing winners.
This is a small tactical diagnostic, not a calibration claim; two individual
positions got worse. Prediction timing in this paired test favors the new version
because the baseline warms the engine cache. Results and positions are retained
in `engine/benchmarks/spectator-results-920.json`; reproduce with
`uv run --directory engine python -m benchmarks.spectator --seed 920`.

A separate latency probe cleared the live-policy cache per position: nine initial
positions (2/4/8 players, seeds 1/42/1000) plus the dense-table regression all
returned in one request, 0.377–2.005s, completing 40–64 simulations. Lower-level
caches may be warm. See `engine/benchmarks/spectator-latency-v2.json`.

### Cold rollout throughput and coherent continuation — 2026-11-29

A fixed suite of nine initial deals (2, 4, and 8 players, seeds 42, 1042, 2042)
compared commit `bb51a7b` with the indexed borrowed-tile search and reduced
continuation serialization. Each measurement used a fresh process and the
same dependency versions. The 30-second budget is only a way to let all
64 samples complete for the comparison.

| Measurement | Baseline | New |
|---|---:|---:|
| Mean simulations completed in the 2-second request | 33.3 | 61.2 |
| Mean runtime at 64 completed simulations | 3.664s | 1.842s |
| Positions reaching all 64 within the 2-second request | 0/9 | 6/9 |

For all nine positions, the fixed-64 probability vectors matched exactly.
The speedup allows more samples within the same request budget; it does not
by itself show better-calibrated odds or stronger live play. These timings
are local and exclude transport. See `engine/benchmarks/forecast-throughput-20261129.json`.

From the repository root, with engine dependencies installed:

```sh
mkdir -p /tmp/rummikub-bb51a7b
git archive bb51a7b engine | tar x -C /tmp/rummikub-bb51a7b
cd engine
uv run python -m benchmarks.forecast_throughput \
  --baseline-dir /tmp/rummikub-bb51a7b/engine
```

The continuation now checks whether the engine's next decision agrees with
the simulation's recorded projected decision before carrying an estimate
forward. A divergent decision requires a new estimate. An authenticated
game-ending move returns an exact result with no simulated samples.

A separate diagnostic selected one mid/late-game checkpoint per deal in 12
four-player deals, seeds 20260–20271, before observing outcomes. Both versions
used the current fast rollout implementation, 64 simulations, and the same
cached root engine decision. The live and projected next states differed in
8/12 cases (including cases where tile count agreed but layout differed). Mean
multiclass Brier score was nearly unchanged: 0.6278 baseline, 0.6281 corrected.
The corrected estimate did better on seed 20267 (0.3882 → 0.0007) and worse
on seed 20268 (0.6447 → 1.1430). The change corrects what the odds are
conditioned on, not the approximation of all later moves. A single observed
outcome per checkpoint, short fixed seed range, and a time-bounded reference
policy do not establish calibration. See `engine/benchmarks/continuation-20260.json`;
reproduce with `uv run python -m benchmarks.continuation` from `engine/`.


### Progressive estimate audit — 2026-11-29

Refinement adds Monte Carlo samples, not search depth. The first published batch
now contains 32 games rather than eight, with cumulative targets 64/128/256.
All players' next turns use the live engine, with decisions shared across sampled
draw orders and retained in signed continuations. Later turns still use the fast
approximate policy. This reduces early sampling noise; it does not establish
optimal-play probabilities.

Two fixed four-player suites compare commit `64f9e4a` against this revision.
Positions are selected after 8/16/24 fast-policy turns, before observing outcomes.
Each reference outcome follows the live engine on the original draw pile.

| Suite | Positions | Mean largest update (before → after) | Multiclass Brier (before → after) |
|---|---:|---:|---:|
| Initial, seeds 8100–8111 | 12 | 12.46 → 6.51 pp | 0.7294 → 0.7105 |
| Independent, seeds 8200–8235 | 36 | 12.89 → 7.25 pp | 0.6503 → 0.6628 |

Lower Brier is better. The independent result is slightly worse: **no accuracy
improvement is established**. One outcome per position and a bounded reference
engine cannot certify calibration. More samples reduce sampling noise but do not
remove continuation-policy bias. The first suite improved in seven cases and
worsened in five. All 36 independent positions completed both forecasts and the
reference game. Raw histories and states are retained in `refinement-accuracy.json`
and `refinement-validation.json` under `engine/benchmarks/`. Three parallel
workers and baseline-first cache warming make their timing unsuitable for latency
comparisons.

A separate nine-position initial-response probe (2/4/8 players, seeds 1/42/1000)
cleared the live decision cache between positions. First numeric results took
0.40–4.07 seconds locally across one or two requests, excluding network/polling.
Lower-level caches may be warm. See `refinement-first-latency.json`. The previous
position's bars remain muted while the new estimate is pending.

The screenshot fixture `fixtures/user-position-2026-11-29.json` conserves all
106 tiles and explicitly excludes a red eight from Player 3's rack. The unknown
pile order is reconstructed canonically and randomized for forecasts. At 256
samples Player 4 rises from roughly 15% to 20%; this is not a verified true win
probability. A full-engine eight-game probe took about a minute and is too small
to serve as probability ground truth. All three screenshot results are retained
as `user-position-before.json`, `user-position-after.json`, and
`user-position-full-engine.json`.

Reproduce from the repository root:

```sh
uv run --directory engine python -m benchmarks.refinement_accuracy
uv run --directory engine python -m benchmarks.refinement_validation
```
