import { NextRequest, NextResponse, userAgent, type NextFetchEvent } from "next/server";
import { PUBLIC_PATH_HEADER } from "@/lib/axiom/public-path";
import { outageHtmlResponse } from "@/lib/outage-html";
import { corpusLooksDown } from "@/lib/outage-probe";

const SITE_HOST = "axiom.org";
const APP_HOST = "app.axiom-foundation.org";

// Citation paths the app is allowed to serve at the root of the
// app subdomain. In production these are rewritten to /axiom/*
// transparently; in local dev (single-host on localhost) we apply
// the same rewrite so the breadcrumb hrefs the app generates
// (``/us/statute/26/3101``) don't 404. Marketing routes (``/``,
// ``/about``, ``/format`` …) are not in this list and pass through
// unchanged so the dev server can also serve the marketing site.
// Any two-letter jurisdiction slug with an optional subdivision
// suffix, plus the legacy "canada" alias. Hardcoding a jurisdiction
// list here silently 404'd every newer corpus jurisdiction (nz, be,
// de, …). The suffix takes more than two characters because UK
// billing authorities are named rather than coded ("uk-wigan",
// "uk-bath-and-north-east-somerset"); a two-letter-only suffix sent
// every council page to the marketing landing.
// No marketing route uses a two-letter first segment.
const APP_ROOT_PREFIX_RE =
  /^\/(?:[a-z]{2}(?:-[a-z0-9]+)*|canada)(?:\/|$)/;

// Jurisdictions whose corpus rows navigate by provision_id rather
// than citation_path (plus the legacy "canada" alias). The v2
// reader resolves via citation_path only, so these stay on the v1
// tree browser until their corpora gain citation paths.
const V1_ONLY_JURISDICTIONS = new Set(["ca", "canada"]);

// Every jurisdiction-rooted path renders the v2 surface — browse
// levels (jurisdiction / doc type / title) get the v2 list view,
// section depth and deeper the v2 reader. The app root ("/") stays
// on the v1 landing until it is rebuilt.
function appPagePath(pathname: string): string {
  // The Plane is the app: the root serves the graph. The Library
  // returns later as the corpus app; its routes stay reachable for
  // the in-graph law popup.
  if (pathname === "/") return "/axiom/graph";
  if (pathname === "/app") return "/axiom/graph";
  if (!APP_ROOT_PREFIX_RE.test(pathname)) return `/axiom${pathname}`;
  const slug = pathname.split("/")[1];
  return V1_ONLY_JURISDICTIONS.has(slug)
    ? `/axiom${pathname}`
    : `/axiom/v2${pathname}`;
}

function cleanHost(request: NextRequest): string {
  return (request.headers.get("host") ?? "").split(":")[0].toLowerCase();
}

function stripAxiomPrefix(pathname: string): string {
  if (pathname === "/axiom") return "/";
  return pathname.startsWith("/axiom/") ? pathname.slice("/axiom".length) : pathname;
}

// The app's own routes that are not citation paths and are public at
// their bare path on every host -- the encoded-rules index links to
// /encoded/<citation> -- rewritten to their /axiom mount like citation
// paths are. /ops is not among them: it is a site page, served at /ops.
const APP_BARE_ROUTE_RE = /^\/(?:encoded|search)(?:\/|$)/;

// The one public URL on the canonical host for a path that reached the
// app under its old host, its /axiom mount or a trailing-slash alias:
// the root and the graph are /app, the ops dashboard is /ops (its old
// /axiom/ops mount redirects there), and everything else -- a citation path, an index link, a marketing page --
// is the bare path itself.
function canonicalSitePath(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "") || "/";
  const bare = isInternalAxiomPath(trimmed) ? stripAxiomPrefix(trimmed) : trimmed;
  if (bare === "/" || bare === "/graph" || bare === "/app") return "/app";
  return bare;
}

// Top-level dirs/files in ``public/`` that ship to the deploy
// verbatim. Without an explicit bypass the app-subdomain rewrite
// turns e.g. ``/logos/foo.svg`` into ``/axiom/logos/foo.svg``, which
// the catch-all page route renders as HTML — the browser then shows
// a broken image instead of the asset.
const STATIC_PUBLIC_PATH_RE = /^\/(?:logos|stack-examples|axiom-icon-)/;

function isBypassPath(pathname: string): boolean {
  return (
    pathname.startsWith("/api/") ||
    pathname.startsWith("/_next/") ||
    // PostHog's same-origin proxy (next.config rewrites → us.i.posthog
    // .com). The app-host catch-all was rewriting it to /axiom/ingest,
    // serving HTML with a 200 — analytics silently swallowed on the
    // app subdomain.
    pathname.startsWith("/ingest/") ||
    pathname === "/favicon.ico" ||
    pathname === "/favicon.svg" ||
    pathname === "/robots.txt" ||
    pathname === "/sitemap.xml" ||
    pathname.startsWith("/sitemap/") ||
    STATIC_PUBLIC_PATH_RE.test(pathname)
  );
}

function isLocalDevHost(host: string): boolean {
  return host === "localhost" || host === "127.0.0.1" || host.endsWith(".localhost");
}

function isInternalAxiomPath(pathname: string): boolean {
  return pathname === "/axiom" || pathname.startsWith("/axiom/");
}

