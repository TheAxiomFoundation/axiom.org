import { describe, expect, it, vi } from "vitest";
import { withBrowserOutagePage } from "./browser-outage";

const BROWSER = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";
const get = (accept?: string) =>
  new Request("http://localhost/api/axiom/x", accept ? { headers: { accept } } : undefined);

const outageBody = {
  status: "error",
  error: { code: "mirror_unavailable", message: "connection to 10.0.0.5:5432 refused" },
  meta: { request_id: "req_9" },
};
const outage = () =>
  Response.json(outageBody, { status: 503, headers: { "retry-after": "60", "cache-control": "no-store" } });

describe("withBrowserOutagePage", () => {
  it("returns a program's JSON failure untouched (no Accept, */*, application/json)", async () => {
    for (const accept of [undefined, "*/*", "application/json"]) {
      const original = outage();
      const response = await withBrowserOutagePage(() => original)(get(accept));
      expect(response).toBe(original);
      expect(await response.json()).toEqual(outageBody);
    }
  });

  it("returns every success untouched, also to a browser", async () => {
    const original = Response.json({ status: "ok", data: [] });
    expect(await withBrowserOutagePage(() => original)(get(BROWSER))).toBe(original);
    const missing = Response.json({ error: "not found" }, { status: 404 });
    expect(await withBrowserOutagePage(() => missing)(get(BROWSER))).toBe(missing);
  });

  it("answers a browser with the unavailable screen, same status, Retry-After kept, no body leak", async () => {
    const response = await withBrowserOutagePage(outage)(get(BROWSER));
    expect(response.status).toBe(503);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(response.headers.get("retry-after")).toBe("60");
    expect(response.headers.get("cache-control")).toBe("no-store");
    const html = await response.text();
    expect(html).toContain("We’re doing some maintenance");
    expect(html).toContain('data-reference="HTTP 503 · mirror_unavailable · request req_9"');
    expect(html).not.toContain("Reference for support");
    expect(html).not.toContain("10.0.0.5");
    expect(html).not.toContain('"status":"error"');
  });

  it("answers a browser with a 500 screen when the handler throws, and rethrows for programs", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = () => {
      throw new Error("secret stack detail");
    };
    const page = await withBrowserOutagePage(boom)(get(BROWSER));
    expect(page.status).toBe(500);
    expect(await page.text()).not.toContain("secret stack detail");
    await expect(withBrowserOutagePage(boom)(get("application/json"))).rejects.toThrow("secret stack detail");
    error.mockRestore();
  });

  it("passes the route context through", async () => {
    const handler = vi.fn(async (_request: Request, context: { params: Promise<{ id: string }> }) =>
      Response.json({ id: (await context.params).id }));
    const response = await withBrowserOutagePage(handler)(get(), { params: Promise.resolve({ id: "a" }) });
    expect(await response.json()).toEqual({ id: "a" });
  });
});
