"""Spectator Monte Carlo estimates with a fast, restricted greedy rollout policy.

Racks are known. Only the remaining draw order is sampled. Rollouts form rack
melds, extend existing melds, and try single-tile splits and joker replacement.
They do not exhaustively reorganize the table.
"""

from collections import Counter
from dataclasses import replace
from functools import lru_cache
from itertools import combinations
from random import Random
from time import monotonic

from .game import State, step, winners
from .rules import display_meld, patterns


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


@lru_cache(1)
def natural_shapes():
    return [(meld, sum(1 << t for t in meld)) for meld in patterns() if 52 not in meld]


@lru_cache(1)
def pattern_order():
    return {meld: i for i, (meld, _, _, _) in enumerate(rack_patterns())}


@lru_cache(32768)
def available_patterns(tiles):
    mask = sum(1 << t for t in set(tiles) if t != 52)
    jokers = min(2, tiles.count(52))
    found = set()
    for shape, required in natural_shapes():
        missing = (required & ~mask).bit_count()
        if missing > jokers:
            continue
        present = tuple(t for t in shape if mask & (1 << t))
        for extra in range(jokers - missing + 1):
            for replaced in combinations(present, extra):
                found.add(
                    tuple(t for t in present if t not in replaced)
                    + (52,) * (missing + extra)
                )
    return tuple(sorted(found, key=pattern_order().__getitem__))


@lru_cache(1)
def natural_shapes_by_tile():
    """Index natural groups and runs once for the borrowed-tile search."""
    index = [[] for _ in range(52)]
    for shape, required in natural_shapes():
        for tile in shape:
            index[tile].append((shape, required))
    return index


@lru_cache(32768)
def borrowed_patterns(tiles, tile):
    """Feasible melds that actually need the one table tile being borrowed."""
    mask = sum(1 << t for t in set(tiles) if t != 52)
    jokers = min(2, tiles.count(52))
    if tile == 52:
        # Spending fewer jokers wouldn't free a tile from the original rack.
        if jokers == 2:
            return ()
        mask_with_borrow = mask
        shapes = natural_shapes()
        max_jokers = jokers + 1
    else:
        # No natural meld uses any natural tile more than once.
        borrowed_bit = 1 << tile
        if mask & borrowed_bit:
            return ()
        mask_with_borrow = mask | borrowed_bit
        shapes = natural_shapes_by_tile()[tile]
        max_jokers = jokers

    found = set()
    for shape, required in shapes:
        missing = (required & ~mask_with_borrow).bit_count()
        if missing > max_jokers:
            continue
        present = tuple(t for t in shape if mask_with_borrow & (1 << t))
        if tile == 52:
            swap_candidates = present
            extra_counts = (max_jokers - missing,)
        else:
            # The borrowed natural tile must be present, not covered by a joker.
            swap_candidates = tuple(t for t in present if t != tile)
            extra_counts = range(max_jokers - missing + 1)
        for extra in extra_counts:
            for replaced in combinations(swap_candidates, extra):
                found.add(
                    tuple(t for t in present if t not in replaced)
                    + (52,) * (missing + extra)
                )
    return tuple(sorted(found, key=pattern_order().__getitem__))


@lru_cache(32768)
def rack_plan(tiles):
    """Reuse rack-only work across turns, worlds and candidate continuations."""
    rack = Counter(tiles)
    added = []
    score = 0
    for meld in available_patterns(tiles):
        points = patterns()[meld]
        counts = Counter(meld)
        while not counts - rack:
            added.append(meld)
            score += points
            rack.subtract(counts)
    return tuple(added), score, tuple(sorted(rack.elements()))


def extend(table, tiles):
    """Repeat extensions so a descending run prefix is not missed by tile order."""
    table = list(table)
    rack = Counter(tiles)
    changed = True
    while changed:
        changed = False
        for tile in sorted(rack):
            for _ in range(rack[tile]):
                for i, meld in enumerate(table):
                    extended = tuple(sorted((*meld, tile)))
                    if extended in patterns():
                        table[i] = extended
                        rack[tile] -= 1
                        changed = True
                        break
    return tuple(table), tuple(sorted(rack.elements()))


