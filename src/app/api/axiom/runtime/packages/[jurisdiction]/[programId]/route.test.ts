import { afterEach, beforeEach, expect, it, vi } from "vitest";

const { runtimeProxyGetMock } = vi.hoisted(() => ({ runtimeProxyGetMock: vi.fn() }));
vi.mock("@/lib/axiom/runtime/api", () => ({ runtimeProxyGet: runtimeProxyGetMock }));

import { GET as getPackage } from "./route";
import { GET as getGraph } from "./graph/route";

beforeEach(() => { runtimeProxyGetMock.mockResolvedValue({ status: 200, body: { status: "ok" } }); });
afterEach(() => { vi.clearAllMocks(); });

it.each([
  ["details", getPackage, "/runtime/packages/us-az/snap"],
  ["graph", getGraph, "/runtime/packages/us-az/snap/graph"],
])("keeps a program's %s for five minutes, and reads them anew when asked", async (_, get, path) => {
  const read = (query: string) => get(
    new Request(`http://localhost/api/axiom${path}${query}`),
    { params: Promise.resolve({ jurisdiction: "us-az", programId: "snap" }) },
  );
  expect((await read("")).headers.get("cache-control")).toBe("public, max-age=300");
  expect(runtimeProxyGetMock).toHaveBeenLastCalledWith(path, { fresh: false });
  expect((await read("?fresh=1")).headers.get("cache-control")).toBe("no-store");
  expect(runtimeProxyGetMock).toHaveBeenLastCalledWith(path, { fresh: true });
});
