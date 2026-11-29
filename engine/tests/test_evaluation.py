from collections import Counter
from dataclasses import replace

import pytest

from rummikub import evaluation, policy
from rummikub.game import State, deal, step
from rummikub.probability import fast_move
from rummikub.rules import DECK
from rummikub.tokens import read_evaluation


def position(racks):
    return State(
        racks,
        tuple((Counter(DECK) - Counter(t for r in racks for t in r)).elements()),
        opened=(True,) * len(racks),
    )


@pytest.fixture
def simple_engine(monkeypatch):
    policy._choose.cache_clear()
    calls = []

    def choose(state, *, seed):
        calls.append((policy.information(state), seed))
        return fast_move(state), {"policy": "test engine"}

    monkeypatch.setattr(policy, "choose_strategic", choose)
    yield calls
    policy._choose.cache_clear()


def test_policy_uses_own_information_and_reuses_live_decisions(simple_engine):
    state = deal(14)
    hidden = tuple(reversed(state.racks[1] + state.pile))
    changed = replace(
        state, racks=(state.racks[0], hidden[:14], *state.racks[2:]), pile=hidden[14:]
    )
    assert policy.engine_move(state)[0] == policy.engine_move(changed)[0]
    assert len(simple_engine) == 1


def test_expected_play_reuses_completed_paths_and_probabilities(simple_engine):
    state = position(((9, 10, 11, 0), (22, 23, 24)))
    before = evaluation.forecast(state, binding="game:0", seconds=10)
    assert before["stage"] == "engine" and not before["pending"]
    move, _ = policy.engine_move(state)
    after = step(state, move, False)
    assert after.pile == state.pile
    result = evaluation.forecast(
        after, binding="game:1", cursor=before["cursor"], seconds=0
    )
    assert result["stage"] == "engine"
    assert result["probabilities"] == before["probabilities"]
    assert result["engine_completed"] == evaluation.SAMPLES


def test_draw_or_blunder_recalculates_with_actual_engine():
    state = position(((9, 10, 11), (22, 23, 24)))
    before = evaluation.forecast(state, binding="game:0", seconds=10)
    assert before["probabilities"] == [1, 0]
    # Player 0 declines an immediate win; player 1 then goes out.
    after = step(state, None, False)
    result = evaluation.forecast(
        after, binding="game:1", cursor=before["cursor"], seconds=10
    )
    assert result["stage"] == "engine"
    assert result["probabilities"] == [0, 1]


def test_signed_cursor_resumes_after_cache_loss(simple_engine, monkeypatch):
    state = position(((9, 10, 11, 0), (22, 23, 24)))
    # Allow one loop iteration so the continuation contains a partially played world.
    ticks = iter([0, 0, 0, 2])
    monkeypatch.setattr(evaluation, "monotonic", lambda: next(ticks))
    first = evaluation.forecast(state, binding="game:0", seconds=1)
    assert first["pending"] and first["engine_completed"] == 0
    assert read_evaluation(first["cursor"])["world"] is not None
    policy._choose.cache_clear()
    monkeypatch.setattr(evaluation, "monotonic", lambda: 0)
    result = evaluation.forecast(
        state, binding="game:0", cursor=first["cursor"], seconds=10
    )
    assert result["stage"] == "engine" and not result["pending"]
    assert result["probabilities"] == [0, 1]


def test_rebase_advances_a_world_that_has_not_reached_the_new_position(
    simple_engine, monkeypatch
):
    state = position(((9, 10, 11, 0), (22, 23, 24, 13), (35, 36, 37, 26)))
    ticks = iter([0, 0, 2])
    monkeypatch.setattr(evaluation, "monotonic", lambda: next(ticks))
    first = evaluation.forecast(state, binding="game:0", seconds=1)
    after = step(state, policy.engine_move(state)[0], False)
    monkeypatch.setattr(evaluation, "monotonic", lambda: 0)
    second = evaluation.forecast(
        after, binding="game:1", cursor=first["cursor"], seconds=0
    )
    assert evaluation.position_key(
        evaluation.restore(read_evaluation(second["cursor"])["world"])
    ) == evaluation.position_key(after)
    after_again = step(after, policy.engine_move(after)[0], False)
    third = evaluation.forecast(
        after_again, binding="game:2", cursor=second["cursor"], seconds=0
    )
    assert evaluation.position_key(
        evaluation.restore(read_evaluation(third["cursor"])["world"])
    ) == evaluation.position_key(after_again)
    assert third["pending"]


