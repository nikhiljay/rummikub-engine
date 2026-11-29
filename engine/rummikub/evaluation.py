"""Resumable spectator forecasts with full or fast continuation policies.

Known racks remain fixed; future draws are sampled. Interactive mode searches
the real next move, then uses restricted rollouts. Offline mode searches every
turn with the live engine. Signed cursors preserve work and root decisions.
"""

import hashlib
import json
from dataclasses import asdict, replace
from random import Random
from time import monotonic

from .forecast_policy import forecast_move
from .game import State, step, winners
from .policy import engine_move, information
from .search import valid_move
from .tokens import read_evaluation, sign_evaluation

SAMPLES = 8
INTERACTIVE_SAMPLES = 64
MIN_INTERACTIVE_SAMPLES = 8
ESTIMATOR_VERSION = 5
TURN_LIMIT = 400


def position_key(state):
    data = asdict(replace(state, pile=tuple(sorted(state.pile))))
    return hashlib.sha256(json.dumps(data, sort_keys=True).encode()).hexdigest()


def restore(data):
    return State(
        tuple(tuple(r) for r in data["racks"]),
        tuple(data["pile"]),
        tuple(tuple(m) for m in data["table"]),
        tuple(data["opened"]),
        data["turn"],
        data["passes"],
    )


def prefix_path(job, origin, binding):
    """Return recorded non-drawing transitions to this exact revision/position."""
    old_game, old_revision = job["binding"].rsplit(":", 1)
    game, revision = binding.rsplit(":", 1)
    if old_game != game:
        raise ValueError("Evaluation continuation belongs to a different game")
    distance = int(revision) - int(old_revision)
    if not 0 <= distance <= TURN_LIMIT:
        return None
    current = job["origin"]
    path = []
    for _ in range(distance):
        plan = job["prefix"].get(current)
        if not plan or not plan.get("next_position"):
            return None
        path.append((current, plan))
        current = plan["next_position"]
    return path if current == origin else None


def recorded_move(state, *, binding, cursor):
    """Use an authenticated engine decision instead of searching it again."""
    job = read_evaluation(cursor)
    origin = position_key(state)
    if prefix_path(job, origin, binding) is None:
        return False, None
    plan = job["prefix"].get(origin)
    if plan is None:
        return False, None
    move = tuple(tuple(m) for m in plan["move"]) if plan["move"] else None
    if not valid_move(state, move):
        raise ValueError("Recorded engine move is not legal for this position")
    return True, move


def move_plan(state, move):
    return dict(
        move=move,
        next_position=position_key(step(state, move, False))
        if move is not None or not state.pile
        else None,
    )


