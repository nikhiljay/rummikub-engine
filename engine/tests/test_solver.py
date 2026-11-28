import pytest

from rummikub.game import State
from rummikub.rules import legal_moves
from rummikub.search import valid_move
from rummikub.solver import choose


@pytest.mark.parametrize("presolve", [True, False])
@pytest.mark.parametrize(
    "state",
    [
        State(((9, 10, 11, 12, 52), (2,)), (), opened=(False, False)),
        State(((17, 30, 12), (2,)), (), (tuple(range(9)),), (True, True)),
        State(((0, 1, 2), (12,)), (), opened=(False, False)),
    ],
)
def test_solver_modes_match_exhaustive_tile_count(state, presolve):
    move, status = choose(state, presolve=presolve)
    legal = legal_moves(state.table, state.racks[state.turn], state.opened[state.turn])
    best = max((sum(map(len, m)) for m in legal), default=0)
    assert status == "optimal"
    assert valid_move(state, move)
    assert (sum(map(len, move)) if move else 0) == best
