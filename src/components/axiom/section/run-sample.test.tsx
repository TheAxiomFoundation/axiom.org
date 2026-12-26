import { render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { RunSample, _resetAttemptedRuns } from "./run-sample";
import { TraceProvider } from "./trace-context";

const PROGRAM = {
  jurisdiction: "us-co",
  programId: "co-snap",
  mode: "compiled" as const,
  status: "ready" as const,
  ruleCount: 6,
  anchors: ["a"],
  ruleNames: ["snap_allotment"],
};

describe("RunSample", () => {
  beforeEach(() => {
    _resetAttemptedRuns();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          outputs: { snap_benefit_amount: 298, snap_eligible: true },
          trace: [
            {
              rule_id: "snap_net_income",
              variable: "snap_benefit_amount",
              value: 298,
              sources: ["us:statutes/7/2017/a#snap_regular_month_allotment"],
            },
          ],
          period: "2026-01",
          sample: true,
        }),
      })
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  it("renders nothing without a ?run= permalink — no inline run button", () => {
    window.history.replaceState({}, "", "/us/statute/7/2017");
    const { container } = render(
      <TraceProvider>
        <RunSample programs={[PROGRAM]} sectionFocus="us:statutes/7/2017" />
      </TraceProvider>
    );
    expect(container.innerHTML).toBe("");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("executes a ?run= permalink and renders outputs with section markers", async () => {
    window.history.replaceState(
      {},
      "",
      "/us/statute/7/2017?run=us-co/co-snap"
    );
    render(
      <TraceProvider>
        <RunSample programs={[PROGRAM]} sectionFocus="us:statutes/7/2017" />
      </TraceProvider>
    );
    await waitFor(() =>
      expect(screen.getByTestId("run-sample-result")).toBeInTheDocument()
    );
    expect(screen.getByText("298")).toBeInTheDocument();
    expect(screen.getByText("yes")).toBeInTheDocument();
    expect(
      screen.getByTitle("Computed by rules from this section")
    ).toBeInTheDocument();
    const [call] = (fetch as ReturnType<typeof vi.fn>).mock.calls;
    expect(JSON.parse(call[1].body)).toEqual({
      jurisdiction: "us-co",
      program_id: "co-snap",
      section_rules: [],
    });
  });

  it("says why the program gives no answer for a rule of this section", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          outputs: { snap_net_income: 100 },
          trace: [],
          period: "2026-01",
          sample: true,
          withheld: [{ outputs: ["us:made/up#snap_benefit", "us:made/up#snap_eligible"], reason: "made-up reason" }],
        }),
      })
    );
    window.history.replaceState({}, "", "/us/statute/7/2017?run=us-co/co-snap");
    render(
      <TraceProvider>
        <RunSample programs={[PROGRAM]} sectionFocus="us:statutes/7/2017" />
      </TraceProvider>
    );
    expect(await screen.findByText("No answer for SNAP benefit and SNAP eligibility. Made-up reason.")).toBeInTheDocument();
    // The result that has an answer is named as a visitor reads it too.
    expect(screen.getByText("SNAP net income")).toBeInTheDocument();
    expect(screen.getByText("100")).toBeInTheDocument();
  });

  it.each([
    [{ error: "withheld_output", message: "", withheld: [{ outputs: ["us:made/up#rent"], reason: "made-up reason" }] }, "No answer for Rent. Made-up reason."],
    [{ error: "withheld_output", message: "Output rent is not served by package us-co/co-snap: made-up reason." }, "No answer for Rent. Made-up reason."],
    [{ error: "withheld_output" }, "This program gives no answer for some of its results."],
    [{ error: "uncertified_program" }, "Not yet certified for serving"],
  ])("tells a refused result from a missing certificate: %j", async (body, said) => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 422, json: async () => body }));
    window.history.replaceState({}, "", "/us/statute/7/2017?run=us-co/co-snap");
    render(
      <TraceProvider>
        <RunSample programs={[PROGRAM]} sectionFocus={null} />
      </TraceProvider>
    );
    expect(await screen.findByText(said)).toBeInTheDocument();
  });

  it("shows no value for a result that comes with a reason", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({
      outputs: { snap_benefit_amount: 0, snap_gross_income: 870 },
      trace: [], period: "2026-01", sample: true,
      withheld: [{ outputs: ["snap_benefit_amount"], reason: "made-up reason" }],
    })));
    window.history.replaceState({}, "", "/us/statute/7/2017?run=us-co/co-snap");
    render(
      <TraceProvider>
        <RunSample programs={[PROGRAM]} sectionFocus={null} />
      </TraceProvider>
    );
    expect(await screen.findByText("870")).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(screen.getByText("No answer for SNAP benefit. Made-up reason.")).toBeInTheDocument();
  });

  it("shows a failure note when a permalink run errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: false, status: 502 })
    );
    window.history.replaceState(
      {},
      "",
      "/us/statute/7/2017?run=us-co/co-snap"
    );
    render(
      <TraceProvider>
        <RunSample programs={[PROGRAM]} sectionFocus={null} />
      </TraceProvider>
    );
    await waitFor(() =>
      expect(
        screen.getByText("run failed — engine unavailable")
      ).toBeInTheDocument()
    );
  });
});
