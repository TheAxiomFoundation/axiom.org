import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { cache, Suspense } from "react";
import {
  buildLegislationJsonLd,
  metadataForResolution,
  unresolvedMetadata,
} from "@/lib/axiom/metadata";
import { orUnavailable } from "@/lib/data-unavailable";
import { JsonLd } from "@/components/json-ld";
import { DEFAULT_SHARE_IMAGE, SITE_NAME } from "@/lib/share";
import {
  getSectionPageDataFromResolution,
  structuralFocus,
  type SectionResolution,
} from "@/lib/axiom/section-page";
import {
  CACHED_SECTION_READS,
  cachedBrowsePageData,
  cachedResolveSection,
} from "@/lib/axiom/corpus-page-reads";
import { SectionReader } from "@/components/axiom/section/section-reader";
import { conflictsForCitationPaths } from "@/lib/axiom/source-conflicts";
import { SectionSkeleton } from "@/components/axiom/section/section-skeleton";
import {
  browsePageHref,
  browseTitle,
  MAX_BROWSE_SEGMENTS,
} from "@/lib/axiom/browse-page";
import {
  BrowseView,
  BrowseUnavailable,
} from "@/components/axiom/section/browse-view";
import { PUBLIC_PATH_HEADER } from "@/lib/axiom/public-path";

/**
 * v2 section reader — the first server-rendered surface of the app
 * rebuild. Renders a provision and its whole subtree as one reading
 * column (single-column reader + sticky TOC), instead of the
 * client-monolith tree browser.
 *
 * The route resolves existence *before* streaming: a missing path
 * must produce a real HTTP 404, not a 200 shell that client-renders
 * a not-found screen (the old route-level loading.tsx committed the
 * status before notFound() could run). The heavy data assembly
 * (encodings, coverage, graphs) still streams behind Suspense.
 *
 * Preview route: kept noindex with a canonical pointing at the v1
 * URL until it replaces the v1 rule page as the canonical statute
 * surface.
 */

export const dynamic = "force-dynamic";

interface PageProps {
  params: Promise<{ segments: string[] }>;
  searchParams?: Promise<{ page?: string; embed?: string; rule?: string }>;
}

/** The reader's resolution of a path, once per request: React cache
 *  memoizes by argument, so the decoded segments are keyed as a string.
 *  Across requests the Data Cache keeps it (corpus-page-reads.ts). */
const resolveSectionOnce = cache((key: string) =>
  cachedResolveSection(JSON.parse(key) as string[]),
);
const resolveDecoded = (decoded: string[]) =>
  resolveSectionOnce(JSON.stringify(decoded));

/** Metadata for what the reader renders; a focused subsection keeps its
 *  own URL only when it is a structural one the reader links to. */
const readerMetadata = (resolution: SectionResolution) =>
  metadataForResolution({ ...resolution, focusAnchor: structuralFocus(resolution) });

function decodeSegments(segments: string[]): string[] {
  return segments.map((segment) => {
    try {
      return decodeURIComponent(segment);
    } catch {
      return segment;
    }
  });
}

export async function generateMetadata({
  params,
}: PageProps): Promise<Metadata> {
  const { segments } = await params;
  const decoded = decodeSegments(segments);
  if (decoded.length <= MAX_BROWSE_SEGMENTS) {
    return {
      title: `${browseTitle(decoded)} · Axiom`,
      robots: { index: false, follow: true },
    };
  }
  // Metadata describes what the reader renders, so canonical and og:url
  // name the resolved section, never an unmatched suffix of the request.
  const resolution = await resolveDecoded(decoded);
  const meta =
    resolution && resolution !== "unavailable"
      ? readerMetadata(resolution)
      : unresolvedMetadata(decoded.join("/"));
  return {
    title: meta.title,
    description: meta.description,
    alternates: { canonical: meta.canonicalUrl },
    // Without its own openGraph the page inherits the root layout's,
    // whose relative og:url echoes the request path, suffix and all.
    // This restates the brand card, as the v1 page does.
    openGraph: {
      title: meta.title,
      description: meta.description,
      url: meta.canonicalUrl,
      type: "article",
      siteName: SITE_NAME,
      images: [DEFAULT_SHARE_IMAGE],
    },
    // Launch flip: the whole /axiom subtree is noindexed until the
    // Jul 28 reveal (see src/app/axiom/layout.tsx).
    robots: { index: false, follow: true },
  };
}

