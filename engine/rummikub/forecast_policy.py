"""Spectator continuation policy with bounded endgame rescue searches."""

from functools import lru_cache

from .game import State
from .probability import fast_move
from .solver import choose


@lru_cache(4096)
def winning_rearrangement(table, rack, opened):
    # Only a verified complete rack clearance replaces the cheap continuation.
    # A timeout is inconclusive, never evidence that no winning move exists.
    state = State((rack, ()), (), table, (opened, True))
    move, _ = choose(state, time_limit=0.025, presolve=False)
    if move and sum(map(len, move)) == sum(map(len, table)) + len(rack):
        return move
    return None


def forecast_move(state, *, verify_win=True):
    move = fast_move(state)
    rack = state.racks[state.turn]
    clears_rack = move and sum(map(len, move)) == sum(map(len, state.table)) + len(rack)
    if verify_win and not clears_rack and len(rack) <= 8:
        winning = winning_rearrangement(
            tuple(sorted(state.table)), tuple(sorted(rack)), state.opened[state.turn]
        )
        if winning is not None:
            return winning
    return move
