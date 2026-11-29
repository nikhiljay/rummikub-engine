import { test, expect } from "@playwright/test";
test.setTimeout(60000);
test("deal, step, play, pause and mobile layout", async ({ page }, testInfo) => {
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await expect(page.locator('[data-slot="empty"]')).toBeVisible();
  await expect(page.getByText("Table", { exact: true })).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Restart game", exact: true }),
  ).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath("empty.png"), fullPage: true });
  await expect(page.getByRole("button", { name: "Step", exact: true })).toBeDisabled();
  for (const n of [2, 4, 8]) {
    await page.getByLabel("Players", { exact: true }).selectOption(String(n));
    await page
      .getByRole("button", { name: /^(New game|Restart game)$/i })
      .and(page.locator(":enabled"))
      .click();
    await expect(
      page.getByText("14 tiles · Needs 30 to open", { exact: true }),
    ).toHaveCount(n);
    await expect(
      page.getByLabel("Player 1 simulated win chance", { exact: true }),
    ).toHaveText(/\d+%/, { timeout: 15000 });
    await expect(page.getByText("Playing", { exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Step", exact: true }).click();
    await expect(page.getByText(/1 turns played/)).toBeVisible();
  }
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.getByText(/2 turns played/)).toBeVisible({ timeout: 20000 });
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  const text = await page.getByText(/turns played/).innerText();
  await page.waitForTimeout(900);
  await expect(page.getByText(/turns played/)).toHaveText(text);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
  const select = await page.getByLabel("Players", { exact: true }).boundingBox();
  expect(select?.width).toBeGreaterThan(100);
  await page.screenshot({ path: testInfo.outputPath("mobile.png"), fullPage: true });
});

