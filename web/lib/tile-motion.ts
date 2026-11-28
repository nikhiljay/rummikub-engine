/** Physical identities are visual only; interchangeable copies remain count-based in Python. */
export type TileToken = { id: number; key: string };
export type TileLayout = { racks: TileToken[][]; table: TileToken[][] };
let serial = 0;
const fresh = (id: number): TileToken => ({ id, key: `tile-${serial++}` });
const take = (pool: TileToken[], id: number) => {
  const i = pool.findIndex((t) => t.id === id);
  return i < 0 ? undefined : pool.splice(i, 1)[0];
};
/** Keep solver enumeration order from shuffling the whole table visually. */
export function stableTableOrder(next: number[][], previous: number[][]): number[][] {
  const remaining = next.map((m) => [...m]);
  const slots: (number[] | undefined)[] = previous.map((old) => {
    const i = remaining.findIndex(
      (m) => m.length === old.length && m.every((t, j) => t === old[j]),
    );
    return i < 0 ? undefined : remaining.splice(i, 1)[0];
  });
  for (let i = 0; i < slots.length; i++) {
    if (slots[i]) continue;
    const overlap = remaining.map((m) => {
      const pool = [...m];
      return previous[i].reduce((n, t) => {
        const k = pool.indexOf(t);
        if (k < 0) return n;
        pool.splice(k, 1);
        return n + 1;
      }, 0);
    });
    const best = Math.max(0, ...overlap);
    if (best > 0) slots[i] = remaining.splice(overlap.indexOf(best), 1)[0];
  }
  return [...slots.filter((m): m is number[] => !!m), ...remaining];
}
export function reconcileTiles(
  racks: number[][],
  table: number[][],
  old?: TileLayout,
): TileLayout {
  if (!old)
    return {
      racks: racks.map((r) => r.map(fresh)),
      table: table.map((m) => m.map(fresh)),
    };
  const rackPools = old.racks.map((r) => [...r]);
  const nextRacks = racks.map((r, i) =>
    r.map((id) => take(rackPools[i] ?? [], id) ?? fresh(id)),
  );
  // First preserve complete unchanged melds, including duplicate meld occurrences.
  const oldMelds = old.table.map((m) => [...m]);
  const nextTable = table.map((m) => {
    const i = oldMelds.findIndex(
      (old) => old.length === m.length && old.every((t, j) => t.id === m[j]),
    );
    return i < 0 ? null : oldMelds.splice(i, 1)[0];
  });
  const pool = [...oldMelds.flat(), ...rackPools.flat()];
  return {
    racks: nextRacks,
    table: table.map(
      (m, i) => nextTable[i] ?? m.map((id) => take(pool, id) ?? fresh(id)),
    ),
  };
}
function zone(el: HTMLElement) {
  return el.closest<HTMLElement>("[data-rack]")?.dataset.rack ?? "table";
}
function meld(el: HTMLElement) {
  return Array.from(
    el.closest(".meld-motion")?.querySelectorAll<HTMLElement>("[data-tile-key]") ?? [],
  )
    .map((t) => t.dataset.tileKey)
    .sort()
    .join(",");
}
export type MotionControl = {
  paused: boolean;
  animations: Set<Animation>;
  cancel?: () => void;
};
export function pauseMotion(control: MotionControl, paused: boolean) {
  control.paused = paused;
  control.animations.forEach((a) => {
    if (a.playState !== "finished" && a.playState !== "idle") {
      if (paused) a.pause();
      else a.play();
    }
  });
}
export function captureTiles() {
  return new Map(
    Array.from(document.querySelectorAll<HTMLElement>("[data-tile-key]")).map((el) => [
      el.dataset.tileKey!,
      { rect: el.getBoundingClientRect(), zone: zone(el), meld: meld(el) },
    ]),
  );
}
export async function animateTiles(
  before: ReturnType<typeof captureTiles>,
  pile?: DOMRect,
  control: MotionControl = { paused: false, animations: new Set() },
) {
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  if (media.matches) return;
  const cleanups: (() => void)[] = [];
  const animations: Animation[] = [];
  const groups = new Map<
    Element,
    { el: HTMLElement; clone: HTMLElement; dx: number; dy: number; onTable: boolean }[]
  >();
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    animations.forEach((a) => a.cancel());
  };
  control.cancel = cancel;
  const register = (animation: Animation) => {
    animations.push(animation);
    control.animations.add(animation);
    if (control.paused) animation.pause();
    return animation;
  };
  // Install cleanup before touching DOM, including setup/animation API failures.
  window.addEventListener("resize", cancel);
  window.addEventListener("scroll", cancel, true);
  media.addEventListener("change", cancel);
  try {
    for (const el of document.querySelectorAll<HTMLElement>("[data-tile-key]")) {
      const source = before.get(el.dataset.tileKey!);
      const to = el.getBoundingClientRect();
      const from =
        source?.rect ??
        (pile
          ? { left: pile.left + pile.width / 2 - to.width / 2, top: pile.top }
          : undefined);
      if (!from) continue;
      const dx = from.left - to.left,
        dy = from.top - to.top;
      if (Math.abs(dx) + Math.abs(dy) < 2) continue;
      const transfer =
        !source ||
        source.zone !== zone(el) ||
        (zone(el) === "table" && source.meld !== meld(el));
      if (!transfer) {
        // Rack compaction and untouched melds moving with layout are not plays.
        // Animate their own element immediately, not a queued floating duplicate.
        const a = register(
          el.animate(
            [
              { transform: `translate(${dx}px,${dy}px)` },
              { transform: "translate(0,0)" },
            ],
            { duration: 300, easing: "ease-out" },
          ),
        );
        a.finished.catch(() => {});
        continue;
      }
      const clone = el.cloneNode(true) as HTMLElement;
      clone.removeAttribute("data-tile-key");
      clone.removeAttribute("data-motion");
      clone.setAttribute("aria-hidden", "true");
      clone.classList.add("flying-tile");
      Object.assign(clone.style, {
        position: "fixed",
        left: `${to.left}px`,
        top: `${to.top}px`,
        width: `${to.width}px`,
        height: `${to.height}px`,
        margin: "0",
        pointerEvents: "none",
        zIndex: "50",
        transform: `translate(${dx}px,${dy}px)`,
      });
      const visibility = el.style.visibility;
      cleanups.push(() => {
        clone.remove();
        el.style.visibility = visibility;
      });
      document.body.append(clone);
      el.style.visibility = "hidden";
      const group = el.closest(".meld-motion") ?? el.closest(".player-motion") ?? el;
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group)!.push({
        el,
        clone,
        dx,
        dy,
        onTable: source?.zone === "table" && zone(el) === "table",
      });
    }
    const batches = [...groups.entries()];
    for (let groupIndex = 0; groupIndex < batches.length; groupIndex++) {
      while (control.paused && !cancelled)
        await new Promise((resolve) => setTimeout(resolve, 40));
      if (cancelled) break;
      const [target, batch] = batches[groupIndex];
      target.setAttribute("data-motion-active", "true");
      cleanups.push(() => target.removeAttribute("data-motion-active"));
      const active = batch.map(({ clone, dx, dy, onTable }, index) => {
        clone.dataset.flight = "active";
        return register(
          clone.animate(
            [
              {
                transform: `translate(${dx}px,${dy}px) scale(1)`,
                boxShadow: "0 4px 8px #0002",
              },
              {
                offset: 0.45,
                transform: `translate(${dx * 0.55}px,${dy * 0.55 - (onTable ? 0 : 18)}px) scale(${onTable ? 1 : 1.06})`,
                boxShadow: "0 6px 10px #0002",
              },
              { transform: "translate(0,0) scale(1)", boxShadow: "0 1px 2px #0001" },
            ],
            {
              duration: onTable ? 420 : 800,
              delay: Math.min(index * 65, 200),
              fill: "both",
              easing: "cubic-bezier(.22,.65,.25,1)",
            },
          ),
        );
      });
      await Promise.all(active.map((a) => a.finished.catch(() => {})));
      batch.forEach(({ el, clone }) => {
        clone.remove();
        el.style.visibility = "";
      });
      target.removeAttribute("data-motion-active");
      active.forEach((a) => a.cancel());
      if (!cancelled && groupIndex < batches.length - 1)
        await new Promise((resolve) => setTimeout(resolve, 90));
    }
    if (!cancelled)
      await Promise.all(
        animations
          .filter((a) => a.playState !== "idle")
          .map((a) => a.finished.catch(() => {})),
      );
  } finally {
    window.removeEventListener("resize", cancel);
    window.removeEventListener("scroll", cancel, true);
    media.removeEventListener("change", cancel);
    animations.forEach((a) => {
      a.cancel();
      control.animations.delete(a);
    });
    cleanups.forEach((fn) => fn());
    control.cancel = undefined;
  }
}