async function SectionBody({
  resolution,
  path,
  highlightRule,
}: {
  resolution: SectionResolution;
  path: string;
  highlightRule: string | null;
}) {
  const data = await getSectionPageDataFromResolution(
    resolution,
    CACHED_SECTION_READS,
  ).catch(orUnavailable);
  // Part of the law is never shown as the whole.
  if (data === "unavailable") return <BrowseUnavailable path={path} />;
  if (!data) notFound();
  // Known source conflicts in this section (an empty list when the
  // table is unavailable; the page renders the same).
  const sectionPath = data.root.citation_path;
  const sourceConflicts = sectionPath ? (await conflictsForCitationPaths([sectionPath]))[sectionPath] ?? [] : [];

  const jsonLd = buildLegislationJsonLd(readerMetadata(resolution));

  return (
    <>
      {jsonLd && <JsonLd data={jsonLd} />}
      <SectionReader data={data} highlightRule={highlightRule} sourceConflicts={sourceConflicts} />
    </>
  );
}

export default async function SectionPage({
  params,
  searchParams,
}: PageProps) {
  const { segments } = await params;
  const decoded = decodeSegments(segments);
  const query = await searchParams;
  // ?embed=1 renders the page for the Plane's law popup: same
  // content, no site chrome, no cross-navigation (CSS handles both).
  const embed = query?.embed === "1";
  const shell = (node: React.ReactNode) =>
    embed ? <div className="embed-page">{node}</div> : <>{node}</>;
  // ?rule= names the encoded rule the visitor navigated from (the
  // graph inspector's Read-the-law) — the rail spotlights its card.
  const rawRule = query?.rule ?? "";
  const highlightRule = /^\w{1,120}$/.test(rawRule) ? rawRule : null;
  const rawPage = Number(query?.page ?? "0");
  const page =
    Number.isInteger(rawPage) && rawPage > 0 ? Math.min(rawPage, 50) : 0;
  // A page past the last child (a stale or hand-typed link) goes to an
  // earlier page that lists a child, or to page 0 (getBrowsePageData),
  // rather than an empty list. The link names the path
  // the browser asked for, which the proxy hands over: Next decodes each
  // segment and drops a leading "_NEXTSEP_" from it, so a link rebuilt from
  // segments can name another path. With no usable path the page answers
  // 404 rather than redirect.
  const toLastPage = async (lastPage: number): Promise<never> => {
    const path = (await headers()).get(PUBLIC_PATH_HEADER);
    const href = browsePageHref(path, lastPage, query);
    if (!href) notFound();
    redirect(href);
  };

  // Browse depth (jurisdiction / doc type / title) renders the list
  // view; section depth and deeper renders the reader.
  if (decoded.length <= MAX_BROWSE_SEGMENTS) {
    const browse = await cachedBrowsePageData(decoded, page);
    if (browse === "unavailable") {
      // Transient backend failure — render a retryable notice, never
      // a 404 for a valid URL.
      return shell(<BrowseUnavailable path={decoded.join("/")} />);
    }
    if (!browse) notFound();
    if ("lastPage" in browse) return toLastPage(browse.lastPage);
    return shell(<BrowseView data={browse} />);
  }

  // A read failed on the way to the provision: the path may exist, and what
  // was found may be the wrong level. Say so rather than answer 404.
  const resolution = await resolveDecoded(decoded);
  if (resolution === "unavailable") {
    return shell(<BrowseUnavailable path={decoded.join("/")} />);
  }

  // Container paths (a CFR part, a statute chapter) — bodyless roots
  // whose subtrees blow the reader cap — divert to the browse view
  // when the navigation index can list children here. Sections stay
  // readers; see SectionResolution.containerCandidate.
  if (!resolution || resolution.containerCandidate) {
    const browse = await cachedBrowsePageData(decoded, page, {
      allowDeep: true,
    });
    // The path may have a list that didn't load.
    if (browse === "unavailable") {
      return shell(<BrowseUnavailable path={decoded.join("/")} />);
    }
    if (browse) {
      if ("lastPage" in browse) return toLastPage(browse.lastPage);
      if (browse.nodes.length > 0) return shell(<BrowseView data={browse} />);
    }
  }
  if (!resolution) notFound();

  return shell(
    <Suspense fallback={<SectionSkeleton />}>
      <SectionBody
        resolution={resolution}
        path={decoded.join("/")}
        highlightRule={highlightRule}
      />
    </Suspense>,
  );
}
