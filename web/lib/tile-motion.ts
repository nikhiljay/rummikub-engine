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
      {
        rect: el.getBoundingClientRect(),
        zone: zone(el),
        meld: meld(el),
        rackRect: el.closest("[data-rack]")?.getBoundingClientRect(),
      },
    ]),
  );
}
/** A single traveling outline previews the next destination before any tile moves. */
function createMoveCue(register: (animation: Animation) => Animation) {
  const outline = document.createElement("div");
  outline.className = "move-cue";
  outline.setAttribute("aria-hidden", "true");
  Object.assign(outline.style, {
    position: "fixed",
    pointerEvents: "none",
    zIndex: "49",
    boxSizing: "border-box",
    border: "2px solid var(--color-playing)",
    borderRadius: "8px",
  });
  const marked = new Set<Element>();
  let previous: { left: number; top: number; width: number; height: number } | undefined;
  const frame = (
    rects: { left: number; top: number; width: number; height: number }[],
    padding = 6,
  ) => {
    const left = Math.min(...rects.map((r) => r.left)) - padding;
    const top = Math.min(...rects.map((r) => r.top)) - padding;
    return {
      left,
      top,
      width: Math.max(...rects.map((r) => r.left + r.width)) + padding - left,
      height: Math.max(...rects.map((r) => r.top + r.height)) + padding - top,
    };
  };
  const styles = (r: NonNullable<typeof previous>) => ({
    left: `${r.left}px`,
    top: `${r.top}px`,
    width: `${r.width}px`,
    height: `${r.height}px`,
  });
  return {
    async move(
      destination: Parameters<typeof frame>[0],
      source: DOMRect[],
      target?: Element | null,
      padding = 6,
    ) {
      if (target) {
        marked.add(target);
        target.setAttribute("data-motion-guided", "true");
        target.setAttribute("data-motion-active", "true");
      }
      const next = frame(destination, padding);
      const from = previous ?? frame(source, padding);
      if (
        previous &&
        Math.abs(previous.left - next.left) < 0.5 &&
        Math.abs(previous.top - next.top) < 0.5 &&
        Math.abs(previous.width - next.width) < 0.5 &&
        Math.abs(previous.height - next.height) < 0.5
      ) {
        outline.dataset.phase = "tiles";
        return;
      }
      if (!outline.isConnected) document.body.append(outline);
      outline.dataset.phase = "cue";
      Object.assign(outline.style, styles(next));
      const animation = register(
        outline.animate([styles(from), { ...styles(next), offset: 0.8 }, styles(next)], {
          duration: 500,
          easing: "ease-in-out",
          fill: "both",
        }),
      );
      await animation.finished.catch(() => {});
      animation.cancel();
      previous = next;
      outline.dataset.phase = "tiles";
    },
    hide() {
      outline.remove();
      previous = undefined;
      marked.forEach((target) => target.removeAttribute("data-motion-active"));
    },
    dispose() {
      outline.remove();
      marked.forEach((target) => {
        target.removeAttribute("data-motion-guided");
        target.removeAttribute("data-motion-active");
      });
    },
  };
}

