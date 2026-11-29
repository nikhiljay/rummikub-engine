import { expect, test } from "@playwright/test";

test("win bars follow the displayed position, distinguish uncertainty, and fit mobile", async ({
  page,
}) => {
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
  await expect(chart.getByRole("meter")).toHaveCount(0);
  await expect(chart.getByText("Simulating this position…")).toBeVisible();
  releaseUpdate();
  await expect(first).toHaveAttribute("aria-valuetext", "50%");

  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(chart).toHaveAttribute("data-forecast-revision", "2");
  await expect(chart.getByText("Exact for this position")).toBeVisible();
  await expect(first).toHaveAttribute("aria-valuetext", "100%");
  await expect(fourth).toHaveAttribute("aria-valuetext", "0%");
});
