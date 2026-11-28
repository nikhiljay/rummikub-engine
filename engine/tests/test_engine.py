from collections import Counter

import pytest

from rummikub.game import State, deal, step, winners
from rummikub.rules import DECK, legal_moves, patterns
from rummikub.strategy import evaluate, sample_worlds


def test_deal_conservation():
    s = deal(4)
    assert Counter(s.pile) + Counter(t for r in s.racks for t in r) == Counter(DECK)
    assert list(map(len, s.racks)) == [14] * 4


def test_opening():
    assert not legal_moves((), (0, 1, 2), False)
    assert legal_moves((), (9, 10, 11), False)


def test_jokers():
    assert (10, 11, 52) in patterns()
    assert (0, 0, 1) not in patterns()
    assert (0, 13, 26, 39) in patterns()


def test_table_conservation():
    table = ((0, 1, 2),)
    moves = legal_moves(table, (3,), True)
    assert ((0, 1, 2, 3),) in moves
    for m in moves:
        assert not Counter((0, 1, 2)) - Counter(t for x in m for t in x)


def test_draw():
    s = State(((0,), (1,), (2,), (3,)), (4,))
    after = step(s, None)
    assert after.racks[0] == (0, 4) and after.turn == 1 and not after.pile


def test_win():
    s = State(((9, 10, 11), (1,), (2,), (3,)), ())
    after = step(s, ((9, 10, 11),))
    assert winners(after) == (0,)
    with pytest.raises(ValueError):
        step(after, None)


def test_blocked_tie():
    assert winners(State(((0,), (13,), (2,), (3,)), (), passes=4)) == (0, 1)


def test_worlds():
    s = deal(7)
    ws = sample_worlds((), s.racks[0], [14] * 4, [False] * 4, 0, 50, 3, 7)
    for w in ws:
        assert w.racks[0] == s.racks[0]
        assert Counter(w.pile) + Counter(t for r in w.racks for t in r) == Counter(DECK)


def test_shared_world_evaluation():
    s = State(((9, 10, 11), (1,), (2,), (3,)), ())
    result = evaluate([s], limit=10)
    assert result["candidates"][0]["probabilities"] == [1, 0, 0, 0]


def test_invalid_multiplicity():
    with pytest.raises(ValueError):
        sample_worlds((), [0] * 3, [3, 14, 14, 14], [False] * 4, 0, 61, 1, 1)
