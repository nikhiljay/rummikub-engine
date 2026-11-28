"""MILP baseline: maximize immediate tile count, not game win probability."""

from collections import Counter
from functools import lru_cache

import numpy as np
from scipy.optimize import Bounds, LinearConstraint, milp

from .rules import patterns


@lru_cache(1)
def catalog():
    return [(meld, Counter(meld), score) for meld, score in patterns().items()]


def choose(s, time_limit=2.0, tile_weights=None, *, presolve=True):
    base = Counter(t for m in s.table for t in m) if s.opened[s.turn] else Counter()
    available = base + Counter(s.racks[s.turn])
    options = [(m, c, v) for m, c, v in catalog() if not c - available]
    if not options:
        return None, "optimal"
    matrix = np.array([[c[t] for _, c, _ in options] for t in range(53)], dtype=float)
    constraints = [
        LinearConstraint(
            matrix, [base[t] for t in range(53)], [available[t] for t in range(53)]
        )
    ]
    if not s.opened[s.turn]:
        constraints.append(LinearConstraint([[v for _, _, v in options]], 30, np.inf))
    result = milp(
        -np.array(
            [
                sum(tile_weights[t] for t in m) if tile_weights is not None else len(m)
                for m, _, _ in options
            ],
            dtype=float,
        ),
        integrality=np.ones(len(options)),
        bounds=Bounds(0, np.inf),
        constraints=constraints,
        options={
            "time_limit": max(0.001, time_limit),
            "mip_rel_gap": 0.0,
            "presolve": presolve,
        },
    )
    if result.status == 2:
        return None, "optimal"
    if result.x is None:
        return None, "time limit; drew without a proven best move"
    amounts = np.rint(result.x).astype(int)
    used = matrix @ amounts
    if (
        np.any(amounts < 0)
        or np.any(used > np.array([available[t] for t in range(53)]))
        or np.any(used < np.array([base[t] for t in range(53)]))
    ):
        raise RuntimeError("Solver produced an invalid allocation")
    melds = tuple(
        m for (m, _, _), n in zip(options, amounts, strict=True) for _ in range(n)
    )
    if (
        not s.opened[s.turn]
        and sum(v * n for (_, _, v), n in zip(options, amounts, strict=True)) < 30
    ):
        raise RuntimeError("Invalid opening allocation")
    status = "optimal" if result.status == 0 else "time-limited feasible move"
    if sum(map(len, melds)) <= sum(base.values()):
        return None, status
    return (melds if s.opened[s.turn] else s.table + melds), status
