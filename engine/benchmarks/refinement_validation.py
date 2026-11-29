"""Independent outcome validation using the same paired diagnostic protocol."""

import json
from concurrent.futures import ProcessPoolExecutor, as_completed
from dataclasses import asdict
from statistics import mean

from .refinement_accuracy import run


def trial(seed):
    import subprocess
    import types

    from rummikub.evaluation import forecast
    from rummikub.game import deal, step, winners
    from rummikub.policy import engine_move
    from rummikub.probability import fast_move

    old = types.ModuleType("rummikub.baseline_eval")
    old.__package__ = "rummikub"
    source = subprocess.check_output(
        ["git", "show", "64f9e4a:engine/rummikub/evaluation.py"], text=True
    )
    exec(compile(source, "baseline", "exec"), old.__dict__)
    state = deal(seed)
    for _ in range((8, 16, 24)[seed % 3]):
        if winners(state):
            return dict(seed=seed, skipped="terminal before checkpoint")
        state = step(state, fast_move(state), False)
    if winners(state):
        return dict(seed=seed, skipped="terminal at checkpoint")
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
    outcome = [1 / len(won) if i in won else 0 for i in range(4)] if won else None
    for p in predictions.values():
        p["brier"] = (
            sum(
                (a - b) ** 2
                for a, b in zip(p["history"][-1]["p"], outcome, strict=True)
            )
            if outcome and not p["pending"]
            else None
        )
    return dict(
        seed=seed, state=asdict(state), predictions=predictions, outcome=outcome
    )


def main():
    rows = []
    with ProcessPoolExecutor(max_workers=3) as pool:
        tasks = [pool.submit(trial, seed) for seed in range(8200, 8236)]
        for task in as_completed(tasks):
            rows.append(task.result())
            paired = [
                r
                for r in rows
                if "predictions" in r
                and all(p["brier"] is not None for p in r["predictions"].values())
            ]
            summary = (
                {
                    name: dict(
                        brier=mean(r["predictions"][name]["brier"] for r in paired),
                        mean_max_swing=mean(
                            r["predictions"][name]["max_swing"] for r in paired
                        ),
                    )
                    for name in ("before", "after")
                }
                if paired
                else {}
            )
            print(len(rows), summary, flush=True)
            json.dump(
                dict(
                    rows=sorted(rows, key=lambda r: r["seed"]),
                    summary=summary,
                    note="Independent seeds 8200-8235; fixed 8/16/24-turn checkpoints. Three local processes. Engine outcomes on original piles, not ground-truth probabilities. Terminal checkpoint positions excluded explicitly. Caches and parallel contention make timing unsuitable for latency claims.",
                ),
                open("benchmarks/refinement-validation.json", "w"),
                indent=2,
            )


if __name__ == "__main__":
    main()