def test_cursor_authentication_and_position_binding(simple_engine):
    state = position(((9, 10, 11), (22, 23, 24)))
    result = evaluation.forecast(state, binding="game:0", seconds=0)
    with pytest.raises(ValueError):
        evaluation.forecast(state, binding="other:0", cursor=result["cursor"])
    with pytest.raises(ValueError):
        evaluation.forecast(
            state, binding="game:0", cursor=result["cursor"] + "tampered"
        )
    with pytest.raises(ValueError):
        evaluation.forecast(
            step(state, None, False), binding="game:0", cursor=result["cursor"]
        )


def test_terminal_result_is_exact_without_search(monkeypatch):
    monkeypatch.setattr(
        evaluation, "engine_move", lambda _: pytest.fail("terminal search")
    )
    result = evaluation.forecast(
        State(((), (1,)), (), opened=(True, True)), binding="game:0"
    )
    assert result["stage"] == "exact" and result["probabilities"] == [1, 0]
    assert not result["pending"]


def test_initialization_returns_no_approximate_percentage(monkeypatch):
    monkeypatch.setattr(
        evaluation,
        "engine_move",
        lambda _: pytest.fail("initialization started expensive search"),
    )
    result = evaluation.forecast(deal(1), binding="game:0", initialize_only=True)
    assert result["stage"] == "calculating" and result["pending"]
    assert result["probabilities"] is None
    assert result["engine_completed"] == 0 and result["cursor"]


def test_completed_prefix_survives_policy_cache_loss(simple_engine, monkeypatch):
    state = position(((9, 10, 11, 0), (22, 23, 24)))
    before = evaluation.forecast(state, binding="game:0", seconds=10)
    after = step(state, policy.engine_move(state)[0], False)
    policy._choose.cache_clear()
    monkeypatch.setattr(
        evaluation,
        "engine_move",
        lambda _: pytest.fail("completed prefix was recomputed"),
    )
    result = evaluation.forecast(
        after, binding="game:1", cursor=before["cursor"], seconds=0
    )
    assert result["probabilities"] == before["probabilities"]
    assert result["stage"] == "engine"


def test_fresh_before_after_forecasts_share_draw_samples(simple_engine):
    state = State(((9, 10, 11, 12, 38), (1, 2)), (0, 3, 25, 51), opened=(True, True))
    before = evaluation.forecast(state, binding="game:0", seconds=10)
    after = step(state, policy.engine_move(state)[0], False)
    fresh = evaluation.forecast(after, binding="game:1", seconds=10)
    assert before["stage"] == fresh["stage"] == "engine"
    assert before["probabilities"] == fresh["probabilities"]


def test_live_step_reuses_signed_plan_after_server_cache_loss(
    simple_engine, monkeypatch
):
    from fastapi.testclient import TestClient

    from rummikub import simulation
    from rummikub.api import app
    from rummikub.tokens import encode

    state = position(((9, 10, 11, 0), (22, 23, 24)))
    expected = policy.engine_move(state)[0]
    before = evaluation.forecast(state, binding="test:0", seconds=10, fast=True)
    policy._choose.cache_clear()
    monkeypatch.setattr(
        simulation, "engine_move", lambda _: pytest.fail("recorded plan was recomputed")
    )
    response = TestClient(app).post(
        "/games/test/step",
        json={
            "revision": 0,
            "token": encode("test", (state, 0, "ready")),
            "evaluation_cursor": before["cursor"],
        },
    )
    assert response.status_code == 200
    after = response.json()
    assert sorted(map(tuple, after["table"])) == sorted(expected)
    assert after["decision"]["policy"] == "recorded engine plan"
    replayed = (
        TestClient(app)
        .post(
            "/games/test/probabilities",
            json={
                "revision": 1,
                "token": after["token"],
                "cursor": before["cursor"],
            },
        )
        .json()
    )
    assert replayed["stage"] == "exact"
    assert replayed["probabilities"] == [0, 1]
    assert replayed["completed"] == 0
    assert evaluation.recorded_move(
        step(state, expected, False), binding="test:1", cursor=replayed["cursor"]
    )[0]


def test_slow_forecast_can_rebase_across_multiple_expected_turns(simple_engine):
    state = position(((9, 10, 11, 0), (22, 23, 24, 13), (35, 36, 37)))
    before = evaluation.forecast(state, binding="test:0", seconds=10)
    assert before["stage"] == "engine"
    after = state
    for revision in range(2):
        found, move = evaluation.recorded_move(
            after, binding=f"test:{revision}", cursor=before["cursor"]
        )
        assert found
        after = step(after, move, False)
    result = evaluation.forecast(
        after, binding="test:2", cursor=before["cursor"], seconds=0
    )
    assert result["stage"] == "engine"
    assert result["probabilities"] == before["probabilities"]
    drawn = step(after, None, False)
    result = evaluation.forecast(
        drawn, binding="test:3", cursor=result["cursor"], initialize_only=True
    )
    assert result["stage"] == "calculating" and result["probabilities"] is None


