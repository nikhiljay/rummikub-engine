"""Bounded candidate search over shared hidden-information Monte Carlo worlds."""

from collections import Counter
from math import sqrt
from random import Random
from time import monotonic

from .game import step, winners
from .probability import fast_move
from .rules import patterns
from .solver import choose
from .strategy import sample_worlds


def valid_move(state, move):
    """Check a final layout without exhaustive action enumeration."""
    if move is None:
        return True
    if any(m not in patterns() for m in move):
        return False
    table = Counter(t for m in state.table for t in m)
    used = Counter(t for m in move for t in m)
    added = used - table
    if table - used or not added or added - Counter(state.racks[state.turn]):
        return False
    if not state.opened[state.turn]:
        new_melds = Counter(move) - Counter(state.table)
        return (
            not Counter(state.table) - Counter(move)
            and sum(patterns()[m] * n for m, n in new_melds.items()) >= 30
        )
    return True


def candidates(state, seed, deadline):
    # Presolve overran the requested limit on dense tables in latency regressions.
    baseline, _ = choose(
        state,
        time_limit=max(0.001, min(0.6, deadline - monotonic())),
        presolve=False,
    )
    moves = []
    seen = set()

    def add(move):
        key = tuple(sorted(move)) if move is not None else None
        if len(moves) < 8 and key not in seen and valid_move(state, move):
            seen.add(key)
            moves.append(move)

    add(baseline)
    add(None)
    add(fast_move(state))
    # Consider holding back a rack-only meld instead of playing every available set.
    if baseline is not None:
        for i in range(len(baseline)):
            if len(moves) >= 5:
                break
            add(baseline[:i] + baseline[i + 1 :])
    rng = Random(seed)
    weights = [
        [float(t % 13 + 1) for t in range(52)] + [30.0],
        [1.0] * 52 + [0.01],
        [rng.uniform(0.1, 3) for _ in range(53)],
        [rng.uniform(0.1, 3) for _ in range(53)],
    ]
    for objective in weights:
        if monotonic() >= deadline:
            break
        move, _ = choose(
            state,
            time_limit=min(0.15, deadline - monotonic()),
            tile_weights=objective,
            presolve=False,
        )
        add(move)
    return moves


def outcome(state, limit, deadline):
    for turn in range(limit + 1):
        won = winners(state)
        if won:
            return tuple(
                1 / len(won) if i in won else 0 for i in range(len(state.racks))
            )
        if turn == limit or monotonic() >= deadline:
            return None
        state = step(state, fast_move(state), False)
    return None


def rank_candidates(worlds, moves, *, deadline=float("inf"), limit=400):
    """Only complete paired batches contribute: every candidate sees identical worlds."""
    totals = [[0.0] * len(worlds[0].racks) for _ in moves]
    completed = 0
    censored = 0
    differences = [[0.0, 0.0] for _ in moves]
    for world in worlds:
        if monotonic() >= deadline:
            break
        batch = [outcome(step(world, move, False), limit, deadline) for move in moves]
        if any(result is None for result in batch):
            censored += 1
            continue
        completed += 1
        for j, (total, result) in enumerate(zip(totals, batch, strict=True)):
            diff = result[world.turn] - batch[0][world.turn]
            differences[j][0] += diff
            differences[j][1] += diff * diff
            for i, value in enumerate(result):
                total[i] += value
    rows = [
        dict(
            move=move,
            probabilities=[n / completed for n in total] if completed else None,
            gain=diff[0] / completed if completed else 0.0,
            gain_standard_error=sqrt(
                max(0.0, diff[1] / completed - (diff[0] / completed) ** 2)
                / (completed - 1)
            )
            if completed > 1
            else 1.0,
        )
        for move, total, diff in zip(moves, totals, differences, strict=True)
    ]
    # Stable tie-break retains the greedy baseline when evidence is equal.
    rows.sort(
        key=lambda row: row["probabilities"][worlds[0].turn] if completed else 0,
        reverse=True,
    )
    return dict(
        candidates=rows,
        completed=completed,
        censored=censored,
        unattempted=len(worlds) - completed - censored,
    )


def choose_strategic(
    state, *, seed=0, samples=64, seconds=1.0, limit=400, confidence=1.0
):
    if winners(state):
        raise ValueError("Game is terminal")
    if samples < 1 or seconds <= 0:
        raise ValueError("Positive sample count and time budget required")
    start = monotonic()
    deadline = start + seconds
    moves = candidates(state, seed, min(deadline, start + seconds * 0.4))
    for move in moves:
        if move is not None and state.turn in winners(step(state, move, False)):
            return move, dict(
                policy="immediate win",
                completed=0,
                candidates=len(moves),
                elapsed=monotonic() - start,
            )
    if len(moves) == 1:
        return moves[0], dict(
            policy="only candidate",
            completed=0,
            candidates=1,
            elapsed=monotonic() - start,
        )
    worlds = sample_worlds(
        state.table,
        state.racks[state.turn],
        list(map(len, state.racks)),
        state.opened,
        state.turn,
        len(state.pile),
        samples,
        seed,
        sets=2 if len(state.racks) > 4 else 1,
        passes=state.passes,
    )
    result = rank_candidates(worlds, moves, deadline=deadline, limit=limit)
    best = result["candidates"][0]
    baseline = next(row for row in result["candidates"] if row["move"] == moves[0])
    evidence = result["completed"] >= 8 and best["gain"] > max(
        0.03, confidence * best["gain_standard_error"]
    )
    if best["move"] != moves[0] and not evidence:
        best = baseline
    return best["move"], dict(
        policy="sampled win probability"
        if result["completed"]
        else "greedy fallback: no complete comparisons",
        completed=result["completed"],
        censored=result["censored"],
        unattempted=result["unattempted"],
        candidates=len(moves),
        evidence_threshold_met=evidence,
        gain=best["gain"],
        gain_standard_error=best["gain_standard_error"],
        probabilities=best["probabilities"],
        elapsed=monotonic() - start,
        label="Uniform hidden racks and draws; shared sampled worlds; restricted greedy rollouts. Bounded candidate search, not proven optimal or calibrated.",
    )
