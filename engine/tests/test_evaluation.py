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


def test_preview_returns_before_full_engine_work(monkeypatch):
    monkeypatch.setattr(
        evaluation,
        "engine_move",
        lambda _: pytest.fail("preview started expensive search"),
    )
    result = evaluation.forecast(deal(1), binding="game:0", preview_first=True)
    assert result["stage"] == "preliminary" and result["pending"]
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
