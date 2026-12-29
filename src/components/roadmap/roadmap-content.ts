/**
 * Copy for /roadmap.
 *
 * DRAFT FOR TEAM REVIEW. The source is our recent decks, with plan dates
 * as of December 5, 2026. Nothing here is settled until the team has read
 * it.
 *
 * Each year's `goal` is the decks' line for that year ("What this roadmap
 * delivers"), word for word.
 *
 * This page states years only, and no prices.
 *
 * Cut on December 29, 2026 at Ariel's direction: the opening paragraph, each
 * year's milestones, "What moves these dates", the three levels of
 * validation, and the sentence tying screener-level parity to PolicyEngine.
 */

export interface RoadmapYear {
  year: string;
  title: string;
  /** The one outcome the year is for. */
  goal: string;
  /** A second line under the goal, where the deck gives one. */
  goalNote?: string;
}

export const YEARS: RoadmapYear[] = [
  {
    year: "2027",
    title: "Build and prove",
    goal: "Every screener, navigator and AI assistant can run the same open rules for SNAP, Medicaid, CHIP and unemployment insurance, so a family gets one answer wherever it asks.",
    goalNote: "More programs follow close behind.",
  },
  {
    year: "2028",
    title: "Release and run",
    goal: "Full policies are available for all 13 programs, in all 50 states and DC.",
  },
  {
    year: "2029",
    title: "Scale",
    goal: "The first government system runs in production on open rules.",
  },
];

/** In release order. */
export const PROGRAMS = [
  "SNAP",
  "Medicaid",
  "CHIP",
  "Unemployment insurance",
  "TANF",
  "SSI",
  "State supplements to SSI",
  "Child care assistance (CCDF)",
  "Medicare",
  "WIC",
  "LIHEAP",
  "Federal income tax",
  "State income tax",
];

/**
 * The two releases of a program. `docs` draws our recent decks' picture
 * of each: twelve documents in two rows, true where a document is
 * encoded in full.
 */
export const RELEASE_LEVELS = [
  {
    kicker: "First release",
    title: "Screener-level parity",
    body: "We encode the core provisions a tool needs to assess a household's eligibility and benefit amount.",
    picture: "Twelve documents: seven are encoded in full and five are not yet encoded.",
    docs: [true, true, true, false, true, true, false, true, false, true, false, false],
  },
  {
    kicker: "Second release",
    title: "Full document bundle",
    body: "We encode every section of each document in the program's scope, from federal statute to state guidance and procedures. The bundle includes the documents a screener never cites.",
    picture: "Twelve documents: all twelve are encoded in full.",
    docs: [true, true, true, true, true, true, true, true, true, true, true, true],
  },
];

export const SURFACES_LEDE =
  "Software reaches the rules three ways. Each card shows where that way stands today and what we plan for it in 2027.";

/** The 2027 milestone for each way to use the rules, keyed by the
 *  surface's id in /verify's list. */
export const SURFACE_MILESTONES: Record<"api" | "mcp" | "engine", string> = {
  api: "The API opens to builders.",
  mcp: "The MCP server opens to builders after the API.",
  engine:
    "The engine runs full household tax and benefit calculations, including how programs interact.",
};
