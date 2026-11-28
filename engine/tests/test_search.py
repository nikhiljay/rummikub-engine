from collections import Counter
from dataclasses import replace
from time import monotonic

import pytest

from rummikub.game import State, deal, step
from rummikub.rules import DECK, legal_moves
from rummikub.search import candidates, choose_strategic, rank_candidates, valid_move
from rummikub.strategy import sample_worlds


@pytest.mark.parametrize("players", [2, 4, 8])
def test_shared_hidden_worlds_conserve_tiles(players):
    state = deal(4, players)
    worlds = sample_worlds(
        state.table,
        state.racks[0],
        [14] * players,
        state.opened,
        0,
        len(state.pile),
        4,
        42,
        sets=2 if players > 4 else 1,
    )
    for world in worlds:
        assert world.racks[0] == state.racks[0]
        assert Counter(t for r in world.racks for t in r) + Counter(
            world.pile
        ) == Counter(DECK * (2 if players > 4 else 1))
        assert list(map(len, world.racks)) == [14] * players


@pytest.mark.parametrize(
    "state",
    [
        State(((9, 10, 11, 12, 52), (2,)), (), opened=(False, False)),
        State(((17, 30, 12), (2,)), (), (tuple(range(9)),), (True, True)),
    ],
)
def test_candidates_are_legal_reference_moves(state):
    moves = candidates(state, 1, monotonic() + 3)
    legal = {
        tuple(sorted(m))
        for m in legal_moves(
            state.table, state.racks[state.turn], state.opened[state.turn]
        )
    }
    assert None in moves
    for move in moves:
        assert valid_move(state, move)
        assert move is None or tuple(sorted(move)) in legal


def test_no_hidden_information_leaks(monkeypatch):
    from rummikub import search

    state = deal(14, 4)
    hidden = list(state.racks[1] + state.racks[2] + state.racks[3] + state.pile)
    hidden.reverse()
    other = replace(
        state,
        racks=(
            state.racks[0],
            tuple(hidden[:14]),
            tuple(hidden[14:28]),
            tuple(hidden[28:42]),
        ),
        pile=tuple(hidden[42:]),
    )
    # Fix candidate timing to test beliefs and rollout decisions deterministically.
    monkeypatch.setattr(search, "candidates", lambda s, seed, deadline: [None, None])
    first = choose_strategic(state, samples=4, seconds=20)
    second = choose_strategic(other, samples=4, seconds=20)
    assert first[0] == second[0]
    assert first[1]["probabilities"] == second[1]["probabilities"]


def test_common_worlds_and_censoring(monkeypatch):
    from rummikub import search

    state = State(((9, 10, 11, 12), (1,)), (), opened=(True, True))
    moves = [((9, 10, 11),), ((10, 11, 12),)]
    worlds = [replace(state, pile=(20, 21)), replace(state, pile=(21, 20))]
    seen = []

    def outcome(s, limit, deadline):
        seen.append(s.pile)
        return (1.0, 0.0) if s.racks[0] == (9,) else (0.0, 1.0)

    monkeypatch.setattr(search, "outcome", outcome)
    result = rank_candidates(worlds, moves)
    assert seen == [(20, 21), (20, 21), (21, 20), (21, 20)]
    assert result["candidates"][0]["move"] == moves[1]
    assert result["completed"] == 2
    monkeypatch.setattr(
        search,
        "outcome",
        lambda s, limit, deadline: None if s.racks[0] == (9,) else (1.0, 0.0),
    )
    result = rank_candidates(worlds, moves)
    assert result["completed"] == 0 and result["censored"] == 2
    assert all(row["probabilities"] is None for row in result["candidates"])
    assert result["candidates"][0]["move"] == moves[0]


def test_immediate_win_and_expired_budget():
    state = State(((9, 10, 11), (1,)), (), opened=(False, False))
    move, info = choose_strategic(state)
    assert not step(state, move).racks[0]
    assert info["policy"] == "immediate win"
    result = rank_candidates([state], [None, ((9, 10, 11),)], deadline=0)
    assert result["unattempted"] == 1
    assert result["candidates"][0]["move"] is None


def test_valid_move_rejects_missing_table_and_illegal_opening():
    state = State(((0, 1, 2), (12,)), (), ((9, 10, 11),), (False, False))
    assert not valid_move(state, ((0, 1, 2),))
    assert not valid_move(state, ((9, 10, 11), (0, 1, 2)))


def test_incomplete_rollouts_fall_back_without_inventing_probabilities(monkeypatch):
    from rummikub import search

    rack = (0, 9, 10, 11)
    opponent = (1,)
    pile = tuple((Counter(DECK) - Counter(rack + opponent)).elements())
    state = State((rack, opponent), pile, opened=(True, True))
    baseline = ((9, 10, 11),)
    monkeypatch.setattr(
        search, "candidates", lambda s, seed, deadline: [baseline, None]
    )
    move, info = choose_strategic(state, samples=2, limit=0)
    assert move == baseline
    assert info["probabilities"] is None
    assert info["censored"] == 2
    assert "fallback" in info["policy"]


def test_interactive_api_calls_strategic_policy(monkeypatch):
    from fastapi.testclient import TestClient

    from rummikub import simulation
    from rummikub.api import app

    called = []

    def policy(state, seed):
        called.append((len(state.racks), seed))
        return None, {"policy": "sampled win probability", "completed": 12}

    monkeypatch.setattr(simulation, "choose_strategic", policy)
    client = TestClient(app)
    game = client.post("/games", json={"players": 8, "seed": 7}).json()
    after = client.post(
        f"/games/{game['id']}/step", json={"revision": 0, "token": game["token"]}
    ).json()
    assert called == [(8, 0)]
    assert after["decision"]["completed"] == 12
    assert after["revision"] == 1


def test_candidates_include_holding_back_a_rack_meld():
    state = State(((0, 9, 10, 11, 22, 23, 24), (2,)), (), opened=(False, False))
    moves = candidates(state, 1, monotonic() + 3)
    sizes = {sum(map(len, move)) for move in moves if move is not None}
    assert 3 in sizes and 6 in sizes
    assert all(valid_move(state, move) for move in moves)


@pytest.mark.parametrize("gain,error,changes", [(0.05, 0.1, False), (0.3, 0.08, True)])
def test_search_requires_paired_evidence_to_abandon_baseline(
    monkeypatch, gain, error, changes
):
    from rummikub import search

    rack = (0, 9, 10, 11, 12)
    opponent = (1,)
    state = State(
        (rack, opponent),
        tuple((Counter(DECK) - Counter(rack + opponent)).elements()),
        opened=(True, True),
    )
    baseline, alternative = ((9, 10, 11),), ((10, 11, 12),)
    monkeypatch.setattr(
        search, "candidates", lambda s, seed, deadline: [baseline, alternative]
    )
    monkeypatch.setattr(
        search,
        "rank_candidates",
        lambda *args, **kwargs: dict(
            completed=16,
            censored=0,
            unattempted=0,
            candidates=[
                dict(
                    move=alternative,
                    probabilities=[0.4 + gain, 0.6 - gain],
                    gain=gain,
                    gain_standard_error=error,
                ),
                dict(
                    move=baseline,
                    probabilities=[0.4, 0.6],
                    gain=0,
                    gain_standard_error=0,
                ),
            ],
        ),
    )
    move, info = choose_strategic(state)
    assert move == (alternative if changes else baseline)
    assert info["evidence_threshold_met"] == changes
