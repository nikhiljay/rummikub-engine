"""Resumable spectator forecasts under the actual engine policy.

Known racks remain fixed; future draws are sampled. Each simulated player uses
only their own information, through the same policy as the live game. Full engine
rollouts are expensive, so a signed continuation carries work between requests.
"""

import hashlib
import json
from dataclasses import asdict, replace
from random import Random
from time import monotonic

from .game import State, step, winners
from .policy import engine_move
from .search import valid_move
from .tokens import read_evaluation, sign_evaluation

SAMPLES = 8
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


def forecast(state, *, binding, cursor=None, seconds=2.0, initialize_only=False):
    start = monotonic()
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
            engine_target=SAMPLES,
            label="Final result; tied wins split equally.",
        )
    origin = position_key(state)
    job = read_evaluation(cursor) if cursor else None
    if job:
        path = prefix_path(job, origin, binding)
        if job["binding"] == binding and path is None:
            raise ValueError("Evaluation continuation belongs to a different position")
        if path is None:
            # A draw or unpredicted move changes the conditioned position.
            job = None
        elif path:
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
    fresh = job is None
    if fresh:
        job = dict(
            origin=origin,
            binding=binding,
            index=0,
            turns=0,
            world=None,
            prefix={},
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
        job["prefix"][origin] = dict(
            move=move,
            next_position=position_key(step(state, move, False))
            if move is not None or not state.pile
            else None,
        )
    deadline = start if fresh and initialize_only else start + seconds
    while job["index"] < SAMPLES and monotonic() < deadline:
        if job["world"] is None:
            # The same draw samples before/after an expected non-drawing move.
            pile = sorted(state.pile)
            Random(job["index"]).shuffle(pile)
            world = replace(state, pile=tuple(pile))
        else:
            world = restore(job["world"])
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
            job["world"] = None
            continue
        world_key = position_key(world)
        planned = job["prefix"].get(world_key)
        if planned is not None:
            move = tuple(tuple(m) for m in planned["move"]) if planned["move"] else None
        else:
            move, _ = engine_move(world)
        after = step(world, move, False)
        if job["index"] == 0 and job["prefix_open"]:
            job["prefix"][world_key] = dict(
                move=move,
                next_position=position_key(after)
                if move is not None or not world.pile
                else None,
            )
            if move is None and world.pile:
                job["prefix_open"] = False
        world = after
        job["world"] = asdict(world)
        job["turns"] += 1
    expected = job["prefix"].get(origin, {})
    job["expected_move"] = expected.get("move")
    job["next_position"] = expected.get("next_position")
    pending = job["index"] < SAMPLES
    refined = not pending and job["completed"] >= 4
    if refined:
        probabilities = [v / job["completed"] for v in job["totals"]]
        completed, censored = job["completed"], job["censored"]
        label = "Engine-play estimate: visible racks, sampled future draws, all players use the live engine policy. Limited samples; not perfect play or calibrated odds."
        if censored:
            label += " Conditional on completed games."
    else:
        probabilities = None
        completed, censored = job["completed"], job["censored"]
        label = (
            "Calculating win chances using the live engine policy. No simplified estimate is shown."
            if pending
            else "Too few engine games completed to estimate win chances."
        )
    return dict(
        probabilities=probabilities,
        completed=completed,
        censored=censored,
        stage="engine" if refined else "calculating" if pending else "unavailable",
        pending=pending,
        cursor=sign_evaluation(job),
        engine_completed=job["completed"],
        engine_target=SAMPLES,
        label=label,
    )
