"""Paired late-game diagnostic against actual engine continuations.

Positions are selected by a fixed fast-policy rule, before observing winners.
This small fixed-pile suite is not a calibration certificate.
"""

import argparse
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


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--seed", type=int, default=920)
    args = parser.parse_args()
    old = types.ModuleType("rummikub.baseline_evaluation")
    old.__package__ = "rummikub"
    source = subprocess.check_output(
        ["git", "show", "c8ccac0:engine/rummikub/evaluation.py"], text=True
    )
    exec(compile(source, "baseline_evaluation", "exec"), old.__dict__)
    rows = []
    for seed in range(args.seed, args.seed + 8):
        state = deal(seed)
        for turn in range(160):
            if winners(state) or (turn >= 8 and min(map(len, state.racks)) <= 3):
                break
            state = step(state, fast_move(state), False)
        if winners(state):
            continue
        row = dict(seed=seed, position=asdict(state), predictions={})
        for name, evaluate in (("old", old.forecast), ("new", forecast)):
            start = monotonic()
            result = evaluate(state, binding="bench:0", fast=True)
            requests = 1
            while result["pending"] and requests < 5:
                result = evaluate(
                    state, binding="bench:0", fast=True, cursor=result["cursor"]
                )
                requests += 1
            row["predictions"][name] = dict(
                probabilities=result["probabilities"],
                completed=result["completed"],
                seconds=monotonic() - start,
                requests=requests,
                stage=result["stage"],
            )
        world = state
        for _played in range(80):
            if winners(world):
                break
            move, _ = engine_move(world)
            world = step(world, move, False)
        won = winners(world)
        row["outcome"] = (
            [1 / len(won) if p in won else 0 for p in range(4)] if won else None
        )
        row["engine_turns"] = _played
        for prediction in row["predictions"].values():
            p = prediction["probabilities"]
            prediction["brier"] = (
                sum((x - y) ** 2 for x, y in zip(p, row["outcome"], strict=True))
                if p and won
                else None
            )
        rows.append(row)
        print(json.dumps({k: v for k, v in row.items() if k != "position"}), flush=True)
        output = dict(
            rows=rows,
            summary={
                name: dict(
                    brier=mean(
                        r["predictions"][name]["brier"]
                        for r in rows
                        if r["predictions"][name]["brier"] is not None
                    ),
                    mean_seconds=mean(r["predictions"][name]["seconds"] for r in rows),
                )
                for name in ("old", "new")
            },
            note="Eight held-out seeds, four players, late-game selection via fast policy. Actual live-engine continuation on the fixed original pile. Small diagnostic; caches warmed, no confidence claim or calibration guarantee.",
        )
        with open(f"benchmarks/spectator-results-{args.seed}.json", "w") as stream:
            json.dump(output, stream, indent=2)


if __name__ == "__main__":
    main()
