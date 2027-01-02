import type { Metadata } from "next";
import type { ReactNode } from "react";
import { permanentRedirect } from "next/navigation";
import { OpsDashboard, type OpsTab } from "@/components/axiom/ops-dashboard";
import { BundleOverview } from "@/components/axiom/bundle-overview";
import { ProgramBundle } from "@/components/axiom/program-bundle";
import { ProgramStates } from "@/components/axiom/program-states";
import { TierProjections } from "@/components/axiom/tier-projections";
import { PipelineLedger } from "@/components/axiom/pipeline-ledger";
import { CorpusEvidence } from "@/components/ops/flow/corpus-evidence";
import { FlowLine } from "@/components/ops/flow/flow-page";
import flowStyles from "@/components/ops/flow/flow.module.css";
import { DEFAULT_FLOW_PARAMS, type FlowParams } from "@/components/ops/flow/flow-params";
import { getPipelineAttempts } from "@/lib/axiom/encoding-pipeline-data";
import { busiestRoots, LEGACY_OPS_TABS, opsHref, sharedOpsParams, subdivisionsOf } from "@/lib/axiom/ops-href";
import { attemptJurisdiction, parseScope } from "@/lib/axiom/encoding-pipeline-insights";
import { loadFlow, parsePopulation, parseWindow } from "@/lib/axiom/pipeline-flow-data";
import { knownDifferencesHref } from "@/lib/axiom/known-differences";
import { bundleCount } from "@/lib/axiom/program-bundles";
import { getProgramBundle, readBundleSummaries } from "@/lib/axiom/program-bundles-data";
import { parseTarget } from "@/lib/axiom/program-states";
import { getTierProjections, STATES_PROGRAM } from "@/lib/axiom/tier-projections-data";
import { getCorpusView } from "@/lib/axiom/corpus-releases";
import { getEncodingStatus } from "@/lib/corpus-status";
import { DB_UNREACHABLE, NO_SAVED_COPY, opsRead, savedNote, type OpsRead } from "@/lib/axiom/ops-live";
import { SITE_URL } from "@/lib/urls";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Operations - Axiom Foundation",
  description:
    "Axiom encoding operations: what runs now, where cases wait or fail on the encoding line, the modules it puts out each week, and the programs it works toward.",
  alternates: { canonical: `${SITE_URL}/ops` },
  // Internal dashboard — never index.
  robots: { index: false, follow: false },
};

/** A bundle id: a jurisdiction and a program, as in us/snap or us-az/snap. */
const BUNDLE_ID_RE = /^[a-z0-9-]+\/[a-z0-9_-]+$/;

type SearchParams = Record<string, string | string[] | undefined>;

const one = (value: string | string[] | undefined): string | null => {
  const v = Array.isArray(value) ? value[0] : value;
  return v && v.length < 400 ? v : null;
};

