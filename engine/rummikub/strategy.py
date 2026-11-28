from collections import Counter
from random import Random

from .game import State, rollout, step
from .rules import DECK, legal_moves


def sample_worlds(
    table, rack, counts, opened, turn, pile_count, samples, seed, *, sets=1, passes=0
):
    deck = DECK * sets
    known = Counter(rack) + Counter(t for m in table for t in m)
    if known - Counter(deck):
        raise ValueError("Tile multiplicity exceeds deck")
    unseen = list((Counter(deck) - known).elements())
    if counts[turn] != len(rack) or sum(counts) - len(rack) + pile_count != len(unseen):
        raise ValueError(f"Tile counts must account for all {len(deck)} tiles")
    rng = Random(seed)
    worlds = []
    for _ in range(samples):
        rng.shuffle(unseen)
        offset = 0
        racks = []
        for i, n in enumerate(counts):
            if i == turn:
                racks.append(tuple(rack))
            else:
                racks.append(tuple(sorted(unseen[offset : offset + n])))
                offset += n
        worlds.append(
            State(
                tuple(racks),
                tuple(unseen[offset:]),
                tuple(table),
                tuple(opened),
                turn,
                passes,
            )
        )
    return worlds


def evaluate(worlds, limit=500):
    if not worlds:
        raise ValueError("At least one sampled world required")
    s = worlds[0]
    candidates = [None] + legal_moves(s.table, s.racks[s.turn], s.opened[s.turn])
    results = []
    for move in candidates:
        outcomes = [rollout(step(w, move, False), limit) for w in worlds]
        complete = [o for o in outcomes if o is not None]
        probabilities = (
            [sum(o[i] for o in complete) / len(complete) for i in range(len(s.racks))]
            if complete
            else None
        )
        results.append(
            dict(
                move=move,
                probabilities=probabilities,
                completed=len(complete),
                censored=len(worlds) - len(complete),
            )
        )
    results.sort(
        key=lambda r: r["probabilities"][s.turn] if r["probabilities"] else -1,
        reverse=True,
    )
    return dict(
        label="Simulated win probabilities under uniform hidden tiles and greedy opponents; conditional on completed rollouts",
        samples=len(worlds),
        candidates=results,
    )
