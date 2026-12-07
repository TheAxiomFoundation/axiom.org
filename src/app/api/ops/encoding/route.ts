/* v8 ignore start -- thin Next route wrapper */
import { NextResponse } from "next/server";
import { getEncodingStatus } from "@/lib/corpus-status";
import { withBrowserOutagePage } from "@/lib/api/browser-outage";

export const dynamic = "force-dynamic";

async function handleGet() {
  const status = await getEncodingStatus({ fresh: true });
  return NextResponse.json(status, {
    headers: { "Cache-Control": "no-store" },
  });
}
/* v8 ignore stop */

/** A browser opening this address on a failure gets the unavailable screen. */
export const GET = withBrowserOutagePage(handleGet);
