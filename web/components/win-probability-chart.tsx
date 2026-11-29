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
}: {
  players: number;
  probabilities?: number[] | null;
  exact: boolean;
  pending: boolean;
  samples?: number;
  revision: number;
}) {
  const values = probabilities?.length === players ? probabilities : undefined;
  const description = exact
    ? "Exact for this position"
    : values
      ? samples
        ? `Estimated from ${samples} completed simulations`
        : "Simulated estimates"
      : pending
        ? "Simulating this position…"
        : "No estimate for this position";

  return (
    <Card
      role="region"
      aria-labelledby="win-chances-heading"
      data-forecast-revision={revision}
    >
      <CardHeader className="gap-1">
        <CardTitle id="win-chances-heading">Win chances</CardTitle>
        <CardDescription className="truncate">{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <ul className="grid grid-cols-2 gap-x-5 gap-y-3 md:gap-x-8">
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
                  aria-valuetext={value === undefined ? undefined : percent}
                >
                  {value !== undefined && (
                    <div
                      className="absolute inset-0 origin-left rounded-full bg-primary transition-transform duration-300 ease-out motion-reduce:transition-none"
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
