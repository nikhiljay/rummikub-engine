"""One information-limited policy shared by live players and spectator rollouts."""

import hashlib
import json
from functools import lru_cache
from threading import RLock
from time import monotonic

from .game import State
from .search import choose_strategic

_lock = RLock()


def information(state):
    return (
        tuple(sorted(tuple(sorted(m)) for m in state.table)),
        tuple(sorted(state.racks[state.turn])),
        tuple(map(len, state.racks)),
        state.opened,
        state.turn,
        len(state.pile),
        state.passes,
    )


@lru_cache(4096)
def _choose(observation):
    table, rack, counts, opened, turn, pile_count, passes = observation
    # Opponent identities and future draw order never enter the policy or cache key.
    state = State(
        tuple(rack if i == turn else (0,) * count for i, count in enumerate(counts)),
        (0,) * pile_count,
        table,
        opened,
        turn,
        passes,
    )
    seed = int.from_bytes(
        hashlib.sha256(json.dumps(observation).encode()).digest()[:4], "big"
    )
    return choose_strategic(state, seed=seed)


def engine_move(state):
    # Single flight: concurrent forecast/live requests reuse the same decision.
    start = monotonic()
    with _lock:
        hits = _choose.cache_info().hits
        move, decision = _choose(information(state))
        cached = _choose.cache_info().hits > hits
    return move, dict(
        decision,
        search_elapsed=decision.get("elapsed", 0),
        elapsed=monotonic() - start,
        cached=cached,
    )
