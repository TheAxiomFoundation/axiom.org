import { NextRequest } from "next/server";
import { expect, it, vi } from "vitest";

const { searchAxiom } = vi.hoisted(() => ({ searchAxiom: vi.fn() }));
vi.mock("@/lib/axiom/search", () => ({ searchAxiom }));

import { DataUnavailableError } from "@/lib/data-unavailable";
import { GET } from "./route";

const nothing = { query: "x", programs: [], encoded: [], corpus: [] };

it.each([
  ["a complete search", () => Promise.resolve(nothing), 200, "public, max-age=60"],
  ["one with a part missing", () => Promise.resolve({ ...nothing, incomplete: true }), 200, "no-store"],
  ["a failed one", () => Promise.reject(new DataUnavailableError()), 503, "no-store"],
])("lets only a complete answer be kept: %s", async (_, search, status, cache) => {
  searchAxiom.mockImplementation(search);
  const response = await GET(new NextRequest("https://site.example/api/axiom/search?q=x"));
  expect(response.status).toBe(status);
  expect(response.headers.get("cache-control")).toBe(cache);
});
