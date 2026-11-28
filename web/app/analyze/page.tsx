"use client";
import "./legacy.css";
import { useState } from "react";
type Candidate = {
  move: number[][] | null;
  probabilities: number[] | null;
  completed: number;
  censored: number;
};
type Result = { label: string; samples: number; candidates: Candidate[] };
const colors = ["Red", "Blue", "Black", "Orange"];
function tiles(value: string): number[] {
  if (!value.trim()) return [];
  return value
    .trim()
    .split(/[\s,]+/)
    .map((token) => {
      if (token.toUpperCase() === "J") return 52;
      const m = /^([RBKO])(1[0-3]|[1-9])$/i.exec(token);
      if (!m) throw new Error(`Unknown tile “${token}”. Use R1–R13, B, K, O, or J.`);
      return "RBKO".indexOf(m[1].toUpperCase()) * 13 + Number(m[2]) - 1;
    });
}
function Tile({ id }: { id: number }) {
  return (
    <span
      className={`tile c${Math.floor(id / 13)}`}
      title={id === 52 ? "Joker" : `${colors[Math.floor(id / 13)]} ${(id % 13) + 1}`}
    >
      {id === 52 ? "★" : (id % 13) + 1}
    </span>
  );
}
export default function Home() {
  const [rack, setRack] = useState("R10 R11 R12");
  const [table, setTable] = useState("");
  const [counts, setCounts] = useState([3, 1, 1, 1]);
  const [opened, setOpened] = useState([false, false, false, false]);
  const [turn, setTurn] = useState(0);
  const [samples, setSamples] = useState(4);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  function reset() {
    setResult(null);
    setError("");
  }
  async function analyze(e: React.FormEvent) {
    e.preventDefault();
    reset();
    setBusy(true);
    try {
      const rackTiles = tiles(rack),
        melds = table
          .split("\n")
          .filter((x) => x.trim())
          .map(tiles);
      const total = counts.reduce((a, b) => a + b, 0) + melds.flat().length;
      if (counts[turn] !== rackTiles.length)
        throw new Error(
          "Your rack count must match the tiles entered for the current player.",
        );
      if (total > 106) throw new Error("The position contains more than 106 tiles.");
      const response = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          rack: rackTiles,
          table: melds,
          counts,
          opened,
          turn,
          pile_count: 106 - total,
          samples,
          seed: 0,
        }),
      });
      const data = await response.json();
      if (!response.ok)
        throw new Error(
          typeof data.detail === "string"
            ? data.detail
            : "Check the position and tile counts.",
        );
      setResult(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Unable to analyze this position.");
    } finally {
      setBusy(false);
    }
  }
  const best = result?.candidates[0];
  return (
    <main className="analysis">
      <header>
        <span className="brand">R / K</span>
        <span>Rummikub laboratory</span>
        <span className="tag">Reference engine</span>
      </header>
      <h1>Play the long game.</h1>
      <p className="intro">Build a position. Compare the chance of finishing first.</p>
      <div className="workspace">
        <form onSubmit={analyze}>
          <fieldset disabled={busy} onChange={reset}>
            <legend>Game position</legend>
            <label>
              Your rack
              <input value={rack} onChange={(e) => setRack(e.target.value)} required />
            </label>
            <p className="hint">
              R = red · B = blue · K = black · O = orange · J = joker. Example: R10 R11
              R12.
            </p>
            <label>
              Table melds
              <textarea
                rows={4}
                value={table}
                onChange={(e) => setTable(e.target.value)}
                placeholder="One meld per line, e.g. B3 B4 B5"
              />
            </label>
            <div className="players">
              <span>Player</span>
              <span>Tiles</span>
              <span>Opened</span>
              {counts.map((count, i) => (
                <div className="player" key={i}>
                  <span>Player {i + 1}</span>
                  <input
                    aria-label={`Player ${i + 1} tile count`}
                    type="number"
                    min="1"
                    max="106"
                    required
                    value={count}
                    onChange={(e) =>
                      setCounts(
                        counts.map((n, j) => (j === i ? Number(e.target.value) : n)),
                      )
                    }
                  />
                  <input
                    aria-label={`Player ${i + 1} has opened`}
                    type="checkbox"
                    checked={opened[i]}
                    onChange={(e) =>
                      setOpened(opened.map((v, j) => (j === i ? e.target.checked : v)))
                    }
                  />
                </div>
              ))}
            </div>
            <div className="settings">
              <label>
                You / current player
                <select value={turn} onChange={(e) => setTurn(Number(e.target.value))}>
                  {counts.map((_, i) => (
                    <option key={i} value={i}>
                      Player {i + 1}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Sampled worlds
                <input
                  type="number"
                  min="1"
                  max="100"
                  value={samples}
                  required
                  onChange={(e) => setSamples(Number(e.target.value))}
                />
              </label>
            </div>
            <button type="submit">{busy ? "Simulating…" : "Analyze position →"}</button>
          </fieldset>
          <p className="hint">
            Remaining tiles are assigned to the draw pile. The prefilled position is a
            synthetic example. Large tables may exceed the time limit.
          </p>
        </form>
        <section className="results" aria-live="polite" aria-busy={busy}>
          <h2>Chance of winning</h2>
          <span className="tag">Simulation estimate</span>
          {error && (
            <p role="alert" className="error">
              {error}
            </p>
          )}
          {!result && (
            <p className="empty">
              {busy
                ? "Evaluating moves in the same sampled worlds…"
                : "Analyze a position to see all four players’ estimates. No probabilities have been calculated yet."}
            </p>
          )}
          {best && (
            <>
              <p>After the highest-ranked move for player {turn + 1}.</p>
              {counts.map((_, i) => (
                <div className="barrow" key={i}>
                  <div>
                    <span>
                      Player {i + 1}
                      {i === turn ? " · you" : ""}
                    </span>
                    <strong>
                      {best.probabilities
                        ? `${(best.probabilities[i] * 100).toFixed(1)}%`
                        : "Unavailable"}
                    </strong>
                  </div>
                  <div className="track">
                    <div style={{ width: `${(best.probabilities?.[i] ?? 0) * 100}%` }} />
                  </div>
                </div>
              ))}
              <p className="hint">
                {best.completed} completed · {best.censored} censored rollouts. Estimates
                exclude censored rollouts.
              </p>
              <h2>Recommended table</h2>
              {best.move === null ? (
                <p>Draw a tile, or pass if the pile is empty.</p>
              ) : (
                best.move.map((meld, i) => (
                  <div className="meld" key={i}>
                    {meld.map((t, j) => (
                      <Tile key={j} id={t} />
                    ))}
                  </div>
                ))
              )}
              <p className="hint">
                {result?.candidates.length} candidate moves evaluated.
              </p>
            </>
          )}
          <footer>
            Uniform hidden tiles · greedy opponents · permissive joker rearrangement.
            These estimates are not calibrated human win probabilities.
          </footer>
        </section>
      </div>
    </main>
  );
}
