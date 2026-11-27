# Web

```sh
npm ci
npm run dev
```

Start the Python API on port 8000, then open http://localhost:3000. Set `ENGINE_URL` in `.env.local` to override the backend.

`npm run build` checks the production build. For browser tests, run the web app on port 3100 and the engine on 8000, then `npx playwright install chromium` and `npx playwright test`.

The home screen simulates 2–8 greedy players using shadcn/ui. The original four-player analysis screen is at `/analyze`. Whole-game optimal play is not implemented.
