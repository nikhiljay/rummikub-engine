"""Paired deal/seat smoke benchmark; not a statistically powered strength claim.

Run from engine: uv run python -m benchmarks.strategic --seeds 2 --players 2
"""

import argparse
import json
from statistics import mean
from time import monotonic

from rummikub.game import deal, step, winners
from rummikub.search import choose_strategic
from rummikub.solver import choose


def run(seeds, players, samples, seconds):
    records = []
    timings = []
    predictions = []
    changed = 0
    censored = 0
    example = None
    start = monotonic()
    for seed in range(seeds):
        initial = deal(1000 + seed, players)
        for seat in range(players):
            pair = {}
            for mode in ("greedy", "strategic"):
                state = initial
                forecast = None
                for turn in range(400):
                    won = winners(state)
                    if won:
                        credit = 1 / len(won) if seat in won else 0
                        pair[mode] = credit
                        if forecast is not None:
                            predictions.append((forecast, credit))
                        break
                    baseline, _ = choose(state, time_limit=0.6)
                    move = baseline
                    if mode == "strategic" and state.turn == seat:
                        move, info = choose_strategic(
                            state, seed=turn, samples=samples, seconds=seconds
                        )
                        timings.append(info["elapsed"])
                        if info.get("probabilities") and forecast is None:
                            forecast = info["probabilities"][seat]
                        if move != baseline:
                            changed += 1
                            if example is None:
                                example = dict(
                                    seed=1000 + seed,
                                    seat=seat,
                                    turn=turn,
                                    rack=state.racks[seat],
                                    table=state.table,
                                    greedy=baseline,
                                    strategic=move,
                                    decision=info,
                                )
                    state = step(state, move, False)
                else:
                    censored += 1
                    pair[mode] = None
            records.append(dict(seed=1000 + seed, seat=seat, **pair))
            print(json.dumps(records[-1]), flush=True)
    complete = [
        r for r in records if r["greedy"] is not None and r["strategic"] is not None
    ]
    return dict(
        config=dict(seeds=seeds, players=players, samples=samples, seconds=seconds),
        pairs=len(complete),
        censored_games=censored,
        greedy_win_credit=mean(r["greedy"] for r in complete) if complete else None,
        strategic_win_credit=mean(r["strategic"] for r in complete)
        if complete
        else None,
        mean_decision_seconds=mean(timings),
        max_decision_seconds=max(timings),
        changed_decisions=changed,
        selected_forecast_brier=mean((p - y) ** 2 for p, y in predictions)
        if predictions
        else None,
        forecast_count=len(predictions),
        example=example,
        records=records,
        elapsed=monotonic() - start,
        note="Small paired smoke benchmark, not evidence of strength or calibrated probabilities. Selected forecasts use simplified rollouts and differ from the live opponent policy.",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--seeds", type=int, default=2)
    parser.add_argument("--players", type=int, default=2)
    parser.add_argument("--samples", type=int, default=12)
    parser.add_argument("--seconds", type=float, default=2)
    parser.add_argument("--output", default="benchmarks/strategic-smoke.json")
    args = parser.parse_args()
    result = run(args.seeds, args.players, args.samples, args.seconds)
    with open(args.output, "w") as stream:
        json.dump(result, stream, indent=2)
    print(
        json.dumps(
            {k: v for k, v in result.items() if k not in ("example", "records")}
        ),
        flush=True,
    )
