"""Small production latency probe; save metrics only, never signed game tokens."""

import argparse
import json
from time import monotonic

import httpx


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url", default="https://rummikub-engine.vercel.app")
    parser.add_argument("--output", required=True)
    args = parser.parse_args()
    rows = []
    with httpx.Client(timeout=60) as client:
        for seed in (1, 1000, 42):
            response = client.post(
                f"{args.url}/api/games", json=dict(players=4, seed=seed)
            )
            response.raise_for_status()
            game = response.json()
            row = dict(seed=seed)
            for action in ("step", "probabilities"):
                start = monotonic()
                response = client.post(
                    f"{args.url}/api/games/{game['id']}/{action}",
                    json=dict(revision=game["revision"], token=game["token"]),
                )
                elapsed = monotonic() - start
                response.raise_for_status()
                data = response.json()
                row[action] = dict(
                    round_trip_seconds=elapsed,
                    result=data["decision"] if action == "step" else data,
                )
            rows.append(row)
            print(json.dumps(row), flush=True)
    with open(args.output, "w") as stream:
        json.dump(rows, stream, indent=2)


if __name__ == "__main__":
    main()
