/**
 * SNAP by state: for each state, the whole documents its SNAP bundle lists
 * (the full tier's state layer), how far their units have come, and whether
 * the state is finished; then the pace of landings and what it projects.
 *
 * A unit is a text-bearing provision of a document (a corpus leaf), as the
 * bundle collector counts it. A unit is accounted for when a rule on main
 * encodes it or a module defers it (an exclusion with its reason on record).
 * A document is whole when every unit is accounted for. A state is finished
 * when it has documents, every one is whole, its program file is on main and
 * a PolicyEngine comparison exists.
 *
 * Pace counts landings: a citation inside a state's SNAP documents whose
 * encoding reached the default branch, once, at its first merge there.
 */
import { mainMergedAt, type PipelineAttempt } from "./encoding-pipeline";
import type { ScreenerParity } from "./screener-parity";

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;

/** The columns of encodings.program_bundle_documents this view reads. */
export interface SnapDocumentRow {
  bundle_id: string;
  name: string;
  citation_path: string | null;
  scope: "in" | "excluded";
  in_corpus: boolean;
  provisions: number;
  encoded_provisions: number;
  unvalidated_provisions: number;
  partly_provisions: number;
  deferred_provisions: number;
  provisions_in_progress: number;
  provisions_failed: number;
}

/** The columns of encodings.program_bundles this view reads. */
export interface SnapBundleRow {
  id: string;
  jurisdiction: string;
  parity: ScreenerParity | null;
  collected_at?: string | null;
  /** The program file on the RuleSpec repo's default branch; absent until the collector records it. */
  program_file?: string | null;
}

export type DocumentKind = "manual" | "regulation" | "statute" | "other";

export const KIND_LABELS: Record<DocumentKind, [one: string, many: string]> = {
  manual: ["manual document", "manual documents"],
  regulation: ["regulation document", "regulation documents"],
  statute: ["statute document", "statute documents"],
  other: ["other document", "other documents"],
};

export interface KindCount {
  kind: DocumentKind;
  documents: number;
  units: number;
}

export interface SnapStateRow {
  jurisdiction: string;
  bundleId: string;
  /** In-scope documents, by kind, most units first. */
  kinds: KindCount[];
  documents: number;
  /** In-scope documents the corpus serves. */
  held: number;
  /** Documents the bundle lists as out of scope, each with its reason. */
  excluded: number;
  units: number;
  /** Units a rule on main encodes. */
  landed: number;
  /** Units a module defers: excluded with a reason on record. */
  deferred: number;
  /** Units only partly encoded. */
  partly: number;
  /** Units whose newest run failed or was refused. */
  refused: number;
  inProgress: number;
  notTried: number;
  /** Units neither landed nor deferred. */
  remaining: number;
  wholeDocuments: number;
  /** Every in-scope document is held and whole. */
  whole: boolean;
  /** Null when the data source does not record it. */
  programFile: boolean | null;
  parity: ScreenerParity | null;
  finished: boolean;
  /** Landings in the trailing window, and the newest landing. */
  recentLandings: number;
  lastLandedAt: string | null;
}

/** The kind of a document, from the class segment of its corpus path. */
export function documentKind(citationPath: string | null): DocumentKind {
  const kind = citationPath?.split("/")[1];
  return kind === "manual" || kind === "regulation" || kind === "statute" ? kind : "other";
}

const accounted = (d: SnapDocumentRow) => d.encoded_provisions + d.unvalidated_provisions + d.deferred_provisions;

/** A document is whole when the corpus holds it and every unit is landed or deferred. */
export function documentWhole(d: SnapDocumentRow): boolean {
  return d.scope === "in" && d.in_corpus && d.provisions > 0 && accounted(d) === d.provisions;
}

/** One landing: a citation whose encoding reached the default branch, at its first merge. */
export interface Landing {
  citation: string;
  jurisdiction: string;
  at: string;
}

