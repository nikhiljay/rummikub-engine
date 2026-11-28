"""Describe selected forecasts; do not fit calibration on evaluation outcomes."""

import argparse
import json
from statistics import mean


def calibration(data):
    pairs = [
        (r["forecast"], r["credit"][r["seat"]])
        for r in data["records"]
        if r["seat"] >= 0 and r["credit"] is not None and r["forecast"] is not None
    ]
    bins = []
    for i in range(5):
        rows = [(p, y) for p, y in pairs if min(int(p * 5), 4) == i]
        bins.append(
            dict(
                interval=[i / 5, (i + 1) / 5],
                count=len(rows),
                predicted=mean(p for p, _ in rows) if rows else None,
                observed=mean(y for _, y in rows) if rows else None,
            )
        )
    chance = 1 / data["config"]["players"]
    return dict(
        forecasts=len(pairs),
        brier=mean((p - y) ** 2 for p, y in pairs) if pairs else None,
        equal_chance_brier=mean((chance - y) ** 2 for _, y in pairs) if pairs else None,
        bins=bins,
        note="First available selected-move forecast per game. Correlated seats, selection bias and limited samples: diagnostic only, not calibrated spectator badge accuracy.",
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("files", nargs="+")
    args = parser.parse_args()
    result = {}
    for path in args.files:
        with open(path) as stream:
            result[path] = calibration(json.load(stream))
    print(json.dumps(result, indent=2))
