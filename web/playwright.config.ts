import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  use: {
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    },
  },
  webServer: process.env.TEST_BASE_URL
    ? undefined
    : [
        {
          command: "npm run start -- --port 3100",
          url: "http://localhost:3100",
          reuseExistingServer: !process.env.CI,
        },
        {
          command: "uv run --directory ../engine uvicorn rummikub.api:app --port 8000",
          url: "http://localhost:8000/docs",
          reuseExistingServer: !process.env.CI,
        },
      ],
});
