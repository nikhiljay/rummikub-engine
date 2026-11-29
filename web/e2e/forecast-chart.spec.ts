import { expect, test } from "@playwright/test";

test("win bars follow the displayed position, distinguish uncertainty, and fit mobile", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const game = {
    id: "chart",
    token: "demo",
    racks: [[0, 1, 2], [12], [25], [38]],
    table: [],
    opened: [true, true, true, true],
    turn: 0,
    revision: 0,
    pile_count: 96,
    winners: [],
    action: "Game ready",
    sets: 1,
  };
  await page.route("**/api/games", (route) => route.fulfill({ json: game }));
  const updated = {
    ...game,
    racks: [[0, 1, 2], [12], [25], [38, 34]],
    pile_count: 95,
    turn: 1,
    revision: 1,
    action: "Player 1: drew a tile",
  };
  await page.route("**/api/games/chart/step", (route) =>
    route.fulfill({
      json:
        route.request().postDataJSON().revision === 0
          ? updated
          : {
              ...updated,
              racks: [[], ...updated.racks.slice(1)],
              table: [[0, 1, 2]],
              revision: 2,
              winners: [0],
              action: "Player 1: played 3 tiles",
            },
    }),
  );
  let releaseUpdate = () => {};
  const updateGate = new Promise<void>((resolve) => {
    releaseUpdate = resolve;
  });
  await page.route("**/api/games/chart/probabilities", async (route) => {
    const revision = route.request().postDataJSON().revision;
    if (revision === 1) await updateGate;
    await route.fulfill({
      json: {
        revision,
        pending: false,
        completed: 64,
        censored: 0,
        probabilities: revision === 0 ? [0.665, 0.25, 0.08, 0.005] : [0.5, 0.2, 0.2, 0.1],
        stage: "approximate",
        label: "Simulated estimates.",
      },
    });
  });
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page.getByRole("button", { name: "New Game", exact: true }).click();
  const chart = page.getByRole("region", { name: "Win chances" });
  const first = chart.getByRole("meter", { name: "Player 1 forecast" });
  const fourth = chart.getByRole("meter", { name: "Player 4 forecast" });
  await expect(chart.getByRole("meter")).toHaveCount(4);
  await expect(first).toHaveAttribute("aria-valuenow", "66.5");
  await expect(fourth).toHaveAttribute("aria-valuetext", "<1%");
  await expect(chart.getByText("Estimated from 64 completed simulations")).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);

  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(chart).toHaveAttribute("data-forecast-revision", "1");
  await expect(chart.getByRole("meter")).toHaveCount(4);
  await expect(chart).toHaveAttribute("data-forecast-stale", "true");
  await expect(first).toHaveAttribute("aria-valuetext", "67%, previous position");
  await expect(chart.getByText("Previous position · updating…")).toBeVisible();
  await chart.screenshot({ path: testInfo.outputPath("muted-forecast.png") });
  releaseUpdate();
  await expect(first).toHaveAttribute("aria-valuetext", "50%");
  await expect(chart).toHaveAttribute("data-forecast-stale", "false");

  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(chart).toHaveAttribute("data-forecast-revision", "2");
  await expect(chart.getByText("Exact for this position")).toBeVisible();
  await expect(first).toHaveAttribute("aria-valuetext", "100%");
  await expect(fourth).toHaveAttribute("aria-valuetext", "0%");
});

test("partial odds stay visible while refinement smoothly updates the same bars", async ({
  page,
}) => {
  const game = {
    id: "progress",
    token: "demo",
    racks: [[0], [1]],
    table: [],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 100,
    winners: [],
    action: "ready",
    sets: 1,
  };
  await page.route("**/api/games", (route) => route.fulfill({ json: game }));
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let calls = 0;
  await page.route("**/api/games/progress/probabilities", async (route) => {
    calls++;
    const second = calls > 1;
    if (second) {
      expect(route.request().postDataJSON().cursor).toBe("batch-8");
      await gate;
    }
    await route.fulfill({
      json: {
        probabilities: second ? [0.3, 0.7] : [0.25, 0.75],
        completed: second ? 128 : 8,
        censored: 0,
        pending: !second,
        stage: "approximate",
        cursor: second ? "done" : "batch-8",
        label: "Approximate estimates",
      },
    });
  });
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page.getByRole("button", { name: "New Game", exact: true }).click();
  const chart = page.getByRole("region", { name: "Win chances" });
  const bar = chart.getByRole("meter", { name: "Player 1 forecast" });
  await expect(bar).toHaveAttribute("aria-valuenow", "25");
  await expect(chart.getByText("Refining · 8 completed simulations")).toBeVisible();
  await expect(chart).toHaveAttribute("data-forecast-stale", "false");
  await bar.locator("div").evaluate((el) => el.setAttribute("data-retained", "yes"));
  release();
  await expect(bar).toHaveAttribute("aria-valuenow", "30");
  await expect(bar.locator("div")).toHaveAttribute("data-retained", "yes");
  expect(
    await bar.locator("div").evaluate((el) => getComputedStyle(el).transitionDuration),
  ).toBe("0.7s");
  await expect(chart).toHaveAttribute("aria-busy", "false");
  await page.waitForTimeout(800);
  expect(calls).toBe(2);
});
