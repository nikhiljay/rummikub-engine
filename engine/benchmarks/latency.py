"""Replay a dense table where MILP presolve exceeded its requested time limit."""

import json
from pathlib import Path
from time import monotonic

from rummikub.game import State
from rummikub.search import valid_move
from rummikub.solver import catalog, choose


def main():
    data = json.loads((Path(__file__).parent / "fixtures/dense-table.json").read_text())
    for key in ("table", "racks"):
        data[key] = tuple(tuple(m) for m in data[key])
    for key in ("pile", "opened"):
        data[key] = tuple(data[key])
    state = State(**data)
    catalog()
    results = []
    for presolve in (True, False):
        start = monotonic()
        move, status = choose(state, time_limit=0.4, presolve=presolve)
        elapsed = monotonic() - start
        assert valid_move(state, move)
        results.append(
            dict(
                presolve=presolve,
                requested_seconds=0.4,
                elapsed=elapsed,
                status=status,
                tiles_played=sum(map(len, move)) - sum(map(len, state.table))
                if move
                else 0,
            )
        )
    print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
