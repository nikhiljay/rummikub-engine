# Rummikub Engine

Strategic Rummikub analysis with simulated win probabilities.

- `engine/` — Python rules, simulator, strategy, FastAPI, and tests.
- `web/` — Next.js position editor and simulated win-probability chart.
- `docs/engine.md` — rules, assumptions, and implementation limits.

```sh
cd engine
uv sync
uv run pytest
uv run uvicorn rummikub.api:app --reload
```

API docs: http://localhost:8000/docs. The exact reference solver is slow on large positions; estimates are not yet calibrated.

For the frontend, run `cd web && npm ci && npm run dev` in a second terminal, then open http://localhost:3000.
