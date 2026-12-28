import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { _resetRuntimeApiCache, getProgramGraph, getRuntimePackage, runCalculate, runtimeProxyGet } from "./api";
import { _resetPackageVersionReports, answersItsVersion, atItsVersion, namedPackageVersions, versionedPath } from "./package-versions";

const SETTING = "AXIOM_RUNTIME_PACKAGE_VERSIONS";
const BASE = "http://localhost:8787/v1";

/** An API that serves version 2 of us-az/snap, or ignores the version as one
 *  without other versions does. */
function api({ servesVersions = true } = {}) {
  const requests: Array<{ url: string; body?: Record<string, unknown> }> = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
    requests.push({ url, ...(body ? { body } : {}) });
    const asked = servesVersions ? (body?.package_version ?? new URL(url).searchParams.get("package_version")) : null;
    const version = asked ? { package_version: asked } : {};
    const data = url.endsWith("/calculate")
      ? { outputs: { snap_benefit: 298 }, ...version }
      : url.includes("/graph")
        ? { graph: { rules: [], ownOutputs: [], terminalOutputs: [] } }
        : { package: { program_id: "snap", sample_request: { program_id: "snap", household: {} }, ...version } };
    return new Response(JSON.stringify({ status: "ok", data }));
  });
  return requests;
}

beforeEach(() => {
  vi.stubEnv("AXIOM_RUNTIME_API_KEY", "");
  vi.stubEnv("AXIOM_RUNTIME_API_BASE", BASE);
  vi.stubEnv(SETTING, "");
  _resetRuntimeApiCache();
  _resetPackageVersionReports();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("the setting", () => {
  it("names a version for each program", () => {
    expect([...namedPackageVersions("us-az/snap=2, us-co/co-snap=3")]).toEqual([["us-az/snap", "2"], ["us-co/co-snap", "3"]]);
    expect(namedPackageVersions("").size).toBe(0);
  });

  it.each(["us-az/snap", "us-az/snap=0", "us-az/snap=v2", "us-az/snap=2=3", "us-az=2", "us-az/snap=2&x=1"])(
    "%s names no version, and is reported once",
    (setting) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      expect(namedPackageVersions(setting).size).toBe(0);
      namedPackageVersions(setting);
      expect(warn).toHaveBeenCalledTimes(1);
    }
  );
});

describe("paths", () => {
  it("versions a program's detail and graph, and nothing else", () => {
    vi.stubEnv(SETTING, "us-az/snap=2");
    expect(versionedPath("/runtime/packages/us-az/snap")).toBe("/runtime/packages/us-az/snap?package_version=2");
    expect(versionedPath("/runtime/packages/us-az/snap/graph")).toBe("/runtime/packages/us-az/snap/graph?package_version=2");
    for (const path of [
      "/runtime/packages",
      "/runtime/packages/us-ny/snap",
      "/runtime/packages/us-az/snap/other",
      "/runtime/root-inputs?root=us-az%3Asnap",
      "/nodes/us-az/snap"
    ]) {
      expect(versionedPath(path)).toBe(path);
    }
  });
});

describe("requests to the API", () => {
  const everyRequest = async () => {
    const detail = await getRuntimePackage("us-az", "snap");
    await getProgramGraph("us-az", "snap");
    // What the page itself reads.
    await runtimeProxyGet("/runtime/packages/us-az/snap");
    await runtimeProxyGet("/runtime/packages/us-az/snap/graph");
    return runCalculate(detail?.sample_request);
  };

  it("name no version while the setting is unset", async () => {
    const requests = api();
    expect(await everyRequest()).toEqual({ outputs: { snap_benefit: 298 } });
    expect(requests).toHaveLength(5);
    expect(JSON.stringify(requests)).not.toContain("package_version");
  });

  it("name the same version for the detail, the graph and the calculation", async () => {
    vi.stubEnv(SETTING, "us-az/snap=2");
    const requests = api();
    expect(await everyRequest()).toMatchObject({ outputs: { snap_benefit: 298 }, package_version: "2" });
    expect(requests).toEqual([
      { url: `${BASE}/runtime/packages/us-az/snap?package_version=2` },
      { url: `${BASE}/runtime/packages/us-az/snap/graph?package_version=2` },
      { url: `${BASE}/runtime/packages/us-az/snap?package_version=2` },
      { url: `${BASE}/runtime/packages/us-az/snap/graph?package_version=2` },
      { url: `${BASE}/calculate`, body: { program_id: "snap", household: {}, package_version: "2" } }
    ]);
  });

  it("stay on the current version, and say so once, where the API serves no other", async () => {
    vi.stubEnv(SETTING, "us-az/snap=2");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const requests = api({ servesVersions: false });
    expect(await everyRequest()).toEqual({ outputs: { snap_benefit: 298 } });
    expect(requests.at(-1)?.body).not.toHaveProperty("package_version");
    await getRuntimePackage("us-az", "snap");
    expect(warn.mock.calls).toEqual([
      ["AXIOM_RUNTIME_PACKAGE_VERSIONS: us-az/snap: version 2 is named, the API's detail is of the current version"],
    ]);
  });

  it("keep a program's versions apart in the cache", async () => {
    const requests = api();
    await getRuntimePackage("us-az", "snap");
    vi.stubEnv(SETTING, "us-az/snap=2");
    expect((await getRuntimePackage("us-az", "snap"))?.package_version).toBe("2");
    expect(requests).toHaveLength(2);
  });
});

describe("an answer", () => {
  it("of another version than the request names is not used", async () => {
    api({ servesVersions: false });
    expect(await runCalculate({ program_id: "snap", package_version: "2" })).toBeNull();
    expect(answersItsVersion({ package_version: "2" }, { package_version: "3" })).toBe(false);
    expect(answersItsVersion({}, {})).toBe(true);
  });

  it("leaves a detail without a sample as it is", () => {
    const detail = { package_version: "2" };
    expect(atItsVersion(detail)).toBe(detail);
  });
});
