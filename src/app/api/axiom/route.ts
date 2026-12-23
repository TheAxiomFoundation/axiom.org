/* v8 ignore start -- thin Next route wrapper */
import type { NextRequest } from "next/server";
import {
  axiomApiJson,
  axiomApiOptions,
  makeAxiomApiDiscovery,
} from "@/lib/axiom-api";
import { withBrowserOutagePage } from "@/lib/api/browser-outage";

export const dynamic = "force-dynamic";

export function OPTIONS() {
  return axiomApiOptions();
}

function handleGet(request: NextRequest) {
  return axiomApiJson(makeAxiomApiDiscovery(request.nextUrl.origin));
}
/* v8 ignore stop */

/** A browser opening this address on a failure gets the unavailable screen. */
export const GET = withBrowserOutagePage(handleGet);
