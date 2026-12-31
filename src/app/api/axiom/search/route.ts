/* v8 ignore start -- thin Next route wrapper */
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { orUnavailable } from "@/lib/data-unavailable";
import { searchAxiom } from "@/lib/axiom/search";
import { withBrowserOutagePage } from "@/lib/api/browser-outage";

export const dynamic = "force-dynamic";

async function handleGet(request: NextRequest) {
  const q = request.nextUrl.searchParams.get("q") ?? "";
  const jurisdiction = cleanParam(request.nextUrl.searchParams.get("jurisdiction"));
  const docType = cleanParam(request.nextUrl.searchParams.get("docType"));
  const limit = Number(request.nextUrl.searchParams.get("limit") ?? "20");

  const results = await searchAxiom(q, {
    jurisdiction,
    docType,
    limit: Number.isFinite(limit) ? limit : undefined,
  }).catch(orUnavailable);
  if (results === "unavailable") {
    return NextResponse.json(
      { error: "Search is temporarily unavailable." },
      { status: 503, headers: { "cache-control": "no-store" } }
    );
  }

  return NextResponse.json(results, {
    headers: {
      "cache-control": results.incomplete ? "no-store" : "public, max-age=60",
    },
  });
}

function cleanParam(value: string | null): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}
/* v8 ignore stop */

/** A browser opening this address on a failure gets the unavailable screen. */
export const GET = withBrowserOutagePage(handleGet);
