from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field
from .rules import patterns
from .strategy import sample_worlds, evaluate
app=FastAPI(title='Rummikub strategic engine',version='0.1.0')
class Position(BaseModel):
    table: list[list[int]]=[]
    rack: list[int]
    counts: list[int]=Field(min_length=4,max_length=4)
    opened: list[bool]=Field(min_length=4,max_length=4)
    turn: int=Field(ge=0,le=3)
    pile_count: int=Field(ge=0,le=106)
    samples: int=Field(default=8,ge=1,le=100)
    seed: int=0
@app.post('/analyze')
def analyze(p: Position):
    if any(n<0 or n>106 for n in p.counts) or any(t<0 or t>52 for t in p.rack) or any(tuple(sorted(m)) not in patterns() for m in p.table):
        raise HTTPException(422,'Invalid position')
    try:
        worlds=sample_worlds(tuple(tuple(sorted(m)) for m in p.table),p.rack,p.counts,p.opened,p.turn,p.pile_count,p.samples,p.seed)
        return evaluate(worlds)
    except ValueError as e: raise HTTPException(422,str(e)) from e

from .simulation import router
app.include_router(router)
