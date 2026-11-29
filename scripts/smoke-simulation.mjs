import assert from "node:assert/strict";
import { performance } from "node:perf_hooks";

const base = new URL(process.argv[2] ?? "http://localhost:3100");
const counts = process.argv.slice(3).map(Number);
for (const count of counts) assert(Number.isInteger(count) && count >= 2 && count <= 8);

async function post(path, body) {
  const start = performance.now();
  const response = await fetch(new URL(path, base), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) {
    throw new Error(
      `${path}: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`.replace(/\s+/g, " "),
    );
  }
  return { data: await response.json(), ms: Math.round(performance.now() - start) };
}

function checkSnapshot(state, players, revision) {
  assert.equal(state.revision, revision);
  assert.equal(state.racks.length, players);
  assert.equal(state.opened.length, players);
  assert.equal(state.turn, revision % players);
  assert.equal(state.sets, players > 4 ? 2 : 1);
  assert.equal(
    state.table.flat().length +
      state.racks.reduce((sum, rack) => sum + rack.length, 0) +
      state.pile_count,
    106 * state.sets,
    "Snapshots must conserve tiles",
  );
}

async function estimate(game) {
  let cursor;
  let totalMs = 0;
  for (let attempts = 1; attempts <= 5; attempts++) {
    const { data, ms } = await post(`/api/games/${game.id}/probabilities`, {
      token: game.token,
      revision: game.revision,
      cursor,
    });
    totalMs += ms;
    assert.equal(data.revision, game.revision, "Forecast must match the requested revision");
    if (data.probabilities !== null) {
      assert.equal(data.probabilities.length, game.racks.length);
      assert(data.probabilities.every((p) => Number.isFinite(p) && p >= 0 && p <= 1));
      assert(Math.abs(data.probabilities.reduce((a, b) => a + b, 0) - 1) < 1e-9);
      assert(["approximate", "exact"].includes(data.stage), data.stage);
      if (data.stage === "approximate") {
        assert(data.completed > 0);
        assert(data.probabilities.every((p) => p > 0 && p < 1));
      }
      return { data, attempts, totalMs };
    }
    assert(data.pending && data.cursor, "A pending forecast must be resumable");
    cursor = data.cursor;
  }
  throw new Error(`No forecast within five requests at revision ${game.revision}`);
}

for (const players of counts.length ? counts : [2, 4, 8]) {
  const { data: initial, ms: dealMs } = await post("/api/games", { players, seed: 42 });
  checkSnapshot(initial, players, 0);
  assert(initial.racks.every((rack) => rack.length === 14));
  const before = await estimate(initial);
  assert(before.data.cursor, "The initial forecast must carry its next-move plan");
  const { data: advanced, ms: stepMs } = await post(`/api/games/${initial.id}/step`, {
    token: initial.token,
    revision: initial.revision,
    evaluation_cursor: before.data.cursor,
  });
  checkSnapshot(advanced, players, 1);
  assert.equal(advanced.id, initial.id);
  assert.equal(advanced.decision.policy, "recorded engine plan");
  const after = await estimate(advanced);
  console.log(
    JSON.stringify({
      players,
      dealMs,
      stepMs,
      forecasts: [before, after].map(({ data, attempts, totalMs }) => ({
        revision: data.revision,
        stage: data.stage,
        samples: data.completed,
        attempts,
        totalMs,
      })),
    }),
  );
}
