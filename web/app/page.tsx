"use client";
import { cn } from "@/lib/utils";
import Image from "next/image";
import { ThemeToggle } from "@/components/theme-toggle";
import { Spinner } from "@/components/ui/spinner";
import { Pause, Play, Plus, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { Empty, EmptyContent } from "@/components/ui/empty";
import { ButtonGroup } from "@/components/ui/button-group";
import { Tile } from "@/components/game-tile";
import { WinProbabilityChart, formatWinChance } from "@/components/win-probability-chart";
import { useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  reconcileTiles,
  stableTableOrder,
  captureTiles,
  animateTiles,
  pauseMotion,
  setMotionRate,
  type MotionControl,
  type TileLayout,
} from "@/lib/tile-motion";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
  CardAction,
} from "@/components/ui/card";
import { Alert, AlertTitle, AlertDescription } from "@/components/ui/alert";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";

type WinEstimate = {
  pending?: boolean;
  cursor?: string | null;
  stage?:
    "approximate" | "preliminary" | "calculating" | "unavailable" | "engine" | "exact";
  engine_completed?: number;
  engine_target?: number;
  probabilities: number[] | null;
  completed: number;
  censored: number;
  label: string;
};

type Game = {
  id: string;
  token: string;
  racks: number[][];
  table: number[][];
  opened: boolean[];
  turn: number;
  revision: number;
  pile_count: number;
  winners: number[];
  action: string;
  sets: number;
};
export default function Home() {
  const [players, setPlayers] = useState(4),
    [game, setGame] = useState<Game | null>(null),
    [running, setRunning] = useState(false),
    [speed, setSpeed] = useState(1),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [estimates, setEstimates] = useState<Record<string, WinEstimate>>({});
  const [estimating, setEstimating] = useState(false);
  const estimatesRef = useRef(estimates);
  useEffect(() => {
    estimatesRef.current = estimates;
  }, [estimates]);
  const estimateAbort = useRef<AbortController | null>(null);
  const lock = useRef(false);
  const history = useRef<Game[]>([]);
  const historyIndex = useRef(-1);
  const animationTask = useRef<Promise<void> | null>(null);
  const motion = useRef<MotionControl>({ paused: false, animations: new Set() });
  const abort = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      abort.current?.abort();
      estimateAbort.current?.abort();
      motion.current.cancel?.();
    },
    [],
  );
  const current = useRef<Game | null>(null);
  const [previous, setPrevious] = useState<Game | null>(null);
  const [layout, setLayout] = useState<TileLayout>({ racks: [], table: [] });
  const layoutRef = useRef<TileLayout | undefined>(undefined);
  const [animating, setAnimating] = useState(false);
  const request = useCallback(
    async (
      path: string,
      body: object,
      replay?: { game: Game; index: number; animate: boolean },
      animate = true,
    ) => {
      if (lock.current) return;
      lock.current = true;
      setBusy(true);
      setError("");
      pauseMotion(motion.current, false);
      const controller = new AbortController();
      abort.current = controller;
      try {
        const beforeRequest = current.current;
        const evaluationCursor =
          path.endsWith("/step") && beforeRequest
            ? Object.entries(estimatesRef.current)
                .filter(
                  ([key, value]) =>
                    key.startsWith(`${beforeRequest.id}:`) &&
                    Number(key.split(":")[1]) <= beforeRequest.revision &&
                    value.cursor,
                )
                .sort(
                  ([a], [b]) => Number(b.split(":")[1]) - Number(a.split(":")[1]),
                )[0]?.[1].cursor
            : undefined;
        const r = replay
          ? null
          : await fetch("/api/games" + path, {
              signal: controller.signal,
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...body, evaluation_cursor: evaluationCursor }),
            });
        const data: Game & { detail?: unknown } = replay
          ? { ...replay.game }
          : await r!.json();
        if (r && !r.ok)
          throw new Error(
            typeof data.detail === "string" ? data.detail : "Unable to update the game.",
          );
        const before = current.current;
        const sameGame = before?.id === data.id && (path !== "" || !!replay);
        if (sameGame && before && !replay)
          data.table = stableTableOrder(data.table, before.table);
        const shouldAnimate = sameGame && (replay?.animate ?? animate);
        const origins = shouldAnimate ? captureTiles() : new Map();
        if (replay) historyIndex.current = replay.index;
        else if (sameGame) {
          history.current = [...history.current.slice(0, historyIndex.current + 1), data];
          historyIndex.current++;
        } else {
          history.current = [data];
          historyIndex.current = 0;
        }
        const pile = document.querySelector("[data-draw-pile]")?.getBoundingClientRect();
        const nextLayout = reconcileTiles(
          data.racks,
          data.table,
          sameGame ? layoutRef.current : undefined,
        );
        layoutRef.current = nextLayout;
        current.current = data;
        estimateAbort.current?.abort();
        setEstimating(false);
        flushSync(() => {
          setPrevious(sameGame ? before : null);
          setLayout(nextLayout);
          setGame(data);
          setAnimating(shouldAnimate);
        });
        if (shouldAnimate) {
          animationTask.current = animateTiles(origins, pile, motion.current);
          await animationTask.current;
        }
        setAnimating(false);
        if (data.winners.length) setRunning(false);
      } catch (e) {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : "Request failed");
        setRunning(false);
      } finally {
        animationTask.current = null;
        lock.current = false;
        setBusy(false);
        setAnimating(false);
      }
    },
    [],
  );
  const step = useCallback(
    (animate = true) => {
      if (!game || game.winners.length) return;
      const next = history.current[historyIndex.current + 1];
      if (next)
        void request("", {}, { game: next, index: historyIndex.current + 1, animate });
      else
        void request(
          `/${game.id}/step`,
          { revision: game.revision, token: game.token },
          undefined,
          animate,
        );
    },
    [game, request],
  );
  useEffect(() => {
    if (!running || busy || !game || game.winners.length) return;
    const timer = setTimeout(step, 1050 / speed);
    return () => clearTimeout(timer);
  }, [running, busy, game, speed, step]);
  const togglePlayback = useCallback(() => {
    if (!game || (game.winners.length && !animating)) return;
    const next = !running;
    setRunning(next);
    pauseMotion(motion.current, !next);
  }, [game, animating, running]);
  const skip = useCallback(
    (animate = true) => {
      if (animating) motion.current.cancel?.();
      else step(animate);
    },
    [animating, step],
  );
  const goBack = useCallback(async () => {
    if (historyIndex.current <= 0 || (lock.current && !animationTask.current)) return;
    setRunning(false);
    motion.current.cancel?.();
    await animationTask.current;
    const index = historyIndex.current - 1;
    if (index >= 0)
      void request("", {}, { game: history.current[index], index, animate: false });
  }, [request]);
  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("input, textarea, select, [role=combobox]"))
      )
        return;
      if (!["Space", "ArrowRight", "ArrowLeft"].includes(event.code)) return;
      event.preventDefault();
      if (event.repeat && event.code === "Space") return;
      if (event.code === "Space") togglePlayback();
      else if (event.code === "ArrowRight") skip(false);
      else void goBack();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [togglePlayback, skip, goBack]);
  async function newGame() {
    if (lock.current && !animationTask.current) return;
    setRunning(false);
    motion.current.cancel?.();
    if (animationTask.current) await animationTask.current;
    void request("", { players, seed: Math.floor(Math.random() * 2147483647) });
  }
  function changeSpeed(rate: number) {
    setSpeed(rate);
    setMotionRate(motion.current, rate);
  }
  const estimateKey = game ? `${game.id}:${game.revision}` : "";
  const cachedEstimate = estimates[estimateKey];
  const previousEstimate = game
    ? Object.entries(estimates)
        .filter(
          ([key, value]) =>
            key.startsWith(`${game.id}:`) &&
            Number(key.split(":")[1]) < game.revision &&
            value.cursor,
        )
        .sort(([a], [b]) => Number(b.split(":")[1]) - Number(a.split(":")[1]))[0]?.[1]
    : undefined;
  useEffect(() => {
    if (!game || (cachedEstimate && !cachedEstimate.pending) || estimating) return;
    const controller = new AbortController();
    const timer = setTimeout(
      async () => {
        estimateAbort.current = controller;
        setEstimating(true);
        try {
          const response = await fetch(`/api/games/${game.id}/probabilities`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              revision: game.revision,
              token: game.token,
              cursor: cachedEstimate?.cursor ?? previousEstimate?.cursor,
            }),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
          });
          if (!response.ok) throw new Error("Estimate unavailable");
          const result: WinEstimate = await response.json();
          // Older in-flight deployments may still return a preliminary number.
          if (result.stage === "preliminary") result.probabilities = null;
          if (!controller.signal.aborted)
            setEstimates((saved) => ({ ...saved, [estimateKey]: result }));
        } catch {
          if (!controller.signal.aborted)
            setEstimates((saved) => ({
              ...saved,
              [estimateKey]: {
                ...saved[estimateKey],
                probabilities: saved[estimateKey]?.probabilities ?? null,
                completed: saved[estimateKey]?.completed ?? 0,
                censored: saved[estimateKey]?.censored ?? 0,
                pending: false,
                label: "Engine win chance unavailable for this turn.",
              },
            }));
        } finally {
          if (!controller.signal.aborted) setEstimating(false);
        }
      },
      cachedEstimate?.pending ? 400 : 0,
    );
    return () => {
      clearTimeout(timer);
    };
  }, [game, estimateKey, cachedEstimate, previousEstimate, estimating]);
  const displayedGame = animating && previous ? previous : game;
  const winEstimate = displayedGame
    ? estimates[`${displayedGame.id}:${displayedGame.revision}`]
    : undefined;
  const previousNumericEstimate = displayedGame
    ? Object.entries(estimates)
        .filter(
          ([key, value]) =>
            key.startsWith(`${displayedGame.id}:`) &&
            Number(key.split(":")[1]) < displayedGame.revision &&
            value.probabilities,
        )
        .sort(([a], [b]) => Number(b.split(":")[1]) - Number(a.split(":")[1]))[0]?.[1]
    : undefined;
  const visibleEstimate = winEstimate?.probabilities
    ? winEstimate
    : previousNumericEstimate;
  const staleOdds = !!visibleEstimate && visibleEstimate !== winEstimate;
  const displayedTurn = animating && previous ? previous.turn : game?.turn;
  const finished = !!game?.winners.length && !animating;
  const pendingOdds = !finished && (!winEstimate || winEstimate.pending === true);
  const exactOdds = finished || (!staleOdds && winEstimate?.stage === "exact");
  const plottedOdds = finished
    ? game.racks.map((_, i) => Number(game.winners.includes(i)) / game.winners.length)
    : visibleEstimate?.probabilities;
  const oldMelds = previous ? previous.table.map((m) => m.join(",")) : [];
  const meldOccurrences = new Map<string, number>();
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-6 p-4 sm:p-8">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="shrink-0">
          <Image
            src="/rummikub-logo.png"
            alt="Rummikub"
            width={1000}
            height={229}
            unoptimized
            priority
            className="h-auto w-44 max-w-full"
          />
        </h1>
        <div className="flex flex-wrap items-center gap-3 sm:ml-auto sm:justify-end">
          <FieldGroup className="w-36 shrink-0">
            <Field>
              <FieldLabel htmlFor="players" className="sr-only">
                Players
              </FieldLabel>
              <NativeSelect
                className="w-36"
                id="players"
                value={players}
                disabled={busy || running}
                onChange={(e) => setPlayers(Number(e.target.value))}
              >
                {[2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <NativeSelectOption key={n} value={n}>
                    {n} players
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
          </FieldGroup>
          <FieldGroup className="w-24 shrink-0">
            <Field>
              <FieldLabel htmlFor="speed" className="sr-only">
                Playback speed
              </FieldLabel>
              <NativeSelect
                className="w-24"
                id="speed"
                title="Playback speed"
                value={speed}
                onChange={(e) => changeSpeed(Number(e.target.value))}
              >
                <NativeSelectOption value={0.5}>0.5×</NativeSelectOption>
                <NativeSelectOption value={1}>1×</NativeSelectOption>
                <NativeSelectOption value={2}>2×</NativeSelectOption>
                <NativeSelectOption value={4}>4×</NativeSelectOption>
              </NativeSelect>
            </Field>
          </FieldGroup>
          <ButtonGroup aria-label="Game controls">
            <Button
              variant="outline"
              size="icon"
              aria-label="Restart game"
              title="Restart game"
              disabled={!game || (busy && !animating)}
              onClick={() => void newGame()}
            >
              <span className="inline-flex -translate-x-px">
                <RotateCcw aria-hidden="true" />
              </span>
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Previous turn"
              title="Previous turn (←)"
              aria-keyshortcuts="ArrowLeft"
              disabled={!game?.revision || (busy && !animating)}
              onClick={() => void goBack()}
            >
              <SkipBack aria-hidden="true" />
            </Button>
            <Button
              size="icon"
              aria-label={running ? "Pause" : "Play"}
              title={running ? "Pause (Space)" : "Play (Space)"}
              disabled={!game || finished}
              aria-keyshortcuts="Space"
              onClick={togglePlayback}
            >
              {running ? (
                <Pause aria-hidden="true" fill="currentColor" />
              ) : (
                <Play aria-hidden="true" fill="currentColor" />
              )}
            </Button>
            <Button
              variant="outline"
              size="icon"
              aria-label="Step"
              title={animating ? "Skip animation (→)" : "Next turn (→)"}
              aria-busy={busy}
              disabled={!game || (busy && !animating) || finished}
              aria-keyshortcuts="ArrowRight"
              onClick={() => skip()}
            >
              <SkipForward aria-hidden="true" />
            </Button>
          </ButtonGroup>
          <ThemeToggle />
        </div>
      </header>

      {error && (
        <Alert variant="destructive">
          <AlertTitle>Simulation stopped</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!game ? (
        <Empty className="min-h-64 border">
          <EmptyContent>
            <Button
              className="font-normal"
              disabled={busy}
              onClick={() => void newGame()}
            >
              <Plus data-icon="inline-start" aria-hidden="true" />
              New Game
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Table</CardTitle>
            <CardDescription className="flex items-center gap-2.5">
              <span className="draw-pile" data-draw-pile aria-hidden="true" />
              <span>{`${game.pile_count} tiles to draw · ${game.revision} turns played`}</span>
            </CardDescription>
            <div
              role="status"
              aria-live="polite"
              className="col-span-full min-h-4 text-xs text-muted-foreground"
            >
              {!!displayedGame?.revision && (
                <span key={displayedGame.revision} className="move-summary">
                  {displayedGame.action.split(" · ")[0]}
                </span>
              )}
            </div>
            {game && !finished && (
              <CardAction>
                <Badge variant="secondary">Player {displayedTurn! + 1}’s turn</Badge>
              </CardAction>
            )}
          </CardHeader>
          <CardContent
            data-table-surface
            className="flex min-h-32 flex-wrap content-start gap-4 pb-20"
          >
            {game?.table.length
              ? game.table.map((meld, meldIndex) => {
                  const signature = meld.join(",");
                  const occurrence = meldOccurrences.get(signature) || 0;
                  meldOccurrences.set(signature, occurrence + 1);
                  const changed =
                    !!previous &&
                    oldMelds.filter((m) => m === signature).length <= occurrence;
                  return (
                    <div
                      className="meld-motion flex flex-wrap gap-1"
                      data-changed={changed}
                      key={`${signature}-${occurrence}`}
                      aria-label={changed ? "New or rearranged meld" : "Meld"}
                    >
                      {layout.table[meldIndex]?.map(({ id, key }) => (
                        <Tile key={key} tileKey={key} id={id} />
                      ))}
                    </div>
                  );
                })
              : null}
          </CardContent>
        </Card>
      )}
      {game && displayedGame && (
        <>
          <WinProbabilityChart
            key={displayedGame.id}
            players={displayedGame.racks.length}
            probabilities={plottedOdds}
            exact={exactOdds}
            pending={pendingOdds}
            samples={visibleEstimate?.completed}
            stale={staleOdds && !finished}
            revision={displayedGame.revision}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            {game.racks.map((rack, i) => (
              <Card
                key={i}
                data-rack={i}
                data-active={displayedTurn === i && !finished}
                className="player-motion"
              >
                <CardHeader>
                  <CardTitle>Player {i + 1}</CardTitle>
                  <CardDescription>
                    {displayedGame?.racks[i].length ?? rack.length} tiles ·{" "}
                    {displayedGame?.opened[i] ? "Opened" : "Needs 30 to open"}
                  </CardDescription>
                  <CardAction className="flex items-center gap-2">
                    {finished && game.winners.includes(i) && (
                      <Badge variant="winner">Winner</Badge>
                    )}
                    <Badge
                      variant="secondary"
                      className={cn(
                        "font-normal tabular-nums transition-opacity duration-500 motion-reduce:transition-none",
                        staleOdds && !finished && "opacity-50",
                      )}
                      title={
                        finished
                          ? "Final result; tied wins split equally."
                          : staleOdds
                            ? "Previous position’s estimate; updating this position."
                            : winEstimate
                              ? winEstimate.label
                              : "Calculating simulated win chance…"
                      }
                      aria-label={`Player ${i + 1} simulated win chance`}
                      aria-busy={pendingOdds}
                    >
                      {pendingOdds && (
                        <Spinner
                          data-icon="inline-start"
                          aria-label="Calculating win chance"
                        />
                      )}
                      {plottedOdds
                        ? formatWinChance(plottedOdds[i], exactOdds)
                        : pendingOdds
                          ? "…"
                          : "—"}{" "}
                      win
                    </Badge>
                  </CardAction>
                </CardHeader>
                <CardContent className="flex flex-wrap gap-1">
                  {layout.racks[i]?.map(({ id, key }) => (
                    <Tile key={key} tileKey={key} id={id} />
                  ))}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}
    </main>
  );
}
