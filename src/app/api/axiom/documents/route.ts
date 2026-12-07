/* v8 ignore start -- thin Next route wrapper */
import type { NextRequest } from "next/server";
import {
  axiomApiErrorResponse,
  axiomApiJson,
  axiomApiOptions,
  listAxiomDocuments,
  parseAxiomDocumentListOptions,
} from "@/lib/axiom-api";
import { withBrowserOutagePage } from "@/lib/api/browser-outage";

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return axiomApiOptions();
}

async function handleGet(request: NextRequest) {
  try {
    const options = parseAxiomDocumentListOptions(request.nextUrl.searchParams);
    const result = await listAxiomDocuments(options);
    return axiomApiJson(result);
  } catch (error) {
    return axiomApiErrorResponse(error);
  }
}
/* v8 ignore stop */

/** A browser opening this address on a failure gets the unavailable screen. */
export const GET = withBrowserOutagePage(handleGet);
