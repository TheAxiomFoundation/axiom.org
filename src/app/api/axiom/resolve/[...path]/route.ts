import { NextResponse } from "next/server";
import { orUnavailable } from "@/lib/data-unavailable";
import { citationHref } from "@/lib/axiom/public-path";
import { resolveCitationPath } from "@/lib/axiom/resolver";
import { withBrowserOutagePage } from "@/lib/api/browser-outage";

interface RouteContext {
  params: Promise<{ path: string[] }>;
}

async function handleGet(_request: Request, context: RouteContext) {
  const { path } = await context.params;
  const inputPath = path.map(decodeSegment).join("/");
  const resolved = await resolveCitationPath(inputPath).catch(orUnavailable);
  if (resolved === "unavailable") {
    return NextResponse.json(
      { error: "Provision data is temporarily unavailable." },
      { status: 503, headers: { "cache-control": "no-store" } }
    );
  }

  if (!resolved.rule?.citation_path) {
    return NextResponse.json(
      {
        match: "none",
        citation_path: resolved.citationPath,
        resolved_citation_path: null,
        href: null,
      },
      { status: 404 }
    );
  }

  return NextResponse.json({
    match: resolved.match,
    citation_path: resolved.citationPath,
    resolved_citation_path: resolved.rule.citation_path,
    missing_tail: resolved.missingTail,
    href: citationHref(resolved.rule.citation_path.split("/")),
  });
}

function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/** A browser opening this address on a failure gets the unavailable screen. */
export const GET = withBrowserOutagePage(handleGet);
