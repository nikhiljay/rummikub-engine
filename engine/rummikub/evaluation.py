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
from .probability import estimate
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


def forecast(state, *, binding, cursor=None, seconds=2.0, preview_first=False):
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
        old_game, old_revision = job["binding"].rsplit(":", 1)
        game, revision = binding.rsplit(":", 1)
        if old_game != game:
            raise ValueError("Evaluation continuation belongs to a different game")
        if job["binding"] == binding:
            if job["origin"] != origin:
                raise ValueError(
                    "Evaluation continuation belongs to a different position"
                )
        elif (
            int(revision) == int(old_revision) + 1
            and job.get("next_position") == origin
        ):
            # Every sampled path starts with this expected, non-drawing move.
            # Reuse the actual paths and outcomes, rather than smoothing numbers.
            if job["world"] is not None:
                world = restore(job["world"])
                if position_key(world) == job["origin"]:
                    move = tuple(tuple(m) for m in job["expected_move"])
                    job["world"] = asdict(step(world, move, False))
                    job["turns"] += 1
            job.update(origin=origin, binding=binding)
            job.pop("next_position", None)
        else:
            # Draws, a different chosen move, or skipped history need a fresh forecast.
            job = None
    fresh = job is None
    if fresh:
        preview = estimate(state, samples=16, seed=0, seconds=0.5)
        job = dict(
            origin=origin,
            binding=binding,
            preview=preview,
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
        and not (fresh and preview_first)
    ):
        move, _ = engine_move(state)
        job["prefix"][origin] = dict(
            move=move,
            next_position=position_key(step(state, move, False)) if move else None,
        )
    deadline = start if fresh and preview_first else start + seconds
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
                move=move, next_position=position_key(after) if move else None
            )
            if move is None:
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
        probabilities = job["preview"]["probabilities"]
        completed, censored = job["preview"]["completed"], job["preview"]["censored"]
        label = "Preliminary estimate from simplified rollouts. " + (
            "Refining with the live engine policy."
            if pending
            else "Too few engine games finished to replace the preliminary estimate."
        )
    return dict(
        probabilities=probabilities,
        completed=completed,
        censored=censored,
        stage="engine" if refined else "preliminary",
        pending=pending,
        cursor=sign_evaluation(job),
        engine_completed=job["completed"],
        engine_target=SAMPLES,
        label=label,
    )
