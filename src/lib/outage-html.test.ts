import { describe, expect, it } from "vitest";
import { outageHtmlResponse, renderOutageHtml } from "./outage-html";

describe("renderOutageHtml", () => {
  it("is a complete page with only the headline, the sentence and Try again; the reference off screen", () => {
    const html = renderOutageHtml({
      status: 503,
      reference: { code: "mirror_unavailable", requestId: "req_1" },
      retryHref: "/us/statute/26/21",
    });
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<div role="alert">');
    expect(html).toContain("We’re doing some maintenance");
    expect(html).toContain("This page will be back shortly. Please try again in a few minutes.");
    expect(html).not.toMatch(/database|our side|connection|Still working|Temporarily unavailable|Trying again|Reference for support|home page/);
    expect(html).toContain("<title>We’re doing some maintenance · Axiom</title>");
    expect(html).toContain('<a class="btn btn-primary" href="/us/statute/26/21">Try again</a>');
    expect(html).toContain('data-reference="HTTP 503 · mirror_unavailable · request req_1"');
    // On screen: the headline, the sentence and the one button.
    const visible = html.replace(/<head>[\s\S]*<\/head>/, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    expect(visible).toBe(
      "Axiom We’re doing some maintenance This page will be back shortly. Please try again in a few minutes. Try again",
    );
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain('<meta http-equiv="refresh" content="120">');
  });

  it("refuses an off-site retry target", () => {
    const html = renderOutageHtml({ status: 503, retryHref: "//evil.example/" });
    expect(html).toContain('<a class="btn btn-primary" href="">Try again</a>');
  });
});

describe("outageHtmlResponse", () => {
  it("keeps the status, adds Retry-After on 503 and is never cached", async () => {
    const response = outageHtmlResponse({ status: 503 });
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("120");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await response.text()).toContain("We’re doing some maintenance");
  });

  it("keeps an upstream Retry-After and adds none to other statuses", () => {
    expect(outageHtmlResponse({ status: 503 }, { "retry-after": "60" }).headers.get("retry-after")).toBe("60");
    expect(outageHtmlResponse({ status: 502 }).headers.get("retry-after")).toBeNull();
  });
});
