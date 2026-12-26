import { NextResponse } from "next/server";
import { runtimeProxyGet } from "@/lib/axiom/runtime/api";
import { isReadAnew } from "@/lib/axiom/runtime/withheld";
import { withBrowserOutagePage } from "@/lib/api/browser-outage";

const SLUG_RE = /^[a-z0-9-]{1,64}$/;

/** Package-detail passthrough: the viewer reads household_aliases —
 *  the runtime's supported scenario knobs — from here. */
async function handleGet(
  _request: Request,
  context: { params: Promise<{ jurisdiction: string; programId: string }> }
) {
  const { jurisdiction, programId } = await context.params;
  if (!SLUG_RE.test(jurisdiction) || !SLUG_RE.test(programId)) {
    return NextResponse.json(
      { status: "error", error: { code: "invalid_program" } },
      { status: 400 }
    );
  }
  const fresh = isReadAnew({ jurisdiction, programId });
  const { status, body } = await runtimeProxyGet(
    `/runtime/packages/${encodeURIComponent(jurisdiction)}/${encodeURIComponent(
      programId
    )}`,
    { fresh }
  );
  return NextResponse.json(body, {
    status,
    headers: { "cache-control": fresh ? "no-store" : "public, max-age=300" },
  });
}

/** A browser opening this address on a failure gets the unavailable screen. */
export const GET = withBrowserOutagePage(handleGet);
