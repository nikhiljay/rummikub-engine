# Rummikub Engine

Strategic Rummikub analysis with simulated win probabilities. The spectator
view gives each player a win-chance bar for the displayed turn. Estimates use
the visible racks and sample future draws; they are not calibrated odds.

<img width="1160" height="1002" alt="image" src="https://github.com/user-attachments/assets/ceb5003d-78f8-49cd-8522-2ab82247c279" />

- `engine/` — Python rules, simulator, strategy, FastAPI, and tests.
- `web/` — simulation viewer for 2–8 players.
- `docs/engine.md` — rules, assumptions, and implementation limits.
- `docs/benchmarks.md` — measured speed, win rate, and uncertainty.

```sh
cd engine
uv sync
uv run pytest
uv run uvicorn rummikub.api:app --reload
```

API docs: http://localhost:8000/docs. Bots compare legal candidate moves using sampled win chances within a time budget; play is not proven optimal. Five to eight players use two tile sets.

For the frontend, run `cd web && npm ci && npm run dev` in a second terminal, then open http://localhost:3000. Use
Play/Pause or step through the game, and change playback speed from 0.5× to 4×
without restarting a move. Reduced-motion settings skip tile flights.
