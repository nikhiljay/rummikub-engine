"""Compare rebased mid/late-game forecasts on independent fixed deals."""

import argparse
import json
import subprocess
import types
from concurrent.futures import ProcessPoolExecutor
from functools import lru_cache
from pathlib import Path
from statistics import mean
from time import monotonic

from rummikub.evaluation import forecast
from rummikub.game import deal, step, winners
from rummikub.policy import _choose, engine_move
from rummikub.probability import fast_move
from rummikub.tokens import read_evaluation


@lru_cache(1)
def baseline():
    module = types.ModuleType("rummikub.baseline_evaluation")
    module.__package__ = "rummikub"
    source = subprocess.check_output(
        ["git", "show", "bb51a7b:engine/rummikub/evaluation.py"], text=True
    )
    exec(compile(source, "baseline_evaluation", "exec"), module.__dict__)
    return module.forecast


def finish_prediction(evaluate, state, revision, cursor=None):
    start = monotonic()
    result = evaluate(
        state, binding=f"bench:{revision}", cursor=cursor, fast=True, seconds=10
    )
    requests = 1
    while result["pending"] and requests < 6:
        result = evaluate(
            state,
            binding=f"bench:{revision}",
            cursor=result["cursor"],
            fast=True,
            seconds=10,
        )
        requests += 1
    return result, monotonic() - start


def trial(seed):
    _choose.cache_clear()
    state = deal(seed)
    # A fixed policy for selecting one position per deal. Neither forecast nor
    # outcome chooses the position. Prefer first late-ish move without a draw.
    for turn in range(160):
        if winners(state):
            return dict(seed=seed, skipped="fast-policy game already finished")
        move = fast_move(state)
        after = step(state, move, False)
        if (
            turn >= 16
            and min(map(len, state.racks)) <= 6
            and move
            and not winners(after)
        ):
            break
        state = after
    else:
        return dict(seed=seed, skipped="no eligible position within turn limit")

    live_move, _ = engine_move(state)
    after = step(state, live_move, False)
    if after.pile != state.pile or winners(after):
        return dict(seed=seed, skipped="live policy drew or finished")

    results = {}
    projected_move = None
    for name, evaluate in (("baseline", baseline()), ("corrected", forecast)):
        first, _ = finish_prediction(evaluate, state, 0)
        result, seconds = finish_prediction(evaluate, after, 1, first["cursor"])
        results[name] = {
            key: result[key] for key in ("probabilities", "stage", "completed")
        } | {"seconds": seconds}
        if name == "corrected":
            projected = read_evaluation(first["cursor"])["projected"]
            if projected:
                raw = next(iter(projected.values()))["move"]
                if raw:
                    projected_move = tuple(tuple(m) for m in raw)

    next_live, _ = engine_move(after)
    projected_after = step(after, projected_move, False)
    live_after = step(after, next_live, False)
    disagreement = projected_after != live_after
    world = after
    for _ in range(100):
        if winners(world):
            break
        world = step(world, engine_move(world)[0], False)
    won = winners(world)
    outcome = [1 / len(won) if i in won else 0 for i in range(4)] if won else None
    for result in results.values():
        p = result["probabilities"]
        result["brier"] = (
            sum((x - y) ** 2 for x, y in zip(p, outcome, strict=True))
            if p is not None and outcome is not None
            else None
        )
    return dict(
        seed=seed,
        checkpoint_turn=turn + 1,
        disagreement=disagreement,
        projected_tiles=len(after.racks[after.turn])
        - len(projected_after.racks[after.turn]),
        live_tiles=len(after.racks[after.turn]) - len(live_after.racks[after.turn]),
        outcome=outcome,
        results=results,
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=20260)
    parser.add_argument("--deals", type=int, default=12)
    parser.add_argument("--workers", type=int, default=3)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    with ProcessPoolExecutor(max_workers=args.workers) as pool:
        rows = []
        for row in pool.map(trial, range(args.seed, args.seed + args.deals)):
            rows.append(row)
            print(json.dumps(row), flush=True)
    paired = [
        row
        for row in rows
        if "results" in row
        and all(res["brier"] is not None for res in row["results"].values())
    ]
    summary = {
        "requested": len(rows),
        "paired": len(paired),
        "disagreements": sum(row["disagreement"] for row in paired),
    }
    for label in ("baseline", "corrected"):
        summary[label] = {
            name: mean(row["results"][label][name] for row in paired)
            if paired
            else None
            for name in ("brier", "seconds")
        }
    output = {
        "summary": summary,
        "rows": rows,
        "note": (
            "Comparison of the original and corrected rebasing logic only. Both "
            "reuse the current rollout code and the same cached live decision. Run "
            "with a generous 10s request budget to target all 64 draws. One observed "
            "live-engine result per selected deal; not a calibration study. "
            "Baseline runs first and warms caches; do not use these timings as "
            "a production latency comparison."
        ),
    }
    print(json.dumps(summary), flush=True)
    if args.output:
        args.output.write_text(json.dumps(output, indent=2) + "\n")


if __name__ == "__main__":
    main()
