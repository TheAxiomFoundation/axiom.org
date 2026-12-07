import { describe, expect, it } from "vitest";
import { outageHtmlResponse, renderOutageHtml } from "./outage-html";

describe("renderOutageHtml", () => {
  it("is a complete page with the headline, sentence, Try again and the reference", () => {
    const html = renderOutageHtml({
      status: 503,
      headline: "This law page can’t load right now",
      subject: "us/statute/26/21",
      reference: { code: "mirror_unavailable", requestId: "req_1" },
      retryHref: "/us/statute/26/21",
    });
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<div role="alert">');
    expect(html).toContain("This law page can’t load right now");
    expect(html).toContain("The problem is on our side, not with your connection.");
    expect(html).toContain('<a class="btn btn-primary" href="/us/statute/26/21">Try again</a>');
    expect(html).toContain("Reference for support: HTTP 503 · mirror_unavailable · request req_1");
    expect(html).toContain('<meta name="robots" content="noindex">');
    expect(html).toContain('<meta http-equiv="refresh" content="120">');
  });

  it("escapes what it shows and refuses an off-site retry target", () => {
    const html = renderOutageHtml({
      status: 503,
      subject: '<script>alert("x")</script>',
      retryHref: "//evil.example/",
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&#60;script&#62;");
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
    expect(await response.text()).toContain("Temporarily unavailable");
  });

  it("keeps an upstream Retry-After and adds none to other statuses", () => {
    expect(outageHtmlResponse({ status: 503 }, { "retry-after": "60" }).headers.get("retry-after")).toBe("60");
    expect(outageHtmlResponse({ status: 502 }).headers.get("retry-after")).toBeNull();
  });
});
