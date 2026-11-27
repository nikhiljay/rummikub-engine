# Rummikub Engine

Strategic Rummikub analysis with simulated win probabilities.

- `engine/` — Python rules, simulator, strategy, FastAPI, and tests.
- `web/` — Next.js frontend (planned).
- `docs/engine.md` — rules, assumptions, and implementation limits.

```sh
cd engine
uv sync
uv run pytest
uv run uvicorn rummikub.api:app --reload
```

API docs: http://localhost:8000/docs. The exact reference solver is slow on large positions; estimates are not yet calibrated.
