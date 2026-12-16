import { getSupabaseRestConfig, readSupabaseRows } from "@/lib/corpus-status";
import { getPipelineAttempts } from "./encoding-pipeline-data";
import {
  snapLandings,
  snapProjection,
  snapStateRows,
  type SnapBundleRow,
  type SnapDocumentRow,
  type SnapProjection,
  type SnapStateRow,
} from "./snap-states";

const PAGE_SIZE = 1000;
/** Pages read side by side; Illinois alone lists some 4,750 documents. */
const PAGES_AT_ONCE = 5;
const MAX_PAGES = 40;

const DOCUMENT_COLUMNS =
  "bundle_id,name,citation_path,scope,in_corpus,provisions,encoded_provisions,unvalidated_provisions,partly_provisions,deferred_provisions,provisions_in_progress,provisions_failed";

export interface SnapStatesData {
  rows: SnapStateRow[];
  projection: SnapProjection | null;
  /** When the bundle collector measured the documents. */
  collectedAt: string | null;
  error: string | null;
}

/**
 * SNAP by state, from the tables the collectors write: the state bundles
 * (encodings.program_bundles), the full tier's documents of each
 * (encodings.program_bundle_documents) and the landings
 * (encodings.pipeline_attempts).
 */
export async function getSnapStates(referenceMs: number, target: string | null): Promise<SnapStatesData> {
  const config = getSupabaseRestConfig();
  if (!config) return { rows: [], projection: null, collectedAt: null, error: null };
  try {
    const documentPage = (page: number) =>
      readSupabaseRows<SnapDocumentRow>(
        config,
        "encodings",
        "program_bundle_documents",
        {
          select: DOCUMENT_COLUMNS,
          bundle_id: "like.us-*/snap",
          tier: "eq.full",
          order: "bundle_id.asc,key.asc",
          limit: String(PAGE_SIZE),
          offset: String(page * PAGE_SIZE),
        },
        { fresh: true }
      );
    const readDocuments = async () => {
      const documents: SnapDocumentRow[] = [];
      for (let first = 0; first < MAX_PAGES; first += PAGES_AT_ONCE) {
        const pages = await Promise.all(Array.from({ length: PAGES_AT_ONCE }, (_, i) => documentPage(first + i)));
        for (const rows of pages) documents.push(...rows);
        if (pages.some((rows) => rows.length < PAGE_SIZE)) break;
      }
      return documents;
    };
    const [bundles, documents, pipeline] = await Promise.all([
      // Every column: program_file is read when the collector records it, and
      // naming a column the table lacks would fail the read.
      readSupabaseRows<SnapBundleRow>(
        config,
        "encodings",
        "program_bundles",
        { select: "*", program: "eq.snap", order: "id.asc", limit: "200" },
        { fresh: true }
      ),
      readDocuments(),
      getPipelineAttempts(),
    ]);
    if (pipeline.error) return { rows: [], projection: null, collectedAt: null, error: pipeline.error };
    const landings = snapLandings(pipeline.attempts, documents);
    const rows = snapStateRows(bundles, documents, landings, referenceMs);
    const collectedAt = bundles.reduce<string | null>(
      (newest, b) => (b.collected_at && (!newest || b.collected_at > newest) ? b.collected_at : newest),
      null
    );
    return { rows, projection: snapProjection(rows, landings, referenceMs, target), collectedAt, error: null };
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    // PostgREST answers 404 for a table it does not know: nothing to show yet.
    return { rows: [], projection: null, collectedAt: null, error: /returned 404/.test(text) ? null : text };
  }
}