// Every rewrite hands the page the path the browser asked for, in a
// request header set here over any copy the request brought: a page under
// the /axiom mount can then name that same path again (the v2 page's
// redirect to another page of a browse level). The request's other
// headers reach the page unchanged.
function rewrite(
  request: NextRequest,
  target: Parameters<typeof NextResponse.rewrite>[0]
) {
  const headers = new Headers(request.headers);
  headers.set(PUBLIC_PATH_HEADER, request.nextUrl.pathname);
  return NextResponse.rewrite(target, { request: { headers } });
}

export function proxy(request: NextRequest, event?: NextFetchEvent) {
  const host = cleanHost(request);
  const { pathname } = request.nextUrl;

  // "/canada" is a legacy alias the resolver no longer understands —
  // it fell through to the app landing instead of the Canadian
  // browser. Canonicalize to /ca on every host.
  if (pathname === "/canada" || pathname.startsWith("/canada/")) {
    const target = request.nextUrl.clone();
    target.pathname = `/ca${pathname.slice("/canada".length)}`;
    return NextResponse.redirect(target, 308);
  }

  // /axiom/v2/… is the internal rewrite target, never a public URL.
  // Requests that reach it directly (previews, old links) redirect to
  // the canonical bare citation path so one document has one URL.
  if (pathname === "/axiom/v2" || pathname.startsWith("/axiom/v2/")) {
    const target = request.nextUrl.clone();
    target.pathname = pathname.slice("/axiom/v2".length) || "/";
    return NextResponse.redirect(target, 308);
  }

  // app.axiom-foundation.org is the retired app host: axiom.org serves
  // the site and the app alike, so every page request there redirects to
  // the same resource on the canonical host. Framework, asset and
  // analytics paths still resolve, so nothing cached on the old host
  // breaks before the alias is removed.
  if (host === APP_HOST) {
    if (isBypassPath(pathname)) {
      return NextResponse.next();
    }
    // A plain URL, not nextUrl.clone(): NextURL keeps a trailing-slash
    // alias's slash on pathname assignment, which would send /graph/ to
    // /app/, a URL with no page.
    const target = new URL(
      `https://${SITE_HOST}${canonicalSitePath(pathname)}${request.nextUrl.search}`
    );
    return NextResponse.redirect(target, 308);
  }

  // The site skips Next's trailing-slash normalization, but the
  // proxied API reference only resolves its relative links under
  // /receipt/api/ — give this one path its slash. Exact match only,
  // so the slash form can never re-match (no redirect loop). Plain
  // URL, not nextUrl.clone(): NextURL normalizes a trailing slash
  // away on pathname assignment, which would point the redirect at
  // itself. Mirrors the vercel.json redirect for environments the
  // proxy doesn't front.
  if (pathname === "/receipt/api") {
    return NextResponse.redirect(new URL("/receipt/api/", request.url), 307);
  }

  // /axiom is the app's internal mount. On the canonical host a public
  // /axiom URL for the root, the graph or a citation path redirects to
  // its one public form (/app, or the bare citation path); the app's
  // own routes under the mount are served in place.
  if (host === SITE_HOST && isInternalAxiomPath(pathname)) {
    const canonical = canonicalSitePath(pathname);
    if (canonical !== pathname) {
      const target = new URL(request.url);
      target.pathname = canonical;
      return NextResponse.redirect(target, 308);
    }
    return NextResponse.next();
  }

  // The two-door portal is retired — the Plane is the app. Old
  // /start links land on the graph.
  if (pathname === "/start") {
    const target = request.nextUrl.clone();
    target.pathname = "/app";
    return NextResponse.redirect(target, 308);
  }

  // /app is the Plane's canonical path on every host; /graph was its
  // old name, and the trailing-slash forms (the site disables Next's
  // own slash redirect) are aliases, all redirecting with their query.
  const slashless = pathname.replace(/\/+$/, "") || "/";
  if (slashless === "/graph" || (slashless === "/app" && pathname !== "/app")) {
    const target = new URL(request.url);
    target.pathname = "/app";
    return NextResponse.redirect(target, 308);
  }
  if (pathname === "/app") {
    const target = request.nextUrl.clone();
    target.pathname = "/axiom/graph";
    return rewrite(request, target);
  }

  // Jurisdiction-rooted paths resolve on every host — localhost,
  // Vercel preview deployments, and the marketing host (where the
  // globally mounted palette can navigate to them). App links are
  // subdomain-clean bare paths; without this rewrite they 404
  // anywhere the APP_HOST branch above doesn't apply.
  if (APP_ROOT_PREFIX_RE.test(pathname)) {
    // A crawler asking for a law page while the corpus database is down
    // gets a real 503 with Retry-After, so the page is neither indexed as
    // an error nor dropped. The page itself cannot answer 503 (its loading
    // skeleton commits 200 first). Visitors still get the page, which
    // shows the unavailable screen or what the cache still has.
    if (
      request.method === "GET" &&
      userAgent(request).isBot &&
      corpusLooksDown(Date.now(), (work) => event?.waitUntil(work))
    ) {
      return outageHtmlResponse({
        status: 503,
        retryHref: pathname,
      });
    }
    const target = request.nextUrl.clone();
    target.pathname = appPagePath(pathname);
    return rewrite(request, target);
  }

  // The app's bare public routes (the encoded-rules index and search)
  // resolve on every host the same way, at their /axiom mount.
  if (APP_BARE_ROUTE_RE.test(pathname)) {
    const target = request.nextUrl.clone();
    target.pathname = `/axiom${pathname}`;
    return rewrite(request, target);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|favicon.svg).*)"],
};
