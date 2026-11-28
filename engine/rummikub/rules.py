"""Exact exhaustive reference generator; exponential, intended for small positions.
Tiles 0..51 = color*13 + value-1; 52 = joker. Copies are indistinguishable.
Variant: unrestricted table joker rearrangement; all table tiles must remain.
"""

from collections import Counter
from functools import lru_cache
from itertools import combinations

DECK = tuple(range(52)) * 2 + (52, 52)


@lru_cache(None)
def patterns():
    result = {}

    def add(real, score):
        for n in range(3):
            for replaced in combinations(range(len(real)), n):
                tiles = tuple(
                    sorted(52 if i in replaced else t for i, t in enumerate(real))
                )
                result[tiles] = max(score, result.get(tiles, 0))

    for value in range(13):
        for size in (3, 4):
            for colors in combinations(range(4), size):
                add(tuple(c * 13 + value for c in colors), (value + 1) * size)
    for c in range(4):
        for a in range(13):
            for b in range(a + 3, 14):
                add(tuple(c * 13 + v for v in range(a, b)), sum(range(a + 1, b + 1)))
    return result


def legal_moves(table, rack, opened):
    """All distinct final meld layouts, excluding draw (represented separately as None)."""
    base = Counter(t for meld in table for t in meld) if opened else Counter()
    available = base + Counter(rack)
    options = [
        (m, Counter(m), s) for m, s in patterns().items() if not Counter(m) - available
    ]
    out = []

    def visit(start, used, melds, score):
        if (
            not base - used
            and sum(used.values()) > sum(base.values())
            and (opened or score >= 30)
        ):
            out.append(tuple(melds) if opened else tuple(table) + tuple(melds))
        for i in range(start, len(options)):
            m, counts, points = options[i]
            if not (used + counts) - available:
                visit(i, used + counts, melds + [m], score + points)

    visit(0, Counter(), [], 0)
    return out


def display_meld(meld):
    """Place run jokers at represented ranks; match maximum-score interpretation.

    Solver keys remain sorted multisets. Display order is never used for legality.
    """
    canonical = tuple(sorted(meld))
    if canonical not in patterns():
        raise ValueError("Invalid meld")
    real = [t for t in canonical if t != 52]
    candidates = []
    if (
        len(canonical) <= 4
        and len({t % 13 for t in real}) == 1
        and len({t // 13 for t in real}) == len(real)
    ):
        candidates.append(((real[0] % 13 + 1) * len(canonical), canonical))
    if len({t // 13 for t in real}) == 1:
        color = real[0] // 13
        for start in range(14 - len(canonical)):
            run = tuple(color * 13 + v for v in range(start, start + len(canonical)))
            if all(t in run for t in real):
                ordered = tuple(t if t in real else 52 for t in run)
                candidates.append((sum(t % 13 + 1 for t in run), ordered))
    return max(candidates, key=lambda x: x[0])[1]