def test_stale_or_tampered_plan_cannot_force_a_move(simple_engine):
    state = position(((9, 10, 11, 0), (22, 23, 24)))
    before = evaluation.forecast(state, binding="test:0", seconds=10, fast=True)
    drawn = step(state, None, False)
    assert evaluation.recorded_move(
        drawn, binding="test:1", cursor=before["cursor"]
    ) == (False, None)
    with pytest.raises(ValueError):
        evaluation.recorded_move(state, binding="other:0", cursor=before["cursor"])
    with pytest.raises(ValueError):
        evaluation.recorded_move(
            state, binding="test:0", cursor=before["cursor"] + "tampered"
        )


def test_expected_pass_with_empty_pile_preserves_forecast():
    state = State(((0,), (13,)), (), opened=(True, True))
    before = evaluation.forecast(state, binding="pass:0", seconds=10)
    assert before["probabilities"] == [0.5, 0.5]
    found, move = evaluation.recorded_move(
        state, binding="pass:0", cursor=before["cursor"]
    )
    assert found and move is None
    after = step(state, move, False)
    result = evaluation.forecast(
        after, binding="pass:1", cursor=before["cursor"], seconds=0
    )
    assert result["stage"] == "engine"
    assert result["probabilities"] == before["probabilities"]


def test_interactive_forecast_only_searches_real_next_move(simple_engine):
    state = deal(42)
    result = evaluation.forecast(state, binding="fast:0", fast=True, seconds=3)
    assert not result["pending"]
    assert result["stage"] == "approximate"
    assert sum(result["probabilities"]) == pytest.approx(1)
    assert len(simple_engine) == 1
    assert len(read_evaluation(result["cursor"])["prefix"]) == 1
    assert "Not perfect play" in result["label"]


def test_interactive_forecast_reuses_completed_batch_after_agreement(simple_engine):
    state = position(((9, 10, 11, 0), (22, 23, 24, 13), (35, 36, 37)))
    before = evaluation.forecast(state, binding="fast:0", fast=True, seconds=3)
    move, _ = policy.engine_move(state)
    result = evaluation.forecast(
        step(state, move, False), binding="fast:1", fast=True, cursor=before["cursor"]
    )
    assert result["probabilities"] == before["probabilities"]
    assert result["completed"] == before["completed"]
    assert not result["pending"]
    assert len(simple_engine) == 2


def test_interactive_discards_completed_batch_when_next_policy_disagrees(monkeypatch):
    state = position(((9, 10, 11, 0), (22, 23, 24), (35, 36, 37)))
    after = step(state, fast_move(state), False)
    calls = []

    def choose(state):
        calls.append(state.turn)
        return (None if state.turn == 1 else fast_move(state)), {}

    monkeypatch.setattr(evaluation, "engine_move", choose)
    before = evaluation.forecast(state, binding="diverge:0", fast=True, seconds=3)
    assert before["probabilities"][1] > 0.95
    # Even after an instance change, trust the projected decision in the signed
    # token rather than rerunning a time-bounded continuation search.
    monkeypatch.setattr(evaluation, "forecast_move", lambda *a, **kw: None)
    result = evaluation.forecast(
        after, binding="diverge:1", fast=True, cursor=before["cursor"], seconds=0
    )
    assert result["pending"] and result["completed"] == 0
    assert result["probabilities"] is None
    assert calls == [0, 1]
    assert evaluation.recorded_move(
        after, binding="diverge:1", cursor=result["cursor"]
    ) == (True, None)


def test_interactive_forecast_resumes_if_budget_expires_before_first_game(
    simple_engine,
):
    state = deal(42)
    before = evaluation.forecast(state, binding="fast:0", fast=True, seconds=0)
    assert before["pending"] and before["probabilities"] is None
    after = evaluation.forecast(
        state, binding="fast:0", fast=True, cursor=before["cursor"], seconds=3
    )
    assert not after["pending"]
    assert after["probabilities"] is not None
    assert len(simple_engine) == 1


def test_interactive_uncertainty_does_not_call_sample_unanimity_certainty(
    simple_engine,
):
    state = position(((9, 10, 11, 0), (22, 23, 24)))
    result = evaluation.forecast(state, binding="uncertain:0", fast=True, seconds=3)
    assert result["completed"] == evaluation.INTERACTIVE_SAMPLES
    assert result["stage"] == "approximate"
    assert all(0 < p < 1 for p in result["probabilities"])
    assert sum(result["probabilities"]) == pytest.approx(1)


