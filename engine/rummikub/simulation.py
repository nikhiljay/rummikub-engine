"""Small local in-memory simulation sessions. All racks intentionally public."""
from dataclasses import asdict
from threading import Lock
from uuid import uuid4
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field
from .game import deal, step, winners
from .solver import choose

router=APIRouter(prefix='/games')
_sessions={}
_lock=Lock()
class NewGame(BaseModel):
    players: int=Field(default=4, ge=2, le=8)
    seed: int=Field(default=0, ge=0, le=2147483647)
class Advance(BaseModel):
    revision: int=Field(ge=0)

def snapshot(id, record):
    state,revision,action=record
    data=asdict(state); data.pop('pile')
    return dict(id=id,**data,pile_count=len(state.pile),revision=revision,winners=winners(state),action=action,
        sets=2 if len(state.racks)>4 else 1,policy='Maximize tiles this turn (MILP); not optimal whole-game play')

@router.post('')
def new_game(request: NewGame):
    with _lock:
        if len(_sessions)>=64: _sessions.pop(next(iter(_sessions)))
        id=str(uuid4()); record=(deal(request.seed,request.players),0,'Game ready')
        _sessions[id]=record
        return snapshot(id,record)

@router.post('/{id}/step')
def advance(id: str, request: Advance):
    with _lock:
        if id not in _sessions: raise HTTPException(404,'Game expired. Start a new game.')
        state,revision,_=_sessions[id]
        if request.revision!=revision: raise HTTPException(409,'Game has already advanced. Start a new game.')
        if winners(state): return snapshot(id,_sessions[id])
        move,status=choose(state)
        after=step(state,move,False)
        count=len(state.racks[state.turn])-len(after.racks[state.turn])
        action=f'Player {state.turn+1}: '+(f'played {count} tiles' if move else 'drew a tile' if state.pile else 'passed')
        label='best immediate tile count' if status=='optimal' else status
        record=(after,revision+1,action+f' · {label}')
        _sessions[id]=record
        return snapshot(id,record)
