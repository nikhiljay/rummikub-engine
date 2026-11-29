"""Paired refinement stability and outcome checks; no calibration claims."""

import json
import subprocess
import types
from dataclasses import asdict
from statistics import mean
from time import monotonic

from rummikub.evaluation import forecast
from rummikub.game import deal, step, winners
from rummikub.policy import engine_move
from rummikub.probability import fast_move


def run(evaluate, state):
    result = {}
    history = []
    start = monotonic()
    for _ in range(20):
        result = evaluate(
            state,
            binding="bench:0",
            fast=True,
            progressive=True,
            cursor=result.get("cursor"),
            seconds=2,
        )
        if result["probabilities"] is not None:
            history.append(
                dict(
                    n=result["completed"],
                    p=result["probabilities"],
                    seconds=monotonic() - start,
                )
            )
        if not result["pending"]:
            break
    swings = [
        max(abs(a - b) for a, b in zip(x["p"], y["p"], strict=True))
        for x, y in zip(history, history[1:], strict=False)
    ]
    return dict(
        history=history, pending=result["pending"], max_swing=max(swings, default=0)
    )


def main():
    old = types.ModuleType("rummikub.baseline_eval")
    old.__package__ = "rummikub"
    exec(
        compile(
            subprocess.check_output(
                ["git", "show", "64f9e4a:engine/rummikub/evaluation.py"], text=True
            ),
            "baseline",
            "exec",
        ),
        old.__dict__,
    )
    rows = []
    for i in range(12):
        seed = 8100 + i
        state = deal(seed)
        for _ in range((8, 16, 24)[i % 3]):
            if winners(state):
                break
            state = step(state, fast_move(state), False)
        if winners(state):
            continue
        predictions = {
            name: run(fn, state)
            for name, fn in (("before", old.forecast), ("after", forecast))
        }
        world = state
        for _ in range(120):
            if winners(world):
                break
            move, _ = engine_move(world)
            world = step(world, move, False)
        won = winners(world)
        outcome = [1 / len(won) if p in won else 0 for p in range(4)] if won else None
        for p in predictions.values():
            p["brier"] = (
                sum(
                    (a - b) ** 2
                    for a, b in zip(p["history"][-1]["p"], outcome, strict=True)
                )
                if outcome and not p["pending"]
                else None
            )
        rows.append(
            dict(
                seed=seed, state=asdict(state), predictions=predictions, outcome=outcome
            )
        )
        summary = {
            name: dict(
                brier=mean(
                    r["predictions"][name]["brier"]
                    for r in rows
                    if r["predictions"][name]["brier"] is not None
                ),
                mean_max_swing=mean(r["predictions"][name]["max_swing"] for r in rows),
                first_seconds=mean(
                    r["predictions"][name]["history"][0]["seconds"] for r in rows
                ),
            )
            for name in ("before", "after")
        }
        print(seed, summary, flush=True)
        json.dump(
            dict(
                rows=rows,
                summary=summary,
                note="12 predefined seeds 8100-8111; checkpoints 8/16/24 fast-policy turns. Actual engine outcomes on fixed pile. Small diagnostic, not calibrated probability ground truth. Baseline warms caches before revised estimator; timing is not a cold comparison.",
            ),
            open("benchmarks/refinement-accuracy.json", "w"),
            indent=2,
        )


if __name__ == "__main__":
    main()
