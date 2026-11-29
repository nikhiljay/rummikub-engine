from rummikub.forecast_policy import forecast_move
from rummikub.game import State, step, winners
from rummikub.probability import fast_move
from rummikub.search import valid_move


def test_forecast_finds_win_requiring_multiple_melds_to_be_rebuilt():
    # Two orange tiles join three runs, rebuilding them as groups of 1, 2 and 3.
    state = State(
        ((39, 40), (12,)), (), ((0, 1, 2), (13, 14, 15), (26, 27, 28)), (True, True)
    )
    assert fast_move(state) is None
    move = forecast_move(state)
    assert valid_move(state, move)
    assert winners(step(state, move, False)) == (0,)
    assert forecast_move(state, verify_win=False) is None


def test_imminent_four_tile_clearance_is_checked_too():
    state = State(
        ((39, 40, 42, 43), (12,)),
        (),
        (tuple(range(5)), tuple(range(13, 18)), tuple(range(26, 31))),
        (True, True),
    )
    baseline = fast_move(state)
    assert not winners(step(state, baseline, False))
    move = forecast_move(state)
    assert valid_move(state, move)
    assert winners(step(state, move, False)) == (0,)
