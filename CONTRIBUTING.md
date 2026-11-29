# Development checks

Use Node 26 and Python 3.13. Install locked dependencies with `npm ci --prefix web` and `uv sync --directory engine --locked`.

- Python: `cd engine && uv run ruff format . && uv run ruff check . && uv run pytest`.
- Web: `cd web && npm run format && npm run build && npm run test:e2e`.

The web build runs Prettier checks, ESLint with zero warnings, and strict TypeScript checks before Next.js. Playwright starts both servers automatically; build the web app first.
Set `PLAYWRIGHT_CHROMIUM_EXECUTABLE=/path/to/chromium` if the environment
provides Chromium instead of the bundled Playwright browser.

GitHub Actions runs Python formatting/lint/tests and the web build/browser tests on pull requests and pushes to main. Do not suppress checks to make a change pass; fix the underlying issue. Keep game rules in Python and presentation in the web app. Preserve reduced-motion support and test multi-meld animations when changing movement.

Vercel deploys pushes to main. Check the deployment after publishing. GitHub checks are reported separately; branch protection is not configured by this workflow.

To smoke-test an already running local or deployed web service:

```sh
node scripts/smoke-simulation.mjs http://localhost:3100
node scripts/smoke-simulation.mjs https://rummikub-engine.vercel.app
```

This uses the real web-to-engine route with a fixed seed for 2, 4, and 8 players.
It checks that dealing and stepping conserve tiles, the advertised next-move plan
can be played, and both current-position forecasts are normalized. Timings and
completed samples are diagnostic, not latency or accuracy guarantees. To limit
the run, pass one or more player counts after the URL.
