import type { ReactNode } from "react";

/** The stroke set every icon on the deck-style pages shares. */
export const DECK_ICON = {
  viewBox: "0 0 32 32",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.7,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

/**
 * One icon for each way software reaches the rules, keyed by the surface's
 * id in /verify's list. /work-with-us, /roadmap and /careers draw the same
 * three.
 */
export const surfaceIcons: Record<"api" | "mcp" | "engine", ReactNode> = {
  // a request and its answer
  api: (
    <svg {...DECK_ICON}>
      <path d="M12 6c-3 0-4 1.5-4 4v2.5c0 2-1 3.5-3 3.5 2 0 3 1.5 3 3.5V22c0 2.5 1 4 4 4" />
      <path d="M20 6c3 0 4 1.5 4 4v2.5c0 2 1 3.5 3 3.5-2 0-3 1.5-3 3.5V22c0 2.5-1 4-4 4" />
    </svg>
  ),
  // an agent plugged into the rules
  mcp: (
    <svg {...DECK_ICON}>
      <path d="M12 4v6M20 4v6" />
      <path d="M8 10h16v5a8 8 0 0 1-16 0v-5Z" />
      <path d="M16 23v5" />
    </svg>
  ),
  // your own machine
  engine: (
    <svg {...DECK_ICON}>
      <rect x="5" y="6" width="22" height="15" rx="2" />
      <path d="M3 26h26" />
      <path d="m11 11 3 2.5-3 2.5M17 16h4" />
    </svg>
  ),
};
