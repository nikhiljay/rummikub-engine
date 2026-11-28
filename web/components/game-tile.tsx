const names = ["Red", "Blue", "Black", "Orange"];
function JokerFace() {
  return (
    <svg
      viewBox="0 0 40 44"
      className="joker-face"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <ellipse cx="20" cy="23" rx="16" ry="18" />
      <path d="M14 10c4-4 11-2 12 2M15 13c4-3 8-1 10 1M17 16c2-1 4-1 6 0" />
      <path d="M8 21c3-4 7-4 9-1M23 20c3-3 7-2 9 1M10 23l5-1-2 4M25 22l5 1-3 3M20 20l-3 8 5 1" />
      <path d="M10 29c3 2 4 2 6 2M25 31c2 0 4-1 5-2M13 32c4 6 11 6 15-1M17 34l1 3M22 34l-1 3" />
    </svg>
  );
}
export function Tile({
  id,
  motion,
  tileKey,
}: {
  id: number;
  motion?: string;
  tileKey?: string;
}) {
  const color = id === 52 ? "Joker" : names[Math.floor(id / 13)];
  const label = id === 52 ? "Joker" : `${color} ${(id % 13) + 1}`;
  return (
    <span
      className="game-tile"
      data-color={color}
      data-motion={motion}
      data-tile-key={tileKey}
      aria-label={label}
      title={label}
    >
      {id === 52 ? <JokerFace /> : <span>{(id % 13) + 1}</span>}
    </span>
  );
}