export default async function OpsPage({ searchParams }: { searchParams?: Promise<SearchParams> }) {
  const params = (await searchParams) ?? {};
  const asked = one(params.tab);
  // Old links (?tab=ledger, pipeline, bundles) open the tab that took them over.
  if (asked && LEGACY_OPS_TABS[asked]) permanentRedirect(opsHref(params, LEGACY_OPS_TABS[asked]));
  const tab: OpsTab = asked === "line" || asked === "programs" ? asked : "now";
  const referenceMs = Date.now();

  // Every read stops after OPS_DB_TIMEOUT_MS; one that fails because the
  // database did not answer shows the last good copy (ops-live.ts).
  const reads: Array<OpsRead<unknown>> = [];
  let encodingStatus: Awaited<ReturnType<typeof getEncodingStatus>> | null = null;

  let panel: ReactNode = null;
  let ledger: ReactNode;
  let starting: Parameters<typeof OpsDashboard>[0]["starting"];

  if (tab === "line") {
    const flowParams: FlowParams = {
      ...DEFAULT_FLOW_PARAMS,
      window: parseWindow(params.window),
      j: one(params.j),
      only: one(params.only) === "1",
      pop: parsePopulation(one(params.pop)),
      view: "pipeline",
      station: one(params.station),
    };
    const flow = await opsRead(
      `line:${flowParams.window}:${flowParams.j ?? ""}:${flowParams.only}:${flowParams.pop}`,
      () => loadFlow({ days: flowParams.window, jurisdiction: flowParams.j, only: flowParams.only, population: flowParams.pop, now: referenceMs, workflows: false }),
      (d) => d.error
    );
    reads.push(flow);
    const data = flow.value;
    // Jurisdictions to scope by: the busiest roots among dispatches.
    const dispatched = data.events.filter((e) => e.station === "dispatch").map((e) => e.jurisdiction);
    const jurisdictions = busiestRoots(dispatched);
    panel = flow.down && flow.savedAt == null ? (
      <p className={flowStyles.note}>{NO_SAVED_COPY}</p>
    ) : (
      <FlowLine
        model={data.model}
        error={flow.down ? null : data.error}
        params={flowParams}
        jurisdictions={jurisdictions}
        subdivisions={subdivisionsOf(dispatched, jurisdictions)}
      />
    );
  } else if (tab === "programs") {
    const bundleId = one(params.bundle);
    const validBundle = bundleId && BUNDLE_ID_RE.test(bundleId) ? bundleId : null;
    // Provisions unless the address asks for documents.
    const count = bundleCount(params.count);
    const [summaries, bundleRead, corpus] = await Promise.all([
      validBundle ? null : opsRead("programs:bundles", readBundleSummaries, (r) => r.error),
      validBundle ? opsRead(`programs:bundle:${validBundle}`, () => getProgramBundle(validBundle), (r) => r.error) : null,
      validBundle ? null : getCorpusView(),
    ]);
    if (summaries) reads.push(summaries);
    if (bundleRead) reads.push(bundleRead);
    // Down with no saved copy: say so in one line, not "no bundles yet".
    const read = summaries ?? bundleRead;
    const unreachable = !!read?.down && read.savedAt == null;
    const bundles = summaries?.value.bundles ?? [];
    // The overview only: each tier's landed pace and finish, from the same bundles.
    const projections =
      bundles.length && !validBundle
        ? await opsRead("programs:projections", () => getTierProjections(bundles, referenceMs), (r) => r.error)
        : null;
    if (projections) reads.push(projections);
    const bundle = unreachable ? null : (bundleRead?.value ?? null);
    panel = (
      <>
        {bundle ? (
          <ProgramBundle
            key={validBundle}
            bundle={bundle.bundle}
            documents={bundle.documents}
            snapshots={bundle.snapshots}
            available={bundle.available}
            referenceMs={referenceMs}
            initialCount={count}
            differencesHref={validBundle && knownDifferencesHref(validBundle)}
          />
        ) : bundles.length ? (
          <>
            {projections && <TierProjections tiers={projections.value.tiers} referenceMs={referenceMs} />}
            {projections && (
              <ProgramStates
                projection={projections.value.states}
                title={bundles.find((b) => b.id === `us/${STATES_PROGRAM}`)?.title.replace(/: federal law$/, "") ?? "SNAP"}
                target={parseTarget(one(params.target))}
                keep={Object.fromEntries(
                  (["program", "count"] as const).flatMap((key) => {
                    const value = one(params[key]);
                    return value ? [[key, value]] : [];
                  })
                )}
                referenceMs={referenceMs}
              />
            )}
            <BundleOverview bundles={bundles} initialProgram={one(params.program) ?? undefined} initialCount={count} referenceMs={referenceMs} />
          </>
        ) : unreachable ? (
          <p className={flowStyles.note}>{NO_SAVED_COPY}</p>
        ) : summaries?.value.error ? (
          <p className={flowStyles.note}>Program bundles could not be read: {summaries.value.error}</p>
        ) : (
          <p className={flowStyles.note}>No program bundles yet: encodings.program_bundles is empty or not there.</p>
        )}
        {corpus ? <CorpusEvidence view={corpus} referenceMs={referenceMs} /> : null}
      </>
    );
  } else {
    // ?j=us narrows the ledger to one jurisdiction (and those under it).
    const scope = parseScope(params);
    // Independent reads, side by side: the slowest sets the wait, not the sum.
    const [statusRead, pipelineRead] = await Promise.all([
      opsRead("now:status", getEncodingStatus, (r) => r.error),
      opsRead("now:attempts", getPipelineAttempts, (r) => r.error),
    ]);
    reads.push(statusRead, pipelineRead);
    encodingStatus = statusRead.value;
    // The board's line says the database is down, not the raw error.
    if (statusRead.down && statusRead.savedAt == null) encodingStatus = { ...encodingStatus, error: DB_UNREACHABLE };
    const attempts = pipelineRead.value.attempts;
    // Runs waiting for approval or in setup have no live row until their encoder starts.
    starting = {
      runs: attempts
        .filter((attempt) => attempt.run_status !== "completed")
        .map((attempt) => ({
          citation: attempt.citation,
          status: attempt.run_status,
          dispatchedAt: attempt.dispatched_at,
          dispatchedBy: attempt.dispatched_by ?? null,
          runUrl: attempt.run_url,
        })),
      collectedAt: attempts.reduce<string | null>((newest, attempt) => (!newest || attempt.collected_at > newest ? attempt.collected_at : newest), null),
    };
    // The ledger's scope: All, or one of the busiest roots (and those under it).
    const attempted = attempts.map((attempt) => attemptJurisdiction(attempt));
    const roots = busiestRoots(attempted);
    ledger =
      attempts.length > 0 ? (
        <PipelineLedger key="ledger" scope={scope} roots={roots} subdivisions={subdivisionsOf(attempted, roots)} referenceMs={referenceMs} />
      ) : [statusRead, pipelineRead].some((r) => r.down && r.savedAt == null) ? (
        // Not "no encodings recorded yet": the database did not answer.
        <p className={flowStyles.note}>{NO_SAVED_COPY}</p>
      ) : undefined;
  }


  return (
    <OpsDashboard
      initialStatus={encodingStatus?.value ?? null}
      encodingError={encodingStatus?.error ?? null}
      starting={starting}
      initialTab={tab}
      dataNote={savedNote(reads)}
      shared={sharedOpsParams(params)}
      ledger={ledger}
      panel={panel ? <div key={`panel:${tab}`} className={flowStyles.page}>{panel}</div> : null}
    />
  );
}
