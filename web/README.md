# Web

```sh
npm ci
npm run dev
```

Open http://localhost:3000 with the Python engine running on port 8000. Set `ENGINE_URL` in `.env.local` to override its address. `npm run build` checks the production build.

Analysis requests time out after 30 seconds; the Python reference solver may continue working after a timeout. Use small positions locally until bounded engine workers are implemented.
