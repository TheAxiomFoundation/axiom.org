/* v8 ignore start -- thin Next route wrapper */
import { NextResponse, type NextRequest } from "next/server";
import { acceptedBrief } from "@/lib/axiom/accepted-modules";
import { agentBrief, citationLanes } from "@/lib/axiom/pipeline-flow";
import { getCitationEvents, getPipelineEvents } from "@/lib/axiom/pipeline-events-data";
import { getAcceptedHeadline, loadAccepted, loadFlow, parsePopulation, parseWindow } from "@/lib/axiom/pipeline-flow-data";
import { SITE_URL } from "@/lib/urls";
import { withBrowserOutagePage } from "@/lib/api/browser-outage";

export const dynamic = "force-dynamic";

/** Cache-Control of the full flow answer (no `citation`, no `accepted`). */
const FULL_ANSWER_CACHE = "public, s-maxage=300, stale-while-revalidate=600";
/** A degraded answer (a source not read) is kept only briefly: the next minute tries again. */
const DEGRADED_ANSWER_CACHE = "public, s-maxage=60";

/**
 * The encoding pipeline, mined from its event log, for agents and scripts.
 *
 *   GET /api/ops/flow                      stations, edges, alerts, issue ladder, ... (JSON)
 *   GET /api/ops/flow?format=md            the same as a short markdown brief
 *   GET /api/ops/flow?citation=<path>      one citation's cases, station by station
 *   GET /api/ops/flow?accepted             only the weekly strict-accepted module
 *                                          count, by route and program (the
 *                                          roadmap flow model's input); the
 *                                          full JSON and the brief carry the
 *                                          cached headline without programs
 *
 * `window` (7, 30 or 90 days), `j` (a jurisdiction and those under it) and
 * `pop` (all, runs, prs, modules: which cases the line counts) narrow it.
 * The accepted count ignores them: it is the whole history, every case.
 */
async function handleGet(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  const headers = { "Cache-Control": "no-store" };

  // One citation, or the accepted series: each reads only what it needs.
  const citation = params.get("citation");
  if (citation) {
    const { events, origin } = await getCitationEvents(citation);
    return NextResponse.json({ citation, cases: citationLanes(events, citation), origin }, { headers });
  }
  if (params.has("accepted")) {
    const { events, origin } = await getPipelineEvents();
    return NextResponse.json({ accepted: await loadAccepted(events), origin }, { headers });
  }

  // The full answer (JSON or brief) is the costly one: the CDN keeps it five
  // minutes, as long as its GitHub parts are cached, and serves the old copy
  // while it fetches a new one.
  const days = parseWindow(params.get("window") ?? undefined);
  const jurisdiction = params.get("j") || null;
  const [{ model, origin, error, snapshotNote }, accepted] = await Promise.all([
    loadFlow({ days, jurisdiction, only: params.get("only") === "1", population: parsePopulation(params.get("pop")) }),
    // The cached headline: totals and weeks, without the program lookup
    // (?accepted has the programs).
    getAcceptedHeadline(),
  ]);
  const degraded = !!error || model.trust.source_errors.length > 0;
  const shared = { "Cache-Control": degraded ? DEGRADED_ANSWER_CACHE : FULL_ANSWER_CACHE };
  if (params.get("format") === "md") {
    const stamp = snapshotNote ? `Workflows: ${snapshotNote}.\n` : "";
    return new NextResponse(`${agentBrief(model, SITE_URL)}\n${stamp}${acceptedBrief(accepted, { programs: false })}`, {
      headers: { ...shared, "Content-Type": "text/markdown; charset=utf-8" },
    });
  }
  return NextResponse.json({ ...model, accepted, origin, error, github_snapshot_note: snapshotNote }, { headers: shared });
}
/* v8 ignore stop */

/** A browser opening this address on a failure gets the unavailable screen. */
export const GET = withBrowserOutagePage(handleGet);