test("move animation preserves duplicate tiles and honors reduced motion", async ({
  page,
}) => {
  const initial = {
    id: "demo",
    token: "demo",
    racks: [
      [0, 0, 1, 2],
      [4, 5, 6],
    ],
    table: [],
    opened: [true, false],
    turn: 0,
    revision: 0,
    pile_count: 99,
    winners: [],
    action: "Game ready",
    sets: 1,
  };
  await page.route("**/api/games", (route) => route.fulfill({ json: initial }));
  await page.route("**/api/games/demo/step", (route) =>
    route.fulfill({
      json: {
        ...initial,
        racks: [[0], [4, 5, 6]],
        table: [[0, 1, 2]],
        turn: 1,
        revision: 1,
        action: "Player 1: played 3 tiles",
      },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page
    .getByRole("button", { name: /^(New game|Restart game)$/i })
    .and(page.locator(":enabled"))
    .click();
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect.poll(() => page.locator(".flying-tile").count()).toBeGreaterThan(0);
  await expect
    .poll(() => page.locator('.flying-tile[data-flight="active"]').count())
    .toBeGreaterThan(0);
  const flights = await page
    .locator(".flying-tile")
    .evaluateAll((els) =>
      els.flatMap((el) =>
        el
          .getAnimations()
          .flatMap((a) =>
            (a.effect as KeyframeEffect).getKeyframes().map((k) => String(k.transform)),
          ),
      ),
    );
  expect(flights.some((t) => /translate\(/.test(t))).toBe(true);
  await expect(page.locator(".flying-tile")).toHaveCount(0, { timeout: 20000 });
  await expect(page.getByText(/1 turns played/)).toBeVisible();
  await expect(page.getByLabel("New or rearranged meld")).toHaveCount(1);
  await expect(page.locator(".player-motion").first().locator(".game-tile")).toHaveCount(
    1,
  );
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await page
      .getByLabel("New or rearranged meld")
      .evaluate((el) => getComputedStyle(el).animationName),
  ).toBe("none");
});

test("reorganization keeps existing tile identities while moving rack tiles", async ({
  page,
}) => {
  const g = {
    id: "reorg",
    token: "demo",
    racks: [[17, 30], [12]],
    table: [[0, 1, 2, 3, 4, 5, 6, 7, 8]],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 0,
    winners: [],
    action: "Game ready",
    sets: 1,
  };
  await page.route("**/api/games", (r) => r.fulfill({ json: g }));
  await page.route("**/api/games/reorg/step", (r) =>
    r.fulfill({
      json: {
        ...g,
        racks: [[], [12]],
        table: [
          [0, 1, 2, 3],
          [4, 17, 30],
          [5, 6, 7, 8],
        ],
        revision: 1,
        turn: 1,
        winners: [0],
      },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page
    .getByRole("button", { name: /^(New game|Restart game)$/i })
    .and(page.locator(":enabled"))
    .click();
  await expect(page.locator("[data-tile-key]")).toHaveCount(12);
  const before = await page
    .locator("[data-tile-key]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-tile-key")).sort());
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect.poll(() => page.locator(".flying-tile").count()).toBeGreaterThan(0);
  await expect(page.locator(".flying-tile")).toHaveCount(0, { timeout: 20000 });
  const after = await page
    .locator("[data-tile-key]")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-tile-key")).sort());
  expect(after).toEqual(before);
  await expect(page.getByLabel("New or rearranged meld")).toHaveCount(3);
});

test("two melds travel sequentially, not simultaneously", async ({ page }) => {
  const g = {
    id: "two-melds",
    token: "demo",
    racks: [[0, 1, 2, 13, 14, 15], [12]],
    table: [],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 0,
    winners: [],
    action: "Game ready",
    sets: 1,
  };
  await page.route("**/api/games", (r) => r.fulfill({ json: g }));
  await page.route("**/api/games/two-melds/step", (r) =>
    r.fulfill({
      json: {
        ...g,
        racks: [[], [12]],
        table: [
          [0, 1, 2],
          [13, 14, 15],
        ],
        revision: 1,
        turn: 1,
        winners: [0],
      },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page
    .getByRole("button", { name: /^(New game|Restart game)$/i })
    .and(page.locator(":enabled"))
    .click();
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.locator('.move-cue[data-phase="cue"]')).toHaveCount(1);
  await expect(page.locator('.flying-tile[data-flight="active"]')).toHaveCount(0);
  const waiting = await page
    .locator(".flying-tile")
    .evaluateAll((tiles) => tiles.map((tile) => tile.getBoundingClientRect().toJSON()));
  await page.waitForTimeout(100);
  expect(
    await page
      .locator(".flying-tile")
      .evaluateAll((tiles) => tiles.map((tile) => tile.getBoundingClientRect().toJSON())),
  ).toEqual(waiting);
  await expect(
    page.locator(".flying-tile[data-flight=active][data-color=Red]"),
  ).toHaveCount(3);
  await expect(
    page.locator(".flying-tile[data-flight=active][data-color=Blue]"),
  ).toHaveCount(0);
  await expect(
    page.locator(".flying-tile[data-flight=active][data-color=Blue]"),
  ).toHaveCount(3);
  await expect(page.locator(".flying-tile[data-color=Red]")).toHaveCount(0);
  await expect(page.locator(".flying-tile")).toHaveCount(0, { timeout: 20000 });
});

test("skip finishes animation during playback and advances between turns", async ({
  page,
}) => {
  const initial = {
    id: "skip",
    token: "demo",
    racks: [[0, 1, 2, 13, 14, 15, 25], [12]],
    table: [],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 0,
    winners: [],
    action: "Game ready",
    sets: 1,
  };
  let requests = 0;
  await page.route("**/api/games", (route) => route.fulfill({ json: initial }));
  await page.route("**/api/games/skip/step", async (route) => {
    requests++;
    await route.fulfill({
      json: {
        ...initial,
        racks: [[25], [12]],
        table: [
          [0, 1, 2],
          [13, 14, 15],
        ],
        revision: requests,
        turn: requests % 2,
      },
    });
  });
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page.getByRole("button", { name: "New Game", exact: true }).click();
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const skip = page.getByRole("button", { name: "Step", exact: true });
  await skip.click();
  await expect(page.locator(".flying-tile")).not.toHaveCount(0);
  await expect(skip).toBeEnabled();
  await skip.click();
  await expect(page.locator(".flying-tile")).toHaveCount(0, { timeout: 1000 });
  await expect(page.locator(".move-cue")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  expect(requests).toBe(1);
  await skip.click();
  await expect(page.getByText(/2 turns played/)).toBeVisible({ timeout: 1000 });
  await expect(page.getByText(/3 turns played/)).toBeVisible({ timeout: 5000 });
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  expect(
    await page
      .locator("[data-tile-key]")
      .evaluateAll((tiles) =>
        tiles.every((tile) => getComputedStyle(tile).visibility !== "hidden"),
      ),
  ).toBe(true);
});

test("keyboard playback and history replay preserve recorded turns", async ({ page }) => {
  const initial = {
    id: "history",
    token: "demo",
    racks: [[0, 1, 2, 3], [12]],
    table: [],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 0,
    winners: [],
    action: "Game ready",
    sets: 1,
  };
  let requests = 0;
  await page.route("**/api/games", (route) => route.fulfill({ json: initial }));
  await page.route("**/api/games/history/step", (route) => {
    requests++;
    return route.fulfill({
      json: {
        ...initial,
        revision: requests,
        racks: [[3], [12]],
        table: [[0, 1, 2]],
        turn: 1,
      },
    });
  });
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page.getByRole("button", { name: "New Game", exact: true }).click();
  await expect(page.getByRole("button", { name: "Step", exact: true })).toBeEnabled();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText(/1 turns played/)).toBeVisible();
  await expect(page.locator(".flying-tile, .move-cue")).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByText(/0 turns played/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await expect(page.locator("[data-rack='0'] [data-tile-key]")).toHaveCount(4);
  await expect(page.getByRole("button", { name: "Step", exact: true })).toBeEnabled();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText(/1 turns played/)).toBeVisible();
  expect(requests).toBe(1);
  // Repeated keydown events are what the browser emits while a key is held.
  await page.keyboard.down("ArrowRight");
  await expect(page.getByText(/2 turns played/)).toBeVisible();
  await page.keyboard.down("ArrowRight");
  await expect(page.getByText(/3 turns played/)).toBeVisible();
  await page.keyboard.up("ArrowRight");
  await page.waitForTimeout(250);
  expect(requests).toBe(3);
  await page.keyboard.down("ArrowLeft");
  await expect(page.getByText(/2 turns played/)).toBeVisible();
  await page.keyboard.down("ArrowLeft");
  await expect(page.getByText(/1 turns played/)).toBeVisible();
  await page.keyboard.up("ArrowLeft");
  await expect(page.locator(".flying-tile, .move-cue")).toHaveCount(0);
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Pause", exact: true })).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  await page.getByLabel("Players", { exact: true }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByText(/1 turns played/)).toBeVisible();
});

test("slow estimates never show a previous position as current", async ({ page }) => {
  const initial = {
    id: "estimates",
    token: "demo",
    racks: [[0], [1]],
    table: [],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 0,
    winners: [],
    action: "ready",
    sets: 1,
  };
  await page.route("**/api/games", (route) => route.fulfill({ json: initial }));
  let revision = 0;
  await page.route("**/api/games/estimates/step", (route) =>
    route.fulfill({
      json: { ...initial, revision: ++revision },
    }),
  );
  let release: (() => void) | undefined;
  await page.route("**/api/games/estimates/probabilities", async (route) => {
    const turn = route.request().postDataJSON().revision;
    if (turn === 0)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    else await new Promise((resolve) => setTimeout(resolve, 1200));
    await route.fulfill({
      json: {
        probabilities: turn === 0 ? [0.25, 0.75] : [0.5, 0.5],
        completed: 64,
        censored: 0,
        label: "Simulated win chance",
      },
    });
  });
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page.getByRole("button", { name: "New Game", exact: true }).click();
  await expect.poll(() => !!release).toBe(true);
  await expect(
    page
      .getByLabel("Player 1 simulated win chance", { exact: true })
      .getByRole("status", { name: "Calculating win chance" }),
  ).toBeVisible();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText(/1 turns played/)).toBeVisible();
  release!();
  const chance = page.getByLabel("Player 1 simulated win chance", { exact: true });
  await expect(chance).not.toHaveText("25% win");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText(/2 turns played/)).toBeVisible();
  await expect(chance).not.toHaveText("25% win");
  await expect(chance).toHaveText("50% win");
  await expect(chance).toHaveAttribute("aria-busy", "false");
  await expect(chance.getByRole("status")).toHaveCount(0);
});

test("dark mode follows system preference and remembers the toggle", async ({
  page,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await expect(page.locator("html")).toHaveClass(/dark/);
  const darkBackground = await page
    .locator("body")
    .evaluate((el) => getComputedStyle(el).backgroundColor);
  await page.getByRole("button", { name: "Toggle dark mode" }).click();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  expect(
    await page.locator("body").evaluate((el) => getComputedStyle(el).backgroundColor),
  ).not.toBe(darkBackground);
  await page.reload();
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.getByRole("button", { name: "Toggle dark mode" }).click();
  await page.getByRole("button", { name: "New Game", exact: true }).click();
  await expect(
    page.getByLabel("Player 1 simulated win chance", { exact: true }),
  ).toHaveText(/\d+%/, { timeout: 15000 });
  await page.screenshot({ path: testInfo.outputPath("dark.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
  ).toBe(true);
});

test("legacy preliminary estimates stay hidden and recorded plans accompany live steps", async ({
  page,
}) => {
  const game = {
    id: "refinement",
    token: "demo",
    racks: [[0], [1]],
    table: [],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 1,
    winners: [],
    action: "ready",
    sets: 1,
  };
  await page.route("**/api/games", (route) => route.fulfill({ json: game }));
  let release: (() => void) | undefined;
  let requests = 0;
  let stepCursor: string | undefined;
  await page.route("**/api/games/refinement/step", (route) => {
    stepCursor = route.request().postDataJSON().evaluation_cursor;
    return route.fulfill({ json: { ...game, revision: 1 } });
  });
  await page.route("**/api/games/refinement/probabilities", async (route) => {
    const body = route.request().postDataJSON();
    requests++;
    if (body.revision === 1) {
      expect(body.cursor).toBe("finished");
      await route.fulfill({
        json: {
          probabilities: [0.375, 0.625],
          completed: 8,
          censored: 0,
          pending: false,
          cursor: "next",
          stage: "engine",
          label: "Engine-play estimate",
        },
      });
    } else if (!body.cursor) {
      await route.fulfill({
        json: {
          probabilities: [0.25, 0.75],
          completed: 16,
          censored: 0,
          pending: true,
          cursor: "continue",
          stage: "preliminary",
          engine_completed: 0,
          engine_target: 8,
          label: "Preliminary estimate",
        },
      });
    } else {
      expect(body.cursor).toBe("continue");
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      await route.fulfill({
        json: {
          probabilities: [0.375, 0.625],
          completed: 8,
          censored: 0,
          pending: false,
          cursor: "finished",
          stage: "engine",
          label: "Engine-play estimate",
        },
      });
    }
  });
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page.getByRole("button", { name: "New Game", exact: true }).click();
  const chance = page.getByLabel("Player 1 simulated win chance", { exact: true });
  await expect(chance).not.toHaveText("25% win");
  await expect(chance).toHaveAttribute("aria-busy", "true");
  await expect(chance).toHaveAttribute("title", /Preliminary/);
  await expect.poll(() => !!release).toBe(true);
  release!();
  await expect(chance).toHaveText("38% win");
  await expect(chance).toHaveAttribute("aria-busy", "false");
  await expect(chance).toHaveAttribute("title", /Engine-play/);
  await page.waitForTimeout(700);
  expect(requests).toBe(2);
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText(/1 turns played/)).toBeVisible();
  await expect(chance).toHaveText("38% win");
  expect(stepCursor).toBe("finished");
});

test("sampled extremes never display as certain wins or losses", async ({ page }) => {
  await page.route("**/api/games", (route) =>
    route.fulfill({
      json: {
        id: "uncertainty",
        token: "demo",
        racks: [[0], [1]],
        table: [],
        opened: [true, true],
        turn: 0,
        revision: 0,
        pile_count: 4,
        winners: [],
        action: "ready",
        sets: 1,
      },
    }),
  );
  await page.route("**/api/games/uncertainty/probabilities", (route) =>
    route.fulfill({
      json: {
        probabilities: [0.003, 0.997],
        completed: 64,
        censored: 0,
        pending: false,
        stage: "approximate",
        label: "Approximate win chance",
      },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page.getByRole("button", { name: "New Game", exact: true }).click();
  await expect(
    page.getByLabel("Player 1 simulated win chance", { exact: true }),
  ).toHaveText("<1% win");
  await expect(
    page.getByLabel("Player 2 simulated win chance", { exact: true }),
  ).toHaveText(">99% win");
});
