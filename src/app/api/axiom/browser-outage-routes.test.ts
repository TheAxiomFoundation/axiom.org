import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// Two real routes during an outage: the navigation tree (the database did
// not answer) and the composed graph (the API answered 503).
vi.mock("@/lib/axiom/tree-node-loader", () => ({ loadTreeNodes: vi.fn() }));
vi.mock("@/lib/axiom/runtime/api", () => ({ runtimeProxyGet: vi.fn() }));

import { loadTreeNodes } from "@/lib/axiom/tree-node-loader";
import { NavigationIndexUnavailableError } from "@/lib/axiom/navigation-index/read";
import { runtimeProxyGet } from "@/lib/axiom/runtime/api";
import { clearComposeCache } from "@/lib/axiom/runtime/compose-cache";
import { GET as treeGet } from "./tree/route";
import { GET as composeGet } from "./graph/compose/route";

const BROWSER = "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

beforeEach(() => {
  vi.clearAllMocks();
  clearComposeCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const tree = (accept?: string) =>
  treeGet(new NextRequest("http://localhost/api/axiom/tree?jurisdiction=us", accept ? { headers: { accept } } : undefined));
const compose = (accept?: string) =>
  composeGet(new Request("http://localhost/api/axiom/graph/compose?focus=us%3Astatutes%2F26%2F21", accept ? { headers: { accept } } : undefined));

describe("/api/axiom/tree during a database outage", () => {
  beforeEach(() => {
    vi.mocked(loadTreeNodes).mockRejectedValue(new NavigationIndexUnavailableError("Navigation index is temporarily unavailable."));
  });

  it("keeps the JSON error for programs", async () => {
    const response = await tree("application/json");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "Navigation data is temporarily unavailable." });
  });

  it("shows a browser the unavailable screen with 503 and Retry-After", async () => {
    const response = await tree(BROWSER);
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("120");
    const html = await response.text();
    expect(html).toContain("We’re doing some maintenance");
    expect(html).not.toContain("NavigationIndexUnavailableError");
  });

  it("leaves a success unchanged for a browser", async () => {
    vi.mocked(loadTreeNodes).mockResolvedValue({ nodes: [], hasMore: false } as never);
    const response = await tree(BROWSER);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ nodes: [], hasMore: false, currentRule: null, leafRule: null });
  });
});

describe("/api/axiom/graph/compose during an API outage", () => {
  const body = { status: "error", error: { code: "mirror_unavailable", message: "upstream detail" }, meta: { request_id: "req_5" } };
  beforeEach(() => {
    vi.mocked(runtimeProxyGet).mockResolvedValue({ status: 503, body });
  });

  it("keeps the API envelope for the app's own fetch (no text/html)", async () => {
    const response = await compose();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual(body);
  });

  it("shows a browser the screen with the code and request id, not the message", async () => {
    const response = await compose(BROWSER);
    expect(response.status).toBe(503);
    const html = await response.text();
    // The code and request id stay in a data attribute, not on screen.
    expect(html).toContain('data-reference="HTTP 503 · mirror_unavailable · request req_5"');
    expect(html).not.toContain("Reference for support");
    expect(html).not.toContain("upstream detail");
  });
});
