import { formatOutageReference, RETRY_AFTER_SECONDS, type OutageReference } from "@/lib/outage";

/**
 * The unavailable screen as one self-contained HTML document, for answers
 * that do not go through React: an API URL opened in a browser, and the
 * proxy's 503 for crawlers. It mirrors UnavailableScreen (same copy, the
 * site's paper, ink and accent tokens, serif headline) and needs no
 * script to work: Try again is a link to the same address and the page
 * asks again on its own after Retry-After.
 */

const esc = (value: string) =>
  value.replace(/[&<>"']/g, (ch) => `&#${ch.charCodeAt(0)};`);

export interface OutageHtmlOptions {
  status: number;
  headline?: string;
  message?: string;
  subject?: string | null;
  reference?: OutageReference | null;
  /** Same-origin path to retry; defaults to the current address. */
  retryHref?: string;
  retryAfterSeconds?: number;
}

export function renderOutageHtml({
  status,
  headline = "This page can’t load right now",
  message = "Our rules database is not answering. The problem is on our side, not with your connection.",
  subject = null,
  reference = null,
  retryHref = "",
  retryAfterSeconds = RETRY_AFTER_SECONDS,
}: OutageHtmlOptions): string {
  const ref = formatOutageReference({ ...reference, status: reference?.status ?? status });
  // Only a same-origin path may be the retry target.
  const href = retryHref.startsWith("/") && !retryHref.startsWith("//") ? retryHref : "";
  const minutes = Math.max(1, Math.round(retryAfterSeconds / 60));
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="${retryAfterSeconds}">
<title>Temporarily unavailable · Axiom</title>
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
:root{--paper:#faf9f6;--paper-elevated:#fff;--ink:#1c1917;--ink-secondary:#57534e;--ink-muted:#78716c;--rule:#e7e5e4;--accent:#92400e;--focus:#92400e}
*{box-sizing:border-box}
html,body{margin:0;background:var(--paper);color:var(--ink)}
body{font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;-webkit-font-smoothing:antialiased}
header{border-bottom:1px solid var(--rule);padding:18px 20px}
header a{font-family:ui-monospace,"JetBrains Mono",Menlo,monospace;font-size:13px;letter-spacing:.18em;text-transform:uppercase;color:var(--ink);text-decoration:none}
main{max-width:42rem;margin:0 auto;padding:80px 20px 96px}
.eyebrow{display:flex;align-items:center;gap:8px;margin:0;font-family:ui-monospace,"JetBrains Mono",Menlo,monospace;font-size:11px;letter-spacing:.18em;text-transform:uppercase;color:var(--accent)}
.eyebrow::before{content:"";width:6px;height:6px;border-radius:50%;background:var(--accent)}
h1{margin:16px 0 0;font-family:Newsreader,Georgia,"Times New Roman",serif;font-weight:400;font-size:clamp(1.75rem,4.2vw,2.5rem);line-height:1.15}
.message{margin:16px 0 0;max-width:36rem;font-size:1.0625rem;line-height:1.65;color:var(--ink-secondary)}
.subject{display:inline-block;max-width:100%;margin:20px 0 0;padding:4px 10px;border:1px solid var(--rule);border-radius:4px;background:var(--paper-elevated);font-family:ui-monospace,Menlo,monospace;font-size:12px;color:var(--ink-secondary);overflow-wrap:anywhere}
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:32px}
.btn{display:inline-flex;align-items:center;border-radius:4px;padding:.875rem 1.75rem;font-size:.95rem;font-weight:500;text-decoration:none}
.btn-primary{background:linear-gradient(to right,var(--accent),var(--ink));color:#fff}
.btn-outline{border:1px solid var(--rule);color:var(--ink)}
.btn:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
.auto{margin:16px 0 0;font-size:13px;color:var(--ink-muted)}
.works{margin-top:40px;border-top:1px solid var(--rule);padding-top:24px}
.works h2{margin:0;font-family:ui-monospace,Menlo,monospace;font-size:11px;font-weight:400;letter-spacing:.18em;text-transform:uppercase;color:var(--ink-muted)}
.works p{margin:8px 0 0;font-size:.95rem;line-height:1.6;color:var(--ink-secondary)}
.works ul{display:flex;flex-wrap:wrap;gap:8px 24px;margin:12px 0 0;padding:0;list-style:none}
.works a{color:var(--ink)}
.ref{margin:32px 0 0;font-family:ui-monospace,Menlo,monospace;font-size:11px;color:var(--ink-muted);overflow-wrap:anywhere}
</style>
</head>
<body>
<header><a href="/">Axiom</a></header>
<main>
<section aria-labelledby="unavailable-title">
<div role="alert">
<p class="eyebrow">Temporarily unavailable</p>
<h1 id="unavailable-title">${esc(headline)}</h1>
<p class="message">${esc(message)}</p>
</div>
${subject ? `<p class="subject">${esc(subject)}</p>` : ""}
<div class="actions">
<a class="btn btn-primary" href="${esc(href)}">Try again</a>
<a class="btn btn-outline" href="/">Go to the home page</a>
</div>
<p class="auto">This page tries again on its own in about ${minutes} minute${minutes === 1 ? "" : "s"}.</p>
<div class="works">
<h2>Still working</h2>
<p>Pages that do not read the rules database work as usual.</p>
<ul><li><a href="/">Home page</a></li><li><a href="/about">About Axiom</a></li><li><a href="/blog">Blog</a></li></ul>
</div>
${ref ? `<p class="ref">Reference for support: ${esc(ref)}</p>` : ""}
</section>
</main>
</body>
</html>
`;
}

/** A complete outage response: the status kept, Retry-After on 503, never cached. */
export function outageHtmlResponse(options: OutageHtmlOptions, extraHeaders?: HeadersInit): Response {
  const retryAfter = options.retryAfterSeconds ?? RETRY_AFTER_SECONDS;
  const headers = new Headers(extraHeaders);
  headers.set("content-type", "text/html; charset=utf-8");
  headers.set("cache-control", "no-store");
  headers.set("x-robots-tag", "noindex");
  if (options.status === 503 && !headers.has("retry-after")) {
    headers.set("retry-after", String(retryAfter));
  }
  return new Response(renderOutageHtml({ ...options, retryAfterSeconds: retryAfter }), {
    status: options.status,
    headers,
  });
}
