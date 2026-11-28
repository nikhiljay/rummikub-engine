# Development checks

Use Node 26 and Python 3.13. Install locked dependencies with `npm ci --prefix web` and `uv sync --directory engine --locked`.

- Python: `cd engine && uv run ruff format . && uv run ruff check . && uv run pytest`.
- Web: `cd web && npm run format && npm run build && npm run test:e2e`.

The web build runs Prettier checks, ESLint with zero warnings, and strict TypeScript checks before Next.js. Playwright starts both servers automatically; build the web app first.

GitHub Actions runs Python formatting/lint/tests and the web build/browser tests on pull requests and pushes to main. Do not suppress checks to make a change pass; fix the underlying issue. Keep game rules in Python and presentation in the web app. Preserve reduced-motion support and test multi-meld animations when changing movement.

Vercel deploys pushes to main. Check the deployment after publishing. GitHub checks are reported separately; branch protection is not configured by this workflow.
