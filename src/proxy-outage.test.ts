import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const looksDown = vi.hoisted(() => ({ value: false }));
vi.mock("@/lib/outage-probe", () => ({
  corpusLooksDown: vi.fn(() => looksDown.value),
}));

import { corpusLooksDown } from "@/lib/outage-probe";
import { proxy } from "./proxy";

const GOOGLEBOT = "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)";
const FIREFOX = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14.0; rv:133.0) Gecko/20100101 Firefox/133.0";

const visit = (path: string, ua: string) =>
  proxy(new NextRequest(`https://axiom.org${path}`, { headers: { "user-agent": ua } }));

beforeEach(() => {
  looksDown.value = false;
  vi.mocked(corpusLooksDown).mockClear();
});

describe("proxy during a corpus outage", () => {
  it("answers a crawler 503 with Retry-After and the unavailable page for a law page", async () => {
    looksDown.value = true;
    const response = visit("/us-ca/statute/wic/14717.2/c", GOOGLEBOT);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("120");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const html = await response.text();
    expect(html).toContain("We’re doing some maintenance");
    expect(html).toContain('href="/us-ca/statute/wic/14717.2/c">Try again');
  });

  it("still rewrites a visitor to the page, which shows the screen or what the cache has", () => {
    looksDown.value = true;
    const response = visit("/us-ca/statute/wic/14717.2/c", FIREFOX);
    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-rewrite")).toContain("/axiom/v2/us-ca/statute/wic/14717.2/c");
    expect(corpusLooksDown).not.toHaveBeenCalled();
  });

  it("rewrites a crawler as before when the database answers", () => {
    const response = visit("/us/statute/26/21", GOOGLEBOT);
    expect(response.headers.get("x-middleware-rewrite")).toContain("/axiom/v2/us/statute/26/21");
  });

  it("does not touch pages that are not law pages", () => {
    looksDown.value = true;
    const response = visit("/about", GOOGLEBOT);
    expect(response.status).toBe(200);
    expect(corpusLooksDown).not.toHaveBeenCalled();
  });
});
