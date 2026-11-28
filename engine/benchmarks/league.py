"""Paired seat-rotated evaluation, with deal-clustered uncertainty.

Development and held-out seed ranges must be disjoint. All games use actual
MILP greedy opponents, rather than the approximate rollout opponent.
"""

import argparse
import json
from concurrent.futures import ProcessPoolExecutor, as_completed
from random import Random
from statistics import mean
from time import monotonic

from rummikub.game import deal, step, winners
from rummikub.search import choose_strategic
from rummikub.solver import choose


def play(args):
    seed, players, seat, samples, seconds, confidence, greedy_presolve = args
    state = deal(seed, players)
    times = []
    completed = []
    changed = 0
    forecast = None
    for turn in range(400):
        won = winners(state)
        if won:
            credit = [1 / len(won) if i in won else 0 for i in range(players)]
            return dict(
                seed=seed,
                seat=seat,
                credit=credit,
                turns=turn,
                times=times,
                completed=completed,
                changed=changed,
                forecast=forecast,
            )
        if state.turn == seat:
            move, info = choose_strategic(
                state,
                seed=turn,
                samples=samples,
                seconds=seconds,
                confidence=confidence,
            )
            times.append(info["elapsed"])
            if info.get("probabilities"):
                completed.append(info["completed"])
                if forecast is None:
                    forecast = info["probabilities"][seat]
                changed += info.get("gain", 0) > 0
        else:
            move, _ = choose(state, time_limit=2.0, presolve=greedy_presolve)
        state = step(state, move, False)
    return dict(
        seed=seed,
        seat=seat,
        credit=None,
        turns=400,
        times=times,
        completed=completed,
        changed=changed,
        forecast=forecast,
    )


def percentile(values, fraction):
    return sorted(values)[int((len(values) - 1) * fraction)] if values else None


def summary(records, players):
    baseline = {r["seed"]: r for r in records if r["seat"] == -1}
    paired = [
        r
        for r in records
        if r["seat"] >= 0
        and r["credit"] is not None
        and baseline.get(r["seed"], {}).get("credit") is not None
    ]
    seeds = sorted({r["seed"] for r in paired})
    deltas = [
        mean(
            r["credit"][r["seat"]] - baseline[seed]["credit"][r["seat"]]
            for r in paired
            if r["seed"] == seed
        )
        for seed in seeds
    ]
    rng = Random(12345)
    boot = (
        [mean(rng.choices(deltas, k=len(deltas))) for _ in range(5000)]
        if deltas
        else []
    )
    times = [t for r in paired for t in r["times"]]
    forecasts = [
        (r["forecast"], r["credit"][r["seat"]])
        for r in paired
        if r["forecast"] is not None
    ]
    return dict(
        players=players,
        completed_pairs=len(paired),
        independent_deals=len(seeds),
        censored_games=sum(r["credit"] is None for r in records),
        strategic_win_credit=mean(r["credit"][r["seat"]] for r in paired)
        if paired
        else None,
        greedy_win_credit=mean(baseline[r["seed"]]["credit"][r["seat"]] for r in paired)
        if paired
        else None,
        paired_gain=mean(deltas) if deltas else None,
        deal_bootstrap_95=[percentile(boot, 0.025), percentile(boot, 0.975)],
        decision_mean=mean(times) if times else None,
        decision_p50=percentile(times, 0.5),
        decision_p95=percentile(times, 0.95),
        decision_max=max(times, default=None),
        decisions=len(times),
        changed_decisions=sum(r["changed"] for r in paired),
        mean_completed_worlds=mean(n for r in paired for n in r["completed"])
        if any(r["completed"] for r in paired)
        else None,
        brier=mean((p - y) ** 2 for p, y in forecasts) if forecasts else None,
        forecast_count=len(forecasts),
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--start", type=int, required=True)
    parser.add_argument("--seeds", type=int, default=12)
    parser.add_argument("--players", type=int, default=2)
    parser.add_argument("--samples", type=int, default=64)
    parser.add_argument("--seconds", type=float, default=1.0)
    parser.add_argument("--confidence", type=float, default=1.0)
    parser.add_argument("--workers", type=int, default=4)
    parser.add_argument(
        "--greedy-presolve", action=argparse.BooleanOptionalAction, default=False
    )
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    jobs = [
        (
            seed,
            args.players,
            seat,
            args.samples,
            args.seconds,
            args.confidence,
            args.greedy_presolve,
        )
        for seed in range(args.start, args.start + args.seeds)
        for seat in range(-1, args.players)
    ]
    records = []
    start = monotonic()
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        futures = [pool.submit(play, job) for job in jobs]
        for future in as_completed(futures):
            records.append(future.result())
            if len(records) % (args.players + 1) == 0:
                print(
                    json.dumps(
                        dict(
                            done=len(records),
                            total=len(jobs),
                            elapsed=round(monotonic() - start),
                        )
                    ),
                    flush=True,
                )
    result = dict(
        config=vars(args),
        summary=summary(records, args.players),
        records=records,
        note="Paired baseline with seat rotation. Confidence interval bootstraps whole deals, not correlated seats. Uncalibrated selected forecasts. Wall budgets make results hardware dependent.",
    )
    with open(args.output, "w") as stream:
        json.dump(result, stream, indent=2)
    print(json.dumps(result["summary"]), flush=True)