def forecast(
    state,
    *,
    binding,
    cursor=None,
    seconds=2.0,
    initialize_only=False,
    fast=False,
    progressive=False,
):
    start = monotonic()
    target = 256 if fast and progressive else INTERACTIVE_SAMPLES if fast else SAMPLES
    minimum = 32 if fast and progressive else MIN_INTERACTIVE_SAMPLES
    won = winners(state)
    if won:
        return dict(
            probabilities=[
                1 / len(won) if i in won else 0 for i in range(len(state.racks))
            ],
            completed=1,
            censored=0,
            stage="exact",
            pending=False,
            cursor=None,
            engine_completed=1,
            engine_target=target,
            label="Final result; tied wins split equally.",
        )
    origin = position_key(state)
    job = read_evaluation(cursor) if cursor else None
    if job and (
        job.get("fast", False) != fast
        or job.get("progressive", False) != progressive
        or (fast and job.get("estimator_version") != ESTIMATOR_VERSION)
    ):
        job = None
    replacement_plan = None
    if job:
        path = prefix_path(job, origin, binding)
        if job["binding"] == binding and path is None:
            raise ValueError("Evaluation continuation belongs to a different position")
        if path is None:
            # A draw or unpredicted move changes the conditioned position.
            job = None
        elif path:
            if fast and origin not in job["prefix"]:
                # Old samples reached this common no-draw state under the fast
                # continuation. They remain valid only if its next move agrees
                # with the live engine we promise to use at the new root.
                predicted_plan = job["projected"].get(origin)
                actual, _ = engine_move(state)
                replacement_plan = move_plan(state, actual)
                predicted = None
                if predicted_plan is not None and predicted_plan["move"] is not None:
                    predicted = tuple(tuple(m) for m in predicted_plan["move"])
                unknown_projection = job["index"] > 0 and predicted_plan is None
                changed_projection = predicted_plan is not None and step(
                    state, predicted, False
                ) != step(state, actual, False)
                if unknown_projection or changed_projection:
                    job = None
                else:
                    job["prefix"][origin] = replacement_plan
            if job is not None:
                # Evaluation requests can lag several live moves. Preserve the whole
                # recorded prefix, not just an immediately preceding revision.
                if job["world"] is not None:
                    world = restore(job["world"])
                    for source, plan in path:
                        if position_key(world) == source:
                            move = (
                                tuple(tuple(m) for m in plan["move"])
                                if plan["move"]
                                else None
                            )
                            world = step(world, move, False)
                            job["turns"] += 1
                    job["world"] = asdict(world)
                job.update(origin=origin, binding=binding)
                if fast:
                    job["prefix_depth"] += len(path)
    fresh = job is None
    if fresh:
        job = dict(
            origin=origin,
            binding=binding,
            fast=fast,
            progressive=progressive,
            estimator_version=ESTIMATOR_VERSION,
            prefix_depth=0,
            world_start_depth=0,
            index=0,
            turns=0,
            world=None,
            prefix={origin: replacement_plan} if replacement_plan is not None else {},
            projected={},
            round_plans={},
            prefix_open=True,
            totals=[0.0] * len(state.racks),
            completed=0,
            censored=0,
        )
    # Preserve decisions on the common no-draw prefix inside the signed cursor.
    # Instance-local caches can disappear between requests; the forecast must not
    # silently change its predicted policy while retaining old outcome totals.
    if (
        origin not in job["prefix"]
        and job["index"] == 0
        and job["prefix_open"]
        and (job["world"] is None or position_key(restore(job["world"])) == origin)
        and not (fresh and initialize_only)
    ):
        move, _ = engine_move(state)
        job["prefix"][origin] = move_plan(state, move)
    root_plan = job["prefix"].get(origin)
    if fast and root_plan and root_plan["next_position"] is not None:
        root_move = root_plan["move"]
        certain = winners(
            step(
                state, tuple(tuple(m) for m in root_move) if root_move else None, False
            )
        )
        if certain:
            # The root move ends the game without a draw. Do not run identical
            # simulated games or gate a proven result on the sample minimum.
            job["finished"] = True
            return dict(
                probabilities=[
                    1 / len(certain) if i in certain else 0
                    for i in range(len(state.racks))
                ],
                completed=0,
                censored=0,
                stage="exact",
                pending=False,
                cursor=sign_evaluation(job),
                engine_completed=0,
                engine_target=target,
                label="The recorded engine move ends the game; result is exact if that move is played.",
            )
    deadline = (
        start
        if (fresh and initialize_only) or (fast and job.get("finished", False))
        else start + seconds
    )
    world = restore(job["world"]) if job["world"] is not None else None
    canonical_pile = sorted(state.pile)
    # Return a small first batch, then double accumulated evidence per response.
    batch_target = (
        min(target, max(minimum, job["index"] * 2)) if progressive else target
    )
    while job["index"] < batch_target and monotonic() < deadline:
        if world is None:
            # The same draw samples before/after an expected non-drawing move.
            pile = canonical_pile.copy()
            Random(job["index"]).shuffle(pile)
            world = replace(state, pile=tuple(pile))
            job["world_start_depth"] = job.get("prefix_depth", 0)
        won = winners(world)
        if won or job["turns"] >= TURN_LIMIT:
            if won:
                job["completed"] += 1
                for player in won:
                    job["totals"][player] += 1 / len(won)
            else:
                job["censored"] += 1
            job["index"] += 1
            job["turns"] = 0
            world = None
            continue
        # All signed decisions are on the common no-draw prefix. Once this
        # world draws, it cannot match any of those positions.
        world_key = position_key(world) if len(world.pile) == len(state.pile) else None
        planned = job["prefix"].get(world_key)
        if fast and world_key is not None and planned is None:
            planned = job["projected"].get(world_key)
        if planned is not None:
            move = tuple(tuple(m) for m in planned["move"]) if planned["move"] else None
        elif (
            fast
            and progressive
            and job["turns"] + job["world_start_depth"] < len(world.racks)
        ):
            # Decisions depend only on the acting player's information. Before
            # that player's first draw, these decisions are shared across worlds.
            key = hashlib.sha256(json.dumps(information(world)).encode()).hexdigest()
            if key not in job["round_plans"]:
                chosen, _ = engine_move(world)
                job["round_plans"][key] = chosen
            raw = job["round_plans"][key]
            move = tuple(tuple(m) for m in raw) if raw is not None else None
        elif fast:
            move = forecast_move(
                world,
                verify_win=job["turns"] + job["world_start_depth"] < len(world.racks),
            )
        else:
            move, _ = engine_move(world)
        after = step(world, move, False)
        if (
            fast
            and planned is None
            and world_key is not None
            and root_plan
            and world_key == root_plan["next_position"]
        ):
            # Keep the decision the simulations actually used, even if the
            # tactical solver later sees a different timing/caching outcome.
            job["projected"][world_key] = {"move": move}
        if not fast and job["index"] == 0 and job["prefix_open"]:
            job["prefix"][world_key] = dict(
                move=move,
                next_position=position_key(after)
                if move is not None or not world.pile
                else None,
            )
            if move is None and world.pile:
                job["prefix_open"] = False
        world = after
        job["turns"] += 1
    # Scipy and pure-Python forecasting work on tuples; serialize only once
    # when persisting the in-flight world across requests.
    job["world"] = asdict(world) if world is not None else None
    expected = job["prefix"].get(origin, {})
    job["expected_move"] = expected.get("move")
    job["next_position"] = expected.get("next_position")
    # One-shot estimates can finish after eight games; progressive jobs keep sampling.
    # Resume when the minimum evidence requirement has not been reached.
    pending = job["index"] < target and not (
        fast and not progressive and job["completed"] >= MIN_INTERACTIVE_SAMPLES
    )
    refined = (progressive or not pending) and job["completed"] >= (
        minimum if fast else 4
    )
    if fast and not pending:
        job["finished"] = True
    if refined:
        probabilities = [v / job["completed"] for v in job["totals"]]
        completed, censored = job["completed"], job["censored"]
        label = "Engine-play estimate: visible racks, sampled future draws, all players use the live engine policy. Limited samples; not perfect play or calibrated odds."
        if fast:
            # Two uniform pseudo-outcomes express finite-sample uncertainty.
            # This is a statistical prior, not smoothing against earlier turns.
            prior = 2.0 / len(state.racks)
            probabilities = [
                (v + prior) / (job["completed"] + 2.0) for v in job["totals"]
            ]
        if fast:
            label = f"Approximate win chance from {completed} completed simulations: the engine’s next move, then faster play with checks for immediate wins. Includes sampling uncertainty. Not perfect play or calibrated odds."
        if fast and progressive:
            label = f"Approximate win chance from {completed} simulations: all players use the live engine for the next round, then faster continuation. Sampling error and model error remain; not calibrated odds."
        if censored:
            label += " Conditional on completed games."
    else:
        probabilities = None
        completed, censored = job["completed"], job["censored"]
        label = (
            "Calculating approximate win chances."
            if fast and pending
            else "Calculating win chances using the live engine policy."
            if pending
            else "Too few engine games completed to estimate win chances."
        )
    return dict(
        probabilities=probabilities,
        completed=completed,
        censored=censored,
        stage=("approximate" if fast else "engine")
        if refined
        else "calculating"
        if pending
        else "unavailable",
        pending=pending,
        cursor=sign_evaluation(job),
        engine_completed=job["completed"],
        engine_target=target,
        label=label,
    )
