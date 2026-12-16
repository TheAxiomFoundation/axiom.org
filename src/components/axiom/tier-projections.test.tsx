import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { finishLabel, paceLabel, TierProjections } from "./tier-projections";
import type { ProjectionRow, TierProjection } from "@/lib/axiom/tier-projections";

const WEEK_MS = 7 * 86_400_000;
const NOW = Date.parse("2026-12-16T15:00:00Z");

const row = (over: Partial<ProjectionRow>): ProjectionRow => ({
  key: "snap",
  label: "SNAP",
  total: 2030,
  done: 410,
  runnable: 1618,
  blocked: 2,
  weeks: [15, 17, 57, 6],
  pace: 23.75,
  recentPace: 31.5,
  lastRunAt: "2026-12-15T22:17:01Z",
  lastLandedBy: "2026-12-16",
  active: true,
  status: "projected",
  finish: { from: NOW + (1618 / 31.5) * WEEK_MS, to: NOW + (1618 / 23.75) * WEEK_MS, open: false },
  ...over,
});

const tier = (over: Partial<TierProjection> = {}): TierProjection => ({
  tier: "screener",
  index: 1,
  all: row({ key: "all", label: "All programs" }),
  programs: [row({}), row({ key: "ui", label: "UI", runnable: 0, blocked: 576, weeks: [0, 0, 0, 0], pace: 0, recentPace: 0, lastRunAt: null, active: false, status: "blocked", finish: null })],
  ...over,
});

describe("TierProjections", () => {
  it("shows a tier's row and a row per program, each with pace, activity, what is left and the finish", () => {
    render(<TierProjections tiers={[tier()]} referenceMs={NOW} />);
    const table = screen.getByRole("table");
    const snap = within(table).getByRole("row", { name: /^SNAP/ });
    expect(within(snap).getByText("24").tagName).toBe("STRONG");
    expect(snap.textContent).toContain("6 in the last 7 days");
    expect(snap.textContent).toContain("Active");
    expect(snap.textContent).toContain("last run 16h ago");
    expect(snap.textContent).toContain("1,618 runnable");
    expect(snap.textContent).toContain("2 blocked: not in the corpus");
    expect(snap.textContent).toContain("Dec 2027 – Apr 2028");
    expect(within(table).getByRole("row", { name: /^Tier 1/ }).textContent).toContain("all programs");
    expect(within(snap).getByRole("link", { name: "SNAP" }).getAttribute("href")).toBe("/ops?tab=programs&program=snap");
  });

  it("never shows a date for a blocked row", () => {
    render(<TierProjections tiers={[tier()]} referenceMs={NOW} />);
    const ui = screen.getByRole("row", { name: /^UI/ });
    expect(ui.textContent).toContain("No projection: blocked");
    expect(ui.textContent).toContain("Idle");
    expect(ui.textContent).toContain("no run yet");
    expect(ui.textContent).not.toMatch(/20\d\d/);
  });

  it("renders nothing without tiers", () => {
    const { container } = render(<TierProjections tiers={[]} referenceMs={NOW} />);
    expect(container.firstChild).toBeNull();
  });
});

describe("finishLabel", () => {
  it("says why there is no projection", () => {
    expect(finishLabel(row({ status: "done", finish: null }), NOW)).toBe("Done");
    expect(finishLabel(row({ status: "no_pace", pace: 0, finish: null }), NOW)).toBe("No projection: nothing landed in 4 weeks");
    expect(finishLabel(row({ status: "no_pace", pace: null, weeks: null, finish: null }), NOW)).toBe("No projection: no history yet");
  });

  it("gives one month when both paces end in it, an open end when the recent pace is zero or the range passes ten years", () => {
    const at = NOW + 20 * WEEK_MS;
    expect(finishLabel(row({ finish: { from: at, to: at, open: false } }), NOW)).toBe("May 2027");
    expect(finishLabel(row({ finish: { from: at, to: at, open: true } }), NOW)).toBe("May 2027 or later");
    // Past ten years a date says nothing.
    expect(finishLabel(row({ finish: { from: NOW + 300 * WEEK_MS, to: NOW + 600 * WEEK_MS, open: false } }), NOW)).toBe("Sep 2032 or later");
    expect(finishLabel(row({ finish: { from: NOW + 600 * WEEK_MS, to: NOW + 900 * WEEK_MS, open: false } }), NOW)).toBe("After 2036");
  });
});

describe("paceLabel", () => {
  it("keeps one decimal under ten a week", () => {
    expect(paceLabel(0)).toBe("0");
    expect(paceLabel(0.04)).toBe("<0.1");
    expect(paceLabel(4)).toBe("4");
    expect(paceLabel(23.75)).toBe("24");
    expect(paceLabel(1234.4)).toBe("1,234");
  });
});