/**
 * The landings inside the states' SNAP documents: each citation once, at the
 * first merge that carried it to the default branch, under the state whose
 * in-scope document holds it.
 */
export function snapLandings(attempts: PipelineAttempt[], documents: SnapDocumentRow[]): Landing[] {
  const roots = new Map<string, string>();
  for (const d of documents) {
    if (d.scope === "in" && d.citation_path) roots.set(d.citation_path, d.bundle_id.split("/")[0]);
  }
  const first = new Map<string, Landing>();
  for (const attempt of attempts) {
    const at = mainMergedAt(attempt);
    if (!at || !attempt.citation) continue;
    // Both spellings of a citation name one path: us-nc:manual/... and us-nc/manual/...
    const citation = attempt.citation.replace(":", "/");
    const parts = citation.split("/");
    let jurisdiction: string | null = null;
    for (let n = parts.length; n >= 2 && !jurisdiction; n--) jurisdiction = roots.get(parts.slice(0, n).join("/")) ?? null;
    if (!jurisdiction) continue;
    const seen = first.get(citation);
    if (!seen || Date.parse(at) < Date.parse(seen.at)) first.set(citation, { citation, jurisdiction, at });
  }
  return [...first.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

/** One row per state bundle, by state code. */
export function snapStateRows(
  bundles: SnapBundleRow[],
  documents: SnapDocumentRow[],
  landings: Landing[],
  referenceMs: number,
  windowWeeks = PACE_WEEKS
): SnapStateRow[] {
  const byBundle = new Map<string, SnapDocumentRow[]>();
  for (const d of documents) {
    const list = byBundle.get(d.bundle_id);
    if (list) list.push(d);
    else byBundle.set(d.bundle_id, [d]);
  }
  const since = referenceMs - windowWeeks * WEEK_MS;
  return bundles
    .filter((b) => b.jurisdiction !== "us")
    .map((b) => {
      const all = byBundle.get(b.id) ?? [];
      const docs = all.filter((d) => d.scope === "in");
      const kinds = new Map<DocumentKind, KindCount>();
      for (const d of docs) {
        const kind = documentKind(d.citation_path);
        const k = kinds.get(kind) ?? { kind, documents: 0, units: 0 };
        k.documents += 1;
        k.units += d.provisions;
        kinds.set(kind, k);
      }
      const sum = (f: (d: SnapDocumentRow) => number) => docs.reduce((n, d) => n + f(d), 0);
      const units = sum((d) => d.provisions);
      const landed = sum((d) => d.encoded_provisions + d.unvalidated_provisions);
      const deferred = sum((d) => d.deferred_provisions);
      const partly = sum((d) => d.partly_provisions);
      const refused = sum((d) => d.provisions_failed);
      const inProgress = sum((d) => d.provisions_in_progress);
      const wholeDocuments = docs.filter(documentWhole).length;
      const whole = docs.length > 0 && wholeDocuments === docs.length;
      const programFile = b.program_file === undefined ? null : Boolean(b.program_file);
      const own = landings.filter((l) => l.jurisdiction === b.jurisdiction);
      return {
        jurisdiction: b.jurisdiction,
        bundleId: b.id,
        kinds: [...kinds.values()].sort((x, y) => y.units - x.units || y.documents - x.documents),
        documents: docs.length,
        held: docs.filter((d) => d.in_corpus).length,
        excluded: all.length - docs.length,
        units,
        landed,
        deferred,
        partly,
        refused,
        inProgress,
        notTried: Math.max(units - landed - deferred - partly - refused - inProgress, 0),
        remaining: Math.max(units - landed - deferred, 0),
        wholeDocuments,
        whole,
        programFile,
        parity: b.parity ?? null,
        finished: whole && programFile === true && b.parity != null,
        recentLandings: own.filter((l) => Date.parse(l.at) >= since).length,
        lastLandedAt: own.length ? own[own.length - 1].at : null,
      };
    })
    .sort((a, b) => a.jurisdiction.localeCompare(b.jurisdiction));
}

/** The trailing window the pace is measured over, and the longer one that closes the range. */
export const PACE_WEEKS = 4;
export const LONG_PACE_WEEKS = 8;

export interface WeekCount {
  /** When the seven-day window ends. */
  ending: string;
  landings: number;
}

export interface SnapProjection {
  /** Landings in each of the last seven-day windows, oldest first. */
  weeks: WeekCount[];
  /** Landings a week over the trailing PACE_WEEKS and LONG_PACE_WEEKS. */
  pace: number;
  longPace: number;
  /** States not finished, and the units they still need. */
  statesLeft: number;
  remaining: number;
  /** Units a state still needs, on average. */
  unitsPerState: number;
  /** States a week at the trailing pace; null when the pace is zero. */
  statesPerWeek: number | null;
  /** When the remaining units land at the faster and the slower of the two paces; null with no pace. */
  finish: { from: string; to: string } | null;
  /** What a target date asks for; null without a date in the future. */
  target: { date: string; weeks: number; unitsPerWeek: number; statesPerWeek: number; timesPace: number | null } | null;
}

const iso = (ms: number) => new Date(ms).toISOString();

/** A YYYY-MM-DD date, or null. */
export function parseTarget(value: string | null | undefined): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return Number.isNaN(Date.parse(`${value}T00:00:00Z`)) ? null : value;
}

/**
 * The projection: the trailing pace of landings, the states and units left,
 * and what a target date needs. No finish date when nothing landed in the
 * window: a pace of zero projects nothing.
 */
export function snapProjection(
  rows: SnapStateRow[],
  landings: Landing[],
  referenceMs: number,
  target: string | null = null
): SnapProjection {
  const weeks: WeekCount[] = [];
  for (let i = LONG_PACE_WEEKS - 1; i >= 0; i--) {
    const end = referenceMs - i * WEEK_MS;
    const start = end - WEEK_MS;
    weeks.push({
      ending: iso(end),
      landings: landings.filter((l) => Date.parse(l.at) > start && Date.parse(l.at) <= end).length,
    });
  }
  const mean = (list: WeekCount[]) => list.reduce((n, w) => n + w.landings, 0) / list.length;
  const pace = mean(weeks.slice(-PACE_WEEKS));
  const longPace = mean(weeks);

  const left = rows.filter((r) => !r.finished);
  const remaining = left.reduce((n, r) => n + r.remaining, 0);
  const unitsPerState = left.length ? remaining / left.length : 0;
  const statesPerWeek = pace > 0 && unitsPerState > 0 ? pace / unitsPerState : null;

  const paces = [pace, longPace].filter((p) => p > 0);
  const finish =
    pace > 0 && remaining > 0
      ? {
          from: iso(referenceMs + (remaining / Math.max(...paces)) * WEEK_MS),
          to: iso(referenceMs + (remaining / Math.min(...paces)) * WEEK_MS),
        }
      : null;

  let targeted: SnapProjection["target"] = null;
  const targetMs = target ? Date.parse(`${target}T00:00:00Z`) : NaN;
  if (target && targetMs > referenceMs) {
    const span = (targetMs - referenceMs) / WEEK_MS;
    const unitsPerWeek = remaining / span;
    targeted = {
      date: target,
      weeks: span,
      unitsPerWeek,
      statesPerWeek: left.length / span,
      timesPace: pace > 0 ? unitsPerWeek / pace : null,
    };
  }

  return { weeks, pace, longPace, statesLeft: left.length, remaining, unitsPerState, statesPerWeek, finish, target: targeted };
}

/** The address of the SNAP-by-state view, with its target date when one is set. */
export function snapStatesHref(target?: string | null): string {
  return `/ops?tab=programs&view=snap-states${target ? `&target=${target}` : ""}`;
}
