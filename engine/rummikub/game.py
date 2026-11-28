from collections import Counter
from dataclasses import dataclass
from random import Random

from .rules import DECK, legal_moves


@dataclass(frozen=True)
class State:
    racks: tuple[tuple[int, ...], ...]
    pile: tuple[int, ...]
    table: tuple[tuple[int, ...], ...] = ()
    opened: tuple[bool, ...] = (False,) * 4
    turn: int = 0
    passes: int = 0


def deal(seed: int = 0, players: int = 4) -> State:
    if not 2 <= players <= 8:
        raise ValueError("Choose 2–8 players")
    tiles = list(DECK) * (2 if players > 4 else 1)
    Random(seed).shuffle(tiles)
    return State(
        tuple(tuple(sorted(tiles[i * 14 : (i + 1) * 14])) for i in range(players)),
        tuple(tiles[players * 14 :]),
        opened=(False,) * players,
    )


def winners(s: State) -> tuple[int, ...]:
    empty = tuple(i for i, r in enumerate(s.racks) if not r)
    if empty:
        return empty
    if s.passes >= len(s.racks) and not s.pile:
        scores = [sum(30 if t == 52 else t % 13 + 1 for t in r) for r in s.racks]
        return tuple(i for i, x in enumerate(scores) if x == min(scores))
    return ()


def step(
    s: State, move: tuple[tuple[int, ...], ...] | None, validate: bool = True
) -> State:
    if winners(s):
        raise ValueError("Game is terminal")
    racks = list(s.racks)
    opened = list(s.opened)
    pile = s.pile
    if move is None:
        if pile:
            racks[s.turn] = tuple(sorted(racks[s.turn] + (pile[-1],)))
            pile = pile[:-1]
        return State(
            tuple(racks),
            pile,
            s.table,
            s.opened,
            (s.turn + 1) % len(s.racks),
            s.passes + 1 if not s.pile else 0,
        )
    if validate and tuple(sorted(move)) not in {
        tuple(sorted(candidate))
        for candidate in legal_moves(s.table, racks[s.turn], opened[s.turn])
    }:
        raise ValueError("Illegal move")
    played = Counter(t for m in move for t in m) - Counter(
        t for m in s.table for t in m
    )
    racks[s.turn] = tuple(sorted((Counter(racks[s.turn]) - played).elements()))
    opened[s.turn] = True
    return State(
        tuple(racks), pile, move, tuple(opened), (s.turn + 1) % len(s.racks), 0
    )


def greedy(s: State, points: bool = False) -> tuple[tuple[int, ...], ...] | None:
    moves = legal_moves(s.table, s.racks[s.turn], s.opened[s.turn])

    def score(m):
        added = Counter(t for meld in m for t in meld) - Counter(
            t for meld in s.table for t in meld
        )
        return sum(
            n * (30 if t == 52 else t % 13 + 1) if points else n
            for t, n in added.items()
        )

    return max(moves, key=score, default=None)


def rollout(s: State, limit: int = 500) -> tuple[float, ...] | None:
    for _ in range(limit):
        won = winners(s)
        if won:
            return tuple(1 / len(won) if i in won else 0 for i in range(len(s.racks)))
        s = step(s, greedy(s), False)
    return None  # censored, never silently treated as a win
