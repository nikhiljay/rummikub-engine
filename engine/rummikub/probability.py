"""Spectator Monte Carlo estimates with a fast, restricted greedy rollout policy.

Racks are known. Only the remaining draw order is sampled. Rollouts form rack
melds and extend existing melds; they do not rearrange or reclaim table jokers.
"""

from collections import Counter
from dataclasses import replace
from functools import lru_cache
from random import Random

from .game import State, step, winners
from .rules import patterns


@lru_cache(1)
def rack_patterns():
    return sorted(
        (
            (m, score, sum(1 << t for t in set(m)), Counter(m))
            for m, score in patterns().items()
        ),
        key=lambda item: (len(item[0]), item[1]),
        reverse=True,
    )


def fast_move(state: State):
    rack = Counter(state.racks[state.turn])
    mask = sum(1 << t for t in rack)
    added = []
    score = 0
    for meld, points, required, counts in rack_patterns():
        if required & mask != required or counts - rack:
            continue
        added.append(meld)
        score += points
        rack.subtract(counts)
        mask = sum(1 << t for t, n in rack.items() if n > 0)
    if not state.opened[state.turn]:
        return state.table + tuple(added) if score >= 30 else None
    table = list(state.table) + added
    changed = bool(added)
    for tile in sorted(rack):
        for _ in range(rack[tile]):
            for i, meld in enumerate(table):
                extended = tuple(sorted((*meld, tile)))
                if extended in patterns():
                    table[i] = extended
                    changed = True
                    break
    return tuple(table) if changed else None


def estimate(state: State, samples: int = 24, seed: int = 0, limit: int = 400):
    if samples < 1:
        raise ValueError("At least one sample required")
    totals = [0.0] * len(state.racks)
    completed = 0
    rng = Random(seed)
    terminal = winners(state)
    for _ in range(1 if terminal else samples):
        pile = list(state.pile)
        rng.shuffle(pile)
        world = replace(state, pile=tuple(pile))
        for turn in range(limit + 1):
            won = winners(world)
            if won:
                completed += 1
                for player in won:
                    totals[player] += 1 / len(won)
                break
            if turn < limit:
                world = step(world, fast_move(world), False)
    attempted = 1 if terminal else samples
    return dict(
        probabilities=[n / completed for n in totals] if completed else None,
        completed=completed,
        censored=attempted - completed,
        samples=attempted,
        label="Simulated win chance: visible racks, shuffled future draws, greedy rack melds and table extensions (no rearrangement). Conditional on completed games; ties split equally. Not calibrated.",
    )
