"""Small local in-memory simulation sessions. All racks intentionally public."""

from dataclasses import asdict
from threading import Lock
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field

from .evaluation import forecast, recorded_move
from .game import deal, step, winners
from .policy import engine_move
from .rules import display_meld
from .tokens import decode, encode

router = APIRouter(prefix="/games")
_sessions = {}
_lock = Lock()


class NewGame(BaseModel):
    players: int = Field(default=4, ge=2, le=8)
    seed: int = Field(default=0, ge=0, le=2147483647)


class Advance(BaseModel):
    revision: int = Field(ge=0)
    token: str | None = Field(default=None, max_length=16000)
    evaluation_cursor: str | None = Field(default=None, max_length=256000)


class EvaluationRequest(Advance):
    cursor: str | None = Field(default=None, max_length=256000)


def snapshot(id, record):
    state, revision, action = record
    data = asdict(state)
    data.pop("pile")
    data["table"] = [display_meld(m) for m in state.table]
    return dict(
        id=id,
        token=encode(id, record),
        **data,
        pile_count=len(state.pile),
        revision=revision,
        winners=winners(state),
        action=action,
        sets=2 if len(state.racks) > 4 else 1,
        policy="Maximize sampled win chance over bounded candidate moves; not proven optimal",
    )


@router.post("")
def new_game(request: NewGame):
    with _lock:
        if len(_sessions) >= 64:
            _sessions.pop(next(iter(_sessions)))
        id = str(uuid4())
        record = (deal(request.seed, request.players), 0, "Game ready")
        if len(_sessions) >= 64:
            _sessions.pop(next(iter(_sessions)))
        _sessions[id] = record
        return snapshot(id, record)


@router.post("/{id}/step")
def advance(id: str, request: Advance):
    with _lock:
        if request.token:
            try:
                record = decode(request.token, id)
            except ValueError as e:
                raise HTTPException(422, str(e)) from e
        else:
            if id not in _sessions:
                raise HTTPException(404, "Game expired. Start a new game.")
            record = _sessions[id]
    state, revision, record_before_action = record
    if request.revision != revision:
        raise HTTPException(409, "Game has already advanced. Start a new game.")
    if winners(state):
        return snapshot(id, record)
    found, move = False, None
    if request.evaluation_cursor:
        try:
            found, move = recorded_move(
                state, binding=f"{id}:{revision}", cursor=request.evaluation_cursor
            )
        except ValueError as e:
            raise HTTPException(422, str(e)) from e
    if found:
        decision = dict(policy="recorded engine plan", cached=True, elapsed=0)
    else:
        move, decision = engine_move(state)
    after = step(state, move, False)
    count = len(state.racks[state.turn]) - len(after.racks[state.turn])
    action = f"Player {state.turn + 1}: " + (
        f"played {count} tiles" if move else "drew a tile" if state.pile else "passed"
    )
    label = decision["policy"]
    record = (after, revision + 1, action + f" · {label}")
    with _lock:
        if not request.token and _sessions.get(id) != (
            state,
            revision,
            record_before_action,
        ):
            raise HTTPException(409, "Game has already advanced. Start a new game.")
        if len(_sessions) >= 64:
            _sessions.pop(next(iter(_sessions)))
        _sessions[id] = record
    return dict(**snapshot(id, record), decision=decision)


@router.post("/{id}/probabilities")
def probabilities(id: str, request: EvaluationRequest):
    if not request.token:
        raise HTTPException(422, "Game snapshot required")
    try:
        state, revision, _ = decode(request.token, id)
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    if revision != request.revision:
        raise HTTPException(409, "Snapshot revision mismatch")
    try:
        result = forecast(
            state,
            binding=f"{id}:{revision}",
            cursor=request.cursor,
            fast=True,
            progressive=True,
        )
    except ValueError as e:
        raise HTTPException(422, str(e)) from e
    return dict(revision=revision, **result)