def test_interactive_proven_next_move_win_is_not_regularized(simple_engine):
    state = position(((9, 10, 11), (22, 23, 24)))
    result = evaluation.forecast(state, binding="certain:0", fast=True, seconds=0)
    assert result["stage"] == "exact"
    assert not result["pending"]
    assert result["completed"] == 0
    assert result["probabilities"] == [1, 0]
    found, move = evaluation.recorded_move(
        state, binding="certain:0", cursor=result["cursor"]
    )
    assert found
    assert not step(state, move, False).racks[0]


def test_one_completed_simulation_is_not_enough_to_publish(simple_engine):
    from rummikub.tokens import sign_evaluation

    state = deal(42)
    initial = evaluation.forecast(state, binding="small:0", fast=True, seconds=0)
    job = read_evaluation(initial["cursor"])
    job.update(index=1, completed=1, totals=[1, 0, 0, 0])
    result = evaluation.forecast(
        state, binding="small:0", fast=True, seconds=0, cursor=sign_evaluation(job)
    )
    assert result["pending"]
    assert result["probabilities"] is None


def test_older_offline_cursor_can_resume_without_projected_moves(simple_engine):
    from rummikub.tokens import sign_evaluation

    state = position(((9, 10, 11, 0), (22, 23, 24)))
    initial = evaluation.forecast(state, binding="legacy:0", seconds=0)
    old = read_evaluation(initial["cursor"])
    old.pop("projected")
    old["estimator_version"] = 2
    result = evaluation.forecast(
        state, binding="legacy:0", cursor=sign_evaluation(old), seconds=3
    )
    assert result["stage"] == "engine"
    assert result["probabilities"] == [0, 1]


def test_progressive_batches_accumulate_and_stop_without_resampling(
    simple_engine, monkeypatch
):
    state = deal(42)
    cursor = None
    for count in (32, 64, 128, 256):
        result = evaluation.forecast(
            state,
            binding="progress:0",
            fast=True,
            progressive=True,
            cursor=cursor,
            seconds=10,
        )
        assert result["completed"] == count
        assert result["pending"] == (count < 256)
        assert sum(result["probabilities"]) == pytest.approx(1)
        cursor = result["cursor"]
    assert len(simple_engine) == 4
    repeated = evaluation.forecast(
        state,
        binding="progress:0",
        fast=True,
        progressive=True,
        cursor=cursor,
    )
    assert repeated["probabilities"] == result["probabilities"]
    assert repeated["completed"] == 256
    monkeypatch.setattr(evaluation, "INTERACTIVE_SAMPLES", 256)
    single = evaluation.forecast(state, binding="single:0", fast=True, seconds=10)
    assert single["probabilities"] == result["probabilities"]


def test_progressive_round_policy_is_shared_across_hidden_draw_orders(simple_engine):
    state = deal(42)
    first = evaluation.forecast(
        state, binding="round:0", fast=True, progressive=True, seconds=10
    )
    assert first["completed"] == 32
    assert len(simple_engine) == len(state.racks)
    changed = replace(state, pile=tuple(reversed(state.pile)))
    second = evaluation.forecast(
        changed, binding="round2:0", fast=True, progressive=True, seconds=10
    )
    assert second["probabilities"] == first["probabilities"]
    assert len(simple_engine) == len(state.racks)


def test_screenshot_fixture_conserves_tiles_and_has_no_three_eights():
    import json
    from pathlib import Path

    data = json.loads(
        (
            Path(__file__).parents[1]
            / "benchmarks/fixtures/user-position-2026-11-29.json"
        ).read_text()
    )
    state = evaluation.restore(data)
    assert tuple(map(len, state.racks)) == (19, 18, 8, 7)
    assert len(state.pile) == 36
    assert Counter(
        state.pile + tuple(t for rack in state.racks + state.table for t in rack)
    ) == Counter(DECK)
    assert (
        7 not in state.racks[2]
    )  # No red eight: don't justify the estimate with a nonexistent meld.
    assert sum(tile % 13 == 7 for tile in state.racks[2]) == 2


def test_progressive_round_decisions_survive_server_cache_loss(
    simple_engine, monkeypatch
):
    state = deal(42)
    before = evaluation.forecast(
        state, binding="cold:0", fast=True, progressive=True, seconds=10
    )
    assert before["completed"] == 32
    policy._choose.cache_clear()
    monkeypatch.setattr(
        evaluation,
        "engine_move",
        lambda _: pytest.fail("recorded first-round policy was searched again"),
    )
    after = evaluation.forecast(
        state,
        binding="cold:0",
        fast=True,
        progressive=True,
        seconds=10,
        cursor=before["cursor"],
    )
    assert after["completed"] == 64
    assert after["pending"] and after["probabilities"] is not None
