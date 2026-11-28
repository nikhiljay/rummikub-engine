import { test, expect, type Page } from "@playwright/test";
const table = [
  [0, 1, 2],
  [13, 14, 15],
  [26, 27, 28],
  [39, 40, 41],
  [3, 4, 5],
  [16, 17, 18],
];
async function setup(page: Page) {
  const g = {
    id: "regression",
    token: "demo",
    racks: [table.flat(), [10, 11, 12]],
    table: [],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 100,
    winners: [],
    action: "",
    sets: 1,
  };
  await page.route("**/api/games", (r) => r.fulfill({ json: g }));
  await page.route("**/api/games/regression/step", (r) =>
    r.fulfill({
      json: {
        ...g,
        racks: [[], [10, 11, 12]],
        table,
        turn: 1,
        revision: 1,
        winners: [0],
      },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page.getByRole("button", { name: "New game" }).click();
}
test("table growth does not fly untouched opponent tiles; resize restores visibility", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect.poll(() => page.locator(".flying-tile").count()).toBeGreaterThan(0);
  await expect(
    page.locator(
      '.flying-tile[aria-label="Red 11"],.flying-tile[aria-label="Red 12"],.flying-tile[aria-label="Red 13"]',
    ),
  ).toHaveCount(0);
  await page.setViewportSize({ width: 430, height: 900 });
  await expect(page.locator(".flying-tile")).toHaveCount(0);
  expect(
    await page
      .locator("[data-tile-key]")
      .evaluateAll((els) =>
        els.every((el) => getComputedStyle(el).visibility === "visible"),
      ),
  ).toBe(true);
  await expect(page.getByText("Player 1 wins", { exact: true })).toBeVisible();
});
test("pause freezes current flight and resume completes it", async ({ page }) => {
  await setup(page);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect
    .poll(() => page.locator(".flying-tile[data-flight=active]").count(), {
      timeout: 10000,
    })
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const flight = page.locator(".flying-tile[data-flight=active]").first();
  const before = await flight.evaluate((el) => getComputedStyle(el).transform);
  await page.waitForTimeout(350);
  expect(await flight.evaluate((el) => getComputedStyle(el).transform)).toBe(before);
  await expect(page.getByText("Player 1 wins", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator(".flying-tile")).toHaveCount(0, { timeout: 15000 });
  await expect(page.getByText("Player 1 wins", { exact: true })).toBeVisible();
});
test("reduced motion creates no overlays and scrolling cleans active flight", async ({
  page,
}) => {
  await setup(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.getByText("Player 1 wins", { exact: true })).toBeVisible();
  await expect(page.locator(".flying-tile")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect.poll(() => page.locator(".flying-tile").count()).toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
  await expect(page.locator(".flying-tile")).toHaveCount(0);
  expect(
    await page
      .locator("[data-tile-key]")
      .evaluateAll((els) =>
        els.every((el) => getComputedStyle(el).visibility === "visible"),
      ),
  ).toBe(true);
});

test("drawing animates only the new tile, not the existing rack", async ({ page }) => {
  const g = {
    id: "draw",
    token: "demo",
    racks: [[0, 2, 4], [12]],
    table: [],
    opened: [false, false],
    turn: 0,
    revision: 0,
    pile_count: 100,
    winners: [],
    action: "",
    sets: 1,
  };
  await page.route("**/api/games", (r) => r.fulfill({ json: g }));
  await page.route("**/api/games/draw/step", (r) =>
    r.fulfill({
      json: { ...g, racks: [[0, 1, 2, 4], [12]], turn: 1, revision: 1, pile_count: 99 },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page.getByRole("button", { name: "New game" }).click();
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.locator(".flying-tile")).toHaveCount(1);
  await expect(page.locator(".flying-tile")).toHaveAttribute("aria-label", "Red 2");
  await expect(page.locator(".flying-tile")).toHaveCount(0);
  await expect(page.locator('[data-rack="0"] [data-tile-key]')).toHaveCount(4);
});

test("unchanged melds stay in place when solver order changes", async ({ page }) => {
  const g = {
    id: "stable",
    token: "demo",
    racks: [[26, 27, 28], [12]],
    table: [
      [0, 1, 2],
      [13, 14, 15],
    ],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 50,
    winners: [],
    action: "",
    sets: 1,
  };
  await page.route("**/api/games", (r) => r.fulfill({ json: g }));
  await page.route("**/api/games/stable/step", (r) =>
    r.fulfill({
      json: {
        ...g,
        racks: [[], [12]],
        table: [
          [26, 27, 28],
          [13, 14, 15],
          [0, 1, 2],
        ],
        turn: 1,
        revision: 1,
        winners: [0],
      },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page.getByRole("button", { name: "New game" }).click();
  await expect(page.locator(".meld-motion")).toHaveCount(2);
  const before = await page.locator(".meld-motion").evaluateAll((es) =>
    es.map((e) => ({
      x: e.getBoundingClientRect().x,
      y: e.getBoundingClientRect().y,
      keys: Array.from(e.querySelectorAll("[data-tile-key]")).map((t) =>
        t.getAttribute("data-tile-key"),
      ),
    })),
  );
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.locator(".meld-motion")).toHaveCount(3);
  const after = await page.locator(".meld-motion").evaluateAll((es) =>
    es.slice(0, 2).map((e) => ({
      x: e.getBoundingClientRect().x,
      y: e.getBoundingClientRect().y,
      keys: Array.from(e.querySelectorAll("[data-tile-key]")).map((t) =>
        t.getAttribute("data-tile-key"),
      ),
    })),
  );
  expect(after).toEqual(before);
  await expect(page.locator(".meld-motion[data-motion-active=true]")).toHaveCount(1);
  await expect(page.locator(".flying-tile")).toHaveCount(0);
  await expect(page.locator(".meld-motion[data-motion-active]")).toHaveCount(0);
});
