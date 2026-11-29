from collections import Counter

import pytest
from fastapi.testclient import TestClient

from rummikub.api import app
from rummikub.game import State, deal, step, winners
from rummikub.probability import estimate, fast_move
from rummikub.rules import patterns


@pytest.mark.parametrize("players", [2, 4, 8])
def test_estimate_normalized_repeatable_and_preserves_state(players):
    state = deal(42, players)
    result = estimate(state, samples=8)
    assert result == estimate(state, samples=8)
    assert result["completed"] == 8
    assert len(result["probabilities"]) == players
    assert sum(result["probabilities"]) == pytest.approx(1)
    assert state == deal(42, players)


def test_terminal_and_censoring():
    state = State(((0,), (1,)), (), opened=(True, True), passes=2)
    assert estimate(state)["probabilities"] == [1, 0]
    tied = State(((0,), (13,)), (), opened=(True, True), passes=2)
    assert estimate(tied)["probabilities"] == [0.5, 0.5]
    unfinished = estimate(deal(), samples=3, limit=0)
    assert unfinished["probabilities"] is None
    assert unfinished["censored"] == 3


def test_fast_rollout_keeps_legal_melds_opening_and_multiplicities():
    state = deal(3, 8)
    inventory = Counter(t for rack in state.racks for t in rack) + Counter(state.pile)
    for _ in range(300):
        if winners(state):
            break
        move = fast_move(state)
        if move:
            assert all(m in patterns() for m in move)
            assert not Counter(t for m in state.table for t in m) - Counter(
                t for m in move for t in m
            )
            if not state.opened[state.turn]:
                assert sum(patterns()[m] for m in move[len(state.table) :]) >= 30
        state = step(state, move, False)
        assert inventory == (
            Counter(t for rack in state.racks for t in rack)
            + Counter(state.pile)
            + Counter(t for m in state.table for t in m)
        )
    assert winners(state)


def test_probability_endpoint_uses_authenticated_revision():
    client = TestClient(app)
    game = client.post("/games", json={"players": 2, "seed": 1}).json()
    url = f"/games/{game['id']}/probabilities"
    response = client.post(url, json={"token": game["token"], "revision": 0})
    assert response.status_code == 200
    for _ in range(4):
        if response.json()["probabilities"] is not None:
            break
        response = client.post(
            url,
            json={
                "token": game["token"],
                "revision": 0,
                "cursor": response.json()["cursor"],
            },
        )
    assert sum(response.json()["probabilities"]) == pytest.approx(1)
    assert response.json()["pending"]
    assert response.json()["completed"] >= 32
    assert response.json()["stage"] == "approximate"
    assert response.json()["revision"] == 0
    assert (
        client.post(url, json={"token": game["token"], "revision": 1}).status_code
        == 409
    )
    assert client.post(url, json={"token": "invalid", "revision": 0}).status_code == 422


def test_feasible_catalog_matches_reference_with_duplicates_and_jokers():
    from random import Random

    from rummikub.probability import available_patterns, rack_patterns
    from rummikub.rules import DECK

    rng = Random(123)
    for _ in range(100):
        deck = list(DECK * 2)
        rng.shuffle(deck)
        rack = tuple(sorted(deck[: rng.randrange(8, 30)]))
        counts = Counter(rack)
        expected = tuple(m for m, _, _, c in rack_patterns() if not c - counts)
        assert available_patterns(rack) == expected


def test_rollout_can_prepend_multiple_tiles():
    state = State(((0, 1), (12,)), (), ((2, 3, 4),), (True, True))
    move = fast_move(state)
    assert move == ((0, 1, 2, 3, 4),)
    assert winners(step(state, move, False)) == (0,)


def test_rollout_checks_extensions_before_using_rack_melds():
    state = State(((0, 1, 2, 3), (12,)), (), ((13, 26, 39),), (True, True))
    move = fast_move(state)
    assert sum(map(len, move)) == 7
    assert winners(step(state, move, False)) == (0,)


def test_rollout_reorganizes_run_to_go_out():
    state = State(((17, 30), (12,)), (), (tuple(range(9)),), (True, True))
    move = fast_move(state)
    assert move is not None
    assert (4, 17, 30) in move
    assert winners(step(state, move)) == (0,)


def test_rollout_replays_retrieved_joker_and_duplicate_melds():
    state = State(((2, 20, 22), (12,)), (), ((0, 1, 52),), (True, True))
    move = fast_move(state)
    assert move is not None
    assert (0, 1, 2) in move and (20, 22, 52) in move
    assert winners(step(state, move)) == (0,)
    repeated = State(((9, 10, 11) * 2, (1,)), (), opened=(False, False))
    move = fast_move(repeated)
    assert move == ((9, 10, 11), (9, 10, 11))


def test_estimate_deadline_reports_unattempted_instead_of_fake_losses():
    result = estimate(deal(), samples=32, seconds=0)
    assert result["probabilities"] is None
    assert result["unattempted"] == 32
    assert result["completed"] == result["censored"] == 0
    terminal = State(((), (1,)), (), opened=(True, True))
    assert estimate(terminal, seconds=0)["probabilities"] == [1, 0]


def test_borrowed_pattern_index_matches_full_scan():
    from random import Random

    from rummikub.probability import available_patterns, borrowed_patterns
    from rummikub.rules import DECK

    rng = Random(191)
    for jokers in range(3):
        for _ in range(20):
            rack = tuple(
                sorted(rng.sample(DECK[:-2] * 2, rng.randrange(25)) + [52] * jokers)
            )
            counts = Counter(rack)
            for tile in (*rng.sample(range(52), 5), rng.randrange(52), 52):
                combined = tuple(sorted((*rack, tile)))
                expected = tuple(
                    m
                    for m in available_patterns(combined)
                    if Counter(m) - counts == Counter({tile: 1})
                )
                assert borrowed_patterns(rack, tile) == expected
