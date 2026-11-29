import { cn } from "@/lib/utils";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

export function formatWinChance(value: number, exact: boolean) {
  if (!exact && value < 0.01) return "<1%";
  if (!exact && value > 0.99) return ">99%";
  return `${Math.round(Number((value * 100).toFixed(2)))}%`;
}

export function WinProbabilityChart({
  players,
  probabilities,
  exact,
  pending,
  samples,
  revision,
  stale = false,
}: {
  players: number;
  probabilities?: number[] | null;
  exact: boolean;
  pending: boolean;
  samples?: number;
  revision: number;
  stale?: boolean;
}) {
  const values = probabilities?.length === players ? probabilities : undefined;
  const description = stale
    ? pending
      ? "Previous position · updating…"
      : "Previous position · current estimate unavailable"
    : exact
      ? "Exact for this position"
      : values
        ? samples
          ? pending
            ? `Refining · ${samples} completed simulations`
            : `Estimated from ${samples} completed simulations`
          : "Simulated estimates"
        : pending
          ? "Simulating this position…"
          : "No estimate for this position";

  return (
    <Card
      role="region"
      aria-labelledby="win-chances-heading"
      data-forecast-revision={revision}
      data-forecast-stale={stale}
      aria-busy={pending}
    >
      <CardHeader className="gap-1">
        <CardTitle id="win-chances-heading">Win chances</CardTitle>
        <CardDescription className="truncate">{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul
          className={cn(
            "grid grid-cols-2 gap-x-5 gap-y-3 md:gap-x-8 transition-opacity duration-500 motion-reduce:transition-none",
            stale ? "opacity-60" : "opacity-100",
          )}
        >
          {Array.from({ length: players }, (_, player) => {
            const value = values?.[player];
            const label = `Player ${player + 1}`;
            const percent = value === undefined ? "—" : formatWinChance(value, exact);
            return (
              <li className="grid gap-1.5" key={player}>
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="text-muted-foreground">{label}</span>
                  <span className="shrink-0 font-medium tabular-nums">{percent}</span>
                </div>
                <div
                  className="relative h-1.5 overflow-hidden rounded-full bg-muted"
                  role={value === undefined ? undefined : "meter"}
                  aria-label={value === undefined ? undefined : `${label} forecast`}
                  aria-valuemin={value === undefined ? undefined : 0}
                  aria-valuemax={value === undefined ? undefined : 100}
                  aria-valuenow={
                    value === undefined ? undefined : Number((value * 100).toFixed(2))
                  }
                  aria-valuetext={
                    value === undefined
                      ? undefined
                      : stale
                        ? `${percent}, previous position`
                        : percent
                  }
                >
                  {value !== undefined && (
                    <div
                      className={cn(
                        "absolute inset-0 origin-left rounded-full transition-[transform,background-color] duration-700 ease-in-out motion-reduce:transition-none",
                        stale ? "bg-muted-foreground" : "bg-primary",
                      )}
                      style={{ transform: `scaleX(${value})` }}
                      aria-hidden="true"
                    />
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </CardContent>
    </Card>
  );
}
