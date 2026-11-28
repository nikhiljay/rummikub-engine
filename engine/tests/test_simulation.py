from collections import Counter

import pytest
from fastapi.testclient import TestClient

from rummikub.api import app
from rummikub.game import State, deal, step, winners
from rummikub.rules import DECK, legal_moves, patterns
from rummikub.solver import choose


@pytest.mark.parametrize("players", range(2, 9))
def test_deal_sizes(players):
    s = deal(4, players)
    assert len(s.racks) == len(s.opened) == players
    assert all(len(r) == 14 for r in s.racks)
    expected = Counter(DECK)
    if players > 4:
        expected.update(DECK)
    assert Counter(t for r in s.racks for t in r) + Counter(s.pile) == expected


@pytest.mark.parametrize(
    "rack,opened,table",
    [
        ((0, 1, 2), False, ()),
        ((9, 10, 11), False, ()),
        ((10, 11, 52), False, ()),
        ((3, 4), True, ((0, 1, 2),)),
        ((0, 1, 2, 0, 1, 2), True, ()),
    ],
)
def test_solver_matches_reference(rack, opened, table):
    s = State((rack, (4,)), (), table, (opened, False))
    move, status = choose(s)
    expected = legal_moves(table, rack, opened)
    assert status == "optimal"
    if expected:
        assert sum(map(len, move)) == max(sum(map(len, m)) for m in expected)
        assert not Counter(t for m in table for t in m) - Counter(
            t for m in move for t in m
        )
    else:
        assert move is None


def test_two_player_pass_terminal():
    s = State(((0,), (13,)), (), opened=(False, False))
    s = step(step(s, None), None)
    assert s.turn == 0 and winners(s) == (0, 1)


def test_api_revision_and_counts():
    c = TestClient(app)
    assert c.post("/games", json={"players": 9}).status_code == 422
    g = c.post("/games", json={"players": 8, "seed": 1}).json()
    assert len(g["racks"]) == 8 and g["pile_count"] == 100
    response = c.post(f"/games/{g['id']}/step", json={"revision": 0})
    assert response.status_code == 200 and response.json()["revision"] == 1
    assert c.post(f"/games/{g['id']}/step", json={"revision": 0}).status_code == 409


@pytest.mark.parametrize("players", [2, 4, 8])
def test_simulation_conserves_tiles(players):
    s = deal(8, players)
    total = Counter(DECK)
    if players > 4:
        total.update(DECK)
    for _ in range(20):
        if winners(s):
            break
        move, _ = choose(s)
        s = step(s, move, False)
        assert (
            Counter(t for r in s.racks for t in r)
            + Counter(s.pile)
            + Counter(t for m in s.table for t in m)
            == total
        )
        assert all(m in patterns() for m in s.table)


def test_stateless_snapshot_survives_instance_change(monkeypatch):
    from rummikub import simulation

    monkeypatch.setenv("GAME_STATE_SECRET", "test-secret-not-for-production")
    c = TestClient(app)
    g = c.post("/games", json={"players": 2, "seed": 7}).json()
    simulation._sessions.clear()
    r = c.post(f"/games/{g['id']}/step", json={"revision": 0, "token": g["token"]})
    assert r.status_code == 200 and r.json()["revision"] == 1
    bad = c.post(
        f"/games/{g['id']}/step", json={"revision": 0, "token": g["token"] + "x"}
    )
    assert bad.status_code == 422
    monkeypatch.setenv("GAME_STATE_SECRET", "a-different-key")
    assert (
        c.post(
            f"/games/{g['id']}/step", json={"revision": 0, "token": g["token"]}
        ).status_code
        == 422
    )


def test_solver_splits_existing_run_to_play_new_group():
    # Extract red 5 from a nine-tile run: two runs plus a new 5 group.
    table = (tuple(range(9)),)
    s = State(((17, 30), (12,)), (), table, (True, True))
    move, status = choose(s)
    assert status == "optimal"
    assert sum(map(len, move)) == 11
    assert (4, 17, 30) in move
    assert all(m in patterns() for m in move)
    assert Counter(t for m in move for t in m) == Counter(range(9)) + Counter((17, 30))


@pytest.mark.parametrize(
    "meld,expected",
    [
        ((21, 22, 24, 52), (21, 22, 52, 24)),
        ((0, 2, 52), (0, 52, 2)),
        ((11, 12, 52), (52, 11, 12)),
        ((0, 3, 52, 52), (0, 52, 52, 3)),
        ((1, 2, 52), (1, 2, 52)),
        ((5, 18, 52), (5, 18, 52)),
    ],
)
def test_joker_display_order(meld, expected):
    from rummikub.rules import display_meld

    assert display_meld(meld) == expected
    assert Counter(display_meld(meld)) == Counter(meld)


def test_display_catalog_matches_solver_score():
    from rummikub.rules import display_meld

    for meld, score in patterns().items():
        ordered = display_meld(meld)
        assert Counter(ordered) == Counter(meld)
        real = [t for t in ordered if t != 52]
        if len(set(t % 13 for t in real)) > 1:
            starts = {t % 13 - i for i, t in enumerate(ordered) if t != 52}
            assert len(starts) == 1
            start = starts.pop()
            assert 0 <= start and start + len(ordered) <= 13
            assert sum(range(start + 1, start + len(ordered) + 1)) == score
