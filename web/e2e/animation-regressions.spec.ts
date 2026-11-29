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
        action: "Player 1: played 18 tiles · recorded engine plan",
      },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page
    .getByRole("button", { name: /^(New game|Restart game)$/i })
    .and(page.locator(":enabled"))
    .click();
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
  await expect(page.locator(".move-cue")).toHaveCount(0);
  expect(
    await page
      .locator("[data-tile-key]")
      .evaluateAll((els) =>
        els.every((el) => getComputedStyle(el).visibility === "visible"),
      ),
  ).toBe(true);
  await expect(
    page.locator('[data-rack="0"]').getByText("Winner", { exact: true }),
  ).toBeVisible();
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
  // WAAPI commits a pending pause on the next rendering frame.
  await flight.evaluate(async (el) => {
    await Promise.all(el.getAnimations().map((animation) => animation.ready));
  });
  const before = await flight.evaluate((el) => getComputedStyle(el).transform);
  await page.waitForTimeout(350);
  expect(await flight.evaluate((el) => getComputedStyle(el).transform)).toBe(before);
  await expect(
    page.locator('[data-rack="0"]').getByText("Winner", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator(".flying-tile")).toHaveCount(0, { timeout: 15000 });
  await expect(
    page.locator('[data-rack="0"]').getByText("Winner", { exact: true }),
  ).toBeVisible();
});
test("reduced motion creates no overlays and scrolling cleans active flight", async ({
  page,
}) => {
  await setup(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(
    page.locator('[data-rack="0"]').getByText("Winner", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".flying-tile")).toHaveCount(0);
  await expect(page.locator(".move-cue")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page
    .getByRole("button", { name: /^(New game|Restart game)$/i })
    .and(page.locator(":enabled"))
    .click();
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect.poll(() => page.locator(".flying-tile").count()).toBeGreaterThan(0);
  await page.evaluate(() => window.dispatchEvent(new Event("scroll")));
  await expect(page.locator(".flying-tile")).toHaveCount(0);
  await expect(page.locator(".move-cue")).toHaveCount(0);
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
  await page
    .getByRole("button", { name: /^(New game|Restart game)$/i })
    .and(page.locator(":enabled"))
    .click();
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.locator(".flying-tile")).toHaveCount(1);
  await expect(page.locator(".flying-tile")).toHaveAttribute("aria-label", "Red 2");
  await expect(page.locator(".flying-tile")).toHaveCount(0);
  await expect(page.locator(".move-cue")).toHaveCount(0);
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
  await page
    .getByRole("button", { name: /^(New game|Restart game)$/i })
    .and(page.locator(":enabled"))
    .click();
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
  await expect(page.locator(".move-cue")).toHaveCount(0);
  await expect(page.locator(".meld-motion[data-motion-active]")).toHaveCount(0);
});

for (const { width, swap } of [
  { width: 1100, swap: false },
  { width: 390, swap: false },
  { width: 1100, swap: true },
]) {
  test(`rearrangement never parks tiles on top of each other at ${width}px (swap: ${swap})`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 1000 });
    const initial = {
      id: "collision",
      token: "demo",
      racks: [swap ? [29, 30] : [17, 30], [12]],
      table: swap
        ? [
            [0, 13, 26],
            [1, 14, 27],
            [2, 15, 28],
          ]
        : [[0, 1, 2, 3, 4, 5, 6, 7, 8]],
      opened: [true, true],
      turn: 0,
      revision: 0,
      pile_count: 0,
      winners: [],
      action: "",
      sets: 1,
    };
    await page.route("**/api/games", (r) => r.fulfill({ json: initial }));
    await page.route("**/api/games/collision/step", (r) =>
      r.fulfill({
        json: {
          ...initial,
          racks: [[], [12]],
          table: swap
            ? [
                [0, 1, 2],
                [13, 14, 15],
                [26, 27, 28, 29, 30],
              ]
            : [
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
    await page.getByRole("button", { name: "Step", exact: true }).click();
    await expect.poll(() => page.locator(".flying-tile").count()).toBeGreaterThan(0);
    await page.screenshot({
      path: testInfo.outputPath("rearrangement.png"),
      fullPage: true,
    });
    const result = await page.evaluate(async () => {
      let collisions = 0;
      let outsideRack = 0;
      let clippedDestinations = 0;
      let outlinedFrames = 0;
      let largestParkedGroup = 0;
      let misalignedParkedTiles = 0;
      let parkedFrames = 0;
      let highlightedParking = 0;
      let frames = 0;
      const start = performance.now();
      while (
        document.querySelector(".flying-tile") &&
        performance.now() - start < 20000
      ) {
        largestParkedGroup = Math.max(
          largestParkedGroup,
          document.querySelectorAll(
            '.flying-tile[data-flight="active"][data-move-kind="park"]',
          ).length,
        );
        if (
          document.querySelector(
            '.flying-tile[data-flight="active"][data-move-kind="park"]',
          ) &&
          document.querySelector(".move-cue")
        )
          highlightedParking++;
        const surface = document.querySelector<HTMLElement>("[data-table-surface]")!;
        const contentLeft =
          surface.getBoundingClientRect().left +
          parseFloat(getComputedStyle(surface).paddingLeft);
        const gap = parseFloat(
          getComputedStyle(document.querySelector(".meld-motion")!).columnGap,
        );
        for (const tile of document.querySelectorAll<HTMLElement>(
          '.flying-tile[data-move-kind="park"]:not([data-flight="active"])',
        )) {
          const rect = tile.getBoundingClientRect();
          const column = (rect.left - contentLeft) / (rect.width + gap);
          if (Math.abs(column - Math.round(column)) > 0.03) misalignedParkedTiles++;
          parkedFrames++;
        }
        const stationary = Array.from(
          document.querySelectorAll<HTMLElement>("[data-tile-key], .flying-tile"),
        )
          .filter(
            (el) =>
              getComputedStyle(el).visibility !== "hidden" &&
              el.dataset.flight !== "active",
          )
          .map((el) => el.getBoundingClientRect());
        for (let i = 0; i < stationary.length; i++) {
          for (let j = i + 1; j < stationary.length; j++) {
            const a = stationary[i],
              b = stationary[j];
            if (
              Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2
            )
              collisions++;
          }
        }
        for (const tile of document.querySelectorAll<HTMLElement>(
          "[data-waiting-rack]",
        )) {
          const rack = document
            .querySelector(`[data-rack="${tile.dataset.waitingRack}"]`)!
            .getBoundingClientRect();
          const rect = tile.getBoundingClientRect();
          if (rect.top < rack.top || rect.bottom > rack.bottom + 1) outsideRack++;
        }
        const cue = document.querySelector<HTMLElement>('.move-cue[data-phase="tiles"]');
        if (cue && document.querySelector('.meld-motion[data-motion-active="true"]')) {
          const border = cue.getBoundingClientRect();
          for (const tile of document.querySelectorAll<HTMLElement>(
            '.flying-tile[data-flight="active"][data-focus="true"]',
          )) {
            const effect = tile.getAnimations()[0]?.effect as KeyframeEffect | undefined;
            const last = effect?.getKeyframes().at(-1);
            if (!last) continue;
            const transform = new DOMMatrix(String(last.transform));
            const left = parseFloat(tile.style.left) + transform.m41;
            const top = parseFloat(tile.style.top) + transform.m42;
            const rect = tile.getBoundingClientRect();
            if (
              left < border.left + 1.5 ||
              top < border.top + 1.5 ||
              left + rect.width > border.right - 1.5 ||
              top + rect.height > border.bottom - 1.5
            )
              clippedDestinations++;
            if (
              Number(getComputedStyle(cue).zIndex) >=
              Number(getComputedStyle(tile).zIndex)
            )
              clippedDestinations++;
            outlinedFrames++;
          }
        }
        frames++;
        await new Promise(requestAnimationFrame);
      }
      return {
        collisions,
        outsideRack,
        clippedDestinations,
        outlinedFrames,
        largestParkedGroup,
        misalignedParkedTiles,
        parkedFrames,
        highlightedParking,
        frames,
        elapsed: performance.now() - start,
      };
    });
    expect(result.frames).toBeGreaterThan(5);
    expect(result.collisions).toBe(0);
    expect(result.outsideRack).toBe(0);
    expect(result.clippedDestinations).toBe(0);
    expect(result.outlinedFrames).toBeGreaterThan(5);
    expect(result.misalignedParkedTiles).toBe(0);
    expect(result.highlightedParking).toBe(0);
    if (swap) {
      expect(result.largestParkedGroup).toBeGreaterThan(1);
      expect(result.parkedFrames).toBeGreaterThan(0);
    }
    expect(result.elapsed).toBeLessThan(20000);
    await expect(
      page.locator('[data-rack="0"]').getByText("Winner", { exact: true }),
    ).toBeVisible();
    await expect(page.locator(".flying-tile")).toHaveCount(0);
    await expect(page.locator(".move-cue")).toHaveCount(0);
    await expect(page.locator(".meld-motion [data-tile-key]")).toHaveCount(11);
  });
}

test("neighboring melds shift while the fourth tile fills the opened space", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  const initial = {
    id: "shift",
    token: "demo",
    racks: [[3, 12], [11]],
    table: [
      [0, 1, 2],
      [13, 14, 15],
      [26, 27, 28],
    ],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 50,
    winners: [],
    action: "",
    sets: 1,
  };
  await page.route("**/api/games", (r) => r.fulfill({ json: initial }));
  await page.route("**/api/games/shift/step", (r) =>
    r.fulfill({
      json: {
        ...initial,
        racks: [[12], [11]],
        table: [
          [0, 1, 2, 3],
          [13, 14, 15],
          [26, 27, 28],
        ],
        turn: 1,
        revision: 1,
      },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page
    .getByRole("button", { name: /^(New game|Restart game)$/i })
    .and(page.locator(":enabled"))
    .click();
  await page.getByRole("button", { name: "Step", exact: true }).click();
  const shifting = page.locator(
    '.flying-tile[data-flight="active"]:is([data-color="Blue"], [data-color="Black"])',
  );
  await expect(shifting).toHaveCount(6);
  await expect(page.locator('.move-cue[data-phase="tiles"]')).toHaveCount(1);
  await expect(
    page.locator('.flying-tile[data-flight="active"][aria-label="Red 4"]'),
  ).toHaveCount(1);
  const transforms = await shifting.evaluateAll((tiles) =>
    tiles.map((tile) => getComputedStyle(tile).transform),
  );
  expect(new Set(transforms).size).toBe(1);
  await expect(
    page.locator('.flying-tile[data-flight="active"][aria-label="Red 4"]'),
  ).toHaveCount(1);
  await expect(page.locator('.move-cue[data-phase="tiles"]')).toHaveCount(1);
  await expect(page.locator(".flying-tile")).toHaveCount(0, { timeout: 10000 });
  await expect(page.locator(".meld-motion [data-tile-key]")).toHaveCount(10);
});

test("tiles from one rack assemble together even when closing gaps", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  const initial = {
    id: "close-gaps",
    token: "demo",
    racks: [[0, 7, 1, 8, 2, 29], [11]],
    table: [
      [26, 27, 28],
      [39, 40, 41],
    ],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 50,
    winners: [],
    action: "",
    sets: 1,
  };
  await page.route("**/api/games", (r) => r.fulfill({ json: initial }));
  await page.route("**/api/games/close-gaps/step", (r) =>
    r.fulfill({
      json: {
        ...initial,
        racks: [[7, 8], [11]],
        table: [
          [26, 27, 28, 29],
          [39, 40, 41],
          [0, 1, 2],
        ],
        turn: 1,
        revision: 1,
      },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page
    .getByRole("button", { name: /^(New game|Restart game)$/i })
    .and(page.locator(":enabled"))
    .click();
  await page.getByRole("button", { name: "Step", exact: true }).click();
  const trio = page.locator(
    '.flying-tile[data-flight="active"]:is([aria-label="Red 1"], [aria-label="Red 2"], [aria-label="Red 3"])',
  );
  await expect(trio).toHaveCount(3);
  expect(
    await trio.evaluateAll((tiles) => {
      const rects = tiles
        .map((tile) => tile.getBoundingClientRect())
        .sort((a, b) => a.left - b.left);
      return rects.every((r, i) => i === 0 || rects[i - 1].right <= r.left);
    }),
  ).toBe(true);
  await expect(page.locator(".flying-tile")).toHaveCount(0, { timeout: 15000 });
});

test("a run shifts as the fourth tile approaches without crossing it", async ({
  page,
}) => {
  const initial = {
    id: "prepend",
    token: "demo",
    racks: [[0, 12], [11]],
    table: [[1, 2, 3]],
    opened: [true, true],
    turn: 0,
    revision: 0,
    pile_count: 50,
    winners: [],
    action: "",
    sets: 1,
  };
  await page.route("**/api/games", (r) => r.fulfill({ json: initial }));
  await page.route("**/api/games/prepend/step", (r) =>
    r.fulfill({
      json: {
        ...initial,
        racks: [[12], [11]],
        table: [[0, 1, 2, 3]],
        turn: 1,
        revision: 1,
      },
    }),
  );
  await page.goto(process.env.TEST_BASE_URL || "http://localhost:3100");
  await page
    .getByRole("button", { name: /^(New game|Restart game)$/i })
    .and(page.locator(":enabled"))
    .click();
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.locator('.flying-tile[data-flight="active"]')).toHaveCount(4);
  const overlaps = await page.evaluate(async () => {
    let count = 0;
    while (document.querySelector('.flying-tile[data-flight="active"]')) {
      const rects = Array.from(
        document.querySelectorAll('.flying-tile[data-flight="active"]'),
      ).map((el) => el.getBoundingClientRect());
      rects.forEach((a, i) =>
        rects.slice(i + 1).forEach((b) => {
          if (
            Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 &&
            Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 1
          )
            count++;
        }),
      );
      await new Promise(requestAnimationFrame);
    }
    return count;
  });
  expect(overlaps).toBe(0);
  await expect(page.locator(".flying-tile")).toHaveCount(0);
});

test("playback speed updates a paused flight without unpausing it", async ({ page }) => {
  await setup(page);
  const speed = page.getByLabel("Playback speed", { exact: true });
  await speed.selectOption("0.5");
  await page.getByRole("button", { name: "Play", exact: true }).click();
  const flight = page.locator('.flying-tile[data-flight="active"]').first();
  await expect(flight).toBeVisible({ timeout: 12_000 });
  await page.getByRole("button", { name: "Pause", exact: true }).click();
  const position = () =>
    flight.evaluate(async (el) => {
      const [animation] = el.getAnimations();
      await animation.ready;
      return {
        transform: getComputedStyle(el).transform,
        playState: animation.playState,
        rate: animation.playbackRate,
      };
    });
  const paused = await position();
  await expect(page.getByText("Player 1: played 18 tiles")).toHaveCount(0);
  expect(paused).toMatchObject({ playState: "paused", rate: 0.5 });

  await speed.selectOption("4");
  await expect.poll(position).toEqual({ ...paused, rate: 4 });

  await page.getByRole("button", { name: "Play", exact: true }).click();
  await expect(page.locator(".flying-tile, .move-cue")).toHaveCount(0, {
    timeout: 5_000,
  });
  await expect(
    page.getByText("Player 1: played 18 tiles", { exact: true }),
  ).toBeVisible();
  await expect(
    page.locator('[data-rack="0"]').getByText("Winner", { exact: true }),
  ).toBeVisible();
});

test("seeking back or restarting while paused clears the animation and restores all tiles", async ({
  page,
}) => {
  await setup(page);
  const play = page.getByRole("button", { name: "Play", exact: true });
  const pause = page.getByRole("button", { name: "Pause", exact: true });
  const overlays = page.locator(".flying-tile, .move-cue");
  const flyAndPause = async () => {
    await play.click();
    await expect(
      page.locator('.flying-tile[data-flight="active"]').first(),
    ).toBeVisible();
    await pause.click();
  };
  const expectReset = async () => {
    await expect(overlays).toHaveCount(0);
    await expect(page.getByText(/0 turns played/)).toBeVisible();
    await expect(play).toBeVisible();
    await expect(page.locator(".meld-motion[data-motion-active]")).toHaveCount(0);
    await expect(page.locator('[data-rack="0"] [data-tile-key]')).toHaveCount(18);
    expect(
      await page
        .locator("[data-tile-key]")
        .evaluateAll((tiles) =>
          tiles.every((tile) => getComputedStyle(tile).visibility === "visible"),
        ),
    ).toBe(true);
  };
  await flyAndPause();
  await page.getByRole("button", { name: "Previous turn", exact: true }).click();
  await expectReset();
  await flyAndPause();
  await page.getByRole("button", { name: "Restart game", exact: true }).click();
  await expectReset();
});

test("switching to reduced motion mid-flight completes the board immediately", async ({
  page,
}) => {
  await setup(page);
  await page.getByRole("button", { name: "Step", exact: true }).click();
  await expect(page.locator('.flying-tile[data-flight="active"]').first()).toBeVisible();
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator(".flying-tile, .move-cue")).toHaveCount(0);
  await expect(
    page.locator('[data-rack="0"]').getByText("Winner", { exact: true }),
  ).toBeVisible();
});
