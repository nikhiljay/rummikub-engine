# Rummikub Engine

Strategic Rummikub analysis with simulated win probabilities.

- `engine/` — Python rules, simulator, strategy, FastAPI, and tests.
- `web/` — shadcn simulation viewer for 2–8 players.
- `docs/engine.md` — rules, assumptions, and implementation limits.

```sh
cd engine
uv sync
uv run pytest
uv run uvicorn rummikub.api:app --reload
```

API docs: http://localhost:8000/docs. Simulation uses a time-limited MILP greedy policy, not optimal game strategy. Five to eight players use two tile sets.

For the frontend, run `cd web && npm ci && npm run dev` in a second terminal, then open http://localhost:3000.

Live: https://rummikub-engine.vercel.app · pushes to `main` deploy both services on Vercel.
