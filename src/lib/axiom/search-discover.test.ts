// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { listRuleSpecReposByGraphql } from "./search";

beforeEach(() => {
  vi.stubEnv("AXIOM_GITHUB_APP_ID", "");
  vi.stubEnv("AXIOM_GITHUB_APP_PRIVATE_KEY", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("listRuleSpecReposByGraphql", () => {
  it("reads the repos and their root trees in one GraphQL query", async () => {
    vi.stubEnv("AXIOM_GITHUB_TOKEN", "t");
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: {
            organization: {
              repositories: {
                nodes: [
                  {
                    name: "rulespec-us",
                    isArchived: false,
                    defaultBranchRef: { name: "main" },
                    object: { entries: [{ name: "us", type: "tree" }, { name: "README.md", type: "blob" }] },
                  },
                  { name: "empty-repo", isArchived: false, defaultBranchRef: null, object: null },
                  null,
                ],
              },
            },
          },
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal("fetch", fetchMock);
    expect(await listRuleSpecReposByGraphql()).toEqual([
      {
        name: "rulespec-us",
        default_branch: "main",
        archived: false,
        rootEntries: [
          { path: "us", type: "tree" },
          { path: "README.md", type: "blob" },
        ],
      },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe("https://api.github.com/graphql");
    // Kept 30 minutes: a second discovery makes no query.
    await listRuleSpecReposByGraphql();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("is null without a credential or when GraphQL fails, so REST discovery runs", async () => {
    vi.stubEnv("AXIOM_GITHUB_TOKEN", "");
    vi.stubEnv("GITHUB_TOKEN", "");
    vi.stubEnv("GH_TOKEN", "");
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await listRuleSpecReposByGraphql()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();

    vi.stubEnv("AXIOM_GITHUB_TOKEN", "t");
    fetchMock.mockResolvedValue(new Response("{}", { status: 502 }));
    expect(await listRuleSpecReposByGraphql()).toBeNull();
  });
});
