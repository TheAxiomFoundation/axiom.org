import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";

beforeEach(() => {
  vi.stubEnv("AXIOM_RUNTIME_API_BASE", "http://runtime.test/v1");
});

// Arizona's package is about to withhold outputs: neither this server nor the
// browser keeps its details.
it.each([
  ["us-az", "no-store", { cache: "no-store" }],
  ["us-ny", "public, max-age=300", { next: { revalidate: 600 } }],
])("serves the details of %s SNAP with cache-control %s", async (jurisdiction, cacheControl, init) => {
  const body = { status: "ok", data: { package: { jurisdiction, program_id: "snap" } } };
  const fetcher = vi.fn(async () => Response.json(body));
  vi.stubGlobal("fetch", fetcher);
  const response = await GET(
    new Request(`http://localhost/api/axiom/runtime/packages/${jurisdiction}/snap`),
    { params: Promise.resolve({ jurisdiction, programId: "snap" }) },
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe(cacheControl);
  expect(await response.json()).toEqual(body);
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(
    `http://runtime.test/v1/runtime/packages/${jurisdiction}/snap`,
    expect.objectContaining(init),
  );
});
