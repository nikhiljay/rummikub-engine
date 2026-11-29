"""Measure progressive engine forecasts, retaining incomplete runs explicitly."""

import json
from time import monotonic

from rummikub.evaluation import forecast
from rummikub.game import deal
from rummikub.policy import _choose


def main():
    runs = []
    for seed in (1, 42, 1000):
        _choose.cache_clear()
        state = deal(seed, 4)
        cursor = None
        start = monotonic()
        rows = []
        for _ in range(30):
            t = monotonic()
            result = forecast(
                state, binding=f"probe-{seed}:0", cursor=cursor, initialize_only=True
            )
            cursor = result["cursor"]
            rows.append(
                dict(
                    seconds=monotonic() - t,
                    completed=result["engine_completed"],
                    stage=result["stage"],
                )
            )
            if not result["pending"]:
                break
        run = dict(
            seed=seed,
            elapsed=monotonic() - start,
            requests=rows,
            result={k: v for k, v in result.items() if k != "cursor"},
        )
        runs.append(run)
        print(
            json.dumps(
                dict(
                    seed=seed,
                    elapsed=run["elapsed"],
                    pending=result["pending"],
                    completed=result["engine_completed"],
                )
            ),
            flush=True,
        )
    with open("benchmarks/engine-refinement.json", "w") as stream:
        json.dump(
            dict(
                runs=runs,
                note="Local four-player probe, max 30 requests per position. Policy cache cleared per seed; lower-level solver/rollout caches may be warm. No network or browser polling delay included. Incomplete jobs are retained, not treated as completed forecasts.",
            ),
            stream,
            indent=2,
        )


if __name__ == "__main__":
    main()