export async function animateTiles(
  before: ReturnType<typeof captureTiles>,
  pile?: DOMRect,
  control: MotionControl = { paused: false, animations: new Set() },
) {
  const reorganizing = Array.from(
    document.querySelectorAll<HTMLElement>(".meld-motion [data-tile-key]"),
  ).some((el) => {
    const source = before.get(el.dataset.tileKey!);
    const to = el.getBoundingClientRect();
    return (
      source?.zone === "table" &&
      Math.abs(source.rect.left - to.left) + Math.abs(source.rect.top - to.top) > 2
    );
  });
  if (reorganizing) return animateReorganization(before, control);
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
  const cue = createMoveCue(register);
  cleanups.push(() => cue.dispose());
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
      if (target.matches(".meld-motion")) {
        await cue.move(
          Array.from(target.querySelectorAll<HTMLElement>("[data-tile-key]")).map(
            (tile) => tile.getBoundingClientRect(),
          ),
          batch.map(({ clone }) => clone.getBoundingClientRect()),
          target,
        );
        if (cancelled) break;
      }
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
              duration: 900,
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

/** Keep the old board intact until destinations have been vacated. */
async function animateReorganization(
  before: ReturnType<typeof captureTiles>,
  control: MotionControl,
) {
  const media = matchMedia("(prefers-reduced-motion: reduce)");
  if (media.matches) return;
  type Position = { left: number; top: number; width: number; height: number };
  type Piece = {
    el: HTMLElement;
    clone: HTMLElement;
    current: Position;
    target: DOMRect;
    visibility: string;
    group: Element | null;
    zone: string;
    sourceMeld: string;
  };
  const overlaps = (a: Position, b: Position) =>
    a.left < b.left + b.width - 1 &&
    a.left + a.width > b.left + 1 &&
    a.top < b.top + b.height - 1 &&
    a.top + a.height > b.top + 1;
  const pieces: Piece[] = [];
  const rackHeights: { el: HTMLElement; minHeight: string }[] = [];
  const animations = new Set<Animation>();
  const cue = createMoveCue((animation) => {
    animations.add(animation);
    control.animations.add(animation);
    if (control.paused) animation.pause();
    return animation;
  });
  let cancelled = false;
  const cancel = () => {
    cancelled = true;
    animations.forEach((a) => a.cancel());
  };
  control.cancel = cancel;
  window.addEventListener("resize", cancel);
  window.addEventListener("scroll", cancel, true);
  media.addEventListener("change", cancel);
  try {
    // Preserve room for outgoing tiles until the move is complete.
    for (const rack of document.querySelectorAll<HTMLElement>("[data-rack]")) {
      const old = [...before.values()].find(
        (p) => p.zone === rack.dataset.rack,
      )?.rackRect;
      if (old) {
        rackHeights.push({ el: rack, minHeight: rack.style.minHeight });
        rack.style.minHeight = `${old.height}px`;
      }
    }
    // Keep waiting rack tiles attached to their card as table growth shifts it.
    for (const el of document.querySelectorAll<HTMLElement>("[data-tile-key]")) {
      const target = el.getBoundingClientRect();
      const source = before.get(el.dataset.tileKey!);
      const rack =
        source?.zone !== "table"
          ? document
              .querySelector(`[data-rack="${source?.zone}"]`)
              ?.getBoundingClientRect()
          : undefined;
      const current =
        source?.rackRect && rack
          ? {
              left: source.rect.left + rack.left - source.rackRect.left,
              top: source.rect.top + rack.top - source.rackRect.top,
              width: source.rect.width,
              height: source.rect.height,
            }
          : (source?.rect ?? target);
      const clone = el.cloneNode(true) as HTMLElement;
      clone.removeAttribute("data-tile-key");
      clone.setAttribute("aria-hidden", "true");
      clone.classList.add("flying-tile");
      Object.assign(clone.style, {
        position: "fixed",
        left: `${current.left}px`,
        top: `${current.top}px`,
        width: `${target.width}px`,
        height: `${target.height}px`,
        margin: "0",
        pointerEvents: "none",
        zIndex: "50",
      });
      if (source && source.zone !== "table") clone.dataset.waitingRack = source.zone;
      pieces.push({
        el,
        clone,
        current,
        target,
        visibility: el.style.visibility,
        group: el.closest(".meld-motion"),
        zone: source?.zone ?? zone(el),
        sourceMeld: source?.meld ?? "",
      });
      document.body.append(clone);
      el.style.visibility = "hidden";
    }
    const pending = new Set(
      pieces.filter(
        (p) =>
          Math.abs(p.current.left - p.target.left) +
            Math.abs(p.current.top - p.target.top) >
          2,
      ),
    );
    const move = async (batch: Piece[], destinations: Position[], parking = false) => {
      while (control.paused && !cancelled)
        await new Promise((resolve) => setTimeout(resolve, 40));
      if (cancelled) return;
      const target = parking
        ? null
        : (batch.find(
            (p) => p.group && (p.zone !== "table" || p.sourceMeld !== meld(p.el)),
          )?.group ?? batch[0].group);
      const shifting = batch.every(
        (p) => p.zone === "table" && p.sourceMeld === meld(p.el),
      );
      if (target && !parking && !shifting) {
        const members = target ? pieces.filter((p) => p.group === target) : [];
        const assembled =
          members.length > 0 &&
          members.every(
            (p) =>
              batch.includes(p) ||
              (Math.abs(p.current.left - p.target.left) < 1 &&
                Math.abs(p.current.top - p.target.top) < 1),
          );
        // Until the meld is assembled, preview only the destinations being
        // filled now. A full future meld can still contain unrelated old tiles.
        await cue.move(
          assembled
            ? members.map((p) => p.target)
            : destinations.filter((_, i) => batch[i].group === target),
          batch
            .filter((p) => p.group === target)
            .map((p) => p.clone.getBoundingClientRect()),
          target,
          assembled ? 6 : 2,
        );
        if (cancelled) return;
      } else {
        // Repositioning an existing hand is housekeeping, not a new play.
        cue.hide();
      }
      const coordinated =
        !parking &&
        batch.some((p) => p.zone !== "table") &&
        batch.some((p) => p.zone === "table");
      const active = batch.map((p, i) => {
        const destination = destinations[i];
        delete p.clone.dataset.waitingRack;
        p.clone.dataset.flight = "active";
        p.clone.dataset.moveKind = parking ? "park" : "place";
        p.clone.dataset.focus = String(p.group === target);
        p.clone.style.zIndex = "51";
        const onTable = p.zone === "table" || p.group !== null;
        const transform = `translate(${destination.left - p.current.left}px,${destination.top - p.current.top}px)`;
        // Clear space slightly ahead of an arriving tile on the same timeline.
        // The settling hold remains pausable with the rest of the movement.
        const travel = coordinated && p.zone === "table" ? 600 : 900;
        const animation = p.clone.animate(
          [
            { transform: "translate(0,0)" },
            { transform, offset: onTable ? travel / 1080 : 1 },
            { transform },
          ],
          {
            duration: onTable ? 1080 : 320,
            easing: "ease-in-out",
            fill: "both",
          },
        );
        animations.add(animation);
        control.animations.add(animation);
        if (control.paused) animation.pause();
        return animation;
      });
      await Promise.all(active.map((a) => a.finished.catch(() => {})));
      batch.forEach((p, i) => {
        p.current = destinations[i];
        p.clone.style.left = `${p.current.left}px`;
        p.clone.style.top = `${p.current.top}px`;
        p.clone.style.zIndex = "50";
        delete p.clone.dataset.flight;
      });
      active.forEach((a) => {
        a.cancel();
        animations.delete(a);
        control.animations.delete(a);
      });
      target?.removeAttribute("data-motion-active");
    };
    while (pending.size && !cancelled) {
      let batch: Piece[] | undefined;
      for (const candidate of pending) {
        const dx = candidate.target.left - candidate.current.left;
        const dy = candidate.target.top - candidate.current.top;
        // A rigid table shift can span several melds. Keep rack-to-table plays
        // grouped by meld, but do not serialize neighbors sliding together.
        const together = [...pending].filter(
          (p) =>
            (p.group === candidate.group ||
              (p.zone === "table" && p.group !== null && candidate.group !== null)) &&
            p.zone === candidate.zone &&
            Math.abs(p.target.left - p.current.left - dx) < 1 &&
            Math.abs(p.target.top - p.current.top - dy) < 1,
        );
        // Tiles from one source hand can also close gaps together. With the
        // same left-to-right order at both ends, interpolation cannot cross them.
        const ordered = [...pending]
          .filter(
            (p) =>
              p.group === candidate.group &&
              p.zone === candidate.zone &&
              p.sourceMeld === candidate.sourceMeld &&
              Math.abs(p.current.top - candidate.current.top) < 1 &&
              Math.abs(p.target.top - candidate.target.top) < 1,
          )
          .sort((a, b) => a.current.left - b.current.left);
        const preservesOrder = ordered.every(
          (p, i) =>
            i === 0 ||
            (ordered[i - 1].current.left + ordered[i - 1].current.width <=
              p.current.left + 1 &&
              ordered[i - 1].target.right <= p.target.left + 1),
        );
        for (const option of preservesOrder ? [together, ordered] : [together]) {
          if (
            option.every((p) =>
              pieces.every(
                (other) => option.includes(other) || !overlaps(p.target, other.current),
              ),
            )
          ) {
            if (!batch || option.length > batch.length) batch = option;
          }
        }
      }
      if (batch) {
        // A tile can enter the space while intact neighboring melds clear it.
        // Share one timeline, but keep the cue on the hand receiving the tile.
        if (batch.every((p) => p.zone === "table")) {
          const shifts = batch;
          const arrival = [...pending].find(
            (p) =>
              p.zone !== "table" &&
              p.group &&
              shifts.some((shift) => overlaps(p.target, shift.current)),
          );
          if (arrival) {
            const incoming = [...pending].filter(
              (p) => p.zone === arrival.zone && p.group === arrival.group,
            );
            const combined = [...shifts, ...incoming];
            // Continuous collision check between entering tiles and the shifts.
            const pathsClear = (a: Piece, b: Piece) => {
              const positionAt = (p: Piece, axis: "left" | "top", time: number) =>
                p.current[axis] +
                (p.target[axis] - p.current[axis]) *
                  Math.min(1, time / (p.zone === "table" ? 600 : 900));
              // Both animations share easing; test each linear keyframe segment.
              return [
                [0, 600],
                [600, 900],
              ].every(([from, to]) => {
                let low = 0,
                  high = 1;
                for (const [position, size] of [
                  ["left", "width"],
                  ["top", "height"],
                ] as const) {
                  const start =
                    positionAt(a, position, from) - positionAt(b, position, from);
                  const velocity =
                    positionAt(a, position, to) - positionAt(b, position, to) - start;
                  const min = -a.current[size] + 1,
                    max = b.current[size] - 1;
                  if (Math.abs(velocity) < 0.001) {
                    if (start <= min || start >= max) return true;
                  } else {
                    const t1 = (min - start) / velocity,
                      t2 = (max - start) / velocity;
                    low = Math.max(low, Math.min(t1, t2));
                    high = Math.min(high, Math.max(t1, t2));
                  }
                }
                return low >= high;
              });
            };
            if (
              combined.every((p) =>
                pieces.every(
                  (other) =>
                    combined.includes(other) || !overlaps(p.target, other.current),
                ),
              ) &&
              incoming.every((p) => shifts.every((shift) => pathsClear(p, shift))) &&
              incoming.every((p, i) =>
                incoming.slice(i + 1).every((other) => pathsClear(p, other)),
              )
            ) {
              batch = combined;
            }
          }
        }
        await move(
          batch,
          batch.map((p) => p.target),
        );
        batch.forEach((p) => pending.delete(p));
        continue;
      }
      // Break swaps using the empty space reserved below the table melds.
      const piece = [...pending].find((p) =>
        [...pending].some((other) => other !== p && overlaps(p.current, other.target)),
      );
      if (!piece) break;
      const surfaceElement = document.querySelector<HTMLElement>("[data-table-surface]");
      const surface = surfaceElement?.getBoundingClientRect();
      const surfaceStyle = surfaceElement ? getComputedStyle(surfaceElement) : undefined;
      const contentLeft = surface
        ? surface.left + parseFloat(surfaceStyle?.paddingLeft || "0")
        : 0;
      const contentRight = surface
        ? surface.right - parseFloat(surfaceStyle?.paddingRight || "0")
        : 0;
      const tileGap =
        parseFloat(getComputedStyle(piece.el.parentElement!).columnGap) || 4;
      // Preserve an existing row of tiles while setting it aside. Taking a
      // group out of the way is one move, not several independent plays.
      const companions = [...pending]
        .filter(
          (p) =>
            p.zone === "table" &&
            piece.zone === "table" &&
            p.sourceMeld === piece.sourceMeld &&
            Math.abs(p.current.top - piece.current.top) < 1,
        )
        .sort((a, b) => a.current.left - b.current.left);
      const adjacent = companions.every(
        (p, i) =>
          i === 0 ||
          Math.abs(
            p.current.left -
              (companions[i - 1].current.left + companions[i - 1].current.width),
          ) <= 8,
      );
      const candidates =
        adjacent && companions.length > 1 ? [companions, [piece]] : [[piece]];
      let parked = false;
      for (const group of candidates) {
        const left = Math.min(...group.map((p) => p.current.left));
        const top = Math.min(...group.map((p) => p.current.top));
        const width =
          Math.max(...group.map((p) => p.current.left + p.current.width)) - left;
        const height =
          Math.max(...group.map((p) => p.current.top + p.current.height)) - top;
        if (!surface) break;
        for (
          let x = contentLeft;
          x + width <= contentRight;
          x += piece.target.width + tileGap
        ) {
          const spot = { left: x, top: surface.bottom - height - 12, width, height };
          if (
            !pieces.every((p) => !overlaps(spot, p.current) && !overlaps(spot, p.target))
          )
            continue;
          await move(
            group,
            group.map((p) => ({
              left: spot.left + p.current.left - left,
              top: spot.top + p.current.top - top,
              width: p.current.width,
              height: p.current.height,
            })),
            true,
          );
          parked = true;
          break;
        }
        if (parked) break;
      }
      if (!parked) break;
    }
  } finally {
    window.removeEventListener("resize", cancel);
    window.removeEventListener("scroll", cancel, true);
    media.removeEventListener("change", cancel);
    animations.forEach((a) => {
      a.cancel();
      control.animations.delete(a);
    });
    pieces.forEach((p) => {
      p.clone.remove();
      p.el.style.visibility = p.visibility;
      p.group?.removeAttribute("data-motion-active");
    });
    cue.dispose();
    rackHeights.forEach(({ el, minHeight }) => {
      el.style.minHeight = minHeight;
    });
    control.cancel = undefined;
  }
}