def finish_melds(table, tiles):
    added, _, remaining = rack_plan(tiles)
    first, _ = extend(table + added, remaining)
    extended, remaining = extend(table, tiles)
    added, _, remaining = rack_plan(remaining)
    second, _ = extend(extended + added, remaining)
    return max((first, second), key=lambda m: sum(map(len, m)))


@lru_cache(8192)
def removable(meld):
    result = []
    ordered = display_meld(meld)
    for i, tile in enumerate(ordered):
        remainder = tuple(sorted(ordered[:i] + ordered[i + 1 :]))
        if remainder in patterns():
            result.append((tile, (remainder,)))
        elif i >= 3 and len(ordered) - i - 1 >= 3:
            left, right = tuple(sorted(ordered[:i])), tuple(sorted(ordered[i + 1 :]))
            if left in patterns() and right in patterns():
                result.append((tile, (left, right)))
    return tuple(result)


@lru_cache(16384)
def rollout_move(table, tiles, opened):
    added, score, _ = rack_plan(tiles)
    if not opened:
        return table + added if score >= 30 else None
    best = finish_melds(table, tiles)
    size = sum(map(len, best))
    base_size = sum(map(len, table))
    if size == base_size + len(tiles):
        return best
    rack = Counter(tiles)
    # Reuse a removable table tile to complete a new rack meld, including run splits.
    for i, meld in enumerate(table):
        for tile, pieces in removable(meld):
            for new_meld in borrowed_patterns(tiles, tile):
                remaining = rack.copy()
                remaining[tile] += 1
                left = tuple(sorted((remaining - Counter(new_meld)).elements()))
                candidate = finish_melds(
                    table[:i] + table[i + 1 :] + pieces + (new_meld,), left
                )
                candidate_size = sum(map(len, candidate))
                if candidate_size > size:
                    best, size = candidate, candidate_size
                if size == base_size + len(tiles):
                    return best
        if 52 in meld:
            for tile in set(tiles) - {52}:
                replacement = list(meld)
                replacement.remove(52)
                replacement = tuple(sorted((*replacement, tile)))
                if replacement not in patterns():
                    continue
                left = list(tiles)
                left.remove(tile)
                left.append(52)
                candidate = finish_melds(
                    table[:i] + (replacement,) + table[i + 1 :], tuple(sorted(left))
                )
                # A table joker must be replayed, never retained on the rack.
                if sum(m.count(52) for m in candidate) < sum(
                    m.count(52) for m in table
                ):
                    continue
                candidate_size = sum(map(len, candidate))
                if candidate_size > size:
                    best, size = candidate, candidate_size
                if size == base_size + len(tiles):
                    return best
    return best if size > base_size else None


def fast_move(state: State):
    return rollout_move(state.table, state.racks[state.turn], state.opened[state.turn])


def estimate(
    state: State,
    samples: int = 24,
    seed: int = 0,
    limit: int = 400,
    seconds: float | None = None,
):
    if samples < 1:
        raise ValueError("At least one sample required")
    totals = [0.0] * len(state.racks)
    completed = 0
    rng = Random(seed)
    terminal = winners(state)
    deadline = monotonic() + seconds if seconds is not None else float("inf")
    attempted = 0
    for _ in range(1 if terminal else samples):
        if not terminal and monotonic() >= deadline:
            break
        attempted += 1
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
            if monotonic() >= deadline:
                break
            if turn < limit:
                world = step(world, fast_move(world), False)
    return dict(
        probabilities=[n / completed for n in totals] if completed else None,
        completed=completed,
        censored=attempted - completed,
        samples=attempted,
        unattempted=(1 if terminal else samples) - attempted,
        label="Simulated win chance: visible racks, shuffled future draws, greedy melds, extensions and single-tile rearrangements. Conditional on completed games; ties split equally. Not calibrated.",
    )
