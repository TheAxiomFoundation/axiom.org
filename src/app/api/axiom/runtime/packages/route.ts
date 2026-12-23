import { NextResponse } from "next/server";
import { runtimeProxyGet } from "@/lib/axiom/runtime/api";
import { withBrowserOutagePage } from "@/lib/api/browser-outage";

/** Registry passthrough for the in-app graph viewer. */
async function handleGet() {
  const { status, body } = await runtimeProxyGet("/runtime/packages");
  return NextResponse.json(body, {
    status,
    headers: { "cache-control": "public, max-age=300" },
  });
}

/** A browser opening this address on a failure gets the unavailable screen. */
export const GET = withBrowserOutagePage(handleGet);
