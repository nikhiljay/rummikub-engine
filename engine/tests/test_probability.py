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
    assert len(response.json()["probabilities"]) == 2
    assert response.json()["revision"] == 0
    assert (
        client.post(url, json={"token": game["token"], "revision": 1}).status_code
        == 409
    )
    assert client.post(url, json={"token": "invalid", "revision": 0}).status_code == 422
