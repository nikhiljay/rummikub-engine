"""Cold forecast timing with a fixed sample count and production time budget."""

import argparse
import json
import os
import subprocess
import sys
from pathlib import Path
from statistics import mean
from time import monotonic


def worker(players, seed, budget):
    from rummikub.evaluation import forecast
    from rummikub.game import deal

    start = monotonic()
    result = forecast(
        deal(seed, players), binding="throughput:0", seconds=budget, fast=True
    )
    print(
        json.dumps(
            {
                key: result[key]
                for key in (
                    "stage",
                    "completed",
                    "censored",
                    "pending",
                    "probabilities",
                )
            }
            | {"seconds": monotonic() - start}
        )
    )


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--baseline-dir", type=Path)
    parser.add_argument("--output", type=Path)
    parser.add_argument("--worker", nargs=3)
    args = parser.parse_args()
    if args.worker:
        players, seed, budget = args.worker
        worker(int(players), int(seed), float(budget))
        return

    if args.baseline_dir is None:
        parser.error("--baseline-dir must point to the baseline engine checkout")
    versions = {"baseline": args.baseline_dir, "current": Path.cwd()}
    rows = []
    for players in (2, 4, 8):
        for seed in (42, 1042, 2042):
            for budget in (2.0, 30.0):
                results = {}
                order = list(versions)
                if (players + seed + int(budget / 2)) % 2:
                    order.reverse()
                for name in order:
                    env = os.environ | {
                        "PYTHONPATH": str(versions[name].resolve()),
                        "OPENBLAS_NUM_THREADS": "1",
                    }
                    result = subprocess.check_output(
                        [
                            sys.executable,
                            str(Path(__file__).resolve()),
                            "--worker",
                            str(players),
                            str(seed),
                            str(budget),
                        ],
                        cwd=versions[name],
                        env=env,
                        text=True,
                    )
                    results[name] = json.loads(result)
                row = dict(players=players, seed=seed, budget=budget, results=results)
                print(json.dumps(row), flush=True)
                rows.append(row)

    summary = {}
    for budget in (2.0, 30.0):
        summary[str(budget)] = {
            name: {
                key: mean(
                    row["results"][name][key] for row in rows if row["budget"] == budget
                )
                for key in ("completed", "seconds")
            }
            for name in versions
        }
    print(json.dumps(summary), flush=True)
    if args.output:
        args.output.write_text(
            json.dumps(dict(summary=summary, rows=rows), indent=2) + "\n"
        )


if __name__ == "__main__":
    main()
